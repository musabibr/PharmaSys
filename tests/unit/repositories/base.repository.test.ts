/**
 * Transactions run one at a time, all or nothing, and no write ever ends up in
 * someone else's. On a real SQLite database (see helpers/better-sqlite3-node.ts).
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BaseRepository } from '@core/repositories/sql/base.repository';

let base: BaseRepository;
let dir: string;

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'base-repository-'));
  base = new BaseRepository(path.join(dir, 'test.db'));
  await base.exec('CREATE TABLE t (who TEXT PRIMARY KEY)');
});
afterEach(() => {
  jest.restoreAllMocks();
  base.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const write = (who: string) => base.run('INSERT INTO t VALUES (?)', [who]);
const rows = async (from = base) => (await from.getAll<{ who: string }>('SELECT who FROM t ORDER BY rowid')).map((r) => r.who);
const tick = () => new Promise((resolve) => { setImmediate(resolve); });
const fail = () => { throw new Error('no'); };

describe('compiled statements', () => {
  it('are used again', async () => {
    const prepare = jest.spyOn(base.db, 'prepare');
    await write('a'); await write('b');
    expect(await rows()).toEqual(['a', 'b']);
    expect(await rows()).toEqual(['a', 'b']);
    expect(prepare).toHaveBeenCalledTimes(2);
  });

  it('see changes to the tables', async () => {
    const all = () => base.getAll('SELECT * FROM t');
    await write('a');
    expect(await all()).toEqual([{ who: 'a' }]);
    await base.exec('ALTER TABLE t ADD COLUMN age INTEGER DEFAULT 7');
    expect(await all()).toEqual([{ who: 'a', age: 7 }]);
  });

  it('are not kept without end', async () => {
    await rows();
    for (let i = 0; i < 1000; i++) await base.getOne(`SELECT ${i}`);
    const prepare = jest.spyOn(base.db, 'prepare');
    await base.getOne('SELECT 999');
    expect(prepare).not.toHaveBeenCalled();
    await rows();
    expect(prepare).toHaveBeenCalledTimes(1);
  });
});

describe('inTransaction', () => {
  it('runs transactions one after another, never interleaved', async () => {
    const order: string[] = [];
    const slow = (name: string) => base.inTransaction(async () => {
      order.push(`${name} starts`);
      await tick();
      order.push(`${name} ends`);
      return name;
    });
    expect(await Promise.all([slow('a'), slow('b')])).toEqual(['a', 'b']);
    expect(order).toEqual(['a starts', 'a ends', 'b starts', 'b ends']);
  });

  it('makes a nested call part of the outer transaction', async () => {
    await expect(base.inTransaction(async () => {
      await write('outer');
      await base.inTransaction(() => write('nested'));
      fail();
    })).rejects.toThrow('no');
    expect(await rows()).toEqual([]);
  });

  it('keeps a write from elsewhere out of an open transaction', async () => {
    const open = base.inTransaction(async () => { await write('mine'); await tick(); await tick(); fail(); });
    await tick();
    const other = write('other');
    await expect(open).rejects.toThrow('no');
    await other;
    expect(await rows()).toEqual(['other']);
  });

  it('keeps it out of the transactions that are waiting, too', async () => {
    const first = base.inTransaction(async () => { await tick(); await tick(); });
    await tick();
    const other = write('other'); // waits for the first
    const second = base.inTransaction(async () => { await tick(); await tick(); fail(); });
    await first;
    await expect(second).rejects.toThrow('no');
    await other;
    expect(await rows()).toEqual(['other']);
  });

  it('does not count work that outlived its transaction as part of the next one', async () => {
    let late!: Promise<unknown>;
    await base.inTransaction(async () => {
      late = tick().then(tick).then(async () => { await write('late'); await base.inTransaction(() => write('later')); });
    });
    await expect(base.inTransaction(async () => { for (let i = 0; i < 5; i++) await tick(); fail(); })).rejects.toThrow('no');
    await late;
    expect(await rows()).toEqual(['late', 'later']);
  });

  it('goes on working after a transaction that could not even start', async () => {
    base.db.exec('BEGIN');
    await expect(base.inTransaction(() => write('a'))).rejects.toThrow(/transaction/);
    base.db.exec('ROLLBACK');
    await write('b');
    await base.inTransaction(() => write('c'));
    expect(await rows()).toEqual(['b', 'c']);
  });

  it('reports the real error if SQLite has already rolled back by itself, as it does when the disk is full', async () => {
    await expect(base.inTransaction(async () => {
      await write('a');
      base.atCommit(() => write('log of a').then(() => undefined));
      base.db.exec('ROLLBACK');
      throw new Error('disk full');
    })).rejects.toThrow(/^disk full$/);
    await base.inTransaction(() => write('b'));
    expect(await rows()).toEqual(['b']);
  });

  it('never leaves a transaction open: later writes would silently be part of it', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const exec = base.db.exec.bind(base.db);
    jest.spyOn(base.db, 'exec').mockImplementation((sql: string) => {
      if (sql === 'ROLLBACK') throw new Error('disk I/O error');
      return exec(sql) as never;
    });
    await expect(base.inTransaction(async () => { await write('a'); fail(); })).rejects.toThrow('no');
    await write('b');
    const elsewhere = new BaseRepository(path.join(dir, 'test.db'));
    expect(await rows(elsewhere)).toEqual(['b']);
    elsewhere.close();
  });

  it('is on the disk once it returns, even if the power goes out', () => {
    expect(base.db.pragma('journal_mode', { simple: true })).toBe('wal');
    expect(base.db.pragma('synchronous', { simple: true })).toBe(2); // FULL
  });
});

describe('savepoint', () => {
  const failing = (work: () => Promise<unknown>) => base.savepoint(async () => { await work(); fail(); }).catch(() => {});

  it('undoes the part that fails and keeps the rest', async () => {
    await base.inTransaction(async () => {
      await write('a');
      await failing(() => write('b'));
      await base.savepoint(() => write('c'));
      await base.savepoint(async () => {
        await write('d');
        await failing(() => write('e'));
      });
    });
    expect(await rows()).toEqual(['a', 'c', 'd']);
  });

  it('is undone with the transaction around it', async () => {
    await base.inTransaction(async () => { await base.savepoint(() => write('a')); fail(); }).catch(() => {});
    expect(await rows()).toEqual([]);
  });

  it('forgets what the failed part wanted to do at the commit', async () => {
    const done: string[] = [];
    const later = (what: string) => base.atCommit(() => { done.push(what); });
    await base.inTransaction(async () => {
      later('before');
      await failing(async () => later('failed'));
      await base.savepoint(async () => later('after'));
    });
    expect(done).toEqual(['before', 'after']);
  });

  it('is a transaction of its own when none is open', async () => {
    await failing(() => write('a'));
    await base.savepoint(() => write('b'));
    expect(await rows()).toEqual(['b']);
    expect(base.db.inTransaction).toBe(false);
  });

  it('does not go on after an error that ended the whole transaction', async () => {
    const all = base.inTransaction(async () => {
      await write('a');
      await failing(async () => { base.db.exec('ROLLBACK'); await write('b').catch(() => {}); await write('b'); });
      await write('c');
    });
    await expect(all).rejects.toThrow();
    expect(base.db.inTransaction).toBe(false);
  });
});

describe('atCommit', () => {
  it('is the last thing in the same commit', async () => {
    await base.inTransaction(async () => {
      base.atCommit(async () => { expect(base.db.inTransaction).toBe(true); await write('log 1'); });
      base.atCommit(async () => { await write('log 2'); });
      await tick();
      await write('work');
    });
    expect(await rows()).toEqual(['work', 'log 1', 'log 2']);
  });

  it('runs at once if no transaction is open', () => {
    const ran = jest.fn();
    base.atCommit(ran);
    expect(ran).toHaveBeenCalled();
  });

  it('never runs if the transaction fails', async () => {
    const ran = jest.fn();
    await expect(base.inTransaction(async () => { base.atCommit(ran); fail(); })).rejects.toThrow('no');
    await base.inTransaction(() => write('b'));
    expect(ran).not.toHaveBeenCalled();
  });

  it('cannot undo the work by failing', async () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    await base.inTransaction(async () => {
      base.atCommit(fail);
      base.atCommit(async () => { await write('work'); }); // a duplicate
      base.atCommit(async () => { await write('log'); });
      await write('work');
    });
    expect(await rows()).toEqual(['work', 'log']);
    expect(error).toHaveBeenCalledTimes(2);
  });
});
