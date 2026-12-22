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

export async function createTestContext(): Promise<TestContext> {
  // ':memory:' gives each test context an isolated in-memory database.
  const repos = createRepositories(':memory:', '/tmp/test-data');

  // Run full schema + migrations + seed data (demo products/users, no historical transactions)
  const migration = new MigrationRepository(repos.base, '/tmp/test-data');
  await migration.initialise(true, false);

  const bus      = new EventBus();
  const services = new ServiceContainer(repos, bus);

  return {
    repos,
    services,
    bus,
    destroy: () => repos.base.close(),
  };
}
