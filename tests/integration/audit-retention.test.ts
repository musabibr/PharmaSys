/**
 * The audit log is the only record of what was changed or deleted, so starting
 * the app may clear out old logins but not that.
 */
import { createTestContext, type TestContext } from '../helpers/test-db';
import { MigrationRepository } from '@core/repositories/sql/migration.repository';

let ctx: TestContext;
beforeAll(async () => { ctx = await createTestContext(); });
afterAll(() => ctx.destroy());

it('starting the app keeps the history of records and clears old logins', async () => {
  const add = (action: string, table: string | null, age: string) => ctx.repos.base.db
    .prepare(`INSERT INTO audit_logs (user_id, action, table_name, created_at) VALUES (1, ?, ?, datetime('now', 'localtime', ?))`)
    .run(action, table, age);
  const kept: Array<[string, string]> = [
    ['DELETE_BATCH', 'batches'], ['UPDATE_PRODUCT', 'products'], ['VOID_TRANSACTION', 'transactions'],
    ['DELETE_EXPENSE', 'expenses'], ['DELETE_PURCHASE', 'purchases'], ['DELETE_PAYMENT', 'purchase_payments'],
    ['UPDATE_USER', 'users'], ['PASSWORD_RESET', 'users'], ['SHIFT_CLOSED', 'shifts'],
  ];
  for (const [action, table] of kept) add(action, table, '-3 years');
  add('LOGIN', 'users', '-3 years');
  add('HOLD_SALE', 'held_sales', '-3 years');
  add('LOGIN', 'users', '-11 months');

  await new MigrationRepository(ctx.repos.base, '/tmp/test-data').initialise(false);

  const left = (ctx.repos.base.db.prepare(
    `SELECT action, table_name AS tbl FROM audit_logs WHERE created_at < datetime('now', 'localtime', '-300 days') ORDER BY id`,
  ).all() as Array<{ action: string; tbl: string }>).map((r) => [r.action, r.tbl]);
  expect(left).toEqual([...kept, ['LOGIN', 'users']]);
});
