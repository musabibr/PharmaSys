/** Backups, restoring them, and what happens when the database is damaged. */
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import Database from 'better-sqlite3';
import { createTestContext, type TestContext } from '../helpers/test-db';
import { createOldVersion } from '../helpers/old-version';
import { ADMIN, createTill } from '../helpers/till';
import { backupTime } from '@core/repositories/sql/backup.repository';
import { recoverDatabase, verifyCopy } from '@core/repositories/sql/database-file';
import { CORRECTION_FLAG } from '@core/common/constants';

let ctx: TestContext;
let dir: string;
let file: string;
let folder: string;

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'backups-'));
  file = path.join(dir, 'pharmasys.db');
  folder = path.join(dir, 'backups');
  ctx = await createTestContext(file);
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  jest.restoreAllMocks();
  ctx.destroy();
  fs.rmSync(dir, { recursive: true, force: true });
});

const base = () => ctx.repos.base;
const note = async (text: string) => { await base().run("INSERT INTO settings (key, value) VALUES (?, '')", [text]); };
const notes = async () => (await base().getAll<{ key: string }>("SELECT key FROM settings WHERE key LIKE 'note%' ORDER BY key")).map((r) => r.key);
const notesIn = (backup: string) => {
  const db = new Database(backup);
  const rows = db.prepare("SELECT key FROM settings WHERE key LIKE 'note%' ORDER BY key").all() as Array<{ key: string }>;
  db.close();
  return rows.map((r) => r.key);
};
const files = () => fs.readdirSync(folder).sort();
/** Overwrite the middle of a database file; its beginning stays readable. */
function damage(target: string) {
  const fd = fs.openSync(target, 'r+');
  const { size } = fs.fstatSync(fd);
  fs.writeSync(fd, Buffer.alloc(Math.floor(size / 2), 0xff), 0, Math.floor(size / 2), Math.floor(size / 4));
  fs.closeSync(fd);
}

function damageOpenDatabase() {
  base().db.pragma('wal_checkpoint(TRUNCATE)');
  base().close();
  damage(file);
  base().db = new Database(file) as never;
}

describe('making a backup', () => {
  it('copies everything while the app goes on working', async () => {
    await note('note 1');
    let turns = 0;
    let running = true;
    const work = (async () => {
      while (running) { turns++; await note(`note during ${turns}`); await new Promise((r) => { setImmediate(r); }); }
    })();
    const entry = await ctx.services.backup.create(ADMIN);
    running = false;
    await work;
    expect(turns).toBeGreaterThan(5);

    // One file that needs nothing beside it, with a checksum.
    expect(files()).toEqual([entry.filename, `${entry.filename}.sha256`]);
    expect(notesIn(entry.path)).toContain('note 1');
    const sum = crypto.createHash('sha256').update(fs.readFileSync(entry.path)).digest('hex');
    expect(fs.readFileSync(`${entry.path}.sha256`, 'utf8')).toBe(`${sum}  ${entry.filename}\n`);
    expect(entry.size).toBe(fs.statSync(entry.path).size);
  });

  it('is not a backup if the copy is damaged', async () => {
    const good = await ctx.services.backup.create(ADMIN);
    damageOpenDatabase();
    await expect(ctx.services.backup.create(ADMIN)).rejects.toThrow('This copy of the database is damaged.');
    expect(files()).toEqual([good.filename, `${good.filename}.sha256`]);
  });

  it('knows its time from its name, also after the folder was copied', async () => {
    const { filename } = await ctx.services.backup.create(ADMIN);
    fs.utimesSync(path.join(folder, filename), new Date(0), new Date(0));
    const [entry] = await ctx.services.backup.list();
    expect(Math.abs(Date.parse(entry.created_at) - Date.now())).toBeLessThan(10_000);
    expect(backupTime('pharmasys-backup-2026-12-23T07-15-33-123Z-auto.bak')).toEqual(new Date('2026-12-23T07:15:33.123Z'));
    expect(backupTime('notes.txt')).toBeNull();
  });

  it('makes room by dropping automatic backups only: the last 24 stay, and one a day for a month', async () => {
    fs.mkdirSync(folder, { recursive: true });
    const name = (hoursAgo: number, label = '') =>
      `pharmasys-backup-${new Date(Date.now() - hoursAgo * 3_600_000).toISOString().replace(/[:.]/g, '-')}${label}.bak`;
    const mine = [name(10), name(3000), name(3001, '-pre_restore'), name(3002, '-before_correction'), name(3003, '-imported')];
    const automatic = Array.from({ length: 60 * 24 }, (_, i) => name(i + 1, '-auto'));
    for (const f of [...mine, ...automatic]) { fs.writeFileSync(path.join(folder, f), ''); fs.writeFileSync(path.join(folder, `${f}.sha256`), ''); }

    const { filename } = await ctx.services.backup.createAutomatic();
    const left = files().filter((f) => f.endsWith('.bak'));
    expect(left).toEqual(expect.arrayContaining([...mine, filename, ...automatic.slice(0, 23)]));
    const days = new Set(left.filter((f) => f.endsWith('-auto.bak')).map((f) => f.slice(17, 27)));
    expect(days.size).toBe(30);
    expect(left.length).toBeLessThanOrEqual(mine.length + 24 + 30);
    expect(files().filter((f) => f.endsWith('.sha256'))).toHaveLength(left.length);
  });

  it('counts the time to the next automatic one from the last, not from when the app was started', async () => {
    const { backup } = ctx.services;
    expect(await backup.untilNextAutomatic(4)).toBe(0);
    await backup.create(ADMIN); // one made by hand doesn't count
    expect(await backup.untilNextAutomatic(4)).toBe(0);
    await backup.createAutomatic();
    expect(await backup.untilNextAutomatic(4)).toBeGreaterThan(4 * 3_600_000 - 10_000);
  });
});

describe('restoring', () => {
  it('brings back the data of the backup and keeps a backup of what was there', async () => {
    await note('note 1');
    const { filename } = await ctx.services.backup.create(ADMIN);
    await note('note 2');
    const elsewhere = new Database(file); // another program looking at the file keeps its log alive
    elsewhere.prepare('SELECT COUNT(*) FROM settings').get();
    await ctx.services.backup.restore(filename, ADMIN);
    elsewhere.close();

    expect(await notes()).toEqual(['note 1']);
    await note('note 3');
    const safety = files().find((f) => f.endsWith('-pre_restore.bak'))!;
    expect(notesIn(path.join(folder, safety))).toEqual(['note 1', 'note 2']);
    expect(fs.readdirSync(dir).filter((f) => /old|tmp|corrupted/.test(f))).toEqual([]);
    const [entry] = (await ctx.services.audit.getAll({ action: 'RESTORE_BACKUP' })).data;
    expect(entry).toMatchObject({ user_id: ADMIN, new_values: JSON.stringify({ filename }) });
  });

  it('waits for a sale that is being saved', async () => {
    const { filename } = await ctx.services.backup.create(ADMIN);
    let finished = false;
    const saving = base().inTransaction(async () => {
      await note('note in transaction');
      for (let i = 0; i < 200; i++) await new Promise((r) => { setImmediate(r); });
      finished = true;
    });
    await base().replaceWith(await copyOf(filename));
    expect(finished).toBe(true);
    await saving;
    expect(await notes()).toEqual([]);
  });

  it('refuses a file that is damaged, changed or not ours, and leaves the data alone', async () => {
    await note('note 1');
    const { backup } = ctx.services;
    const { filename, path: made } = await backup.create(ADMIN);
    damage(made);
    await expect(backup.restore(filename, ADMIN)).rejects.toThrow(/changed since it was made/);
    fs.rmSync(`${made}.sha256`);
    await expect(backup.restore(filename, ADMIN)).rejects.toThrow('This copy of the database is damaged.');
    fs.writeFileSync(path.join(folder, 'junk.bak'), 'this is not a database, but it is a file');
    await expect(backup.restore('junk.bak', ADMIN)).rejects.toThrow(/key/);
    const other = new Database(path.join(folder, 'other.bak'));
    other.exec('CREATE TABLE cookies (id INTEGER)');
    other.close();
    await expect(backup.restore('other.bak', ADMIN)).rejects.toThrow('This file is not a PharmaSys database.');
    await expect(backup.restore('missing.bak', ADMIN)).rejects.toThrow(/not found/i);
    expect(await notes()).toEqual(['note 1']);
    expect(files().filter((f) => f.includes('pre_restore'))).toEqual([]);
  });

  it('works when the current database is damaged, and keeps that file', async () => {
    await note('note 1');
    const { filename } = await ctx.services.backup.create(ADMIN);
    damageOpenDatabase();
    await ctx.services.backup.restore(filename, ADMIN);
    expect(await notes()).toEqual(['note 1']);
    expect(fs.readdirSync(dir).filter((f) => f.includes('.corrupted.'))).toHaveLength(1);
  });

  it('brings a backup of an earlier version up to date and corrects its records', async () => {
    const { product, batchIds } = await createTill(ctx).stock({ price: 1000, cost: 500, cf: 1, batches: [100] });
    const { id } = createOldVersion(ctx).sale([{
      product_id: product.id, unit_type: 'parent', unit_price: 1000, discount_percent: 10, cf: 1, cost: 500, from: [{ batch_id: batchIds[0], take: 1 }],
    }])!;
    await base().exec(`DELETE FROM settings WHERE key = '${CORRECTION_FLAG}'; ALTER TABLE cycle_count_items DROP COLUMN system_quantity`);
    const { filename } = await ctx.services.backup.create(ADMIN);
    await ctx.services.backup.restore(filename, ADMIN);
    expect((await ctx.repos.transaction.getById(id))!.total_amount).toBe(900);
    expect(await base().getAll('SELECT system_quantity FROM cycle_count_items')).toEqual([]);
  });
});

/** The content of a backup in a file that replaceWith() may take away. */
async function copyOf(filename: string): Promise<string> {
  const copy = path.join(dir, 'copy.db');
  fs.copyFileSync(path.join(folder, filename), copy);
  await verifyCopy(copy);
  return copy;
}

describe('a damaged database when the app starts', () => {
  const start = () => recoverDatabase(file, folder);
  /** Leaves the database with a log beside it, as after a crash. */
  async function crash() {
    await note('note 1');
    await ctx.services.backup.create(ADMIN);
    await note('note 2');
    const newer = await ctx.services.backup.create(ADMIN);
    base().db.pragma('wal_checkpoint(TRUNCATE)');
    await note('note 3'); // only this is in the log
    const state = ['', '-wal'].map((suffix) => [suffix, fs.readFileSync(file + suffix)] as const);
    ctx.destroy();
    for (const [suffix, content] of state) fs.writeFileSync(file + suffix, content);
    return { newer };
  }

  it('is replaced by the newest backup that is not damaged itself', async () => {
    const { newer } = await crash();
    damage(newer.path);
    fs.writeFileSync(file, Buffer.alloc(8192)); // what a power cut can leave behind
    const result = await start();
    expect(result!.backup).toBe(files()[0]);
    expect(notesIn(file)).toEqual(['note 1']); // and not the log of the damaged file on top
    expect(fs.readFileSync(result!.damaged)).toEqual(Buffer.alloc(8192));
    expect(fs.existsSync(`${result!.damaged}-wal`)).toBe(true);
  });

  it('starts empty if there is no usable backup', async () => {
    const { newer } = await crash();
    fs.rmSync(folder, { recursive: true });
    fs.writeFileSync(file, 'not a database at all, just some text');
    expect(await start()).toMatchObject({ backup: null });
    expect(fs.existsSync(file)).toBe(false);
    expect(newer).toBeDefined();
  });

  it('includes an empty file, unless the app is new', async () => {
    await crash();
    fs.rmSync(`${file}-wal`);
    fs.writeFileSync(file, '');
    expect((await start())!.backup).not.toBeNull();
    fs.rmSync(folder, { recursive: true });
    fs.writeFileSync(file, '');
    expect(await start()).toBeNull();
  });

  it('is not assumed when all is well, or when another program has the file locked', async () => {
    await crash();
    expect(await start()).toBeNull();
    expect(notesIn(file)).toEqual(['note 1', 'note 2', 'note 3']);
    const other = new Database(file);
    other.pragma('journal_mode = DELETE');
    other.exec('BEGIN EXCLUSIVE');
    await expect(start()).rejects.toThrow(/locked/);
    other.exec('ROLLBACK');
    other.close();
    expect(notesIn(file)).toEqual(['note 1', 'note 2', 'note 3']);
  });
});

describe('encrypted backups of earlier versions', () => {
  function encrypt(name: string, key: Buffer) {
    const iv = crypto.randomBytes(16);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const data = Buffer.concat([cipher.update(Buffer.concat([Buffer.from('SQLite format 3\0'), crypto.randomBytes(64)])), cipher.final()]);
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, name), Buffer.concat([iv, cipher.getAuthTag(), data]));
  }

  it('are decrypted, and the key is deleted only once nothing needs it', async () => {
    const key = crypto.randomBytes(32);
    const keyFile = path.join(dir, '.backup-key');
    fs.writeFileSync(keyFile, key);
    encrypt('pharmasys-backup-1.enc', key);
    encrypt('pharmasys-backup-2.enc', crypto.randomBytes(32));
    ctx.repos.backup.migrateEncryptedBackups();
    expect(files()).toEqual(['pharmasys-backup-1.bak', 'pharmasys-backup-1.bak.sha256', 'pharmasys-backup-2.enc.unrecoverable']);
    expect(fs.existsSync(keyFile)).toBe(true);
    encrypt('pharmasys-backup-3.enc', key);
    ctx.repos.backup.migrateEncryptedBackups();
    expect(fs.existsSync(keyFile)).toBe(false);
  });
});
