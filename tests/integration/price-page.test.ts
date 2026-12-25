/** The price page writes what was changed on it, and nothing that somebody else has changed meanwhile. */
import { createTestContext, type TestContext } from '../helpers/test-db';
import { createTill } from '../helpers/till';

let ctx: TestContext;
beforeEach(async () => { ctx = await createTestContext(); });
afterEach(() => ctx.destroy());

const FORMULA = { mode: 'markup_over_cost', percent: 20, rounding: 100 } as const;
const shown = async (id: number) => (await ctx.services.batch.previewBulkPriceUpdate(FORMULA)).find((r) => r.product_id === id)!;
const save = (...items: Array<{ product_id: number; selling_price_parent: number; selling_price_child?: number; before?: number }>) =>
  ctx.services.batch.applyManualPriceUpdate(items, 1);

it('does not put back an old price', async () => {
  const till = createTill(ctx);
  const [a, b] = [(await till.stock({ price: 1000 })).product, (await till.stock({ price: 700 })).product];
  await save({ product_id: a.id, selling_price_parent: 1500 }); // an invoice, or another computer
  await expect(save({ product_id: b.id, selling_price_parent: 800, before: 700 }, { product_id: a.id, selling_price_parent: 1100, before: 1000 }))
    .rejects.toThrow(`The price of "${a.name}" was changed to 1500 by somebody else`);
  expect([(await shown(a.id)).current_sell, (await shown(b.id)).current_sell]).toEqual([1500, 700]);

  await save({ product_id: a.id, selling_price_parent: 1100, before: 1500 });
  expect((await shown(a.id)).current_sell).toBe(1100);
});

it('takes a whole page of new prices back, also those set by hand', async () => {
  const { product, batchIds } = await createTill(ctx).stock({ price: 900, cf: 3, batches: [30, 60] });
  await ctx.services.batch.update(batchIds[1], { selling_price_parent_override: 1000, selling_price_child_override: 350 }, 1);
  const before = await ctx.repos.batch.getByProduct(product.id);
  const { undo_id, updatedBatches } = await save({ product_id: product.id, selling_price_parent: 1200, selling_price_child: 410 });
  expect(updatedBatches).toBe(2);
  expect(await shown(product.id)).toMatchObject({ current_sell: 1200, current_sell_child: 410 });

  await ctx.services.batch.undo(undo_id, 1);
  const prices = (rows: typeof before) => rows.map(({ selling_price_parent_override: p, selling_price_child_override: c, selling_price_parent: s, price_manually_set_at: at }) => [s, p, c, at]);
  expect(prices(await ctx.repos.batch.getByProduct(product.id))).toEqual(prices(before));
});
