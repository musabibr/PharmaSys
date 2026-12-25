/** On a till: a copy of the shop's data, for the day the main computer breaks. */
import { createHash, randomBytes } from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import type { ReadableStream } from 'stream/web';
import Database from 'better-sqlite3';
import { backupTime, sha256 } from '../../core/repositories/sql/backup.repository';
import { listBackupFiles, moveDatabaseFile, removeDatabaseFile, verifyCopy } from '../../core/repositories/sql/database-file';
import { localTimestamp } from '../../core/common/dates';
import { otherKeyboard } from '../../core/common/keyboard';
import { verifyTyped } from '../../core/common/passwords';
import { AuthenticationError, BusinessRuleError } from '../../core/types/errors';
import { becomeIdentity, type Identity } from '../../transport/identity';

const EVERY_MS = 10 * 60_000;
const AFTER_START_MS = 5_000;
const TOO_LONG_MS = 10 * 60_000;
/** The network is for selling: after a copy it is left alone for so many times as long. */
const REST = 20;
const KEEP_LATEST = 3;
const KEEP_DAYS   = 7;
const WRONG_PASSWORD_MS = 1_000;

interface Settings {
  /** Which copy this is in the list of the main computer, and what opens the door there. */
  id: string;
  key: string;
  /** Whose data it is. The others know that computer by its ID. */
  main?: Identity;
  /** The file that arrived last. */
  newest?: string;
}

/** What the screens of this computer know about its copy. */
export interface CopyHere {
  id: string | null;
  /** The moment the copy is from, in local time. */
  from: string | null;
  problem: string | null;
}

/** Left behind for the first start as the main computer. */
export interface TookOver {
  user_id: number;
  from: string;
  /** The computer that broke. */
  main: string;
}

/**
 * Fetches a fresh copy every few minutes, whoever is logged in. When the main
 * computer is gone, an administrator can go on from it: this computer takes
 * over its data and its ID, so the others find it by themselves.
 */
export class CopyKeeper {
  private timer: NodeJS.Timeout | null = null;
  private fetching: Promise<void> | null = null;
  private key: string | null = null; // of a copy that isn't switched on yet
  private problem: string | null = null;

  constructor(private readonly dataPath: string, private readonly serverUrl: () => string) {}

  private get folder(): string {
    return path.join(this.dataPath, 'copies');
  }

  private get file(): string {
    return path.join(this.dataPath, 'copy.json');
  }

  here(): CopyHere {
    const settings = this.read();
    const time = backupTime(this.files(settings)[0] ?? '');
    return { id: settings?.id ?? null, from: time && localTimestamp(time), problem: this.problem };
  }

  /** The main computer is told by which key it will know this one, but not the key itself. */
  prepare(): { name: string; keyHash: string } {
    this.key = randomBytes(32).toString('hex');
    return { name: os.hostname(), keyHash: createHash('sha256').update(this.key).digest('hex') };
  }

  /** The main computer has agreed. Resolves when the first copy is here. */
  async start(id: string): Promise<CopyHere> {
    if (!this.key) throw new BusinessRuleError('Please try again.');
    this.save({ id, key: this.key });
    this.key = null;
    await this.refresh();
    return this.here();
  }

  /** After the app has started, if this computer keeps a copy. */
  resume(): void {
    if (this.read()) this.plan(AFTER_START_MS);
  }

  pause(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  /** This computer no longer keeps one: nothing of the data stays on it. */
  async stop(): Promise<void> {
    this.pause();
    await this.fetching;
    fs.rmSync(this.file, { force: true });
    fs.rmSync(this.folder, { recursive: true, force: true });
    this.problem = null;
  }

  /** Now, not only when it is time. */
  async refresh(): Promise<void> {
    this.pause();
    const started = Date.now();
    this.fetching ??= this.fetchNewest().then(
      () => { this.problem = null; },
      (err: Error & { cause?: unknown }) => {
        // The till says itself that the main computer doesn't answer.
        this.problem = err.cause || err.name === 'TimeoutError' ? null : err.message;
        console.warn('[Copy]', err.message);
      },
    ).finally(() => { this.fetching = null; });
    await this.fetching;
    this.plan(Math.max(EVERY_MS, (Date.now() - started) * REST));
  }

  private plan(ms: number): void {
    this.pause();
    this.timer = setTimeout(() => void this.refresh(), ms);
    this.timer.unref();
  }

  private async fetchNewest(): Promise<void> {
    const settings = this.read();
    if (!settings) return;
    const url = this.serverUrl();
    const main = await (await fetch(`${url}/health`, { signal: AbortSignal.timeout(5_000) })).json() as Identity;
    if (settings.main && main.id !== settings.main.id) throw new BusinessRuleError('A different main computer answers. The copy here stays as it is.');

    const ask = (have: string) => fetch(`${url}/api/v1/copies/newest?have=${encodeURIComponent(have)}`, {
      headers: { 'x-copy-key': settings.key }, signal: AbortSignal.timeout(TOO_LONG_MS),
    });
    const answer = await ask(settings.newest ?? '');
    if (answer.status === 204) return;
    if (!answer.ok) throw new BusinessRuleError(((await answer.json()) as { error: string }).error);
    const name = answer.headers.get('x-copy-name') ?? '';
    if (!backupTime(name) || path.basename(name) !== name) throw new BusinessRuleError('The copy could not be read.');

    fs.mkdirSync(this.folder, { recursive: true });
    const unfinished = path.join(this.folder, `${name}.tmp`);
    try {
      await pipeline(Readable.fromWeb(answer.body as ReadableStream), fs.createWriteStream(unfinished));
      if (await sha256(unfinished) !== answer.headers.get('x-copy-sha256')) throw new BusinessRuleError('The copy arrived damaged.');
      await verifyCopy(unfinished);
      fs.renameSync(unfinished, path.join(this.folder, name));
    } finally {
      removeDatabaseFile(unfinished);
    }
    const { id, turn, name: computer } = main;
    const kept: Settings = { ...settings, main: { id, turn: turn ?? 0, name: computer }, newest: name };
    this.save(kept);
    this.makeRoom(kept);
    await (await ask(name)).body?.cancel(); // so that the main computer knows
  }

  /** The latest ones, and the last of each day: a mistake is often noticed only days later. */
  private makeRoom(settings: Settings): void {
    const files = this.files(settings);
    const days = new Set<string>();
    const lastOfDay = files.filter((f) => { const day = f.slice(0, 27); return !days.has(day) && days.add(day); });
    const keep = new Set([...files.slice(0, KEEP_LATEST), ...lastOfDay.slice(0, KEEP_DAYS)]);
    for (const f of files) if (!keep.has(f)) fs.rmSync(path.join(this.folder, f), { force: true });
  }

  /** The newest first: the one that arrived last, whatever the clock of the main computer said. */
  private files(settings: Settings | null): string[] {
    const files = listBackupFiles(this.folder);
    const { newest } = settings ?? {};
    return newest && files.includes(newest) ? [newest, ...files.filter((f) => f !== newest)] : files;
  }

  /**
   * Put the newest good copy in the place of this computer's own data. The app
   * must not have that open, and starts again afterwards, as the main computer.
   */
  async takeOver(username: string, password: string): Promise<void> {
    const settings = this.read();
    if (!settings?.main) throw new BusinessRuleError('There is no copy on this computer.');
    await this.fetching;
    const dbFile = path.join(this.dataPath, 'pharmasys.db');
    const incoming = `${dbFile}.incoming`;
    const copy = await this.newestGood(settings, incoming);
    try {
      const userId = administratorIn(incoming, username, password);
      if (userId === null) {
        await new Promise((resolve) => { setTimeout(resolve, WRONG_PASSWORD_MS); });
        throw new AuthenticationError('This is not the username and password of an administrator.');
      }
      // It may have had data of its own once.
      moveDatabaseFile(dbFile, `${dbFile}.before-${Date.now()}`);
      moveDatabaseFile(incoming, dbFile);
      const from = localTimestamp(backupTime(copy)!);
      fs.writeFileSync(path.join(this.dataPath, 'took-over.json'), JSON.stringify({ user_id: userId, from, main: settings.main.name } satisfies TookOver));
    } finally {
      removeDatabaseFile(incoming);
    }
    becomeIdentity(this.dataPath, settings.main);
    fs.rmSync(path.join(this.dataPath, 'sessions.json'), { force: true }); // of people in other data
    // From now on they are the backups of this computer.
    const backups = path.join(this.dataPath, 'backups');
    fs.mkdirSync(backups, { recursive: true });
    for (const f of this.files(settings)) fs.renameSync(path.join(this.folder, f), path.join(backups, f));
    await this.stop();
  }

  private async newestGood(settings: Settings, target: string): Promise<string> {
    for (const f of this.files(settings)) {
      try {
        fs.copyFileSync(path.join(this.folder, f), target);
        await verifyCopy(target);
        return f;
      } catch (err) {
        console.warn(`[Copy] ${f} can't be used:`, (err as Error).message);
        removeDatabaseFile(target);
      }
    }
    throw new BusinessRuleError('There is no copy on this computer that can be used.');
  }

  private read(): Settings | null {
    try {
      const settings = JSON.parse(fs.readFileSync(this.file, 'utf8')) as Settings;
      return settings.id && settings.key ? settings : null;
    } catch {
      return null; // this computer keeps none
    }
  }

  private save(settings: Settings): void {
    fs.mkdirSync(this.dataPath, { recursive: true });
    fs.writeFileSync(`${this.file}.tmp`, JSON.stringify(settings, null, 2), { mode: 0o600 });
    fs.renameSync(`${this.file}.tmp`, this.file);
  }
}

/** The administrator with this password in a database file that isn't open. */
function administratorIn(file: string, username: string, password: string): number | null {
  const db = new Database(file, { readonly: true });
  try {
    const find = db.prepare("SELECT id, password_hash FROM users WHERE username = ? AND role = 'admin' AND is_active = 1");
    for (const name of [username, ...otherKeyboard(username)]) {
      const user = find.get(name.trim()) as { id: number; password_hash: string } | undefined;
      if (user && verifyTyped(password, user.password_hash)) return user.id;
    }
    return null;
  } finally {
    db.close();
  }
}

/** What is left of a takeover before the first start afterwards. Read once. */
export function readTookOver(dataPath: string): TookOver | null {
  const file = path.join(dataPath, 'took-over.json');
  try {
    const told = JSON.parse(fs.readFileSync(file, 'utf8')) as TookOver;
    fs.rmSync(file, { force: true });
    return told;
  } catch {
    return null;
  }
}
