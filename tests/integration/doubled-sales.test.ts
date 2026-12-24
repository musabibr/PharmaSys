/**
 * Earlier versions saved a sale twice when a LAN client got no answer to the
 * first one. The administrator goes through the sales that look like it.
 */
import { createTestContext, type TestContext } from '../helpers/test-db';
import { ADMIN, cartLine, createTill } from '../helpers/till';
import type { Transaction } from '@core/types/models';

let ctx: TestContext;
let till: ReturnType<typeof createTill>;
beforeEach(async () => { ctx = await createTestContext(); till = createTill(ctx); });
afterEach(() => ctx.destroy());

/** Sales at these seconds after ten o'clock. */
async function sales(productId: number, seconds: number[], over: object = {}): Promise<Transaction[]> {
  const made: Transaction[] = [];
  for (const second of seconds) {
    const { sale } = await till.sell([cartLine(productId, { quantity: 2, ...over })]);
    const time = new Date(Date.UTC(2026, 0, 5, 10, 0, second)).toISOString().slice(0, 19).replace('T', ' ');
    await ctx.repos.base.run('UPDATE transactions SET created_at = ? WHERE id = ?', [time, sale.id]);
    made.push(sale);
  }
  return made;
}
const list = () => ctx.services.doubledSale.getAll();
const pairs = async () => (await list()).map((d) => [d.first.id, d.second.id]);
async function cancel(...pairs: Array<[Transaction, Transaction]>) {
  await list();
  return await ctx.services.doubledSale.cancel(pairs.map(([a, b]) => [a.id, b.id]), ADMIN);
}
const isVoided = async (sale: Transaction) => !!(await ctx.services.transaction.getById(sale.id)).is_voided;
const stockOf = async (batchId: number) => (await ctx.services.batch.getById(batchId)).quantity_base;
const difference = async (productId: number) =>
  (await ctx.services.report.getInventoryReconciliation()).find((r) => r.product_id === productId)?.variance ?? 0;

async function box(batches = [50]) {
  const { product, batchIds } = await till.stock({ price: 1000, batches });
  return { product, batchId: batchIds[0], before: await difference(product.id) };
}

it('lists equal sales that follow each other within a minute', async () => {
  const { product } = await box();
  const [first, second] = await sales(product.id, [0, 2]);
  expect(await list()).toEqual([{
    first: { id: first.id, transaction_number: first.transaction_number, created_at: '2026-01-05 10:00:00' },
    second: { id: second.id, transaction_number: second.transaction_number, created_at: '2026-01-05 10:00:02' },
    seconds: 2, likely: true, username: 'admin', total_amount: 2000,
    items: [{ product_name: product.name, quantity: 2, unit: 'Box' }],
  }]);
});

it('leaves out sales that differ, are further apart, or were put right already', async () => {
  const { product } = await box();
  const other = await box();
  await sales(product.id, [0, 61]);
  await sales(product.id, [100, 101], { quantity: 1 }).then(([, second]) => ctx.services.transaction.voidTransaction(second.id, 'twice', ADMIN, false, 'admin'));
  await ctx.services.settings.set('return_window_days', '3650');
  for (const back of await sales(product.id, [200, 201], { quantity: 3 })) {
    await till.giveBack(back.id, (await ctx.services.transaction.getById(back.id)).items![0].batch_id, 3, 'parent');
  }
  await sales(product.id, [300]);
  await sales(other.product.id, [301]); // the same amount, but something else
  expect(await list()).toEqual([]);
});

it('finds the same goods also if they came from other batches', async () => {
  const { product } = await box([3, 50]);
  const [first, second] = await sales(product.id, [0, 1]);
  expect(await pairs()).toEqual([[first.id, second.id]]);
  expect((await list())[0].items).toEqual([{ product_name: product.name, quantity: 2, unit: 'Box' }]);
});

it('cancels the one without a receipt: stock, money and ledger are right again', async () => {
  const { product, batchId, before } = await box();
  const [first, second] = await sales(product.id, [0, 1]);
  expect(await cancel([first, second])).toEqual({ cancelled: 1, left: [] });
  expect(await stockOf(batchId)).toBe(48);
  expect(await ctx.services.transaction.getById(first.id)).toMatchObject({ is_voided: 1, void_reason: `Saved twice, the same as ${second.transaction_number}` });
  expect(await isVoided(second)).toBe(false);
  expect(await difference(product.id)).toBe(before);
  expect(await list()).toEqual([]);
});

it('cancels the other one if goods were returned on the first', async () => {
  const { product, batchId, before } = await box();
  const [first, second] = await sales(product.id, [0, 1]);
  await ctx.services.settings.set('return_window_days', '3650');
  await till.giveBack(first.id, batchId, 1, 'parent');
  await cancel([first, second]);
  expect([await isVoided(first), await isVoided(second)]).toEqual([false, true]);
  expect(await stockOf(batchId)).toBe(49);
  expect(await difference(product.id)).toBe(before);
});

it('puts pairs first that nothing else explains', async () => {
  const [a, b, c, d] = [await box(), await box(), await box(), await box()];
  await sales(a.product.id, [0, 20]); // two customers can want one thing
  const three = [a, b, c].map(({ product }) => cartLine(product.id));
  for (const second of [100, 130]) {
    const { sale } = await till.sell(three);
    await ctx.repos.base.run(`UPDATE transactions SET created_at = datetime('2026-01-05 10:00:00', ? || ' seconds') WHERE id = ?`, [second, sale.id]);
  }
  await sales(d.product.id, [200, 203]);
  expect((await list()).map((pair) => [pair.seconds, pair.likely])).toEqual([[3, true], [30, true], [20, false]]);
});

it.each([[[0, 1], [1, 2]], [[1, 2], [0, 2]]])('handles a sale that was saved three times, beginning with %j', async (one, then) => {
  const { product, batchId } = await box();
  const all = await sales(product.id, [0, 1, 2]);
  expect(await pairs()).toEqual([[all[1].id, all[2].id], [all[0].id, all[1].id]]);
  await cancel([all[one[0]], all[one[1]]]);
  expect(await pairs()).toEqual([[all[then[0]].id, all[then[1]].id]]);
  await cancel([all[then[0]], all[then[1]]]);
  expect(await stockOf(batchId)).toBe(48);
  expect(await list()).toEqual([]);
});

it('cancels many at once', async () => {
  const { product, batchId } = await box();
  const all = await sales(product.id, [0, 1, 2]);
  expect(await cancel([all[1], all[2]], [all[0], all[1]])).toEqual({ cancelled: 2, left: [] });
  expect(await Promise.all(all.map(isVoided))).toEqual([true, true, false]);
  expect(await stockOf(batchId)).toBe(48);
});

it('leaves the stock alone if the product was counted since', async () => {
  const { product, batchId, before } = await box();
  const [first, second] = await sales(product.id, [0, 1]);
  // 48 are on the shelf, 46 in the records
  const count = await ctx.services.cycleCount.create({ name: 'Shelf', product_ids: [product.id] }, ADMIN);
  await ctx.services.cycleCount.recordCount(count.items![0].id, 48, ADMIN);
  expect(await cancel([first, second])).toEqual({ cancelled: 0, left: [expect.stringMatching(/being counted/)] });
  expect(await isVoided(first)).toBe(false);
  await ctx.services.cycleCount.complete(count.id, { adjust: true }, ADMIN);
  expect(await stockOf(batchId)).toBe(48);

  await cancel([first, second]);
  expect(await stockOf(batchId)).toBe(48);
  expect(await difference(product.id)).toBe(before);

  // Without the count, the record is right as well.
  await ctx.services.cycleCount.reopen(count.id, ADMIN);
  expect(await stockOf(batchId)).toBe(48);
  expect(await difference(product.id)).toBe(before);
});

it('does not ask again about two real sales, until that is taken back', async () => {
  const { product } = await box();
  const [first, second] = await sales(product.id, [0, 40]);
  await list();
  await ctx.services.doubledSale.setReal([[first.id, second.id]], true, ADMIN);
  expect(await list()).toEqual([]);
  expect((await cancel([first, second])).left).toEqual([expect.stringMatching(/not on the list/)]);
  await ctx.services.doubledSale.setReal([[first.id, second.id]], false, ADMIN);
  expect(await pairs()).toEqual([[first.id, second.id]]);
});

it('searches old sales only once, and still finds new ones', async () => {
  const { product } = await box();
  const [old] = await sales(product.id, [0, 100]);
  await ctx.repos.base.run(
    `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 80)
     INSERT INTO transactions (transaction_number, transaction_type, user_id, total_amount, payment_method, created_at)
     SELECT 'OLD-' || i, 'sale', 1, 5000 + i, 'cash', '2026-01-05 09:00:00' FROM n`, []
  );
  expect(await list()).toEqual([]);
  expect(Number(await ctx.services.settings.get('doubled_sales_searched'))).toBeGreaterThan(old.id);
  const [first, second] = await sales(product.id, [200, 201]);
  expect(await pairs()).toEqual([[first.id, second.id]]);
  expect(await pairs()).toEqual([[first.id, second.id]]); // still open, so still listed
});

it('finds a pair of which one sale was there at the last search', async () => {
  const { product } = await box();
  const [first] = await sales(product.id, [0]);
  expect(await list()).toEqual([]);
  const [second] = await sales(product.id, [2]);
  expect(await pairs()).toEqual([[first.id, second.id]]);
});

it('takes back a sale of a closed shift, and says so in the audit log', async () => {
  const { product } = await box();
  const shift = await ctx.services.shift.open(ADMIN, 0);
  const [first, second] = await sales(product.id, [0, 1]);
  await ctx.services.shift.close(shift.id, 2000, '', ADMIN);
  await cancel([first, second]);
  const { data } = await ctx.services.audit.getAll({ action: 'VOID_TRANSACTION' });
  expect(JSON.parse(data[0].new_values as string)).toMatchObject({ closedShiftOverride: true, void_reason: expect.stringContaining('Saved twice') });
});
