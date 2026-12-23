/**
 * better-sqlite3 for Jest, backed by Node's built-in SQLite (`node:sqlite`).
 *
 * The native better-sqlite3 binding in node_modules is built for Electron's
 * ABI (postinstall runs `electron-builder install-app-deps`), so plain Node —
 * and therefore Jest — cannot load it. That used to keep every suite that needs
 * a real database out of the default test run (issues.md #40). jest.config.js
 * maps `better-sqlite3` to this file instead: same SQL engine, no native build,
 * and the Electron binding is never touched.
 *
 * Only the parts of the better-sqlite3 API this codebase uses are here. The two
 * drivers agree where it matters for the SQL:
 *  - JS numbers are bound as doubles (so `col / ?` is REAL division in both);
 *  - double-quoted string literals are off (SQLITE_DQS=0 in both);
 *  - constraint violations carry SQLite's own message text.
 *
 * Needs Node 22.13 or newer.
 */

import type { DatabaseSync as NodeDatabase, StatementSync, SQLInputValue } from 'node:sqlite';

type NodeSqlite = typeof import('node:sqlite');

function loadNodeSqlite(): NodeSqlite {
  // Jest's own resolver does not know builtins that exist only under the
  // `node:` prefix, so ask Node for the module directly.
  const mod = process.getBuiltinModule?.('node:sqlite') as NodeSqlite | undefined;
  if (!mod) {
    throw new Error('The database tests need Node 22.13 or newer (built-in node:sqlite).');
  }
  return mod;
}

/** Error names as better-sqlite3 reports them, for the primary codes the app looks at. */
const CODES: Record<number, string> = { 5: 'SQLITE_BUSY', 11: 'SQLITE_CORRUPT', 13: 'SQLITE_FULL', 14: 'SQLITE_CANTOPEN', 26: 'SQLITE_NOTADB' };

function named<T>(run: () => T): T {
  try {
    return run();
  } catch (err) {
    const { errcode } = err as { errcode?: number };
    const code = errcode === undefined ? undefined : CODES[errcode & 0xff];
    throw code ? Object.assign(err as Error, { code }) : err;
  }
}

export interface RunInfo { changes: number; lastInsertRowid: number | bigint }

class Statement {
  constructor(private readonly stmt: StatementSync) {}

  get(...params: unknown[]): unknown {
    return named(() => this.stmt.get(...(params as SQLInputValue[])));
  }

  all(...params: unknown[]): unknown[] {
    return named(() => this.stmt.all(...(params as SQLInputValue[])));
  }

  run(...params: unknown[]): RunInfo {
    const info = named(() => this.stmt.run(...(params as SQLInputValue[])));
    return { changes: Number(info.changes), lastInsertRowid: info.lastInsertRowid };
  }
}

export default class Database {
  private readonly db: NodeDatabase;
  readonly name: string;
  open = true;

  constructor(path: string, options: { readonly?: boolean } = {}) {
    const { DatabaseSync } = loadNodeSqlite();
    this.name = path;
    this.db = new DatabaseSync(path, { readOnly: options.readonly === true });
  }

  prepare(sql: string): Statement {
    return new Statement(named(() => this.db.prepare(sql)));
  }

  exec(sql: string): this {
    named(() => this.db.exec(sql));
    return this;
  }

  pragma(source: string, options: { simple?: boolean } = {}): unknown {
    const rows = named(() => this.db.prepare(`PRAGMA ${source}`).all()) as Array<Record<string, unknown>>;
    // better-sqlite3 is compiled with SQLITE_DEFAULT_WAL_SYNCHRONOUS=1 (NORMAL).
    if (/^journal_mode\s*=\s*wal$/i.test(source)) this.db.exec('PRAGMA synchronous = NORMAL');
    if (!options.simple) return rows;
    return rows.length > 0 ? Object.values(rows[0])[0] : undefined;
  }

  /** Online backup, as in better-sqlite3 (`db.backup(destination)`). */
  async backup(destination: string): Promise<{ totalPages: number; remainingPages: number }> {
    const pages = await loadNodeSqlite().backup(this.db, destination);
    return { totalPages: pages, remainingPages: 0 };
  }

  get inTransaction(): boolean {
    return this.db.isTransaction;
  }

  close(): this {
    if (this.open) {
      this.db.close();
      this.open = false;
    }
    return this;
  }
}
