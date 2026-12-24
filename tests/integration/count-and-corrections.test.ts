/**
 * A count finds out what is on the shelf at one moment. Records of an earlier
 * time are corrected all the same: an invoice entered twice is deleted, a wrong
 * quantity set right. Often the count is what brought it up. Such a correction
 * and the count must not both change the stock for the same goods.
 */
import { createTestContext, type TestContext } from '../helpers/test-db';
import { ADMIN, cartLine, createTill } from '../helpers/till';
import { toLocalISODate } from '@core/common/dates';

let ctx: TestContext;
let till: ReturnType<typeof createTill>;
const today = toLocalISODate(new Date());

beforeEach(async () => {
  ctx = await createTestContext();
  till = createTill(ctx);
});
afterEach(() => ctx.destroy());

const PRICE = 100;
const stockOf = async (id: number) => (await ctx.services.batch.getByProduct(id)).reduce((sum, b) => sum + b.quantity_base, 0);
const sell = (id: number, quantity: number) => till.sell([cartLine(id, { unit_price: PRICE, quantity })]);
const newProduct = async (batches: number[] = []) => (await till.stock({ price: PRICE, cf: 1, batches })).product;

async function invoice(productId: number, quantity: number, expiry = '06/31') {
  const { id } = await ctx.services.purchase.createPurchase({
    purchase_date: today, total_amount: quantity * 60, payment_plan: { type: 'full', payment_method: 'cash' },
    items: [{ product_id: productId, quantity, cost_per_parent: 60, selling_price_parent: PRICE, expiry_date: expiry }],
  } as any, ADMIN);
  const [line] = await ctx.services.purchase.getItems(id);
  return { id, line: line.id, batch: line.batch_id! };
}

/** Count a product, and let some time pass. */
async function count(productId: number, quantity: number) {
  const started = await ctx.services.cycleCount.create({ name: 'Count', product_ids: [productId] }, ADMIN);
  await ctx.services.cycleCount.recordCount(started.items![0].id, quantity, ADMIN);
  ctx.repos.base.db.exec(`UPDATE cycle_count_items SET counted_at = datetime(counted_at, '-1 hour');
    UPDATE batches SET created_at = datetime(created_at, '-2 hours')`);
  return {
    row: async () => (await ctx.services.cycleCount.getById(started.id)).items![0],
    finish: () => ctx.services.cycleCount.complete(started.id, { adjust: true }, ADMIN),
  };
}

/** The Stock Ledger explains the stock without a difference. */
async function balanced(productId: number) {
  const { data } = await ctx.services.report.getProductStockLedger({ page: 1, limit: 200 });
  return data.find((r) => r.product_id === productId)!.variance_base === 0;
}

describe('a record is corrected between counting and finishing', () => {
  it('an invoice line had the wrong quantity', async () => {
    const p = await newProduct();
    const { line } = await invoice(p.id, 50);
    const c = await count(p.id, 40);
    await ctx.services.purchase.updatePurchaseItem(line, { quantity_received: 40 }, ADMIN);
    expect(await c.row()).toMatchObject({ counted_quantity: 40, system_quantity: 40, variance: 0 });
    await c.finish();
    expect(await stockOf(p.id)).toBe(40);
  });

  it('an invoice had been entered twice', async () => {
    const p = await newProduct();
    await invoice(p.id, 50);
    const again = await invoice(p.id, 50);
    const c = await count(p.id, 50);
    await ctx.services.purchase.deletePurchase(again.id, ADMIN, true);
    await c.finish();
    expect(await stockOf(p.id)).toBe(50);
  });

  it('someone sets the batch to what was counted', async () => {
    const p = await newProduct([50]);
    const c = await count(p.id, 47);
    const [batch] = await ctx.services.batch.getByProduct(p.id);
    await ctx.services.batch.update(batch.id, { quantity_base: 47, reason: 'Counted', version: batch.version } as any, ADMIN);
    await c.finish();
    expect(await stockOf(p.id)).toBe(47);
  });

  it('an invoice that came after counting is deleted: what was sold of it was other stock', async () => {
    const p = await newProduct([50]);
    const c = await count(p.id, 47); // 3 are missing
    const twice = await invoice(p.id, 20, '01/31'); // sold first, expires first
    await sell(p.id, 8);
    await ctx.services.purchase.deletePurchase(twice.id, ADMIN, true);
    expect(await c.row()).toMatchObject({ system_quantity: 50, variance: -3 });
    await c.finish();
    expect(await stockOf(p.id)).toBe(39);
  });

  it('an invoice from before counting is deleted, and only later goods are left to take what was sold of it', async () => {
    const p = await newProduct([10]);
    const twice = await invoice(p.id, 20, '01/31');
    await sell(p.id, 8); // two are left on the shelf
    const c = await count(p.id, 2);
    await invoice(p.id, 30, '01/61');
    await sell(p.id, 22); // the old batches are empty now
    await ctx.services.purchase.deletePurchase(twice.id, ADMIN, true);
    expect(await c.row()).toMatchObject({ system_quantity: 2, variance: 0 });
    await c.finish();
    expect(await stockOf(p.id)).toBe(10);
  });

  it('someone corrects a batch by hand: that may have been the same goods', async () => {
    const p = await newProduct([50]);
    const c = await count(p.id, 47);
    const { batch: id } = await invoice(p.id, 20);
    const { version } = await ctx.services.batch.getById(id);
    await ctx.services.batch.update(id, { quantity_base: 17, reason: 'x', version } as any, ADMIN);
    expect(await c.row()).toMatchObject({ variance: -3, corrected_since: 3, received_since: 20 }); // so that the screen can ask
  });

  it('a loss is found by two counts that an earlier version had open', async () => {
    const p = await newProduct([50]);
    const other = await newProduct([50]);
    const a = await count(p.id, 48);
    const b = await count(other.id, 48);
    ctx.repos.base.db.exec(`UPDATE cycle_count_items SET product_id = ${p.id}`);
    await a.finish();
    await b.finish();
    expect(await stockOf(p.id)).toBe(48);
  });
});

describe('what happens to the goods after counting stays as it is', () => {
  it.each<[string, (id: number) => Promise<unknown>, number]>([
    ['a sale', (id) => sell(id, 5), 42],
    ['a delivery', (id) => invoice(id, 30), 77],
    ['damage', async (id) => ctx.services.batch.reportDamage((await ctx.services.batch.getByProduct(id))[0].id, 2, 'Broken', 'damage', ADMIN), 45],
    ['a sale that is voided again', async (id) => ctx.services.transaction.voidTransaction((await sell(id, 5)).sale.id, 'Mistake', ADMIN, false, 'admin'), 47],
  ])('%s', async (_what, happens, left) => {
    const p = await newProduct([50]);
    const c = await count(p.id, 47); // 3 are missing
    await happens(p.id);
    expect(await c.row()).toMatchObject({ system_quantity: 50, variance: -3 });
    await c.finish();
    expect(await stockOf(p.id)).toBe(left);
  });

  it('goods of an earlier sale come back, by return or void', async () => {
    const p = await newProduct([60]);
    const returned = await sell(p.id, 5);
    const voided = await sell(p.id, 5);
    const c = await count(p.id, 47); // 3 are missing
    await till.giveBack(returned.sale.id, (await ctx.services.batch.getByProduct(p.id))[0].id, 4);
    await ctx.services.transaction.voidTransaction(voided.sale.id, 'Mistake', ADMIN, false, 'admin');
    expect(await c.row()).toMatchObject({ system_quantity: 50, variance: -3 });
    await c.finish();
    expect(await stockOf(p.id)).toBe(56);
  });
});

describe('a record from before a finished count is corrected', () => {
  it('the quantity of an invoice line: the stock stays as it was counted', async () => {
    const p = await newProduct();
    const { line } = await invoice(p.id, 50);
    await (await count(p.id, 40)).finish();
    await sell(p.id, 5);
    await ctx.services.purchase.updatePurchaseItem(line, { quantity_received: 40 }, ADMIN);
    expect(await stockOf(p.id)).toBe(35);
    expect(await balanced(p.id)).toBe(true);
    // Also when the count had taken everything out of this batch.
    await ctx.services.purchase.updatePurchaseItem(line, { quantity_received: 1 }, ADMIN);
    expect(await stockOf(p.id)).toBe(35);
    expect(await balanced(p.id)).toBe(true);
  });

  it('a deleted invoice or line: the stock stays as it was counted', async () => {
    const p = await newProduct();
    const twice = [await invoice(p.id, 50), await invoice(p.id, 50, '05/31'), await invoice(p.id, 50, '04/31')];
    await (await count(p.id, 50)).finish();
    await ctx.services.purchase.deletePurchase(twice[1].id, ADMIN, true);
    await ctx.services.purchase.deletePurchaseItem(twice[2].line, ADMIN);
    expect(await stockOf(p.id)).toBe(50);
    expect(await balanced(p.id)).toBe(true);
  });

  it('goods that came later are corrected as usual', async () => {
    const p = await newProduct([20]);
    await (await count(p.id, 20)).finish();
    const { line } = await invoice(p.id, 50);
    await ctx.services.purchase.updatePurchaseItem(line, { quantity_received: 40 }, ADMIN);
    expect(await stockOf(p.id)).toBe(60);
    await ctx.services.purchase.deletePurchaseItem(line, ADMIN);
    expect(await stockOf(p.id)).toBe(20);
  });

  it('a count that left the stock alone settles nothing', async () => {
    const p = await newProduct();
    const { line } = await invoice(p.id, 50);
    const started = await ctx.services.cycleCount.create({ name: 'Look', product_ids: [p.id] }, ADMIN);
    await ctx.services.cycleCount.recordCount(started.items![0].id, 40, ADMIN);
    await ctx.services.cycleCount.complete(started.id, { adjust: false }, ADMIN);
    await ctx.services.purchase.updatePurchaseItem(line, { quantity_received: 40 }, ADMIN);
    expect(await stockOf(p.id)).toBe(40);
  });

  it('damage reported before it can no longer be undone', async () => {
    const p = await newProduct([50]);
    const [batch] = await ctx.services.batch.getByProduct(p.id);
    await ctx.services.batch.reportDamage(batch.id, 4, 'Broken', 'damage', ADMIN);
    const { data: [damage] } = await ctx.services.batch.getAdjustments({ product_id: p.id });
    await (await count(p.id, 50)).finish(); // they were on the shelf after all
    await expect(ctx.services.batch.reverseAdjustment(damage.id, ADMIN)).rejects.toMatchObject({ statusCode: 422, message: expect.stringMatching(/counted/) });
    expect(await stockOf(p.id)).toBe(50);
  });
});

describe('an invoice is deleted after some of its goods were sold', () => {
  it('they come off the other stock: the invoice had been entered twice', async () => {
    const p = await newProduct();
    await invoice(p.id, 50);
    const again = await invoice(p.id, 50, '01/31'); // the till sells this batch first
    await sell(p.id, 8);
    await ctx.services.purchase.deletePurchase(again.id, ADMIN, true);
    expect(await stockOf(p.id)).toBe(42);
    expect(await balanced(p.id)).toBe(true);
  });

  it('the same for one line, also when it is entered again afterwards', async () => {
    const p = await newProduct([20]);
    const { id, line } = await invoice(p.id, 50, '01/31');
    await sell(p.id, 8);
    await ctx.services.purchase.addItemsToPurchase(id, [{ product_id: p.id, quantity: 1, cost_per_parent: 60, selling_price_parent: PRICE, expiry_date: '06/31' }] as any, ADMIN);
    await ctx.services.purchase.deletePurchaseItem(line, ADMIN);
    expect(await stockOf(p.id)).toBe(13);
    await invoice(p.id, 50);
    expect(await stockOf(p.id)).toBe(63); // 20 + 1 + 50 − 8
  });

  it('is refused when there is no other stock they can have come from', async () => {
    const p = await newProduct();
    const q = await newProduct([3]);
    const bought = await invoice(p.id, 50);
    const other = await invoice(q.id, 5, '01/31');
    await sell(p.id, 8);
    await sell(q.id, 4);
    await expect(ctx.services.purchase.deletePurchase(bought.id, ADMIN, true)).rejects.toMatchObject({ statusCode: 422, message: expect.stringContaining(p.name) });
    await expect(ctx.services.purchase.deletePurchaseItem(other.line, ADMIN)).rejects.toMatchObject({ statusCode: 422, message: expect.stringContaining(q.name) });
    expect([await stockOf(p.id), await stockOf(q.id)]).toEqual([42, 4]);
    expect((await ctx.services.purchase.getById(bought.id)).items).toHaveLength(1);
    // Setting the line to what was sold is the way out.
    await ctx.services.purchase.updatePurchaseItem(bought.line, { quantity_received: 8 }, ADMIN);
    expect(await stockOf(p.id)).toBe(0);
  });
});
