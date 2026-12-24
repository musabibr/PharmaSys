/**
 * Stock counts written by earlier versions: one that is still open goes on, and
 * finished ones keep the stock as it was counted.
 */
import { createTestContext, type TestContext } from '../helpers/test-db';
import { ADMIN, cartLine, createTill } from '../helpers/till';
import { MigrationRepository } from '@core/repositories/sql/migration.repository';
import { toLocalISODate } from '@core/common/dates';

let ctx: TestContext;
let till: ReturnType<typeof createTill>;

beforeEach(async () => {
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  ctx = await createTestContext();
  till = createTill(ctx);
});
afterEach(() => { ctx.destroy(); jest.restoreAllMocks(); });

const sql = (text: string) => ctx.repos.base.db.exec(text);
const start = () => new MigrationRepository(ctx.repos.base, '/tmp').prepareSchema();
const stockOf = async (id: number) => (await ctx.services.batch.getByProduct(id)).reduce((sum, b) => sum + b.quantity_base, 0);
const ago = (hours: number, seconds = 0) => `datetime('now', 'localtime', '-${hours} hours', '-${seconds} seconds')`;
/** Everything that exists by now is this old. */
const age = (hours: number) => {
  for (const table of ['batches', 'transactions', 'inventory_adjustments']) {
    sql(`UPDATE ${table} SET created_at = ${ago(hours)} WHERE created_at > ${ago(hours)}`);
  }
};

/** The tables as an earlier version left them. */
function asBefore() {
  sql(`DROP INDEX idx_cycle_count_items_product; DROP INDEX idx_adjustments_count;`);
  for (const column of ['system_quantity', 'counted_by', 'counted_at', 'entered_at', 'unit_cost', 'moved_between', 'confirmed_variance',
    'last_transaction_id', 'last_batch_id', 'last_adjustment_id']) sql(`ALTER TABLE cycle_count_items DROP COLUMN ${column}`);
  sql(`ALTER TABLE cycle_counts DROP COLUMN adjusted; ALTER TABLE inventory_adjustments DROP COLUMN cycle_count_id;
    ALTER TABLE inventory_adjustments DROP COLUMN corrects_batch_id;`);
}

async function history() {
  const { product: a } = await till.stock({ price: 100, batches: [] });
  const { id: invoice } = await ctx.services.purchase.createPurchase({
    purchase_date: toLocalISODate(new Date()), total_amount: 6000, payment_plan: { type: 'full', payment_method: 'cash' },
    items: [{ product_id: a.id, quantity: 100, cost_per_parent: 60, selling_price_parent: 100, expiry_date: '06/31' }],
  } as any, ADMIN);
  const [b, c, d] = [await till.stock({ price: 100, batches: [20] }), await till.stock({ price: 100, batches: [30] }), await till.stock({ price: 100, batches: [6, 4] })];
  age(72);
  // Finished yesterday: 90 were counted, so 10 went out of stock.
  const [batch] = await ctx.services.batch.getByProduct(a.id);
  await ctx.services.batch.reportDamage(batch.id, 10, 'Stock count (March)', 'correction', ADMIN);
  age(24);
  await till.sell([cartLine(a.id, { unit_price: 100, quantity: 2 })]);
  age(8);
  // Counted six hours ago in the open one: 87 where there should be 88. Five are sold since.
  await till.sell([cartLine(a.id, { unit_price: 100, quantity: 5 })]);
  age(3);
  asBefore();
  sql(`
    INSERT INTO cycle_counts (id, name, status, created_by, started_at, completed_at) VALUES
      (1, 'March', 'completed', 1, ${ago(26)}, ${ago(24, 30)}), (2, 'Only a look', 'completed', 1, ${ago(26)}, ${ago(25)}),
      (3, 'April', 'in_progress', 1, ${ago(9)}, NULL);
    INSERT INTO cycle_count_items (id, cycle_count_id, product_id, batch_id, expected_quantity, counted_quantity, variance, status) VALUES
      (11, 1, ${a.id}, NULL, 100, 90, -10, 'counted'), (21, 2, ${b.product.id}, NULL, 20, 19, -1, 'counted'),
      (31, 3, ${a.id}, NULL, 90, 87, -3, 'counted'), (32, 3, ${b.product.id}, NULL, 20, 18, -2, 'counted'),
      (33, 3, ${c.product.id}, NULL, 30, NULL, NULL, 'pending'),
      (34, 3, ${d.product.id}, ${d.batchIds[0]}, 6, 5, -1, 'counted'), (35, 3, ${d.product.id}, ${d.batchIds[1]}, 4, NULL, NULL, 'pending');
    INSERT INTO audit_logs (user_id, action, table_name, record_id, created_at) VALUES (1, 'RECORD_CYCLE_COUNT_ITEM', 'cycle_count_items', 31, ${ago(6)});
  `);
  return { a: a.id, b: b.product.id, c: c.product.id, d: d.product.id, invoice };
}

it('an open one goes on with what can be compared', async () => {
  const { a, b, c, d } = await history();
  await start();
  await start(); // the second start leaves it alone
  const { items } = await ctx.services.cycleCount.getById(3);
  expect(items!.map((i) => [i.product_id, i.batch_id, i.counted_quantity, i.system_quantity, i.variance, i.expected_quantity])).toEqual([
    [a, null, 87, 88, -1, 90], [b, null, null, null, null, 20], [c, null, null, null, null, 30], [d, null, null, null, null, 10],
  ]);
  await ctx.services.cycleCount.complete(3, { adjust: true, uncounted: 'keep' }, ADMIN);
  expect(await stockOf(a)).toBe(82); // 87 less the five sold since
});

it('a finished one still stands for the stock', async () => {
  const { a, invoice } = await history();
  await start();
  const counts = await ctx.services.cycleCount.getAll();
  expect(counts.map((x) => [x.name, x.adjusted, x.differences])).toEqual(expect.arrayContaining([['March', 1, 1], ['Only a look', 0, 1]]));
  expect((await ctx.services.cycleCount.getById(1)).items).toMatchObject([{ counted_quantity: 90, variance: -10, left_out: 0 }]);
  const { data } = await ctx.services.batch.getAdjustments({ product_id: a });
  expect(data[0]).toMatchObject({ reason: 'Stock count (March)', cycle_count_id: 1 });
  const [line] = await ctx.services.purchase.getItems(invoice);
  expect(await ctx.services.purchase.updatePurchaseItem(line.id, { quantity_received: 90 }, ADMIN)).toMatchObject({ stock_kept: [line.product_name] });
  expect(await stockOf(a)).toBe(83);
});

it('the shop opens even if they cannot be read; the open one starts over', async () => {
  await history();
  sql(`CREATE TRIGGER broken BEFORE UPDATE ON cycle_count_items WHEN NEW.status = 'verified' BEGIN SELECT RAISE(ABORT, 'broken'); END`);
  const complaints = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  await start();
  expect(complaints).toHaveBeenCalledTimes(1);
  const { items } = await ctx.services.cycleCount.getById(3);
  expect(items!.every((i) => i.status === 'pending' && i.counted_quantity === null)).toBe(true);
});
