/**
 * Units that come in without an invoice are written down, so that goods that
 * are missing can be told from goods that nobody wrote down. For stock from
 * before that, it is worked out once.
 */
import { createTestContext, type TestContext } from '../helpers/test-db';
import { ADMIN, cartLine, createTill } from '../helpers/till';
import { MigrationRepository } from '@core/repositories/sql/migration.repository';
import type { StockEntry } from '@core/types/models';

let ctx: TestContext;
let till: ReturnType<typeof createTill>;
beforeEach(async () => {
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  ctx = await createTestContext();
  till = createTill(ctx);
});
afterEach(() => { ctx.destroy(); jest.restoreAllMocks(); });

const all = <T>(sql: string, ...params: any[]) => ctx.repos.base.db.prepare(sql).all(...params) as T[];
const sql = (text: string) => ctx.repos.base.db.exec(text);
const entriesOf = (...productIds: number[]) => all<StockEntry>(
  `SELECT * FROM stock_entries WHERE product_id IN (${productIds.join()}) ORDER BY id`).map((e) => ({ ...e }));
const short = (...productIds: number[]) => entriesOf(...productIds).map((e) => [e.kind, e.quantity_base]);
/** Units on hand that invoices, entries, sales and adjustments don't explain: the sum over all batches. */
const unexplained = async (productId: number) => (await ctx.repos.batch.getUnexplained(productId)).reduce((sum, [, units]) => sum + units, 0);

const newProduct = async (name: string, cf = 1, child = cf > 1 ? 'Strip' : '') => (await ctx.services.product.create({
  name, parent_unit: 'Box', child_unit: child, conversion_factor: cf, min_stock_level: 0,
} as any, ADMIN)).id;
const buy = async (productId: number, quantity: number, over = {}) => {
  const { id } = await ctx.services.purchase.createPurchase({
    purchase_date: '2026-12-01', total_amount: 0, payment_plan: { type: 'full', payment_method: 'cash' },
    items: [{ product_id: productId, quantity, cost_per_parent: 600, selling_price_parent: 1000, expiry_date: '2030-05-31', ...over }],
  } as any, ADMIN);
  return (await ctx.services.purchase.getItems(id))[0];
};

describe('what comes in without an invoice', () => {
  it('is written down when a batch is typed by hand', async () => {
    const { product, batchIds } = await till.stock({ price: 1000, cf: 10, batches: [35, 20] });
    expect(entriesOf(product.id)).toMatchObject([
      { batch_id: batchIds[0], quantity_base: 35, kind: 'entered', user_id: ADMIN }, { batch_id: batchIds[1], quantity_base: 20, kind: 'entered' },
    ]);
    expect(entriesOf(product.id)[0].created_at).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
    expect(await unexplained(product.id)).toBe(0);
  });

  it('is written down for the quick entry and for a file, in the units of the product', async () => {
    const id = await newProduct('Panadol Extra', 3);
    const [row] = await ctx.services.product.bulkCreate([
      { product_id: id, name: 'Panadol Extra', quantity_base: 20, parent_unit: 'Box', child_unit: 'Strip', conversion_factor: 10, cost_per_parent: 500, selling_price_parent: 900, expiry_date: '2030-05-31' },
      { name: 'New From File', quantity_base: 12, cost_per_parent: 500, selling_price_parent: 900, expiry_date: '2030-05-31' },
      { name: 'Without Stock', quantity_base: 0, cost_per_parent: 0, expiry_date: '2030-05-31' },
    ] as any, ADMIN);
    expect(row).toMatchObject({ success: true, id });
    const onHand = (await ctx.services.batch.getByProduct(id))[0].quantity_base;
    expect(short(id)).toEqual([['entered', onHand]]);
    expect(all('SELECT p.name, e.quantity_base AS units FROM stock_entries e JOIN products p ON p.id = e.product_id WHERE p.name LIKE \'New From%\' OR p.name = \'Without Stock\''))
      .toEqual([{ name: 'New From File', units: 12 }]);
  });

  it('is written down when the till finds goods with another expiry date, once', async () => {
    const { product } = await till.stock({ price: 1000, batches: [5] });
    await ctx.services.batch.addFound(product.id, 2, null, ADMIN); // the batch that is known: an adjustment tells it
    expect(short(product.id)).toEqual([['entered', 5]]);
    await ctx.services.batch.addFound(product.id, 3, '2039-07-31', ADMIN);
    expect(short(product.id)).toEqual([['entered', 5], ['found', 3]]);
    expect(await unexplained(product.id)).toBe(0);
  });

  it('is not written down for goods on an invoice, also when their line was parked', async () => {
    const id = await newProduct('Bought');
    await buy(id, 4);
    const invoice = await ctx.services.purchase.createPurchase({
      purchase_date: '2026-12-01', total_amount: 1200, payment_plan: { type: 'full', payment_method: 'cash' },
      pending_items: [{ raw_data: JSON.stringify({ name: 'Bought', quantity: 2, costPerParent: 600 }) }],
    } as any, ADMIN);
    const [parked] = await ctx.services.purchase.getPendingItems(invoice.id);
    await ctx.services.purchase.completePendingItem(parked.id, { product_id: id, quantity: 2, cost_per_parent: 600, selling_price_parent: 1000, expiry_date: '2030-06-30' } as any, ADMIN);
    expect(entriesOf(id)).toEqual([]);
    expect(await unexplained(id)).toBe(0);
  });

  it('goes away with a batch that is taken back or deleted', async () => {
    const id = await newProduct('Typed Twice');
    const batch = { product_id: id, expiry_date: '2030-05-31', cost_per_parent: 500, selling_price_parent: 900 };
    const { undo_id } = await ctx.services.batch.create({ ...batch, quantity_base: 7 } as any, ADMIN);
    expect(short(id)).toEqual([['entered', 7]]);
    await ctx.services.batch.undo(undo_id, ADMIN);
    expect(entriesOf(id)).toEqual([]);
  });

  it('follows a new pack size when the packs are kept, and stays when the small units are', async () => {
    const { product } = await till.stock({ price: 1000, cf: 2, batches: [10] });
    await till.sell([cartLine(product.id, { quantity: 3, unit_type: 'child', unit_price: 500 })]);
    await ctx.services.product.update(product.id, { conversion_factor: 20, rescaleStock: 'keep_packs' } as any, ADMIN);
    expect(short(product.id)).toEqual([['entered', 100]]);
    expect(await unexplained(product.id)).toBe(0);
    await ctx.services.product.update(product.id, { conversion_factor: 10, rescaleStock: 'keep_units' } as any, ADMIN);
    expect(short(product.id)).toEqual([['entered', 100]]);
    expect(await unexplained(product.id)).toBe(0);
  });

  it('goes along when products are merged, and comes back as it was', async () => {
    const { product: { id: kept } } = await till.stock({ price: 1000, cf: 10, batches: [35] });
    const gone = await newProduct('The Same In Boxes');
    for (const quantity_base of [7, 4]) {
      await ctx.services.batch.create({ product_id: gone, quantity_base, expiry_date: '2030-05-31', cost_per_parent: 500, selling_price_parent: 900 } as any, ADMIN);
    }
    const before = [entriesOf(kept), entriesOf(gone)];
    const merge = await ctx.services.productMerge.merge(kept, gone, { units: 'kept' }, ADMIN);
    expect(entriesOf(gone)).toEqual([]);
    expect(short(kept)).toEqual([['entered', 35], ['entered', 70], ['entered', 40]]);
    expect(await unexplained(kept)).toBe(0);
    await ctx.services.productMerge.undo(merge.id, ADMIN);
    expect([entriesOf(kept), entriesOf(gone)]).toEqual(before);
    expect([await unexplained(kept), await unexplained(gone)]).toEqual([0, 0]);
  });
});

describe('stock from before that was written down', () => {
  /** The next start of the program finds the tables as an earlier version left them. */
  const update = async () => {
    sql(`DROP TABLE stock_entries; DELETE FROM settings WHERE key = 'stock_recorded_since';`);
    await start();
  };
  const start = () => new MigrationRepository(ctx.repos.base, '/tmp').initialise(false);
  const today = () => all<{ day: string }>(`SELECT date('now', 'localtime') AS day`)[0].day;
  const set = (batchId: number, columns: string) => sql(`UPDATE batches SET ${columns} WHERE id = ${batchId}`);
  const sell = async (productId: number, quantity: number) => (
    (await till.sell([cartLine(productId, { quantity, unit_type: 'child', unit_price: 100 })])).sale.id
  );
  const soldAt = (saleId: number, at: string) => sql(`UPDATE transactions SET created_at = '${at}' WHERE id = ${saleId}`);
  /** Version 1.4 wrote down what a form sent, not what was there before. */
  const logged = (action: string, table: string, id: number, values: object, at: string) => sql(
    `INSERT INTO audit_logs (user_id, action, table_name, record_id, new_values, created_at) VALUES (2, '${action}', '${table}', ${id}, '${JSON.stringify(values)}', '${at}')`);

  it('is taken from the audit log, with who and when', async () => {
    const { product, batchIds } = await till.stock({ price: 1000, cf: 10, batches: [35] });
    await sell(product.id, 5);
    set(batchIds[0], `created_at = '2026-03-10 09:00:00'`);
    await update();
    expect(entriesOf(product.id)).toMatchObject([{ kind: 'entered', quantity_base: 35, batch_id: batchIds[0], user_id: ADMIN, created_at: '2026-03-10 09:00:00' }]);
  });

  it('is worked out from what is there and what is gone where nobody wrote it down', async () => {
    await ctx.services.product.bulkCreate([{ name: 'From File', quantity_base: 12, cost_per_parent: 500, selling_price_parent: 900, expiry_date: '2030-05-31' }] as any, ADMIN);
    const { id } = (await ctx.services.product.getAll()).find((p) => p.name === 'From File')!;
    const [batch] = await ctx.services.batch.getByProduct(id);
    const { sale } = await till.sell([cartLine(id, { quantity: 4, unit_price: 900 })]);
    await till.giveBack(sale.id, batch.id, 1, 'parent');
    await ctx.services.batch.reportDamage(batch.id, 2, 'Broken', 'damage', ADMIN);
    await update();
    expect(entriesOf(id)).toMatchObject([{ kind: 'earlier', quantity_base: 12, batch_id: batch.id, user_id: null }]);
    expect(await unexplained(id)).toBe(0);
  });

  it('is nothing where an invoice explains it', async () => {
    const id = await newProduct('On Invoice', 10);
    await buy(id, 4);
    await sell(id, 3);
    await update();
    expect(entriesOf(id)).toEqual([]);
  });

  it('keeps a difference that nobody can explain, from the day of the update on', async () => {
    const typed = await till.stock({ price: 1000, batches: [35] });
    set(typed.batchIds[0], 'quantity_base = 31');
    const bought = await newProduct('Set Too High');
    const { batch_id } = await buy(bought, 40);
    await sell(bought, 10);
    set(batch_id!, 'quantity_base = 41');
    await update();
    expect(short(typed.product.id)).toEqual([['entered', 35], ['unknown', -4]]);
    expect(entriesOf(bought)).toMatchObject([{ kind: 'unknown', quantity_base: 11, batch_id, user_id: null }]);
    expect(entriesOf(bought)[0].created_at!.slice(0, 10)).toBe(today());
    expect([await unexplained(typed.product.id), await unexplained(bought)]).toEqual([0, 0]);
  });

  it('tells a quantity that an earlier version changed by hand from a loss', async () => {
    const { product: { id }, batchIds: [batch] } = await till.stock({ price: 1000, batches: [100] });
    set(batch, `created_at = '2026-03-01 09:00:00'`);
    const [first, cancelled, last] = [await sell(id, 10), await sell(id, 6), await sell(id, 5)];
    await ctx.services.transaction.voidTransaction(cancelled, 'x', ADMIN, false, 'admin');
    soldAt(first, '2026-03-02 10:00:00');
    logged('UPDATE_BATCH', 'batches', batch, { selling_price_parent: 900, quantity_base: 85 }, '2026-03-03 10:00:00'); // there were 90
    soldAt(cancelled, '2026-03-04 10:00:00');
    logged('UPDATE_BATCH', 'batches', batch, { selling_price_parent: 950, quantity_base: 79 }, '2026-03-04 11:00:00'); // only the price
    sql(`UPDATE transactions SET voided_at = '2026-03-05 10:00:00' WHERE id = ${cancelled}`);
    soldAt(last, '2026-03-06 10:00:00');
    set(batch, 'quantity_base = 77'); // 80 would be right
    await update();
    expect(entriesOf(id)).toMatchObject([
      { kind: 'entered', quantity_base: 100 },
      { kind: 'changed', quantity_base: -5, user_id: 2, created_at: '2026-03-03 10:00:00' },
      { kind: 'unknown', quantity_base: -3 },
    ]);
    expect(await unexplained(id)).toBe(0);
  });

  it('knows that an earlier version put sold units back when an invoice line was changed', async () => {
    const id = await newProduct('Line Changed');
    const line = await buy(id, 40);
    const [before, after] = [await sell(id, 10), await sell(id, 2)];
    soldAt(before, '2026-03-02 10:00:00');
    logged('UPDATE_BATCH', 'batches', line.batch_id!, { quantity_base: 25 }, '2026-03-02 11:00:00'); // by hand, but without effect:
    logged('UPDATE_PURCHASE', 'purchase_items', line.id, { quantity_received: 40, cost_per_parent: 650 }, '2026-03-03 10:00:00');
    soldAt(after, '2026-03-04 10:00:00');
    logged('UPDATE_BATCH', 'batches', line.batch_id!, { quantity_base: 38, selling_price_parent: 950 }, '2026-03-05 10:00:00'); // only the price
    set(line.batch_id!, 'quantity_base = 38');
    await update();
    expect(short(id)).toEqual([['unknown', 10]]);
  });

  it('does not take a pack size that an earlier version changed for a loss', async () => {
    const typed = await till.stock({ price: 1000, cf: 10, batches: [100] });
    const bought = await newProduct('Other Pack Size', 10);
    const { batch_id } = await buy(bought, 10);
    for (const id of [typed.product.id, bought]) {
      await sell(id, 20);
      // It restated the batches, but not that 20 of the old units were sold.
      sql(`UPDATE products SET conversion_factor = 20 WHERE id = ${id}; UPDATE batches SET quantity_base = 160 WHERE product_id = ${id};
        UPDATE purchase_items SET conversion_factor_snapshot = 20 WHERE product_id = ${id};
        INSERT INTO audit_logs (user_id, action, table_name, record_id, new_values, created_at) VALUES (2, 'CASCADE_CF_CHANGE', 'products', ${id}, '{"conversion_factor":20}', '2027-01-01 08:00:00')`);
    }
    await update();
    expect(short(typed.product.id)).toEqual([['earlier', 180]]);
    expect(entriesOf(bought)).toMatchObject([{ kind: 'changed', quantity_base: -20, batch_id, user_id: 2, created_at: '2027-01-01 08:00:00' }]);
  });

  it('counts what was sold of batches that were deleted', async () => {
    const { product: { id }, batchIds } = await till.stock({ price: 1000, batches: [8, 5] });
    soldAt(await sell(id, 8), '2026-04-01 10:00:00');
    sql(`PRAGMA foreign_keys = OFF; DELETE FROM batches WHERE id = ${batchIds[0]}; PRAGMA foreign_keys = ON;`);
    await update();
    expect(entriesOf(id)).toMatchObject([
      { kind: 'entered', quantity_base: 5, batch_id: batchIds[1] }, { kind: 'earlier', quantity_base: 8, batch_id: null, created_at: '2026-04-01 10:00:00' },
    ]);
  });

  it('is worked out once: what goes wrong later is not taken for old', async () => {
    const { product: { id }, batchIds } = await till.stock({ price: 1000, batches: [8] });
    await update();
    set(batchIds[0], 'quantity_base = 6');
    await start();
    expect(short(id)).toEqual([['entered', 8]]);
    expect(await unexplained(id)).toBe(-2);
  });

  it('lets products be separated again that an earlier version has merged', async () => {
    const { product: { id: kept } } = await till.stock({ price: 1000, cf: 10, batches: [35] });
    const gone = await newProduct('Merged Before');
    await ctx.services.batch.create({ product_id: gone, quantity_base: 7, expiry_date: '2030-05-31', cost_per_parent: 500, selling_price_parent: 900 } as any, ADMIN);
    await sell(gone, 2);
    const merge = await ctx.services.productMerge.merge(kept, gone, { units: 'kept' }, ADMIN);
    // It took everything without an invoice for unexplained, and knew nothing of entries.
    const before = JSON.parse(all<{ before: string }>(`SELECT before FROM product_merges WHERE id = ${merge.id}`)[0].before);
    before.unexplained = before.unexplained.map(([batch]: [number, number], i: number) => [batch, i === 0 ? 35 : 7]);
    before.restated = before.restated.filter(({ table }: { table: string }) => !['stock_entries', 'inventory_adjustments'].includes(table));
    ctx.repos.base.db.prepare('UPDATE product_merges SET before = ? WHERE id = ?').run(JSON.stringify(before), merge.id);
    await update();
    await ctx.services.productMerge.undo(merge.id, ADMIN);
    expect((await ctx.services.batch.getByProduct(gone))[0].quantity_base).toBe(5);
    expect([await unexplained(kept), await unexplained(gone)]).toEqual([0, 0]);
    expect((await ctx.services.batch.getAdjustments({ product_id: kept })).data).toEqual([]);
  });
});
