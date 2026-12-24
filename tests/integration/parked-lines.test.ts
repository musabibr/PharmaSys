/** Invoice lines parked for later, and lines whose pack is not the product's. */
import { createTestContext, type TestContext } from '../helpers/test-db';
import { ADMIN } from '../helpers/till';

let ctx: TestContext;
let productId: number;
beforeEach(async () => {
  ctx = await createTestContext();
  productId = (await ctx.services.product.create({
    name: 'Panadol Extra', barcode: '622100', parent_unit: 'Box', child_unit: 'Strip', conversion_factor: 3,
  } as never, ADMIN)).id;
});
afterEach(() => ctx.destroy());

const received = () => ctx.repos.base.getAll(
  `SELECT b.product_id, b.quantity_base, b.cost_per_parent, b.selling_price_parent, b.selling_price_child, i.line_total
   FROM batches b JOIN products p ON p.id = b.product_id JOIN purchase_items i ON i.batch_id = b.id
   WHERE p.name LIKE 'PANADOL EX%' ORDER BY b.id`);
const boxOf10 = { parent_unit: 'Box', child_unit: 'Strip', conversion_factor: 10 };
const line = (over: object) => ({ quantity: 2, cost_per_parent: 10000, selling_price_parent: 12000, selling_price_child: 1200, expiry_date: '2028-05-31', ...over });
const buy = (over: object) => ctx.services.purchase.createPurchase({
  purchase_date: '2026-12-01', total_amount: 20000, payment_plan: { type: 'full', payment_method: 'cash' }, ...over,
} as never, ADMIN);
/** 2 boxes of 10 are 20 strips: 6.67 boxes of 3 at three tenths of the cost and price. */
const twentyStrips = { quantity_base: 20, cost_per_parent: 3000, selling_price_parent: 3600, selling_price_child: 1200, line_total: 20000 };

describe('a box of 10 strips, for a product known as a box of 3', () => {
  it('is 20 strips when the invoice describes the product (found by its barcode)', async () => {
    await buy({ items: [line({ new_product: { name: 'PANADOL EX 500', barcode: '622100', ...boxOf10 } })] });
    expect(await received()).toEqual([{ product_id: productId, ...twentyStrips }]);
  });

  it('is 20 strips when the line names the product and its own units', async () => {
    await buy({ items: [line({ product_id: productId, line_units: boxOf10 })] });
    expect(await received()).toEqual([{ product_id: productId, ...twentyStrips }]);
  });

  it('is taken as given without units, or when the product takes them', async () => {
    await buy({ items: [line({ product_id: productId })] });
    await buy({ items: [line({ product_id: productId, line_units: boxOf10, product_units: { ...boxOf10, rescale_stock: 'keep_units' } })] });
    expect((await received()).map((b) => (b as { quantity_base: number }).quantity_base)).toEqual([6, 20]);
  });
});

it('receives a parked line for the product it was matched to', async () => {
  const { id } = await buy({ pending_items: [{ raw_data: JSON.stringify({ name: 'PANADOL EX 500', quantity: 2, costPerParent: 10000 }) }] });
  const [parked] = await ctx.services.purchase.getPendingItems(id);
  await ctx.services.purchase.completePendingItem(parked.id, line({ product_id: productId, line_units: boxOf10 }) as never, ADMIN);
  expect(await received()).toEqual([{ product_id: productId, ...twentyStrips }]);
  expect((await ctx.services.purchase.getById(id)).total_amount).toBe(20000);
});

it('refuses goods for a deleted product, which nobody would see', async () => {
  await ctx.services.product.delete(productId, ADMIN);
  await expect(buy({ items: [line({ product_id: productId })] })).rejects.toThrow('has been deleted');
  expect(await received()).toEqual([]);
});
