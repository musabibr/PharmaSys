import * as fs from 'fs';
import * as fsp from 'fs/promises';
import * as path from 'path';
import * as crypto from 'crypto';
import { pipeline } from 'stream/promises';
import type { BaseRepository } from './base.repository';
import type { IBackupRepository, BackupEntry } from '../../types/repositories';
import { AppError, BusinessRuleError, NotFoundError } from '../../types/errors';
import { listBackupFiles, removeDatabaseFile, verifyCopy } from './database-file';

/** Label of the backups the app makes by itself. Only these are ever deleted to make room. */
export const AUTOMATIC = 'auto';
/** Automatic backups to keep: the latest ones, and the last of each day before that. */
const KEEP_LATEST = 24;
const KEEP_DAYS   = 30;

const PREFIX = 'pharmasys-backup-';

/** The folder for copies that other computers are about to fetch. */
const OUTGOING = 'outgoing';

// Magic bytes for format detection
const PORTABLE_MAGIC   = 'PSBK';
const PORTABLE_VERSION = 1;
const SQLITE_MAGIC     = 'SQLite format 3';

/** When a backup was made, from its name: the file's own date changes when it is copied. */
export function backupTime(filename: string): Date | null {
  const m = /^pharmasys-backup-(\d{4}-\d\d-\d\dT\d\d)-(\d\d)-(\d\d)-(\d{3}Z)/.exec(filename);
  return m && new Date(`${m[1]}:${m[2]}:${m[3]}.${m[4]}`);
}

export async function sha256(file: string): Promise<string> {
  const hash = crypto.createHash('sha256');
  await pipeline(fs.createReadStream(file), hash);
  return hash.digest('hex');
}

export class BackupRepository implements IBackupRepository {
  constructor(
    private readonly base: BaseRepository,
    private readonly dataPath: string,
  ) {}

  private get backupDir(): string {
    return path.join(this.dataPath, 'backups');
  }

  private get dbFile(): string {
    return path.join(this.dataPath, 'pharmasys.db');
  }

  // ── Create ─────────────────────────────────────────────────────────────────

  async create(label?: string): Promise<BackupEntry> {
    const entry = await this._write(this.backupDir, label);
    this._makeRoom();
    return entry;
  }

  /** A copy for the computers that keep one. Only the newest stays here; whoever receives it checks it. */
  async createOutgoing(): Promise<BackupEntry & { sha256: string }> {
    const folder = path.join(this.backupDir, OUTGOING);
    const entry = await this._write(folder, 'copy', false);
    for (const file of await fsp.readdir(folder)) {
      if (!file.startsWith(entry.filename)) await fsp.rm(path.join(folder, file), { force: true }).catch(() => { /* still being sent; next time */ });
    }
    return { ...entry, sha256: (await fsp.readFile(`${entry.path}.sha256`, 'utf-8')).split(' ')[0] };
  }

  /** Changes whenever something is saved, until the database is opened anew. */
  async changes(): Promise<number> {
    return (await this.base.getOne<{ n: number }>('SELECT total_changes() AS n'))!.n;
  }

  /** Copy the database while it stays in use. The copy only counts once it has been checked. */
  private async _write(folder: string, label?: string, check = true): Promise<BackupEntry> {
    await fsp.mkdir(folder, { recursive: true });
    const created_at = new Date().toISOString();
    const suffix   = label ? `-${label.replace(/[^a-zA-Z0-9]/g, '_')}` : '';
    const filename = `${PREFIX}${created_at.replace(/[:.]/g, '-')}${suffix}.bak`;
    const filePath = path.join(folder, filename);

    const unfinished = `${filePath}.tmp`;
    try {
      await this.base.db.backup(unfinished);
      if (check) await verifyCopy(unfinished);
      await fsp.writeFile(`${filePath}.sha256`, `${await sha256(unfinished)}  ${filename}\n`);
      await fsp.rename(unfinished, filePath);
    } catch (err) {
      removeDatabaseFile(unfinished);
      if (err instanceof AppError) throw err;
      throw new BusinessRuleError(`The backup could not be made: ${(err as Error).message}`);
    }
    return { filename, path: filePath, size: (await fsp.stat(filePath)).size, created_at };
  }

  /**
   * Delete automatic backups that are no longer needed. One per day is kept
   * for a month, because a mistake is often noticed only days later.
   */
  private _makeRoom(): void {
    const automatic = listBackupFiles(this.backupDir).filter((f) => f.endsWith(`-${AUTOMATIC}.bak`));
    const days = new Set<string>();
    const lastOfDay = automatic.filter((f) => {
      const day = f.slice(PREFIX.length, PREFIX.length + 'YYYY-MM-DD'.length);
      return !days.has(day) && days.add(day);
    });
    const keep = new Set([...automatic.slice(0, KEEP_LATEST), ...lastOfDay.slice(0, KEEP_DAYS)]);
    for (const f of automatic) {
      if (keep.has(f)) continue;
      try {
        fs.rmSync(path.join(this.backupDir, f), { force: true });
        fs.rmSync(path.join(this.backupDir, `${f}.sha256`), { force: true });
      } catch { /* in use; next time */ }
    }
  }

  // ── List ───────────────────────────────────────────────────────────────────

  async list(): Promise<BackupEntry[]> {
    return listBackupFiles(this.backupDir).map((filename) => {
      const filePath = path.join(this.backupDir, filename);
      const stat     = fs.statSync(filePath);
      return { filename, path: filePath, size: stat.size, created_at: (backupTime(filename) ?? stat.mtime).toISOString() };
    });
  }

  // ── Restore ────────────────────────────────────────────────────────────────

  /**
   * Replace the database with a backup. Nothing is touched until the backup
   * has been checked and the current data is safe.
   */
  async restore(filename: string): Promise<void> {
    const source = path.join(this.backupDir, filename);
    if (!fs.existsSync(source)) throw new NotFoundError('Backup');
    const checksum = `${source}.sha256`;
    if (fs.existsSync(checksum) && (await fsp.readFile(checksum, 'utf-8')).split(' ')[0].trim() !== await sha256(source)) {
      throw new BusinessRuleError('This backup has changed since it was made and may be damaged.');
    }

    const incoming = `${this.dbFile}.restore.tmp`;
    try {
      await this._extractTo(source, incoming);
      await verifyCopy(incoming);
      let keepAs: string | undefined;
      try {
        await this.create('pre-restore');
      } catch (err) {
        // The current database may be damaged, or the disk full. That must not
        // stop a restore, so the file itself is kept instead of a backup.
        keepAs = `${this.dbFile}.corrupted.${Date.now()}`;
        console.warn(`[Backup] No backup before restoring; the current file is kept as ${path.basename(keepAs)}:`, err);
      }
      await this.base.replaceWith(incoming, keepAs);
    } finally {
      removeDatabaseFile(incoming);
    }
    console.log(`[Backup] Restored from ${filename}`);
  }

  private async _extractTo(source: string, target: string): Promise<void> {
    const start = Buffer.alloc(SQLITE_MAGIC.length);
    const file = await fsp.open(source, 'r');
    try { await file.read(start, 0, start.length, 0); } finally { await file.close(); }
    if (start.toString('ascii') === SQLITE_MAGIC) await fsp.copyFile(source, target);
    else await fsp.writeFile(target, this._extractSqlite(await fsp.readFile(source)));
  }

  // ── Legacy encryption helpers (kept for restoring old encrypted backups) ────

  private _getEncryptionKey(): Buffer | null {
    const envKey = process.env.PHARMASYS_BACKUP_KEY;
    if (envKey) {
      const keyBuf = Buffer.from(envKey, 'hex');
      if (keyBuf.length === 32) return keyBuf;
    }
    const keyPath = path.join(this.dataPath, '.backup-key');
    if (fs.existsSync(keyPath)) {
      const key = fs.readFileSync(keyPath);
      if (key.length === 32) return key;
    }
    return null;
  }

  private _decrypt(buf: Buffer, key: Buffer): Buffer {
    const iv      = buf.slice(0, 16);
    const authTag = buf.slice(16, 32);
    const data    = buf.slice(32);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(data), decipher.final()]);
  }

  // ── Migration: convert old encrypted backups to raw SQLite ──────────────

  /**
   * One-time migration: converts all .enc backups to .bak (raw SQLite).
   * Called on startup. Deletes .backup-key once nothing needs it any more.
   */
  migrateEncryptedBackups(): void {
    const encFiles = listBackupFiles(this.backupDir).filter((f) => f.endsWith('.enc'));

    if (encFiles.length === 0) return;

    console.log(`[BackupRepo] Migrating ${encFiles.length} encrypted backup(s) to raw SQLite...`);
    let converted = 0;

    for (const encFile of encFiles) {
      const encPath = path.join(this.backupDir, encFile);
      try {
        const buf = fs.readFileSync(encPath);
        const sqliteData = this._extractSqlite(buf);

        // Write as .bak
        const bakFile = encFile.replace(/\.enc$/, '.bak');
        const bakPath = path.join(this.backupDir, bakFile);
        fs.writeFileSync(bakPath, sqliteData);

        // Update checksum
        const checksum = crypto.createHash('sha256').update(sqliteData).digest('hex');
        fs.writeFileSync(bakPath + '.sha256', `${checksum}  ${bakFile}\n`);

        // Remove old .enc and its checksum
        fs.unlinkSync(encPath);
        const oldCs = encPath + '.sha256';
        if (fs.existsSync(oldCs)) fs.unlinkSync(oldCs);

        converted++;
        console.log(`[BackupRepo] Converted: ${encFile} → ${bakFile}`);
      } catch (err) {
        // Rename to .unrecoverable so it no longer appears in the backup list
        const lostPath = encPath + '.unrecoverable';
        try { fs.renameSync(encPath, lostPath); } catch { /* best effort */ }
        console.warn(`[BackupRepo] Cannot convert ${encFile} — renamed to .unrecoverable`);
      }
    }

    console.log(`[BackupRepo] Migration complete: ${converted}/${encFiles.length} converted`);

    // Without the key, a backup that failed for another reason, such as a
    // full disk, could never be read again.
    if (converted === encFiles.length) {
      const keyPath = path.join(this.dataPath, '.backup-key');
      if (fs.existsSync(keyPath)) {
        fs.unlinkSync(keyPath);
        console.log('[BackupRepo] Deleted .backup-key — no longer needed');
      }
    }
  }

  /**
   * Detect backup format and return raw SQLite bytes.
   *
   * Supported formats:
   *  1. Raw SQLite (starts with "SQLite format 3") — .bak or .sqlite
   *  2. Portable encrypted (starts with "PSBK") — .enc with embedded key
   *  3. Legacy encrypted (anything else) — .enc, needs local .backup-key
   */
  private _extractSqlite(buf: Buffer): Buffer {
    const header = buf.slice(0, 16).toString('ascii');

    // ── Format 1: Raw SQLite ──────────────────────────────────────────────
    if (header.startsWith(SQLITE_MAGIC)) {
      console.log('[BackupRepo] Detected raw SQLite backup');
      return buf;
    }

    // ── Format 2: Portable encrypted (PSBK header + embedded key) ─────────
    if (buf.length > 37 && buf.slice(0, 4).toString() === PORTABLE_MAGIC) {
      const version = buf.readUInt8(4);
      if (version !== PORTABLE_VERSION) {
        throw new BusinessRuleError(`Unsupported portable backup version: ${version}`);
      }
      const embeddedKey = buf.slice(5, 37);
      const encData     = buf.slice(37);
      console.log('[BackupRepo] Detected portable encrypted backup — using embedded key');

      // Install the key so future legacy restores can also use it
      const keyPath = path.join(this.dataPath, '.backup-key');
      fs.writeFileSync(keyPath, embeddedKey, { mode: 0o600 });

      try {
        return this._decrypt(encData, embeddedKey);
      } catch (err) {
        throw new BusinessRuleError(`Failed to decrypt portable backup: ${(err as Error).message}`);
      }
    }

    // ── Format 3: Legacy encrypted (no header, needs local key) ───────────
    console.log('[BackupRepo] Detected legacy encrypted backup — looking for .backup-key');
    const key = this._getEncryptionKey();
    if (!key) {
      throw new BusinessRuleError(
        'Cannot restore this backup — the encryption key (.backup-key) is missing. ' +
        'This backup was created with an older version and the key was lost during reinstall. ' +
        'If you have the original .backup-key file, place it in the data directory and try again.'
      );
    }

    try {
      return this._decrypt(buf, key);
    } catch (err) {
      throw new BusinessRuleError(
        `Failed to decrypt backup — the encryption key may not match this backup. ${(err as Error).message}`
      );
    }
  }
}
