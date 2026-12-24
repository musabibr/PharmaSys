/**
 * Products that were entered twice: "Amoxicillin 500mg" and "Amoxicilin 500 mg".
 * One of them gets the stock, the sales and the invoices of both, and every
 * number still adds up, also when they are separated again.
 */
import { createTestContext, type TestContext } from '../helpers/test-db';
import { ADMIN, cartLine, createTill } from '../helpers/till';
import type { CycleCount, Product } from '@core/types/models';

let ctx: TestContext;
let till: ReturnType<typeof createTill>;
const boss = { id: ADMIN, username: 'admin', role: 'admin' as const };
const merges = () => ctx.services.productMerge;
const products = () => ctx.services.product;
const counts = () => ctx.services.cycleCount;
const sql = (text: string) => ctx.repos.base.db.exec(text);
const all = <T = any>(text: string, ...params: any[]) => ctx.repos.base.db.prepare(text).all(...params) as T[];

beforeEach(async () => {
  ctx = await createTestContext();
  till = createTill(ctx);
  sql(`UPDATE batches SET status = 'sold_out', quantity_base = 0`);
  sql('UPDATE products SET is_active = 0'); // only what a test makes is on sale
});
afterEach(() => ctx.destroy());

interface Goods { price?: number; cost?: number; cf?: number; child?: string; barcode?: string; batches?: Array<[string, number]> }

/** A product with batches [number, quantity in small units] that came on an invoice, so that the Stock Ledger can explain them. */
async function product(name: string, { price = 1000, cost = 600, cf = 1, child = cf > 1 ? 'Strip' : '', barcode, batches = [['A1', 10]] }: Goods = {}): Promise<Product> {
  const { id } = await products().create({ name, parent_unit: 'Box', child_unit: child, conversion_factor: cf, barcode, min_stock_level: 0 } as any, ADMIN);
  if (batches.length > 0) {
    await invoice(batches.map(([batch_number, quantity], i) => (
      { product_id: id, quantity: quantity / cf, cost_per_parent: cost, selling_price_parent: price, expiry_date: `20${40 + i}-01-31`, batch_number }
    )));
  }
  return await products().getById(id);
}
const stockOf = async (id: number) => (await ctx.services.batch.getByProduct(id)).reduce((sum, b) => sum + b.quantity_base, 0);
const sell = (p: Product, quantity: number, over = {}) => till.sell([cartLine(p.id, { unit_price: p.selling_price, quantity, conversion_factor: p.conversion_factor, ...over })]);
/** The Stock Ledger explains every unit of every product. */
const unexplained = async () => [
  ...(await ctx.services.report.getProductStockLedger({ limit: 100 })).data.filter((row: any) => row.variance_base !== 0),
  ...(await ctx.services.report.getInventoryReconciliation()).filter((row) => row.variance !== 0),
];
const invoice = (lines: any[]) => ctx.services.purchase.createPurchase({
  purchase_date: '2026-12-20', total_amount: lines.reduce((sum, l) => sum + l.quantity * l.cost_per_parent, 0), items: lines,
  payment_plan: { type: 'full', payment_method: 'cash' },
} as any, ADMIN);
/** Everything there is of some products, to compare before and after. */
const recordsOf = (...ids: number[]) => {
  const list = ids.join();
  return {
    products: all(`SELECT id, name, barcode, generic_name, parent_unit, child_unit, conversion_factor, min_stock_level, is_active, merged_into, other_names FROM products WHERE id IN (${list})`),
    batches: all(`SELECT id, product_id, batch_number, quantity_base, status, merged_from, cost_per_parent, cost_per_child, cost_per_child_override, selling_price_parent,
                         selling_price_child, selling_price_parent_override, selling_price_child_override, price_manually_set_at FROM batches WHERE product_id IN (${list}) ORDER BY id`),
    sales: all(`SELECT id, product_id, batch_id, quantity_base FROM transaction_items WHERE product_id IN (${list}) ORDER BY id`),
    invoices: all(`SELECT id, product_id, batch_id, quantity_received, conversion_factor_snapshot FROM purchase_items WHERE product_id IN (${list}) ORDER BY id`),
    counts: all(`SELECT * FROM cycle_count_items WHERE product_id IN (${list}) ORDER BY id`),
    places: all(`SELECT * FROM count_round_products WHERE product_id IN (${list}) ORDER BY product_id`),
  };
};

describe('merging two products', () => {
  it('puts stock, sales, invoices, barcodes and price together', async () => {
    const good = await product('Amoxicillin 500mg', { barcode: '111', price: 1500, batches: [['A12', 10]] });
    const twin = await product('Amoxicilin 500 mg', { barcode: '222', price: 1400, batches: [['a12', 7], ['B3', 5]] });
    await sell(good, 1);
    await sell(twin, 8);
    await invoice([{ product_id: twin.id, quantity: 4, cost_per_parent: 700, selling_price_parent: 1400, expiry_date: '2041-05-31', batch_number: 'INV' }]);

    await merges().merge(good.id, twin.id, {}, ADMIN);

    expect(await stockOf(good.id)).toBe(9 + 4 + 4);
    expect(await stockOf(twin.id)).toBe(0);
    const batches = await ctx.services.batch.getByProduct(good.id);
    expect(batches.map((b) => b.batch_number)).toEqual(expect.arrayContaining(['A12', 'a12 (2)', 'B3', 'INV']));
    expect(new Set(batches.map((b) => b.selling_price_parent_override))).toEqual(new Set([1500]));
    expect(all('SELECT DISTINCT product_id FROM transaction_items')).toEqual([{ product_id: good.id }]);
    expect((await ctx.services.transaction.getSalesByProduct({ product_ids: [good.id] })).total).toBe(3);
    for (const code of ['111', '222']) expect((await products().findByBarcode(code))?.id).toBe(good.id);
    expect((await products().search('Amoxicilin')).map((p) => p.id)).toEqual([good.id]);
    expect((await products().getAll()).map((p) => p.name)).toEqual(['Amoxicillin 500mg']);
    expect(await unexplained()).toEqual([]);
    const log = await ctx.services.audit.getAll({ table_name: 'products', record_id: good.id } as any);
    expect(log.data[0].action).toBe('MERGE_PRODUCTS');
    expect(JSON.parse(log.data[0].new_values as string)).toMatchObject({ merged_product: 'Amoxicilin 500 mg' });
  });

  it('fills in what the kept one lacks', async () => {
    const good = await product('Losartan 50mg');
    const twin = await product('Losartan 50 mg', { barcode: '333' });
    await products().update(twin.id, { generic_name: 'Losartan potassium', min_stock_level: 5 }, ADMIN);
    const { id } = await merges().merge(good.id, twin.id, {}, ADMIN);
    expect(await products().getById(good.id)).toMatchObject({ barcode: '333', generic_name: 'Losartan potassium', min_stock_level: 5, other_names: 'Losartan 50 mg' });
    await merges().undo(id, ADMIN);
    expect(await products().getById(good.id)).toMatchObject({ barcode: null, generic_name: null, min_stock_level: 0, other_names: null });
  });

  it('asks whose units are right, and restates the stock of the other', async () => {
    const good = await product('Panadol 500mg', { cf: 10, price: 3000, cost: 2000, batches: [['A1', 30]] });
    await sell(good, 5, { unit_type: 'child', unit_price: 300 });
    const twin = await product('Panadol 500 mg', { price: 2900, cost: 2100, batches: [['B1', 4]] }); // whole boxes only
    await expect(merges().merge(good.id, twin.id, {}, ADMIN)).rejects.toThrow('units of these two products differ');
    expect(await stockOf(twin.id)).toBe(4);
    const before = recordsOf(good.id, twin.id);

    const { id } = await merges().merge(good.id, twin.id, { units: 'kept' }, ADMIN);
    expect(await stockOf(good.id)).toBe(25 + 40);
    const [moved] = (await ctx.services.batch.getByProduct(good.id)).filter((b) => b.batch_number === 'B1');
    expect(moved).toMatchObject({ quantity_base: 40, selling_price_parent: 3000, selling_price_child: 300, cost_per_parent: 2100, cost_per_child: 210 });
    expect(await unexplained()).toEqual([]);

    await merges().undo(id, ADMIN);
    expect(recordsOf(good.id, twin.id)).toEqual(before);
    expect(await unexplained()).toEqual([]);

    // The other way round, loose strips are rounded to boxes, and come back when the two are separated.
    const again = await merges().merge(good.id, twin.id, { units: 'gone' }, ADMIN);
    expect(await products().getById(good.id)).toMatchObject({ conversion_factor: 1, child_unit: '' });
    expect(await stockOf(good.id)).toBe(3 + 4);
    expect(await unexplained()).toEqual([]);
    await merges().undo(again.id, ADMIN);
    expect(recordsOf(good.id, twin.id)).toEqual(before);
    expect(await unexplained()).toEqual([]);
  });

  it('is found by the old number, name and barcode', async () => {
    const good = await product('Brufen 400mg', { price: 500 });
    const twin = await product('Brufen 400 mg', { price: 500, barcode: '444' });
    await merges().merge(good.id, twin.id, {}, ADMIN);

    const { sale } = await sell(twin, 12); // still in the cart of another till
    expect(sale.items!.every((i) => i.product_id === good.id)).toBe(true);
    await ctx.services.batch.create({ product_id: twin.id, batch_number: 'N1', expiry_date: '2041-01-31', quantity_base: 3, cost_per_parent: 300, selling_price_parent: 500 } as any, ADMIN);
    expect(await stockOf(good.id)).toBe(20 - 12 + 3);
    const [byName, byBarcode] = await products().bulkCreate([
      { name: 'BRUFEN 400 mg', quantity_base: 2, cost_per_parent: 300, expiry_date: '2041-01-31' } as any,
      { name: 'Something new', barcode: '444', quantity_base: 2, cost_per_parent: 300, expiry_date: '2041-01-31' } as any,
    ], ADMIN);
    expect([byName, byBarcode].map((r) => [r.id, r.created])).toEqual([[good.id, false], [good.id, false]]);
    await expect(products().update(twin.id, { name: 'x' }, ADMIN)).rejects.toThrow('was merged into "Brufen 400mg"');
    await expect(merges().merge(twin.id, good.id, {}, ADMIN)).rejects.toThrow('not in the product list any more');
  });

  it('refuses the same product twice, and people get the pack size they saw', async () => {
    const good = await product('Zinc 20mg', { cf: 10, price: 1000 });
    await expect(merges().merge(good.id, good.id, {}, ADMIN)).rejects.toThrow('two different products');
    await products().update(good.id, { conversion_factor: 12 }, ADMIN);
    await expect(sell(good, 1)).rejects.toThrow('units of "Zinc 20mg" have changed');
  });
});

describe('separating them again', () => {
  it('leaves everything as it was', async () => {
    const good = await product('Amoxicillin 500mg', { barcode: '111', price: 1500, batches: [['A12', 10]] });
    const twin = await product('Amoxicilin 500 mg', { barcode: '222', price: 1400, batches: [['A12', 7], ['B3', 5]] });
    await sell(twin, 3);
    const other = await ctx.services.purchaseOrder.create({ items: [{ product_id: twin.id, quantity_ordered: 5 }] } as any, ADMIN).catch(() => null);
    const before = recordsOf(good.id, twin.id);
    const { id } = await merges().merge(good.id, twin.id, {}, ADMIN);
    expect(await merges().getMerges()).toMatchObject([{ id, kept_name: 'Amoxicillin 500mg', gone_name: 'Amoxicilin 500 mg', username: 'admin' }]);
    await merges().undo(id, ADMIN);
    expect(recordsOf(good.id, twin.id)).toEqual(before);
    expect(await merges().getMerges()).toEqual([]);
    await expect(merges().undo(id, ADMIN)).rejects.toThrow('separate already');
    expect(await unexplained()).toEqual([]);
    if (other) expect((await ctx.services.purchaseOrder.getById(other.id)).items![0].product_id).toBe(twin.id);
  });

  it('keeps what happened meanwhile, each with its batch', async () => {
    const good = await product('Amoxicillin 500mg', { price: 1500, batches: [['A1', 2]] });
    const twin = await product('Amoxicilin 500 mg', { price: 1400, batches: [['B1', 7]] });
    const { id } = await merges().merge(good.id, twin.id, {}, ADMIN);
    const { sale } = await sell(good, 5); // both expire in the same month: 2 of A1, 3 of B1
    await ctx.services.batch.updateSellingPricesByProduct(good.id, 1600, null, ADMIN);
    await merges().undo(id, ADMIN);

    expect([await stockOf(good.id), await stockOf(twin.id)]).toEqual([0, 4]);
    expect(all('SELECT product_id, quantity_base FROM transaction_items WHERE transaction_id = ? ORDER BY id', sale.id))
      .toEqual([{ product_id: good.id, quantity_base: 2 }, { product_id: twin.id, quantity_base: 3 }]);
    expect((await products().getById(twin.id)).selling_price).toBe(1600); // changed by hand since
    expect(await unexplained()).toEqual([]);
  });

  it('also works one step at a time after several merges', async () => {
    const [a, b, c] = [await product('Aspirin 75mg'), await product('Aspirin 75 mg', { batches: [['B', 5]] }), await product('Asprin 75mg', { batches: [['C', 3]] })];
    const before = recordsOf(a.id, b.id, c.id);
    const first = await merges().merge(b.id, c.id, {}, ADMIN);
    const middle = recordsOf(a.id, b.id, c.id);
    const second = await merges().merge(a.id, b.id, {}, ADMIN);
    expect(await stockOf(a.id)).toBe(18);
    expect((await products().getById(a.id)).other_names!.split('\n').sort()).toEqual(['Aspirin 75 mg', 'Asprin 75mg']);
    await merges().undo(second.id, ADMIN);
    expect(recordsOf(a.id, b.id, c.id)).toEqual(middle);
    await merges().undo(first.id, ADMIN);
    expect(recordsOf(a.id, b.id, c.id)).toEqual(before);

    // The first merge can go first, too.
    const [third, fourth] = [await merges().merge(b.id, c.id, {}, ADMIN), await merges().merge(a.id, b.id, {}, ADMIN)];
    await merges().undo(third.id, ADMIN);
    expect([await stockOf(a.id), await stockOf(b.id), await stockOf(c.id)]).toEqual([15, 0, 3]);
    expect((await products().getById(a.id)).other_names).toBe('Aspirin 75 mg');
    await merges().undo(fourth.id, ADMIN);
    expect(recordsOf(a.id, b.id, c.id)).toEqual(before);
  });

  it('is refused while its name is taken', async () => {
    const [good, twin] = [await product('Aspirin 75mg'), await product('Aspirin 75 mg')];
    const { id } = await merges().merge(good.id, twin.id, {}, ADMIN);
    await product('aspirin 75 MG');
    await expect(merges().undo(id, ADMIN)).rejects.toThrow('another product called "Aspirin 75 mg"');
  });
});

describe('stock counts', () => {
  const start = (ids: number[]) => counts().create({ name: 'Shelf 1', product_ids: ids } as any, ADMIN);
  const enter = async (count: CycleCount, p: Product, quantity: number) => await counts().recordCount(count.items!.find((i) => i.product_id === p.id)!.id, quantity, ADMIN);
  const read = async (id: number) => (await counts().getById(id)).items!.map((i) => [i.product_name, i.status, i.system_quantity, i.counted_quantity, i.variance]);

  it('add up what was counted under both names', async () => {
    const good = await product('Aspirin 75mg', { batches: [['A', 10]] });
    const twin = await product('Aspirin 75 mg', { batches: [['B', 5]] });
    const count = await start([good.id, twin.id]);
    await enter(count, good, 14);
    await sell(good, 3);
    await enter(count, twin, 0);
    const before = recordsOf(good.id, twin.id);
    const { id } = await merges().merge(good.id, twin.id, {}, ADMIN);
    // 4 too many and 5 too few, as of the later moment: 7 + 5 in the books.
    expect(await read(count.id)).toEqual([['Aspirin 75mg', 'counted', 12, 11, -1]]);
    await merges().undo(id, ADMIN);
    expect(recordsOf(good.id, twin.id)).toEqual(before);

    await merges().merge(good.id, twin.id, {}, ADMIN);
    await counts().complete(count.id, { adjust: true }, ADMIN);
    expect(await stockOf(good.id)).toBe(11);
    expect(await unexplained()).toEqual([]);
  });

  it('have the product counted again if only one name was', async () => {
    const [good, twin] = [await product('Aspirin 75mg'), await product('Aspirin 75 mg')];
    const count = await start([good.id, twin.id]);
    await enter(count, twin, 20);
    const before = recordsOf(good.id, twin.id);
    const { id } = await merges().merge(good.id, twin.id, {}, ADMIN);
    expect(await read(count.id)).toEqual([['Aspirin 75mg', 'pending', null, null, null]]);
    expect((await counts().getById(count.id)).items![0].expected_quantity).toBe(20);
    await merges().undo(id, ADMIN);
    expect(recordsOf(good.id, twin.id)).toEqual(before);

    // Counted as one and separated since: nobody knows which of the two it was.
    const again = await merges().merge(good.id, twin.id, {}, ADMIN);
    await enter(await counts().getById(count.id), good, 20);
    sql(`UPDATE product_merges SET created_at = datetime(created_at, '-1 minute')`);
    await merges().undo(again.id, ADMIN);
    expect((await read(count.id)).map(([name, status]) => [name, status])).toEqual([['Aspirin 75 mg', 'pending'], ['Aspirin 75mg', 'pending']]);
  });

  it('that are finished still count for corrections later', async () => {
    const [good, twin] = [await product('Aspirin 75mg', { batches: [] }), await product('Aspirin 75 mg', { batches: [] })];
    const line = (p: Product, batch_number: string) => ({ product_id: p.id, quantity: 10, cost_per_parent: 600, selling_price_parent: 1000, expiry_date: '2041-05-31', batch_number });
    const first = await invoice([line(good, 'A'), line(twin, 'B')]);
    const count = await start([twin.id]);
    await enter(count, twin, 8);
    await counts().complete(count.id, { adjust: true }, ADMIN);
    sql(`UPDATE cycle_counts SET completed_at = datetime(completed_at, '-1 hour')`);
    await merges().merge(good.id, twin.id, {}, ADMIN);
    expect(await stockOf(good.id)).toBe(18);

    // The invoice said 10 of each, but 9 came of each: only what wasn't counted since changes.
    const items = (await ctx.services.purchase.getById(first.id)).items!;
    for (const item of items) await ctx.services.purchase.updatePurchaseItem(item.id, { quantity_received: 9 } as any, ADMIN);
    expect(await stockOf(good.id)).toBe(17);
    expect(await unexplained()).toEqual([]);

    // A number of the finished count can still be corrected, but it can't be opened again.
    const [item] = (await counts().getById(count.id)).items!;
    await counts().correct(item.id, 7, ADMIN);
    expect(await stockOf(good.id)).toBe(16);
    await expect(counts().reopen(count.id, ADMIN, 'admin')).rejects.toThrow('"Aspirin 75 mg" was merged with another product');

    // Until the merged product was counted: then the stock is right.
    const later = await start([good.id]);
    await enter(later, good, 15);
    await counts().complete(later.id, { adjust: true }, ADMIN);
    sql(`UPDATE cycle_count_items SET counted_at = datetime(counted_at, '-1 minute') WHERE id = ${item.id}`);
    await counts().correct(item.id, 9, ADMIN);
    expect(await stockOf(good.id)).toBe(15);
  });
});

describe('a full count', () => {
  const rounds = () => ctx.services.countRound;
  const begin = async () => (await rounds().create({ name: 'Full count', order_by: 'category', part_size: 10 }, boss)).id;
  const entry = async (count: CycleCount, p: Product, quantity: number) => await counts().recordCount(count.items!.find((i) => i.product_id === p.id)!.id, quantity, ADMIN);
  const left = async (id: number) => { const r = await rounds().getById(id); return { products: r.products, to_count: r.to_count, missing: r.missing.map((m) => [m.name, m.not_found]) }; };

  it('needs a product only once, and both of them when they are separated', async () => {
    const [good, twin, third] = [await product('Aspirin 75mg'), await product('Aspirin 75 mg'), await product('Zinc')];
    const id = await begin();
    const { id: mergeId } = await merges().merge(good.id, twin.id, {}, ADMIN);
    expect(await left(id)).toEqual({ products: 2, to_count: 2, missing: [] });
    const part = await rounds().openPart(id, null, boss);
    expect(part.items!.map((i) => [i.product_name, i.expected_quantity])).toEqual([['Aspirin 75mg', 20], ['Zinc', 10]]);
    await entry(part, good, 20);
    await entry(part, third, 10);
    await counts().complete(part.id, { adjust: true }, ADMIN);
    expect(await left(id)).toMatchObject({ to_count: 0 });
    sql(`UPDATE product_merges SET created_at = datetime(created_at, '-1 minute')`);
    await merges().undo(mergeId, ADMIN);
    expect(await left(id)).toEqual({ products: 3, to_count: 2, missing: [] });
  });

  it('is done with a product whose two names were counted, and not if one was not', async () => {
    const [good, twin] = [await product('Aspirin 75mg'), await product('Aspirin 75 mg')];
    const id = await begin();
    const part = await rounds().openPart(id, null, boss);
    await entry(part, twin, 5);
    await counts().complete(part.id, { adjust: true, uncounted: 'missing' }, ADMIN);
    expect(await left(id)).toEqual({ products: 2, to_count: 0, missing: [['Aspirin 75mg', 10]] });
    const before = recordsOf(good.id, twin.id);

    const { id: mergeId } = await merges().merge(good.id, twin.id, {}, ADMIN);
    expect(await left(id)).toEqual({ products: 1, to_count: 1, missing: [] });
    await merges().undo(mergeId, ADMIN);
    expect(recordsOf(good.id, twin.id)).toEqual(before);
    expect(await left(id)).toEqual({ products: 2, to_count: 0, missing: [['Aspirin 75mg', 10]] });

    const again = await rounds().openPart(id, null, boss).catch(() => null);
    expect(again).toBeNull(); // nothing left to count
    await rounds().lookAgain(id, [good.id], true, boss);
    const second = await rounds().openPart(id, null, boss);
    await entry(second, good, 10);
    await counts().complete(second.id, { adjust: true }, ADMIN);
    await merges().merge(good.id, twin.id, {}, ADMIN);
    expect(await left(id)).toEqual({ products: 1, to_count: 0, missing: [] });
  });
});

describe('products that look the same', () => {
  it('are shown until somebody has decided', async () => {
    const good = await product('Aspirin 75mg', { barcode: '1' });
    const twin = await product('Asprin 75 mg');
    const other = await product('Zinc 20mg', { barcode: '5' });
    const same = await product('Zink syrup', { barcode: '5' });
    await sell(twin, 2);
    const count = await counts().create({ name: 'x', product_ids: [good.id, twin.id] } as any, ADMIN);
    await counts().recordCount(count.items!.find((i) => i.product_id === good.id)!.id, 6, ADMIN);
    await counts().recordCount(count.items!.find((i) => i.product_id === twin.id)!.id, 12, ADMIN);
    await counts().complete(count.id, { adjust: true }, ADMIN);

    const { total, pairs } = await merges().getLookAlikes();
    expect(total).toBe(2);
    expect(pairs[0]).toMatchObject({ reason: 'letter', keep_id: twin.id, count_difference: 4, products: [{ id: good.id, on_hand: 6, sales: 0, last_sold_at: null }, { id: twin.id, on_hand: 12, sales: 1 }] });
    expect(pairs[1]).toMatchObject({ reason: 'barcode', keep_id: other.id, count_difference: null });

    await merges().markDifferent(same.id, other.id, true, ADMIN);
    expect((await merges().getLookAlikes()).total).toBe(1);
    await merges().markDifferent(other.id, same.id, false, ADMIN);
    expect((await merges().getLookAlikes()).total).toBe(2);
    await products().update(twin.id, { name: 'Vitamin C' }, ADMIN);
    expect((await merges().getLookAlikes()).pairs.map((p) => p.reason)).toEqual(['barcode']);
  });
});
