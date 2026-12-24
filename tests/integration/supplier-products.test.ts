/** Products bought from a supplier: the query failed on every call. */
import { createTestContext, type TestContext } from '../helpers/test-db';
import { ADMIN, createTill } from '../helpers/till';
import { addDaysISO, toLocalISODate } from '@core/common/dates';

let ctx: TestContext;
let supplierId: number;
let productId: number;
const today = toLocalISODate(new Date());

beforeAll(async () => {
  ctx = await createTestContext();
  supplierId = (await ctx.services.purchase.createSupplier({ name: 'Nile Pharma' } as any, ADMIN)).id;
  ({ product: { id: productId } } = await createTill(ctx).stock({ price: 900, cf: 10, batches: [] }));
  for (const [daysAgo, cost] of [[40, 500], [5, 600], [5, 650]]) {
    await ctx.services.purchase.createPurchase({
      supplier_id: supplierId, purchase_date: addDaysISO(today, -daysAgo), total_amount: 0,
      payment_plan: { type: 'full', payment_method: 'cash' },
      items: [{ product_id: productId, quantity: 2, cost_per_parent: cost, selling_price_parent: 900, expiry_date: '06/31' }],
    } as any, ADMIN);
  }
});
afterAll(() => ctx.destroy());

const list = async (filters: object = {}) => (await ctx.services.purchase.getProductsBySupplier(supplierId, filters as any)).data;

it('lists them with the last and the previous cost', async () => {
  // Two invoices on the same day: the later line is the last cost.
  expect(await list()).toEqual([expect.objectContaining({
    product_id: productId, last_cost: 650, previous_cost: 600, total_qty_bought: 6, purchase_count: 3, supplier_count: 1,
  })]);
});

it('compares stock in small units with a minimum in boxes', async () => {
  // 60 strips are 6 boxes: enough for a minimum of 5, too little for 7.
  await ctx.services.product.update(productId, { min_stock_level: 5 } as any, ADMIN);
  expect(await list({ stock_status: 'low_stock' })).toHaveLength(0);
  await ctx.services.product.update(productId, { min_stock_level: 7 } as any, ADMIN);
  expect(await list({ stock_status: 'low_stock' })).toHaveLength(1);
  expect(await list({ preset: 'low_stock' })).toHaveLength(1);
});
