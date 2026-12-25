/** Goods coming in with an invoice: what they cost at the till, and what happens to the stock already there. */
import { createTestContext, type TestContext } from '../helpers/test-db';
import { packPrice, unitPrice } from '@core/common/batch-prices';
import type { CreatePurchaseItemInput } from '@core/types/models';
import { addDaysISO, todayLocalISO } from '@core/common/dates';

const ADMIN = 1;
let ctx: TestContext;
beforeEach(async () => { ctx = await createTestContext(); });
afterEach(() => ctx.destroy());

const day = (days: number) => addDaysISO(todayLocalISO(), days);

async function productInStock(price = 1500, unit?: number) {
  const product = await ctx.services.product.create({ name: 'Panadol', parent_unit: 'Box', child_unit: 'Strip', conversion_factor: 3 }, ADMIN);
  const batch = await ctx.services.batch.create({
    product_id: product.id, expiry_date: day(300), quantity_base: 30, cost_per_parent: 1000, selling_price_parent: price, selling_price_child: unit,
  }, ADMIN);
  return { product, batch };
}
const invoice = (...lines: Array<Partial<CreatePurchaseItemInput>>) => ctx.services.purchase.createPurchase({
  purchase_date: day(0), total_amount: 11000, payment_plan: { type: 'full' },
  items: lines.map((line) => ({ quantity: 10, cost_per_parent: 1100, expiry_date: day(700), ...line }) as CreatePurchaseItemInput),
}, ADMIN);
/** What the till charges for a box and a strip of each batch, oldest batch first. */
const prices = async (productId: number) => (await ctx.services.batch.getByProduct(productId))
  .sort((a, b) => a.id - b.id).map((b) => [packPrice(b), unitPrice(b)]);

describe('an invoice line without a selling price', () => {
  it('keeps the price of today while that earns the usual markup, also for small units', async () => {
    const { product } = await productInStock(1500, 520);
    await invoice({ product_id: product.id });
    expect(await prices(product.id)).toEqual([[1500, 520], [1500, 520]]);
  });

  it('keeps the last price when the product is sold out', async () => {
    const { product, batch } = await productInStock(1500, 520);
    await ctx.repos.base.run("UPDATE batches SET quantity_base = 0, status = 'sold_out' WHERE id = ?", [batch.id]);
    expect(await ctx.services.product.getById(product.id)).toMatchObject({ selling_price: 1500, selling_price_child: 520, total_stock_base: 0 });
    await invoice({ product_id: product.id });
    expect((await prices(product.id))[1]).toEqual([1500, 520]);
  });

  it.each([['left out', undefined], ['0', 0]])('(%s) otherwise gets the cost plus the usual markup', async (_, selling_price_parent) => {
    const { product } = await productInStock(1200);
    const { id } = await invoice({ product_id: product.id, selling_price_parent });
    expect(await prices(product.id)).toEqual([[1320, 440], [1320, 440]]);
    const [line] = (await ctx.services.purchase.getById(id)).items!;
    expect(line.selling_price_parent).toBe(1320);
  });

  it('uses the markup from Settings', async () => {
    const { product } = await productInStock();
    await ctx.services.settings.set('default_markup_percent', '50', ADMIN);
    await invoice({ product_id: product.id });
    expect((await prices(product.id))[1]).toEqual([1650, 550]);
  });

  it('for a new product too', async () => {
    await invoice({ new_product: { name: 'Zinc', parent_unit: 'Bottle' } });
    const [product] = await ctx.services.product.search('Zinc');
    expect(await prices(product.id)).toEqual([[1320, 1320]]);
  });
});

it('a negative price is refused with a message that names the product', async () => {
  const { product } = await productInStock();
  await expect(invoice({ product_id: product.id, selling_price_parent: -5 })).rejects.toMatchObject({
    message: 'Selling price of "Panadol" must be a non-negative number', statusCode: 400,
  });
  expect(await prices(product.id)).toEqual([[1500, 500]]);
});

it('a line without quantity or cost is refused with a message that names the product', async () => {
  const { product } = await productInStock();
  const good = { new_product: { name: 'Zinc' } };
  await expect(invoice(good, { product_id: product.id, quantity: 0 })).rejects.toThrow('Item quantity must be greater than 0 for "Panadol"');
  await expect(invoice(good, { product_id: product.id, cost_per_parent: 0 })).rejects.toThrow('Item cost must be greater than 0 for "Panadol"');
});

describe('a selling price corrected on the invoice', () => {
  async function delivered(line: Partial<CreatePurchaseItemInput> = {}) {
    const { product, batch } = await productInStock();
    const { id } = await invoice({ product_id: product.id, selling_price_parent: 1800, ...line });
    const [item] = (await ctx.services.purchase.getById(id)).items!;
    return { product, batch, item };
  }

  it('reaches the till, which sells the older stock first', async () => {
    const { product, item } = await delivered();
    expect(await prices(product.id)).toEqual([[1800, 600], [1800, 600]]);
    await ctx.services.purchase.updatePurchaseItem(item.id, { selling_price_parent: 2100 }, ADMIN);
    expect(await prices(product.id)).toEqual([[2100, 700], [2100, 700]]);
  });

  it('stays with its own batch once there is a newer delivery', async () => {
    const { product, item } = await delivered();
    await invoice({ product_id: product.id, selling_price_parent: 2400 });
    await ctx.services.purchase.updatePurchaseItem(item.id, { selling_price_parent: 2100 }, ADMIN);
    expect(await prices(product.id)).toEqual([[2400, 800], [2100, 700], [2400, 800]]);
  });

  it('cannot be emptied', async () => {
    const { product, item } = await delivered();
    await expect(ctx.services.purchase.updatePurchaseItem(item.id, { selling_price_parent: 0 }, ADMIN)).rejects.toThrow('Selling price must be a positive number');
    expect(await prices(product.id)).toEqual([[1800, 600], [1800, 600]]);
  });

  it('is refused when the pack has another size by now, because the line still counts in the old one', async () => {
    const { product, item } = await delivered();
    await ctx.services.product.update(product.id, { conversion_factor: 10 }, ADMIN);
    const before = await prices(product.id);
    expect(before).toEqual([[6000, 600], [6000, 600]]);
    for (const change of [{ selling_price_parent: 2100 }, { cost_per_parent: 1200 }]) {
      await expect(ctx.services.purchase.updatePurchaseItem(item.id, change, ADMIN)).rejects.toMatchObject({
        message: 'The pack size of "Panadol" has changed since this delivery. Change the price or cost on the batch instead.', statusCode: 422,
      });
    }
    expect(await prices(product.id)).toEqual(before);
  });

  it('changes the cost of its own batch only', async () => {
    const { product, item } = await delivered();
    await ctx.services.purchase.updatePurchaseItem(item.id, { cost_per_parent: 1200 }, ADMIN);
    const batches = (await ctx.services.batch.getByProduct(product.id)).sort((a, b) => a.id - b.id);
    expect(batches.map((b) => [b.cost_per_parent, b.cost_per_child_override])).toEqual([[1000, 333.333], [1200, 400]]);
    expect(await prices(product.id)).toEqual([[1800, 600], [1800, 600]]);
  });
});

it('a box is kept under one name, whatever a form or a file calls it', async () => {
  const typed = await ctx.services.product.create({ name: 'Typed', parent_unit: 'علبة', child_unit: 'Strip', conversion_factor: 10 }, ADMIN);
  expect(typed).toMatchObject({ parent_unit: 'Box', child_unit: 'Strip' });
  const changed = await ctx.services.product.update(typed.id, { child_unit: 'علبة' }, ADMIN);
  expect(changed).toMatchObject({ parent_unit: 'Box', child_unit: 'Pack' });
  const [row] = await ctx.services.product.bulkCreate([{ name: 'From a file', parent_unit: 'علب', quantity: 2, cost_per_parent: 100, expiry_date: '2099-12-31' } as never], ADMIN);
  expect(row).toMatchObject({ success: true });
  expect(await ctx.services.product.getById(row.id!)).toMatchObject({ parent_unit: 'Box' });
});
