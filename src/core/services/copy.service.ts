import { createHash, randomUUID } from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { BackupRepository }      from '../repositories/sql/backup.repository';
import type { TransactionRepository } from '../repositories/sql/transaction.repository';
import type { EventBus }              from '../events/event-bus';
import type { CopyKeeper, CopyPlaces } from '../types/models';
import type { BackupEntry }           from '../types/repositories';
import { localTimestamp, nowLocal }   from '../common/dates';
import { Validate }                   from '../common/validation';
import { NotFoundError, PermissionError, ValidationError } from '../types/errors';

/** What a broken computer can cost at most. */
const EVERY_MS = 10 * 60_000;
/** Without a copy elsewhere for so many days, the administrator is reminded. */
const OLD_DAYS = 7;
/** Before that there isn't much to lose. */
const SALES_WORTH_KEEPING = 50;

export type OutgoingCopy = BackupEntry & { sha256: string };

interface Kept {
  keepers: Array<CopyKeeper & { key: string }>;
  outside: CopyPlaces['outside'];
}

/**
 * Copies of the data on other computers and disks. If the main computer breaks
 * or is stolen, its own backups are gone with it.
 *
 * A computer that keeps a copy fetches it with a key of its own, which only an
 * administrator can give it. The file with them is next to the database, not
 * in it: a restored backup replaces that.
 */
export class CopyService {
  private newest: { copy: OutgoingCopy; changes: number; at: number } | null = null;
  private making: Promise<OutgoingCopy> | null = null;

  constructor(
    private readonly backups:      BackupRepository,
    private readonly transactions: TransactionRepository,
    private readonly bus:          EventBus,
    private readonly dataPath:     string,
  ) {}

  /** Only then another computer can have gone on from a copy. */
  get isKeptElsewhere(): boolean {
    return this._read().keepers.length > 0;
  }

  async getPlaces(): Promise<CopyPlaces> {
    const { keepers, outside } = this._read();
    const newest = [...keepers.map((k) => k.last), outside?.at].filter(Boolean).sort().pop() ?? null;
    const old = !newest || Date.now() - new Date(newest.replace(' ', 'T')).getTime() > OLD_DAYS * 86_400_000;
    return {
      main: os.hostname(),
      keepers: keepers.map(({ key: _key, ...keeper }) => keeper),
      outside,
      newest,
      due: old && ((await this.transactions.getLast())?.id ?? 0) >= SALES_WORTH_KEEPING,
    };
  }

  /** `keyHash`: the key itself never leaves the other computer. */
  async add(name: string, keyHash: string, userId: number): Promise<CopyKeeper> {
    const computer = Validate.requiredString(name, 'Name', 64);
    if (!/^[0-9a-f]{64}$/.test(String(keyHash))) throw new ValidationError('Invalid key', 'key');
    const keeper: CopyKeeper = { id: randomUUID(), name: computer, since: nowLocal(), last: null };
    const kept = this._read();
    this._save({ ...kept, keepers: [...kept.keepers.filter((k) => k.name !== computer), { ...keeper, key: keyHash }] });
    this._log('KEEP_COPY', userId, { computer });
    return keeper;
  }

  async remove(id: string, userId: number): Promise<void> {
    const kept = this._read();
    const keeper = kept.keepers.find((k) => k.id === id);
    if (!keeper) throw new NotFoundError('Copy');
    this._save({ ...kept, keepers: kept.keepers.filter((k) => k !== keeper) });
    this._log('STOP_COPY', userId, { computer: keeper.name });
  }

  /** The newest copy for the computer with this key, or null if it has that already. `have` is its name there. */
  async fetch(key: string, have: string): Promise<OutgoingCopy | null> {
    const kept = this._read();
    const hash = createHash('sha256').update(String(key)).digest('hex');
    const keeper = kept.keepers.find((k) => k.key === hash);
    if (!keeper) throw new PermissionError('The main computer does not know this copy. Switch it on again.');
    if (this.newest?.copy.filename === have) {
      const last = localTimestamp(new Date(this.newest.copy.created_at));
      if (keeper.last !== last) { keeper.last = last; this._save(kept); }
    }
    const copy = await this._current();
    return copy.filename === have ? null : copy;
  }

  /** A copy was saved in this folder, which is on another disk. */
  async savedOutside(folder: string, userId: number): Promise<void> {
    this._save({ ...this._read(), outside: { at: nowLocal(), folder } });
    this._log('SAVE_COPY_OUTSIDE', userId, { folder });
  }

  /** Made anew if something was saved since the last one, but not all the time. */
  private async _current(): Promise<OutgoingCopy> {
    const last = this.newest;
    if (last && (Date.now() - last.at < EVERY_MS || await this.backups.changes() === last.changes) && fs.existsSync(last.copy.path)) return last.copy;
    return this.make();
  }

  /** One of this very moment. */
  async make(): Promise<OutgoingCopy> {
    this.making ??= (async () => {
      const changes = await this.backups.changes(); // what is saved from here on may be missing in it
      const copy = await this.backups.createOutgoing();
      this.newest = { copy, changes, at: Date.now() };
      return copy;
    })().finally(() => { this.making = null; });
    return this.making;
  }

  private get _file(): string {
    return path.join(this.dataPath, 'copies.json');
  }

  private _read(): Kept {
    try {
      const { keepers, outside } = JSON.parse(fs.readFileSync(this._file, 'utf8')) as Partial<Kept>;
      return { keepers: Array.isArray(keepers) ? keepers : [], outside: outside ?? null };
    } catch {
      return { keepers: [], outside: null }; // nobody keeps one yet
    }
  }

  private _save(kept: Kept): void {
    fs.mkdirSync(this.dataPath, { recursive: true });
    fs.writeFileSync(`${this._file}.tmp`, JSON.stringify(kept, null, 2), { mode: 0o600 });
    fs.renameSync(`${this._file}.tmp`, this._file);
  }

  private _log(action: 'KEEP_COPY' | 'STOP_COPY' | 'SAVE_COPY_OUTSIDE', userId: number, newValues: Record<string, unknown>): void {
    this.bus.emit('entity:mutated', { action, table: 'backups', recordId: null, userId, newValues });
  }
}
