/** What ends up in the audit log: one entry for each thing that happened, with its details. */
import { createTestContext, type TestContext } from '../helpers/test-db';
import { ADMIN, cartLine, createTill } from '../helpers/till';

let ctx: TestContext;
beforeEach(async () => { ctx = await createTestContext(); });
afterEach(() => ctx.destroy());

/** The entries since the last call, without their time. */
let seen = 0;
beforeEach(() => { seen = 0; });
function entries(): Array<{ action: string; user: number | null; record: number; values: Record<string, unknown> }> {
  const rows = ctx.repos.base.db.prepare('SELECT * FROM audit_logs WHERE id > ? ORDER BY id').all(seen) as any[];
  seen = rows[rows.length - 1]?.id ?? seen;
  return rows.map((r) => ({ action: r.action, user: r.user_id, record: r.record_id, values: JSON.parse(r.new_values ?? 'null') }));
}

it('has one entry for a sale and one for a refund', async () => {
  const till = createTill(ctx);
  const { product, batchIds } = await till.stock({ price: 1000, cf: 10, batches: [50] });
  entries();
  const { sale } = await till.sell([cartLine(product.id, { unit_price: 1000 })]);
  expect(entries()).toEqual([{ action: 'CREATE_SALE', user: ADMIN, record: sale.id, values: {
    transaction_number: sale.transaction_number, total_amount: 1000, payment_method: 'cash', item_count: 1, shift_id: sale.shift_id,
  } }]);
  const refund = await till.giveBack(sale.id, batchIds[0], 10);
  expect(entries().map((e) => [e.action, e.record])).toEqual([['CREATE_RETURN', refund.id]]);
});

it('has one entry for opening and for closing a shift', async () => {
  const shift = await ctx.services.shift.open(ADMIN, 5000);
  await ctx.services.shift.close(shift.id, 4900, 'counted twice', ADMIN);
  expect(entries()).toEqual([
    { action: 'OPEN_SHIFT', user: ADMIN, record: shift.id, values: { opening_amount: 5000 } },
    { action: 'CLOSE_SHIFT', user: ADMIN, record: shift.id, values: { expected_cash: 5000, actual_cash: 4900, variance: -100, variance_type: 'shortage' } },
  ]);
});

it('says when nobody closed a shift', async () => {
  const shift = await ctx.services.shift.open(ADMIN, 5000);
  ctx.repos.base.db.prepare("UPDATE shifts SET opened_at = datetime('now', 'localtime', '-3 days') WHERE id = ?").run(shift.id);
  entries();
  expect(await ctx.services.shift.autoCloseStale(24)).toBe(1);
  expect(entries()).toEqual([{ action: 'AUTO_CLOSE_SHIFT', user: null, record: shift.id, values: { expected_cash: 5000, original_user_id: ADMIN } }]);
});

it('says whose password was reset and whose account was unlocked', async () => {
  const { id } = await ctx.services.user.create({ username: 'sara', password: 'secret-1', full_name: 'Sara', role: 'cashier' }, ADMIN);
  entries();
  await ctx.services.user.resetPassword(id, 'secret-2', ADMIN);
  await ctx.services.user.unlock(id, ADMIN);
  await ctx.services.auth.adminResetPassword(id, 'secret-3', ADMIN);
  await ctx.services.auth.unlockAccount(id, ADMIN);
  const values = { username: 'sara' };
  expect(entries()).toEqual(['RESET_PASSWORD', 'UNLOCK_ACCOUNT', 'PASSWORD_RESET', 'ACCOUNT_UNLOCKED'].map((action) => ({ action, user: ADMIN, record: id, values })));
});

it('shows a change to many products in the history of each', async () => {
  const till = createTill(ctx);
  const [a, b, c] = [await till.stock({ price: 1000 }), await till.stock({ price: 2000 }), await till.stock({ price: 3000 })].map((s) => s.product.id);
  await ctx.services.batch.applyManualPriceUpdate([{ product_id: a, selling_price_parent: 1100 }, { product_id: b, selling_price_parent: 2200 }], ADMIN);
  await ctx.services.batch.applyBulkPriceUpdate({ mode: 'increase_current', percent: 10, rounding: 1, exclude_product_ids: [a] }, ADMIN);
  const bulk = async (id: number) => (await ctx.services.audit.getProductHistory(id)).map((e) => e.action).filter((action) => action.startsWith('BULK_M'));
  expect(await bulk(a)).toEqual(['BULK_MANUAL_PRICE_UPDATE']);
  expect(await bulk(b)).toEqual(['BULK_MARGIN_PRICE_UPDATE', 'BULK_MANUAL_PRICE_UPDATE']);
  expect(await bulk(c)).toEqual(['BULK_MARGIN_PRICE_UPDATE']);
});

it('says what was counted, and has one entry for starting and one for ending a count', async () => {
  const till = createTill(ctx);
  const { product } = await till.stock({ price: 1000, batches: [5] });
  const { product: other } = await till.stock({ price: 1000, batches: [5] });
  entries();
  const { cycleCount } = ctx.services;
  const count = await cycleCount.create({ name: 'Shelf 1', product_ids: [product.id] }, ADMIN);
  expect(entries()).toEqual([{ action: 'CREATE_CYCLE_COUNT', user: ADMIN, record: count.id, values: { name: 'Shelf 1', notes: null, status: 'in_progress', item_count: 1 } }]);
  await cycleCount.recordCount(count.items![0].id, 4, ADMIN);
  expect(entries()).toEqual([{ action: 'RECORD_CYCLE_COUNT_ITEM', user: ADMIN, record: count.items![0].id, values: { product_id: product.id, counted_quantity: 4, system_quantity: 5, variance: -1 } }]);
  await cycleCount.addProducts(count.id, [other.id], ADMIN);
  await cycleCount.addProducts(count.id, [other.id], ADMIN); // it is there already, so nothing happens
  expect(entries()).toEqual([{ action: 'ADD_CYCLE_COUNT_PRODUCTS', user: ADMIN, record: count.id, values: { product_ids: [other.id] } }]);
  await cycleCount.complete(count.id, { adjust: true, uncounted: 'keep' }, ADMIN);
  expect(entries()).toEqual([{ action: 'COMPLETE_CYCLE_COUNT', user: ADMIN, record: count.id, values: { status: 'completed', adjusted: true, item_count: 1, differences: 1 } }]);
});

it('has an entry for logging in and out', async () => {
  const { user } = await ctx.services.auth.login('admin', 'admin123');
  ctx.services.auth.logout(user);
  expect(entries().map((e) => [e.action, e.user, e.values])).toEqual([['LOGIN', user.id, { username: 'admin' }], ['LOGOUT', user.id, { username: 'admin' }]]);
});
