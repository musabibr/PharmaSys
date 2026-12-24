/**
 * BaseRepository — wraps better-sqlite3 Database with typed query helpers.
 * All domain repositories share one instance, so they use the same connection
 * and take part in the same transactions.
 *
 * better-sqlite3 is synchronous; the methods are async to keep one interface
 * for every backend. That is why transactions need care: between two awaits of
 * one caller, another caller's code can run on the same connection.
 */

import Database from 'better-sqlite3';
import { AsyncLocalStorage } from 'async_hooks';
import * as fs from 'fs';
import type { IBaseRepository, RunResult } from '../../types/repositories';
import { moveDatabaseFile, removeDatabaseFile } from './database-file';

// Re-export for consumers that need the type
export type BetterDatabase = Database.Database;

/** Compiled statements to keep; a list with many filters has one for every combination. */
const MAX_STATEMENTS = 200;

export class BaseRepository implements IBaseRepository {
  public db: BetterDatabase;

  /** Resolves when the last transaction in the queue is over. Never rejects. */
  private _queue: Promise<void> = Promise.resolve();

  /** The transaction that is open right now, if any. */
  private _open: object | null = null;

  /** The error that made SQLite end the open transaction by itself, if one did. */
  private _ended: unknown = null;

  /**
   * The transaction the running code was started in. It tells "I am part of
   * the open transaction" from "a transaction is open, but it isn't mine", and
   * it outlives the transaction in timers and work nobody waited for.
   */
  private readonly _startedIn = new AsyncLocalStorage<object>();

  private _atCommit: Array<() => void | Promise<void>> = [];

  /** SQL → compiled statement, least recently used first. Compiling often takes longer than running. */
  private readonly _statements = new Map<string, Database.Statement>();

  constructor(private readonly dbPath: string) {
    this.db = this._connect();
  }

  private _connect(): BetterDatabase {
    this._statements.clear(); // they belong to the connection
    const db = new Database(this.dbPath);
    db.pragma('journal_mode = WAL');
    // The driver's default in WAL mode is NORMAL, which can lose the last
    // committed sales when the power goes out.
    db.pragma('synchronous = FULL');
    db.pragma('foreign_keys = ON');
    return db;
  }

  private _prepare(sql: string): Database.Statement {
    const statement = this._statements.get(sql) ?? this.db.prepare(sql);
    this._statements.delete(sql); // to the end of the line
    this._statements.set(sql, statement);
    if (this._statements.size > MAX_STATEMENTS) {
      this._statements.delete(this._statements.keys().next().value!);
    }
    return statement;
  }

  async getOne<T>(sql: string, params: unknown[] = []): Promise<T | undefined> {
    return this._prepare(sql).get(...params) as T | undefined;
  }

  async getAll<T>(sql: string, params: unknown[] = []): Promise<T[]> {
    return this._prepare(sql).all(...params) as T[];
  }

  /** Is the code calling this part of the open transaction? */
  private _isInside(): boolean {
    return this._open !== null && this._startedIn.getStore() === this._open;
  }

  /**
   * Every write waits for transactions that aren't its own; it would be rolled
   * back with them otherwise. Writers must check in a loop and write in the
   * same tick, because the next transaction starts as soon as one ends.
   */
  private _mustWait(): boolean {
    return this._open !== null && !this._isInside();
  }

  /**
   * After some errors, a full disk for one, SQLite undoes the whole transaction
   * at once. Code that carries on after such an error would save the rest of
   * its work on its own, so nothing more is written.
   */
  private _write<T>(write: () => T): T {
    if (this._ended) throw this._ended;
    try {
      return write();
    } catch (error) {
      if (this._open && !this.db.inTransaction) this._ended = error;
      throw error;
    }
  }

  async run(sql: string, params: unknown[] = []): Promise<RunResult> {
    while (this._mustWait()) await this._queue;
    const { lastInsertRowid, changes } = this._write(() => this._prepare(sql).run(...params));
    return { lastInsertRowid: Number(lastInsertRowid), changes };
  }

  /** Same as run(). Every write goes to the disk at once. */
  async runImmediate(sql: string, params: unknown[] = []): Promise<RunResult> {
    return await this.run(sql, params);
  }

  /** Run an INSERT and return the new row's ID. */
  async runReturningId(sql: string, params: unknown[] = []): Promise<number> {
    return (await this.run(sql, params)).lastInsertRowid;
  }

  /** Run an UPDATE/DELETE and return the number of affected rows. */
  async runAndGetChanges(sql: string, params: unknown[] = []): Promise<number> {
    return (await this.run(sql, params)).changes;
  }

  /** Execute one or more statements without parameters. For schema and migration use. */
  async exec(sql: string): Promise<void> {
    while (this._mustWait()) await this._queue;
    this._write(() => this.db.exec(sql));
    this._statements.clear(); // the tables may have changed
  }

  /** run() for statements whose result doesn't matter; without parameters there can be several. */
  async rawRun(sql: string, params: unknown[] = []): Promise<void> {
    if (params.length === 0) await this.exec(sql);
    else await this.run(sql, params);
  }

  async rawRunReturningId(sql: string, params: unknown[] = []): Promise<number> {
    return await this.runReturningId(sql, params);
  }

  /**
   * Everything `fn` writes is saved together or not at all. Called inside a
   * transaction, it becomes part of that one: waiting for its turn would wait
   * for the very transaction it is in. If only `fn` fails, and the caller goes
   * on, then only what `fn` wrote is undone.
   */
  async inTransaction<T>(fn: () => Promise<T>): Promise<T> {
    if (this._isInside()) return await this.savepoint(fn);

    const previous = this._queue;
    let done!: () => void;
    this._queue = new Promise((resolve) => { done = resolve; });
    await previous;

    const transaction = {};
    try {
      this.db.exec('BEGIN');
      this._open = transaction;
      const result = await this._startedIn.run(transaction, async () => {
        const value = await fn();
        await this._runAtCommit();
        return value;
      });
      this._write(() => this.db.exec('COMMIT'));
      return result;
    } catch (error) {
      if (this._open) this._rollback();
      throw error;
    } finally {
      this._atCommit = []; // what they describe is saved by now, or never happened
      this._open = null;
      this._ended = null;
      done();
    }
  }

  /**
   * One part of a transaction, undone on its own when it fails: a row of an
   * import, so the others can still be saved. After an error that made SQLite
   * end the transaction there is nothing to go back to, and nothing more is
   * written either.
   */
  async savepoint<T>(fn: () => Promise<T>): Promise<T> {
    if (!this._isInside()) return await this.inTransaction(fn);
    const callbacks = this._atCommit.length;
    this._write(() => this.db.exec('SAVEPOINT part'));
    try {
      const result = await fn();
      this._write(() => this.db.exec('RELEASE part'));
      return result;
    } catch (error) {
      this._atCommit.length = callbacks;
      if (!this._ended) this.db.exec('ROLLBACK TO part; RELEASE part');
      throw error;
    }
  }

  private _rollback(): void {
    if (!this.db.open || !this.db.inTransaction) return;
    try {
      this.db.exec('ROLLBACK');
    } catch (err) {
      // Left open, it would swallow every later write until the next start.
      console.error('[BaseRepository] ROLLBACK failed, reopening the database:', err);
      this._reopen();
    }
  }

  /**
   * Run `cb` when the current transaction commits: as its last step, saved
   * together with it, and never if it fails. Runs at once if no transaction is
   * open. A failing `cb` doesn't undo the transaction.
   */
  atCommit(cb: () => void | Promise<void>): void {
    if (this._isInside()) this._atCommit.push(cb);
    else void cb();
  }

  private async _runAtCommit(): Promise<void> {
    for (const cb of this._atCommit) {
      try {
        await cb();
      } catch (err) {
        console.error('[BaseRepository] atCommit callback failed:', err instanceof Error ? err.message : String(err));
      }
    }
  }

  /**
   * Put another file in place of the database, once no transaction is open.
   * The old one is moved to `keepAs`, or deleted.
   */
  async replaceWith(file: string, keepAs?: string): Promise<void> {
    while (this._open) await this._queue;
    // From here on nothing else can run until the new file is open.
    try {
      this.db.pragma('wal_checkpoint(TRUNCATE)');
    } catch (err) {
      if (!keepAs) throw err;
    }
    this.close();
    const old = keepAs ?? `${this.dbPath}.old`;
    try {
      moveDatabaseFile(this.dbPath, old);
      try {
        fs.renameSync(file, this.dbPath);
      } catch (err) {
        moveDatabaseFile(old, this.dbPath);
        throw err;
      }
      if (!keepAs) removeDatabaseFile(old);
    } finally {
      this.db = this._connect();
    }
  }

  private _reopen(): void {
    this.close();
    this.db = this._connect();
  }

  /** Close the database connection. */
  close(): void {
    try { this.db.close(); } catch { /* already closed */ }
  }
}
