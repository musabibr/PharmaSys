/** New goods set the price of the product's other batches, unless someone set a price by hand. */
import { createTestContext, type TestContext } from '../helpers/test-db';
import type { Batch } from '@core/types/models';
import { addDaysISO, todayLocalISO } from '@core/common/dates';

const ADMIN = 1;
let ctx: TestContext;
beforeEach(async () => { ctx = await createTestContext(); });
afterEach(() => ctx.destroy());

const day = (days: number) => addDaysISO(todayLocalISO(), days);
const newProduct = (name = 'Panadol') => ctx.services.product.create({ name, parent_unit: 'Box', child_unit: 'Strip', conversion_factor: 3 }, ADMIN);
const deliver = (product_id: number, price: number, expiry = day(700)) => ctx.services.batch.create({
  product_id, expiry_date: expiry, quantity_base: 30, cost_per_parent: 1000, selling_price_parent: price,
}, ADMIN);
const batch = (id: number) => ctx.services.batch.getById(id);
/** What the till charges for a box and for a strip. */
const charged = (b: Batch) => [b.selling_price_parent_override || b.selling_price_parent, b.selling_price_child_override || b.selling_price_child];

/** A form that sends back every price it shows, changed or not. */
async function saveForm(id: number, change: { expiry_date?: string; quantity_base?: number; price?: number; childPrice?: number; reason?: string }) {
  const b = await batch(id);
  const [parent, child] = charged(b);
  const price = change.price ?? parent;
  return ctx.services.batch.update(id, {
    version: b.version,
    expiry_date: change.expiry_date ?? b.expiry_date,
    quantity_base: change.quantity_base ?? b.quantity_base,
    cost_per_parent: b.cost_per_parent,
    selling_price_parent: price || null,
    selling_price_parent_override: price || null,
    cost_per_child_override: b.cost_per_child_override || b.cost_per_child || 0,
    selling_price_child_override: change.childPrice ?? child ?? 0,
    ...(change.reason && { reason: change.reason }),
  } as never, ADMIN);
}

describe('a batch follows the price of the newest delivery', () => {
  it('after its expiry date was corrected', async () => {
    const product = await newProduct();
    const old = await deliver(product.id, 1500);
    await saveForm(old.id, { expiry_date: day(300) });
    await deliver(product.id, 1800);
    expect(charged(await batch(old.id))).toEqual([1800, 600]);
  });

  it('after a new price for the whole product and a corrected expiry date', async () => {
    const product = await newProduct();
    const old = await deliver(product.id, 1500);
    await ctx.services.batch.updateSellingPricesByProduct(product.id, 1650, null, ADMIN);
    await saveForm(old.id, { expiry_date: day(300) });
    await deliver(product.id, 1800);
    expect(charged(await batch(old.id))).toEqual([1800, 600]);
  });

  it('after another pack size and a corrected quantity', async () => {
    const product = await newProduct();
    const old = await deliver(product.id, 1500);
    await ctx.services.product.update(product.id, { conversion_factor: 10 }, ADMIN);
    await saveForm(old.id, { quantity_base: 25, reason: 'counted' });
    await deliver(product.id, 6000);
    expect(charged(await batch(old.id))).toEqual([6000, 600]);
  });

  it('when it had no price yet', async () => {
    const product = await newProduct();
    const old = await deliver(product.id, 1500);
    await ctx.repos.base.run(`UPDATE batches SET selling_price_parent = 0, selling_price_parent_override = 0,
      selling_price_child = NULL, selling_price_child_override = 0 WHERE id = ?`, [old.id]); // as older versions left it
    await saveForm(old.id, { expiry_date: day(300) });
    await deliver(product.id, 1800);
    expect(charged(await batch(old.id))).toEqual([1800, 600]);
  });

  it('but keeps a price that was set by hand, also when something else is changed later', async () => {
    const product = await newProduct();
    const old = await deliver(product.id, 1500);
    await deliver(product.id, 1500);
    await saveForm(old.id, { price: 1200, childPrice: 400 });
    await saveForm(old.id, { expiry_date: day(300) });
    await deliver(product.id, 1800);
    expect(charged(await batch(old.id))).toEqual([1200, 400]);
  });
});

describe('a price set by hand', () => {
  it('is replaced by a new batch only on request, together with the rest or not at all', async () => {
    const { id } = await newProduct();
    const [first, byHand] = [await deliver(id, 1500), await deliver(id, 1500)];
    await saveForm(byHand.id, { price: 1900, childPrice: 700 });
    const next = (batch_number: string, selling_price_child?: number) => ctx.services.batch.create({
      product_id: id, batch_number, expiry_date: day(700), quantity_base: 30, cost_per_parent: 1000,
      selling_price_parent: 2100, selling_price_child, replace_own_prices: true,
    }, ADMIN);
    const added = await next('N1', 750);
    for (const b of [first, byHand, added]) expect(charged(await batch(b.id))).toEqual([2100, 750]);
    expect((await batch(byHand.id)).price_manually_set_at).toBeNull();

    await saveForm(byHand.id, { price: 1900 });
    await expect(next('N1')).rejects.toThrow('already exists');
    expect(charged(await batch(byHand.id))[0]).toBe(1900);
  });
});

describe('correcting the newest batch', () => {
  it('leaves the prices of the others alone when its price stays the same', async () => {
    // An import from Excel keeps the price of every batch in the file.
    await ctx.services.product.bulkCreate([
      { name: 'Amoxil', parent_unit: 'Box', child_unit: 'Strip', conversion_factor: 3, quantity_base: 30, expiry_date: day(400), cost_per_parent: 1000, selling_price_parent: 1500, keep_other_prices: true },
      { name: 'Amoxil', parent_unit: 'Box', child_unit: 'Strip', conversion_factor: 3, quantity_base: 30, expiry_date: day(800), cost_per_parent: 1000, selling_price_parent: 1800, keep_other_prices: true },
    ] as never, ADMIN);
    const [first, second] = (await ctx.services.batch.getByProduct((await ctx.services.product.search('Amoxil'))[0].id)).sort((a, b) => a.id - b.id);
    expect([charged(first), charged(second)]).toEqual([[1500, 500], [1800, 600]]);
    await saveForm(second.id, { expiry_date: day(750) });
    expect(charged(await batch(first.id))).toEqual([1500, 500]);
  });

  it('writes nothing about prices into the audit log then', async () => {
    const product = await newProduct();
    const old = await deliver(product.id, 1500);
    await ctx.services.batch.updateSellingPricesByProduct(product.id, 1650, null, ADMIN);
    await saveForm(old.id, { expiry_date: day(300) });
    const { data: [entry] } = await ctx.services.audit.getAll({ action: 'UPDATE_BATCH' });
    expect(Object.keys(JSON.parse(entry.new_values!))).toEqual(['expiry_date']);
  });

  it('gives the others its new price', async () => {
    const product = await newProduct();
    const old = await deliver(product.id, 1500);
    const newest = await deliver(product.id, 1500);
    await saveForm(newest.id, { price: 2100, childPrice: 700 });
    expect(charged(await batch(old.id))).toEqual([2100, 700]);
  });
});

describe('one price for the whole product', () => {
  const setPrice = async (id: number, pack: number, unit: number | null = null) => (await ctx.services.batch.updateSellingPricesByProduct(id, pack, unit, ADMIN)).updated;
  const logged = async () => (await ctx.services.audit.getAll({ action: 'BULK_UPDATE_BATCH_PRICES' })).data
    .map((e) => [JSON.parse(e.old_values!), JSON.parse(e.new_values!)]);

  it('is in whole pounds', async () => {
    const { id } = await newProduct();
    const b = await deliver(id, 1500);
    await setPrice(id, 1650.4, 599.6);
    expect(charged(await batch(b.id))).toEqual([1650, 600]);
  });

  it.each([[0, null], [-5, null], [0.4, null], [NaN, null], [900, -1]])('cannot be %p (%p for a small unit)', async (pack, unit) => {
    const { id } = await newProduct();
    const b = await deliver(id, 1500);
    await expect(setPrice(id, pack, unit)).rejects.toThrow(/Selling price must be a positive number|Small-unit price cannot be negative/);
    await expect(ctx.services.batch.applyManualPriceUpdate([{ product_id: id, selling_price_parent: pack, selling_price_child: unit ?? undefined }], ADMIN))
      .rejects.toThrow(/Selling price must be a positive number|Small-unit price cannot be negative/);
    expect(charged(await batch(b.id))).toEqual([1500, 500]);
  });

  it('is refused for a product that does not exist', async () => {
    await expect(setPrice(9999, 100)).rejects.toThrow('Product with ID 9999 not found');
  });

  it('counts and logs only what changes, with the price before', async () => {
    const { id } = await newProduct();
    const [old, same] = [await deliver(id, 1500), await deliver(id, 1500)];
    await ctx.repos.base.run('UPDATE batches SET selling_price_parent = 1400, selling_price_parent_override = 0 WHERE id = ?', [old.id]);
    expect(await setPrice(id, 1500)).toBe(1);
    expect(await setPrice(id, 1500)).toBe(0);
    expect((await batch(same.id)).version).toBe(same.version);
    expect(await logged()).toEqual([[
      { selling_price_parent: 1400, selling_price_child: 500 },
      { selling_price_parent: 1500, selling_price_child: 500, updated_count: 1 },
    ]]);
  });

  it('reaches a batch without a price, and one priced by hand', async () => {
    const { id } = await newProduct();
    const [none, byHand] = [await deliver(id, 1500), await deliver(id, 1500)];
    await ctx.repos.base.run('UPDATE batches SET selling_price_parent = 0, selling_price_child = 0, selling_price_parent_override = 0, selling_price_child_override = 0 WHERE id = ?', [none.id]);
    await saveForm(byHand.id, { price: 1800 });
    await saveForm(none.id, { price: 1700 });
    expect(await setPrice(id, 1800)).toBe(2);
    await deliver(id, 2100);
    expect([charged(await batch(none.id)), charged(await batch(byHand.id))]).toEqual([[2100, 700], [2100, 700]]);
  });
});
