/**
 * Changing how many small units a box holds must not change what one of them
 * sells for or costs, nor leave the till on the old box price.
 */
import { createTestContext, type TestContext } from '../helpers/test-db';
import { ADMIN, cartLine, createTill } from '../helpers/till';
import { Money } from '@core/common/money';
import type { Batch } from '@core/types/models';

let ctx: TestContext;
let till: ReturnType<typeof createTill>;

beforeAll(async () => {
  ctx = await createTestContext();
  till = createTill(ctx);
});
afterAll(() => ctx.destroy());

/** The prices the till uses: an override wins over the base price. */
const tillPrice = (b: Batch) => ({
  box: b.selling_price_parent_override || b.selling_price_parent || 0,
  strip: b.selling_price_child_override || b.selling_price_child || 0,
});

async function resize(productId: number, conversion_factor: number, rescaleStock: 'keep_units' | 'keep_packs') {
  await ctx.services.product.update(productId, { conversion_factor, rescaleStock } as any, ADMIN);
}

describe('changing the pack size', () => {
  it('keeps the price of a strip and rescales the price of a box', async () => {
    const { product, batchIds } = await till.stock({ price: 6000, cost: 3000, cf: 3, batches: [30] });
    await resize(product.id, 10, 'keep_units');
    const batch = await ctx.services.batch.getById(batchIds[0]);
    expect(tillPrice(batch)).toEqual({ box: 20_000, strip: 2000 });
    expect(batch).toMatchObject({ quantity_base: 30, cost_per_parent: 10_000, cost_per_child: 1000 });
  });

  it('sells a box at the new price', async () => {
    const { product, batchIds } = await till.stock({ price: 6000, cf: 3, batches: [30] });
    await resize(product.id, 10, 'keep_units');
    const [batch] = await ctx.services.batch.getAvailable(product.id);
    const { sale } = await till.sell([cartLine(product.id, { unit_price: tillPrice(batch).box })]);
    expect(sale.total_amount).toBe(20_000);
    expect((await ctx.services.batch.getById(batchIds[0])).quantity_base).toBe(20);
  });

  it('keeps the price of a box when the number of boxes is kept', async () => {
    const { product, batchIds } = await till.stock({ price: 20_000, cost: 10_000, cf: 10, batches: [20] });
    await resize(product.id, 3, 'keep_packs');
    const batch = await ctx.services.batch.getById(batchIds[0]);
    // Whole SDG, rounded down: 6,666.67 can't be paid.
    expect(tillPrice(batch)).toEqual({ box: 20_000, strip: 6666 });
    expect(batch).toMatchObject({ quantity_base: 6, cost_per_child: 3333.333 });
  });

  it.each([[0.072, 3], [1.005, 1], [20, 3], [12.75, 12], [1234.567, 30]])('shares out a cost of %d among %d like the rest of the app', async (cost, cf) => {
    const { product, batchIds } = await till.stock({ price: 5000, cost, cf: 7, batches: [7] });
    await resize(product.id, cf, 'keep_packs');
    const { cost_per_parent, cost_per_child } = await ctx.services.batch.getById(batchIds[0]);
    expect([cost_per_parent, cost_per_child]).toEqual([cost, Money.costPerChild(cost, cf)]);
  });

  it('covers sold-out batches, which a return can put back on sale', async () => {
    const { product, batchIds } = await till.stock({ price: 1000, cf: 10, batches: [10] });
    const { sale } = await till.sell([cartLine(product.id, { unit_price: 1000 })]);
    await resize(product.id, 5, 'keep_packs');
    await till.giveBack(sale.id, batchIds[0], 1);
    const batch = await ctx.services.batch.getById(batchIds[0]);
    expect(batch.status).toBe('active');
    expect(tillPrice(batch)).toEqual({ box: 1000, strip: 200 });
  });

  it('rescales a price someone set by hand as well', async () => {
    const { product, batchIds } = await till.stock({ price: 6000, cf: 3, batches: [30] });
    const before = await ctx.services.batch.getById(batchIds[0]);
    await ctx.services.batch.update(batchIds[0], {
      selling_price_parent: 7500, selling_price_parent_override: 7500, version: before.version,
    } as any, ADMIN);
    await resize(product.id, 10, 'keep_units');
    expect(tillPrice(await ctx.services.batch.getById(batchIds[0]))).toEqual({ box: 25_000, strip: 2500 });
  });
});
