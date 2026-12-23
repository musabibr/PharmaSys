/** Actions that write several rows: if one write fails, none of them stays. */
import { createTestContext, type TestContext } from '../helpers/test-db';
import { ADMIN, cartLine, createTill } from '../helpers/till';
import { toLocalISODate } from '@core/common/dates';
import { toIpcError } from '@transport/middleware/error-handler';

let ctx: TestContext;
let till: ReturnType<typeof createTill>;

beforeAll(async () => {
  ctx = await createTestContext();
  till = createTill(ctx);
});
afterAll(() => ctx.destroy());
afterEach(() => jest.restoreAllMocks());

const FAILURE = new Error('disk full');

it('a batch quantity edit and the adjustment that explains it', async () => {
  const { batchIds: [id] } = await till.stock({ price: 100, batches: [10] });
  const { version } = await ctx.services.batch.getById(id);
  jest.spyOn(ctx.repos.batch, 'insertAdjustment').mockRejectedValue(FAILURE);
  await expect(ctx.services.batch.update(id, { quantity_base: 4, reason: 'Recount', version } as any, ADMIN)).rejects.toThrow('disk full');
  expect((await ctx.services.batch.getById(id)).quantity_base).toBe(10);
});

it('a new batch and the price it passes on', async () => {
  const { product, batchIds } = await till.stock({ price: 100, batches: [10] });
  jest.spyOn(ctx.repos.batch, 'propagateSellingPrices').mockRejectedValue(FAILURE);
  await expect(ctx.services.batch.create({
    product_id: product.id, quantity_base: 5, cost_per_parent: 60, selling_price_parent: 120, expiry_date: '06/31',
  } as any, ADMIN)).rejects.toThrow('disk full');
  expect((await ctx.services.batch.getByProduct(product.id)).map((b) => b.id)).toEqual(batchIds);
});

describe('a supplier payment and the invoice it belongs to', () => {
  async function invoice() {
    const { product } = await till.stock({ price: 1500, batches: [] });
    const today = toLocalISODate(new Date());
    const { id } = await ctx.services.purchase.createPurchase({
      purchase_date: today, total_amount: 1000,
      items: [{ product_id: product.id, quantity: 1, cost_per_parent: 1000, selling_price_parent: 1500, expiry_date: '06/31' }],
      payment_plan: { type: 'installments', installments: [{ due_date: today, amount: 600 }, { due_date: today, amount: 400 }] },
    } as any, ADMIN);
    return { id, payments: () => ctx.services.purchase.getPayments(id) };
  }
  const failTotals = () => jest.spyOn(ctx.repos.purchase, 'updateTotals').mockRejectedValue(FAILURE);

  it('when it is changed', async () => {
    const { payments } = await invoice();
    const before = await payments();
    failTotals();
    await expect(ctx.services.purchase.updatePayment(before[0].id, { amount: 1 }, ADMIN)).rejects.toThrow('disk full');
    expect(await payments()).toEqual(before);
  });

  it('when it is deleted', async () => {
    const { payments } = await invoice();
    const before = await payments();
    failTotals();
    await expect(ctx.services.purchase.deletePayment(before[0].id, ADMIN)).rejects.toThrow('disk full');
    expect(await payments()).toEqual(before);
  });

  it('when it is marked unpaid again', async () => {
    const { payments } = await invoice();
    await ctx.services.purchase.markPaymentPaid((await payments())[0].id, 'cash', ADMIN);
    const before = await payments();
    failTotals();
    await expect(ctx.services.purchase.unmarkPaymentPaid(before[0].id, ADMIN)).rejects.toThrow('disk full');
    expect(await payments()).toEqual(before);
  });
});

it('a price set for all batches at once ends an earlier price set by hand', async () => {
  const { product, batchIds: [id] } = await till.stock({ price: 100, batches: [10] });
  const { version } = await ctx.services.batch.getById(id);
  await ctx.services.batch.update(id, { selling_price_parent: 90, selling_price_parent_override: 90, version } as any, ADMIN);
  const price = async () => { const b = await ctx.services.batch.getById(id); return b.selling_price_parent_override || b.selling_price_parent; };

  // Set by hand: a new delivery leaves it alone.
  await ctx.services.batch.create({ product_id: product.id, quantity_base: 5, cost_per_parent: 60, selling_price_parent: 120, expiry_date: '06/31' } as any, ADMIN);
  expect(await price()).toBe(90);
  // Priced together with the others: it follows the next delivery again.
  await ctx.services.batch.updateSellingPricesByProduct(product.id, 130, null, ADMIN);
  expect(await price()).toBe(130);
  await ctx.services.batch.create({ product_id: product.id, quantity_base: 5, cost_per_parent: 60, selling_price_parent: 140, expiry_date: '07/31' } as any, ADMIN);
  expect(await price()).toBe(140);
});

describe('when the disk is really full', () => {
  const FULL = 'The disk is full, so nothing was saved. Free some space and try again.';
  const saved = () => ctx.repos.base.db.prepare(`SELECT
    (SELECT COUNT(*) FROM transactions) AS sales, (SELECT COUNT(*) FROM transaction_items) AS lines,
    (SELECT COUNT(*) FROM products) AS products, (SELECT SUM(quantity_base) FROM batches) AS stock,
    (SELECT COUNT(*) FROM audit_logs) AS audit`).get();

  beforeEach(() => { ctx.repos.base.db.exec('VACUUM; PRAGMA max_page_count = 1'); }); // which means: no larger than now
  afterEach(() => { ctx.repos.base.db.exec('PRAGMA max_page_count = 1000000'); });

  it('a sale', async () => {
    const { product } = await till.stock({ price: 100, batches: [1000] });
    let before, failed;
    for (let i = 0; i < 500 && !failed; i++) {
      before = saved();
      await till.sell([cartLine(product.id)]).catch((err) => { failed = err; });
    }
    expect(toIpcError(failed).error).toBe(FULL);
    expect(saved()).toEqual(before);
  });

  it('an import that carries on after a row that failed', async () => {
    const before = saved();
    const rows = Array.from({ length: 300 }, (_, i) => ({ name: `Import ${i} ${'x'.repeat(i % 7 ? 10 : 3000)}` }));
    const error = await ctx.services.product.bulkCreate(rows as any, ADMIN).then(() => null, (err) => err);
    expect(toIpcError(error).error).toBe(FULL);
    expect(saved()).toEqual(before);
  });
});
