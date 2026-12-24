/**
 * Standalone server entry point (no Electron).
 * Runs PharmaSys as a pure Node.js Express server.
 *
 * Usage:
 *   npx tsx src/platform/server/index.ts
 *   PORT=3001 DB_PATH=/data npx tsx src/platform/server/index.ts   (DB_PATH is a folder)
 */

import * as path   from 'path';
import * as fs     from 'fs';

import { createRepositories, type Repositories } from '../../core/repositories/sql/index';
import { MigrationRepository } from '../../core/repositories/sql/migration.repository';
import { recoverDatabase }     from '../../core/repositories/sql/database-file';
import { ServiceContainer }    from '../../core/services/index';
import { EventBus }            from '../../core/events/event-bus';
import { startRestServer }     from '../../transport/rest/index';
import { startDiscoveryResponder } from '../../transport/discovery';
import { identityOf }          from '../../transport/identity';

const PORT    = Number(process.env.PORT ?? 3001);
const HOST    = process.env.HOST ?? '0.0.0.0';
const DB_DIR  = process.env.DB_PATH ?? path.join(process.cwd(), 'data');

// ─── Database ────────────────────────────────────────────────────────────────

async function openDatabase(): Promise<Repositories> {
  // The repositories in core/repositories/pg are a start only: purchases,
  // suppliers and five more are missing, so not even a sale can be recorded.
  if ((process.env.DB_TYPE ?? 'sqlite') !== 'sqlite') {
    throw new Error(`DB_TYPE=${process.env.DB_TYPE} is not supported: PharmaSys keeps its data in SQLite. Remove DB_TYPE and start again.`);
  }

  const DB_FILE = path.join(DB_DIR, 'pharmasys.db');
  fs.mkdirSync(DB_DIR, { recursive: true });

  const recovery = await recoverDatabase(DB_FILE, path.join(DB_DIR, 'backups'));
  if (recovery) {
    console.error(`[Server] The database was damaged (kept as ${recovery.damaged}). `
      + (recovery.backup ? `Running on the backup ${recovery.backup}; later entries are missing.` : 'There was no usable backup, starting empty.'));
  }

  // Opens the database file and creates it if missing.
  const repos = createRepositories(DB_FILE, DB_DIR);

  const migration = new MigrationRepository(repos.base, DB_DIR);
  const seedDemo = process.env.SEED_DEMO === 'true';
  await migration.initialise(seedDemo);

  return repos;
}

// ─── Main ────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const repos = await openDatabase();

  const bus = new EventBus();
  const svc = new ServiceContainer(repos, bus, DB_DIR);

  // Auto-generate any missed recurring expenses (daily + monthly)
  try {
    const count = await svc.recurringExpense.generateForMissedDays(1);
    if (count > 0) console.log(`[Server] Auto-generated ${count} recurring expense(s)`);
  } catch (err) {
    console.warn('[Server] Failed to auto-generate recurring expenses:', (err as Error).message);
  }

  await startRestServer(svc, PORT, HOST, DB_DIR);
  if (HOST !== '127.0.0.1') startDiscoveryResponder(PORT, identityOf(DB_DIR));

  // Graceful shutdown
  const handleShutdown = (): void => {
    console.log('[Server] Shutting down…');
    repos.base.close();
    process.exit(0);
  };
  process.on('SIGINT',  handleShutdown);
  process.on('SIGTERM', handleShutdown);
}

main().catch((err) => {
  console.error('[Server] Fatal startup error:', err);
  process.exit(1);
});
