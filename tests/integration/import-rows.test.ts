/** Products and stock from a file or from quick entry: each row is saved completely or not at all. */
import { createTestContext, type TestContext } from '../helpers/test-db';
import { packPrice, unitPrice } from '@core/common/batch-prices';
import { addDaysISO, todayLocalISO } from '@core/common/dates';
import type { BulkCreateProductInput } from '@core/types/models';

const ADMIN = 1;
let ctx: TestContext;
beforeEach(async () => { ctx = await createTestContext(); });
afterEach(() => ctx.destroy());

const later = (days: number) => addDaysISO(todayLocalISO(), days);
const row = (over: Partial<BulkCreateProductInput>): BulkCreateProductInput => ({
  name: 'Zinc', parent_unit: 'Box', child_unit: 'Strip', conversion_factor: 10,
  quantity_base: 50, expiry_date: later(400), cost_per_parent: 1000, selling_price_parent: 1500, ...over,
});
const load = (...rows: Array<Partial<BulkCreateProductInput>>) => ctx.services.product.bulkCreate(rows.map(row), ADMIN);
const product = async (name: string) => (await ctx.services.product.search(name))[0];
const batches = async (id: number) => (await ctx.services.batch.getByProduct(id)).sort((a, b) => a.id - b.id);
const prices = async (id: number) => (await batches(id)).map((b) => [packPrice(b), unitPrice(b)]);
const names = async () => ({
  products: (await ctx.services.product.getAll()).map((p) => p.name).sort(),
  categories: (await ctx.services.category.getAll()).map((c) => c.name),
});
const audited = async (action: string) => (await ctx.services.audit.getAll({ action })).data;

describe('a row that cannot be saved', () => {
  it('leaves nothing behind, and the others are saved', async () => {
    const before = await names();
    const results = await load(
      { name: 'Good' },
      { name: 'No cost', category_name: 'Only here', cost_per_parent: 0 },
      { name: 'Half a strip', quantity_base: 2.5 },
      { name: 'Below zero', quantity_base: -3 },
      { name: 'No pack size', conversion_factor: 0 },
      { name: '  ' },
      { name: 'Also good' },
    );
    expect(results.map((r) => r.success)).toEqual([true, false, false, false, false, false, true]);
    expect(results[1].error).toBe('Cost per base unit must be a positive number');
    expect(results[5].error).toBe('Product name is required');
    expect(await names()).toEqual({ products: [...before.products, 'Also good', 'Good'].sort(), categories: before.categories });
  });

  it('writes nothing into the audit log except the summary', async () => {
    await load({ name: 'Zinc', selling_price_parent: 1500, batch_number: 'A' });
    const zinc = await product('Zinc');
    const [failed] = await load({ product_id: zinc.id, selling_price_parent: 2000, batch_number: 'A' });
    expect(failed).toMatchObject({ success: false, error: 'Batch number "A" already exists for "Zinc". Use another number.' });
    expect(await audited('PROPAGATE_SELLING_PRICE')).toEqual([]);
    const [summary] = await audited('BULK_CREATE_PRODUCTS');
    expect(JSON.parse(summary.new_values!)).toMatchObject({ count: 0, failedCount: 1, errors: [expect.stringContaining('Batch number "A"')] });
  });
});

describe('a product that exists already', () => {
  it('is found by barcode, then by name, and gets what it lacks', async () => {
    await load({ name: 'Zinc Forte', barcode: '622', quantity_base: 0 }, { name: 'Panadol', quantity_base: 0 });
    const results = await load({ name: 'ZN FRT', barcode: '622' }, { name: ' panadol ', barcode: '777', category_name: 'Pain', generic_name: 'Paracetamol' });
    const [zinc, panadol] = [await product('Zinc Forte'), await product('Panadol')];
    expect(results.map((r) => r.id)).toEqual([zinc.id, panadol.id]);
    expect(panadol).toMatchObject({ barcode: '777', category_name: 'Pain', generic_name: 'Paracetamol' });
    expect((await names()).products).not.toContain('ZN FRT');
  });

  it('does not take a barcode that belongs to another product', async () => {
    await load({ name: 'Zinc', barcode: '622', quantity_base: 0 }, { name: 'Panadol', quantity_base: 0 });
    const panadol = await product('Panadol');
    await load({ product_id: panadol.id, name: 'Panadol', barcode: '622' });
    expect((await product('Panadol')).barcode).toBeNull();
    expect((await ctx.services.product.findByBarcode('622'))?.name).toBe('Zinc');
  });

  it('gets the stock in its own packs when the file counts in others', async () => {
    await load({ name: 'Zinc', conversion_factor: 3, quantity_base: 0 });
    const zinc = await product('Zinc');
    await load({ name: 'Zinc', conversion_factor: 10, quantity_base: 50, cost_per_parent: 1000, selling_price_parent: 1500 }); // 5 boxes of 10
    const [batch] = await batches(zinc.id);
    expect(batch).toMatchObject({ quantity_base: 50, cost_per_parent: 300, cost_per_child: 100 });
    expect(await prices(zinc.id)).toEqual([[450, 150]]);
  });

  it('sells all its stock at the new price, unless the row says otherwise', async () => {
    await load({ name: 'Zinc', selling_price_parent: 1500 });
    const zinc = await product('Zinc');
    await load({ name: 'Zinc', selling_price_parent: 1800, selling_price_child: 200, keep_other_prices: true });
    expect(await prices(zinc.id)).toEqual([[1500, 150], [1800, 200]]);
    await load({ product_id: zinc.id, selling_price_parent: 2000 });
    expect(await prices(zinc.id)).toEqual([[2000, 200], [2000, 200], [2000, 200]]);
    expect(await audited('PROPAGATE_SELLING_PRICE')).toHaveLength(1);
  });

  it('keeps its price when the row has none', async () => {
    await load({ name: 'Zinc', selling_price_parent: 1500, selling_price_child: 170 });
    await load({ name: 'Zinc', selling_price_parent: undefined, cost_per_parent: 1100 });
    expect(await prices((await product('Zinc')).id)).toEqual([[1500, 170], [1500, 170]]);
  });

  it('cannot be a deleted one', async () => {
    await load({ name: 'Zinc', quantity_base: 0 });
    const zinc = await product('Zinc');
    await ctx.services.product.delete(zinc.id, ADMIN);
    const [result] = await load({ product_id: zinc.id });
    expect(result).toMatchObject({ success: false, error: '"Zinc" has been deleted, so nothing can be received for it' });
  });
});

describe('a row that updates its product', () => {
  const old = { name: 'Zinc', generic_name: 'Zn', usage_instructions: 'Daily', min_stock_level: 5, category_name: 'Minerals', barcode: '622', batch_number: 'A' };

  it('replaces the generic name, instructions, minimum stock and price, and nothing else', async () => {
    await load(old, { ...old, batch_number: 'B', keep_other_prices: true, selling_price_parent: 1600 });
    const { id } = await product('Zinc');
    const [result] = await load({
      product_id: id, name: 'ZINC 20', update: true, quantity_base: 0, selling_price_parent: 1900, selling_price_child: 210,
      generic_name: 'Zinc sulphate', usage_instructions: 'Twice a day', min_stock_level: 8, category_name: 'Vitamins', barcode: '999', conversion_factor: 10,
    });
    expect(result).toMatchObject({ success: true, id, created: false });
    expect(await product('Zinc')).toMatchObject({
      name: 'Zinc', generic_name: 'Zinc sulphate', usage_instructions: 'Twice a day', min_stock_level: 8, category_name: 'Minerals', barcode: '622',
    });
    expect(await prices(id)).toEqual([[1900, 210], [1900, 210]]);
    const [entry] = await audited('UPDATE_PRODUCT');
    expect([JSON.parse(entry.old_values!), JSON.parse(entry.new_values!)]).toEqual([
      { generic_name: 'Zn', usage_instructions: 'Daily', min_stock_level: 5 },
      { generic_name: 'Zinc sulphate', usage_instructions: 'Twice a day', min_stock_level: 8 },
    ]);
  });

  it('leaves alone what the file does not say, and logs nothing when nothing changes', async () => {
    await load(old);
    const { id } = await product('Zinc');
    await load({ product_id: id, update: true, quantity_base: 0, selling_price_parent: undefined, min_stock_level: undefined });
    await load({ ...old, product_id: id, update: true, quantity_base: 0 });
    expect(await product('Zinc')).toMatchObject({ generic_name: 'Zn', usage_instructions: 'Daily', min_stock_level: 5, selling_price: 1500 });
    expect([await audited('UPDATE_PRODUCT'), await audited('BULK_UPDATE_BATCH_PRICES')]).toEqual([[], []]);
  });

  it('prices the packs of the product when the file counts in others', async () => {
    await load({ ...old, conversion_factor: 3, selling_price_parent: 400 });
    const { id } = await product('Zinc');
    await load({ product_id: id, update: true, quantity_base: 0, conversion_factor: 10, selling_price_parent: 1500 });
    expect(await prices(id)).toEqual([[450, 150]]);
  });

  it('is undone completely when it fails', async () => {
    await load(old);
    const { id } = await product('Zinc');
    const [failed] = await load({ ...old, product_id: id, update: true, generic_name: 'New', selling_price_parent: 2000 }); // batch A again
    expect(failed.error).toBe('Batch number "A" already exists for "Zinc". Use another number.');
    expect(await product('Zinc')).toMatchObject({ generic_name: 'Zn', selling_price: 1500 });
  });
});

describe('a new product', () => {
  it('gets its category, whatever its capitals', async () => {
    const { id } = await ctx.services.category.create('Vitamins', ADMIN);
    await load({ name: 'Zinc', category_name: 'VITAMINS' }, { name: 'Panadol', category_name: 'Herbal Teas' }, { name: 'Brufen', category_name: 'herbal teas' });
    expect((await product('Zinc')).category_id).toBe(id);
    expect((await product('Brufen')).category_name).toBe('Herbal Teas');
    expect((await names()).categories.filter((c) => /^(herbal teas|vitamins)$/i.test(c))).toHaveLength(2);
  });

  it('has a small unit only when there is one', async () => {
    await load({ name: 'Syrup', child_unit: undefined, conversion_factor: 1, quantity_base: 4 });
    const syrup = await product('Syrup');
    expect(syrup).toMatchObject({ parent_unit: 'Box', child_unit: '', conversion_factor: 1 });
    expect(await prices(syrup.id)).toEqual([[1500, 1500]]);
  });

  it('is priced at cost plus the usual markup when the file has no price', async () => {
    await ctx.services.settings.set('default_markup_percent', '35', ADMIN);
    await load({ name: 'Zinc', selling_price_parent: undefined });
    expect(await prices((await product('Zinc')).id)).toEqual([[1350, 135]]);
  });
});
