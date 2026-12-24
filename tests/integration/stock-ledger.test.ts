/**
 * The Stock Ledger and the reconciliation explain the stock on hand from
 * purchases, sales, returns and adjustments. Whatever the app does to stock, the
 * two must agree and show no difference: a false one sends people looking for
 * goods that were never missing.
 */
import { createTestContext, type TestContext } from '../helpers/test-db';
import { ADMIN, cartLine, createTill } from '../helpers/till';
import { toLocalISODate } from '@core/common/dates';

let ctx: TestContext;
let till: ReturnType<typeof createTill>;
const today = toLocalISODate(new Date());

beforeAll(async () => {
  ctx = await createTestContext();
  till = createTill(ctx);
});
afterAll(() => ctx.destroy());

const PRICE = 1000;

/** A product received on an invoice, so that the ledger starts balanced. */
async function received(quantity: number, cf = 10) {
  const { product } = await till.stock({ price: PRICE, cf, batches: [] });
  const line = { product_id: product.id, quantity, cost_per_parent: 600, selling_price_parent: PRICE, expiry_date: '06/31' };
  const other = await till.stock({ price: PRICE, batches: [] });
  const purchase = await ctx.services.purchase.createPurchase({
    purchase_date: today, total_amount: 0, payment_plan: { type: 'full', payment_method: 'cash' },
    items: [line, { ...line, product_id: other.product.id, quantity: 1 }],
  } as any, ADMIN);
  const item = (await ctx.services.purchase.getItems(purchase.id)).find((i) => i.product_id === product.id)!;
  return { product, purchase, item, batchId: item.batch_id! };
}

async function variance(productId: number) {
  const { data } = await ctx.services.report.getProductStockLedger({ page: 1, limit: 200 });
  const reconciled = (await ctx.services.report.getInventoryReconciliation()).find((r) => r.product_id === productId);
  return { ledger: data.find((r) => r.product_id === productId)!.variance_base, reconciliation: reconciled?.variance ?? 0 };
}
const BALANCED = { ledger: 0, reconciliation: 0 };
const box = (productId: number, quantity = 1) => cartLine(productId, { unit_price: PRICE, quantity });

it('is balanced after buying, selling, returning and damage', async () => {
  const { product, batchId } = await received(10);
  const { sale } = await till.sell([box(product.id, 3)]);
  await till.giveBack(sale.id, batchId, 7);
  await ctx.services.batch.reportDamage(batchId, 4, 'Broken', 'damage', ADMIN);
  expect(await variance(product.id)).toEqual(BALANCED);
});

it.each(['keep_units', 'keep_packs'] as const)('stays balanced when the pack size changes (%s)', async (rescaleStock) => {
  const { product } = await received(10);
  await till.sell([box(product.id, 2)]);
  await ctx.services.product.update(product.id, { conversion_factor: 4, rescaleStock } as any, ADMIN);
  expect(await variance(product.id)).toEqual(BALANCED);
});

it('ignores the rounding noise of an invoice line in boxes and strips', async () => {
  const { product } = await received(1.6667, 3); // 1 box and 2 strips
  expect(await variance(product.id)).toEqual(BALANCED);
});

it('stays balanced when a return is voided although the stock was sold again', async () => {
  const { product, batchId } = await received(1);
  const { sale } = await till.sell([box(product.id)]);
  const back = await till.giveBack(sale.id, batchId, 10);
  await till.sell([cartLine(product.id, { unit_price: 100, quantity: 6, unit_type: 'child' })]);
  await ctx.services.transaction.voidTransaction(back.id, 'Entered by mistake', ADMIN, true, 'admin');
  expect(await variance(product.id)).toEqual(BALANCED);
});

it.each<[string, (bought: Awaited<ReturnType<typeof received>>) => Promise<unknown>]>([
  ['an invoice line', ({ item }) => ctx.services.purchase.deletePurchaseItem(item.id, ADMIN)],
  ['a whole invoice', ({ purchase }) => ctx.services.purchase.deletePurchase(purchase.id, ADMIN, true)],
])('stays balanced when %s is deleted after some of it was sold', async (_what, remove) => {
  const bought = await received(1);
  const { product } = bought;
  await till.sell([cartLine(product.id, { unit_price: 100, quantity: 4, unit_type: 'child' })]);
  await expect(remove(bought)).rejects.toMatchObject({ statusCode: 422 }); // where should those have come from?
  expect(await variance(product.id)).toEqual(BALANCED);
  await ctx.services.purchase.addItemsToPurchase((await received(1)).purchase.id, [
    { product_id: product.id, quantity: 1, cost_per_parent: 600, selling_price_parent: PRICE, expiry_date: '06/40' },
  ] as any, ADMIN);
  await remove(bought);
  expect((await ctx.services.batch.getByProduct(product.id)).reduce((sum, b) => sum + b.quantity_base, 0)).toBe(6);
  expect(await variance(product.id)).toEqual(BALANCED);
});

it('stays balanced when the quantity of an invoice line is corrected', async () => {
  const { product, item, batchId } = await received(5);
  await till.sell([box(product.id, 2)]);
  await ctx.services.purchase.updatePurchaseItem(item.id, { quantity_received: 7 }, ADMIN);
  expect((await ctx.services.batch.getById(batchId)).quantity_base).toBe(50);
  expect(await variance(product.id)).toEqual(BALANCED);
  // Fewer than were sold already can't have been received.
  await expect(ctx.services.purchase.updatePurchaseItem(item.id, { quantity_received: 1 }, ADMIN)).rejects.toMatchObject({ statusCode: 422 });
  expect(await variance(product.id)).toEqual(BALANCED);
});

it('counts every product with a difference, not only those on the page', async () => {
  const { batchIds } = await till.stock({ price: PRICE, batches: [3] }); // stock without an invoice
  expect(batchIds).toHaveLength(1);
  const onePage = await ctx.services.report.getProductStockLedger({ page: 1, limit: 1, onlyVariance: true });
  const all = await ctx.services.report.getProductStockLedger({ page: 1, limit: 200 });
  expect(onePage.data).toHaveLength(1);
  expect(onePage.varianceCount).toBe(all.data.filter((r) => r.variance_base !== 0).length);
  expect(onePage.total).toBe(onePage.varianceCount);
});

it('keeps the cost when a line is saved with its cost unchanged', async () => {
  const { item, batchId } = await received(5);
  await ctx.services.purchase.updatePurchaseItem(item.id, { quantity_received: 6, cost_per_parent: 600 }, ADMIN);
  expect(await ctx.services.batch.getById(batchId)).toMatchObject({ quantity_base: 60, cost_per_parent: 600, cost_per_child: 60 });
});

it('stays balanced through any sequence of stock movements', async () => {
  let seed = 20261223;
  const random = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return Math.floor((seed / 2 ** 32) * n); };
  const pick = <T,>(list: T[]): T => list[random(list.length)];
  const s = ctx.services;
  const steps: Record<string, number> = {};

  for (let run = 0; run < 12; run++) {
    const { product } = await received(1 + random(5), pick([1, 3, 10]));
    const id = product.id;
    const batches = async () => await s.batch.getByProduct(id);
    const transactions = async () => {
      const { data } = await s.transaction.getSalesByProduct({ product_ids: [id], limit: 100 });
      return await Promise.all([...new Set(data.map((r) => r.transaction_id))].map((t) => s.transaction.getById(t)));
    };
    const lines = () => ctx.repos.base.db.prepare('SELECT * FROM purchase_items WHERE product_id = ?').all(id) as any[];

    const actions: Record<string, () => Promise<unknown>> = {
      sellBoxes: async () => await till.sell([box(id, 1 + random(2))]),
      sellStrips: async () => await till.sell([cartLine(id, { unit_price: 100, quantity: 1 + random(6), unit_type: 'child' })]),
      giveBack: async () => {
        const sale = pick((await transactions()).filter((t) => t.transaction_type === 'sale'));
        await till.giveBack(sale.id, pick(sale.items!).batch_id, 1 + random(4));
      },
      void: async () => await s.transaction.voidTransaction(pick(await transactions()).id, 'x', ADMIN, random(2) === 0, 'admin'),
      damage: async () => await s.batch.reportDamage(pick(await batches()).id, 1 + random(4), 'x', 'damage', ADMIN),
      reverse: async () => await s.batch.reverseAdjustment(pick((await s.batch.getAdjustments({ product_id: id })).data).id, ADMIN),
      editBatch: async () => {
        const b = pick(await batches());
        await s.batch.update(b.id, { quantity_base: random(30), reason: 'x', version: b.version } as any, ADMIN);
      },
      count: async () => {
        const cc = await s.cycleCount.create({ name: 'x' }, ADMIN);
        const started = await s.cycleCount.start(cc.id, ADMIN, [id]);
        await s.cycleCount.recordCount(started.items![0].id, random(40), ADMIN);
        await s.cycleCount.complete(cc.id, { adjust: true }, ADMIN);
      },
      packSize: async () => await s.product.update(id, {
        conversion_factor: pick([1, 3, 4, 10]), rescaleStock: pick(['keep_units', 'keep_packs']),
      } as any, ADMIN),
      buy: async () => {
        const line = { product_id: id, quantity: 1 + random(12) / 3, cost_per_parent: 600, selling_price_parent: PRICE, expiry_date: '06/31' };
        const invoice = pick(lines())?.purchase_id;
        if (invoice) return await s.purchase.addItemsToPurchase(invoice, [line] as any, ADMIN);
        return await s.purchase.createPurchase({
          purchase_date: today, total_amount: 0, payment_plan: { type: 'full', payment_method: 'cash' }, items: [line],
        } as any, ADMIN);
      },
      editLine: async () => await s.purchase.updatePurchaseItem(pick(lines()).id, { quantity_received: 1 + random(6) }, ADMIN),
      deleteLine: async () => await s.purchase.deletePurchaseItem(pick(lines()).id, ADMIN),
      deleteInvoice: async () => await s.purchase.deletePurchase(pick(lines()).purchase_id, ADMIN, true),
    };
    // The usual business more often than corrections.
    const names = [...Object.keys(actions), 'buy', 'buy', 'buy', 'sellBoxes', 'sellStrips', 'giveBack', 'giveBack', 'giveBack'];

    const history: string[] = [];
    for (let step = 0; step < 20; step++) {
      const name = pick(names);
      try {
        await actions[name]();
        steps[name] = (steps[name] ?? 0) + 1;
        history.push(name);
      } catch (err: any) {
        // Refusing is fine (nothing to sell, too late to return, ...); a crash is not.
        if (!err.statusCode && !/undefined/.test(err.message)) throw new Error(`${name} after ${history.join(' → ')}: ${err.message}`);
      }
      const left = (await batches()).every((b) => Number.isInteger(b.quantity_base) && b.quantity_base >= 0);
      expect({ after: history.join(' → '), ...(await variance(id)), whole: left }).toEqual({ after: history.join(' → '), ...BALANCED, whole: true });
    }
  }
  // Every kind of movement took part.
  expect(Object.keys(steps).sort()).toEqual([
    'buy', 'count', 'damage', 'deleteInvoice', 'deleteLine', 'editBatch', 'editLine',
    'giveBack', 'packSize', 'reverse', 'sellBoxes', 'sellStrips', 'void',
  ]);
});
