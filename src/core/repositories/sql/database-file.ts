/**
 * Database files that aren't open in the app: backups, and the database itself
 * before the app opens it.
 */

import * as fs from 'fs';
import * as path from 'path';
import Database from 'better-sqlite3';
import { AppError, BusinessRuleError } from '../../types/errors';

/** SQLite keeps the latest changes in a log beside the database file. */
const COMPANIONS = ['-wal', '-shm'];

export function removeDatabaseFile(file: string): void {
  for (const suffix of [...COMPANIONS, '']) fs.rmSync(file + suffix, { force: true });
}

/**
 * Move a database file with its log. Left behind, the log would be applied to
 * whichever file is next to have the old name, and ruin it.
 */
export function moveDatabaseFile(from: string, to: string): void {
  for (const suffix of [...COMPANIONS, '']) {
    if (fs.existsSync(from + suffix)) fs.renameSync(from + suffix, to + suffix);
  }
}

/** Damaged, as opposed to locked by another program or not accessible. */
function isDamage(err: unknown): boolean {
  return /^SQLITE_(CORRUPT|NOTADB)/.test((err as { code?: string })?.code ?? '');
}

/**
 * Make sure a copy of the database is whole, is one of ours, and is complete
 * without a log beside it. Checks table by table, to keep the app responsive.
 */
export async function verifyCopy(file: string): Promise<void> {
  const damaged = () => new BusinessRuleError('This copy of the database is damaged.');
  const db = new Database(file);
  try {
    db.pragma('journal_mode = DELETE');
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>).map((t) => t.name);
    if (!['users', 'products', 'transactions'].every((name) => tables.includes(name))) {
      throw new BusinessRuleError('This file is not a PharmaSys database.');
    }
    for (const table of tables) {
      const [first] = db.pragma(`quick_check("${table}")`) as Array<{ quick_check: string }>;
      if (first?.quick_check !== 'ok') throw damaged();
      await new Promise((resolve) => { setImmediate(resolve); });
    }
  } catch (err) {
    if (err instanceof AppError || !isDamage(err)) throw err;
    throw damaged();
  } finally {
    db.close();
  }
}

export interface Recovery {
  /** Where the damaged file is now. */
  damaged: string;
  /** The backup that took its place, or null if none could be used and the app starts empty. */
  backup: string | null;
}

/** Backups of this app in a folder, the newest first. */
export function listBackupFiles(folder: string): string[] {
  if (!fs.existsSync(folder)) return [];
  return fs.readdirSync(folder).filter((f) => /^pharmasys-backup-.*\.(bak|enc|sqlite)$/.test(f)).sort().reverse();
}

/**
 * Before the app opens its database: if the file is damaged, move it aside and
 * put the newest undamaged backup in its place. Returns null if all is well,
 * and throws if the file can't be opened for another reason. It may be fine
 * then, and replacing it would lose everything since the last backup.
 */
export async function recoverDatabase(dbFile: string, backupFolder: string): Promise<Recovery | null> {
  if (!fs.existsSync(dbFile)) return null;
  const backups = listBackupFiles(backupFolder).filter((f) => f.endsWith('.bak'));
  if (fs.statSync(dbFile).size > 0) {
    const db = new Database(dbFile);
    try {
      // Nothing is read before the first query, and a full check would take too
      // long at every start. The last row of each table is where a crash hits.
      const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>;
      for (const { name } of tables) db.prepare(`SELECT 1 FROM "${name}" ORDER BY rowid DESC LIMIT 1`).get();
      return null;
    } catch (err) {
      if (!isDamage(err)) throw err;
    } finally {
      db.close();
    }
  } else if (backups.length === 0) {
    return null; // SQLite takes an empty file for a new database
  }

  const damaged = `${dbFile}.corrupted.${Date.now()}`;
  moveDatabaseFile(dbFile, damaged);
  console.error(`[DB] Damaged database file, moved to ${path.basename(damaged)}`);

  const copy = `${dbFile}.restore.tmp`;
  for (const backup of backups) {
    try {
      fs.copyFileSync(path.join(backupFolder, backup), copy);
      await verifyCopy(copy);
      fs.renameSync(copy, dbFile);
      console.log(`[DB] Restored from ${backup}`);
      return { damaged, backup };
    } catch (err) {
      console.warn(`[DB] ${backup} can't be used:`, err instanceof Error ? err.message : err);
      removeDatabaseFile(copy);
    }
  }
  return { damaged, backup: null };
}
