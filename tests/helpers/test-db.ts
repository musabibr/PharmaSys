/**
 * Test database helper — boots an in-memory SQLite database with the full
 * schema and seed data for integration tests.
 *
 * Under Jest, `better-sqlite3` resolves to tests/helpers/better-sqlite3-node.ts
 * (see jest.config.js), so no native build is needed.
 *
 * Usage:
 *   const ctx = await createTestContext();
 *   // use ctx.services.product.getAll(), etc.
 *   ctx.destroy();
 */

import * as path from 'path';
import { MigrationRepository } from '@core/repositories/sql/migration.repository';
import { createRepositories, type Repositories } from '@core/repositories/sql/index';
import { ServiceContainer }    from '@core/services/index';
import { EventBus }            from '@core/events/event-bus';

export interface TestContext {
  repos: Repositories;
  services: ServiceContainer;
  bus: EventBus;
  destroy: () => void;
}

/** An isolated in-memory database, or one in `file` for tests that need it on disk. */
export async function createTestContext(file = ':memory:'): Promise<TestContext> {
  const dataPath = file === ':memory:' ? '/tmp/test-data' : path.dirname(file);
  const repos = createRepositories(file, dataPath);

  // Run full schema + migrations + seed data (demo products/users, no historical transactions)
  const migration = new MigrationRepository(repos.base, '/tmp/test-data');
  await migration.initialise(true, false);

  const bus      = new EventBus();
  const services = new ServiceContainer(repos, bus, dataPath);

  return {
    repos,
    services,
    bus,
    destroy: () => repos.base.close(),
  };
}
