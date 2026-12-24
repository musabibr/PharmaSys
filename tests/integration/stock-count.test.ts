/**
 * Stock counts. The shop keeps selling while the shelves are counted, so a
 * count is compared with the stock at the moment it is recorded.
 */
import { createTestContext, type TestContext } from '../helpers/test-db';
import { ADMIN, cartLine, createTill } from '../helpers/till';

let ctx: TestContext;
let till: ReturnType<typeof createTill>;

beforeEach(async () => {
  ctx = await createTestContext();
  till = createTill(ctx);
});
afterEach(() => ctx.destroy());

const stockOf = async (productId: number) =>
  (await ctx.services.batch.getByProduct(productId)).reduce((s, b) => s + b.quantity_base, 0);

/** Start a count of these products; `count` records what is on the shelf. */
async function startCount(...productIds: number[]) {
  const { id } = await ctx.services.cycleCount.create({ name: 'Count' }, ADMIN);
  const started = await ctx.services.cycleCount.start(id, ADMIN, productIds);
  const itemOf = (productId: number) => started.items!.find((i) => i.product_id === productId)!.id;
  return {
    id,
    started,
    count: (productId: number, quantity: number) => ctx.services.cycleCount.recordCount(itemOf(productId), quantity, ADMIN),
    complete: () => ctx.services.cycleCount.complete(id, true, ADMIN),
  };
}

describe('counting while the shop is open', () => {
  it('keeps a correct count correct when stock is sold afterwards', async () => {
    const { product } = await till.stock({ price: 100, batches: [100] });
    const c = await startCount(product.id);
    await c.count(product.id, 100);
    await till.sell([cartLine(product.id, { unit_price: 100, quantity: 10 })]);
    await c.complete();
    expect(await stockOf(product.id)).toBe(90);
  });

  it('does not take a sale before the count for a loss', async () => {
    const { product } = await till.stock({ price: 100, batches: [100] });
    const c = await startCount(product.id);
    await till.sell([cartLine(product.id, { unit_price: 100, quantity: 10 })]);
    await c.count(product.id, 90);
    const [item] = (await ctx.services.cycleCount.getById(c.id)).items!;
    expect(item).toMatchObject({ system_quantity: 90, counted_quantity: 90, variance: 0 });
    await c.complete();
    expect(await stockOf(product.id)).toBe(90);
  });

  it('books a real loss once, whatever is sold later', async () => {
    const { product } = await till.stock({ price: 100, batches: [60, 40] });
    const c = await startCount(product.id);
    await c.count(product.id, 95);
    await till.sell([cartLine(product.id, { unit_price: 100, quantity: 10 })]);
    await c.complete();
    expect(await stockOf(product.id)).toBe(85);
    const { data } = await ctx.services.batch.getAdjustments({ product_id: product.id });
    expect(data.map((a) => a.quantity_base)).toEqual([5]);
  });
});

it('keeps what was counted when the pack size changes', async () => {
  const { product } = await till.stock({ cf: 1, price: 1000, cost: 500, batches: [5] });
  const c = await startCount(product.id);
  await c.count(product.id, 4); // boxes
  await ctx.services.product.update(product.id, { conversion_factor: 10, rescaleStock: 'keep_packs' } as any, ADMIN);
  const [item] = (await ctx.services.cycleCount.getById(c.id)).items!;
  expect(item).toMatchObject({ counted_quantity: 40, system_quantity: 50, variance: -10 });
  await c.complete();
  expect(await stockOf(product.id)).toBe(40);
});

describe('what a count covers', () => {
  it('is every product in stock when none are picked', async () => {
    for (let i = 0; i < 130; i++) await till.stock({ price: 100, batches: [5] });
    const inStock = ctx.repos.base.db.prepare(
      `SELECT COUNT(DISTINCT product_id) AS c FROM batches WHERE status = 'active' AND quantity_base > 0 AND expiry_date >= date('now', 'localtime')`,
    ).get() as { c: number };
    expect(inStock.c).toBeGreaterThan(130);
    const { started } = await startCount();
    expect(started.items).toHaveLength(inStock.c);
  });
});

describe('stock found on the shelf', () => {
  it('goes to a batch that can be sold, not to a quarantined one', async () => {
    const { product, batchIds } = await till.stock({ price: 100, batches: [10, 10] });
    const later = await ctx.services.batch.getById(batchIds[1]);
    await ctx.services.batch.update(batchIds[1], { status: 'quarantine', version: later.version } as any, ADMIN);
    const c = await startCount(product.id);
    await c.count(product.id, 23);
    await c.complete();
    expect((await ctx.services.batch.getById(batchIds[0])).quantity_base).toBe(13);
  });

  it('brings a sold-out batch back on sale', async () => {
    const { product, batchIds } = await till.stock({ price: 100, batches: [4] });
    await till.sell([cartLine(product.id, { unit_price: 100, quantity: 4 })]);
    const c = await startCount(product.id);
    await c.count(product.id, 2);
    await c.complete();
    expect(await ctx.services.batch.getById(batchIds[0])).toMatchObject({ quantity_base: 2, status: 'active' });
  });

  it('is refused with an explanation when the product has no batch at all', async () => {
    const { product } = await till.stock({ price: 100, batches: [] });
    const c = await startCount(product.id);
    await c.count(product.id, 3);
    await expect(c.complete()).rejects.toThrow(new RegExp(product.name));
    expect((await ctx.services.cycleCount.getById(c.id)).status).toBe('in_progress');
  });
});

describe('a closed count', () => {
  it('is booked once, also when two people end it at the same time', async () => {
    const { product } = await till.stock({ price: 100, batches: [10] });
    const c = await startCount(product.id);
    await c.count(product.id, 8);
    const results = await Promise.allSettled([c.complete(), c.complete()]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(await stockOf(product.id)).toBe(8);
  });

  it('can no longer be changed', async () => {
    const { product } = await till.stock({ price: 100, batches: [10] });
    const c = await startCount(product.id);
    await c.count(product.id, 10);
    await c.complete();
    await expect(c.count(product.id, 5)).rejects.toThrow(/completed|closed/i);
  });

  it('needs a name', async () => {
    await expect(ctx.services.cycleCount.create({ name: '  ' }, ADMIN)).rejects.toMatchObject({ statusCode: 400 });
  });
});

describe('reversing an adjustment', () => {
  async function foundFive(sellAfterwards: number) {
    const { product, batchIds } = await till.stock({ price: 100, batches: [10] });
    const c = await startCount(product.id);
    await c.count(product.id, 15);
    await c.complete();
    if (sellAfterwards) await till.sell([cartLine(product.id, { unit_price: 100, quantity: sellAfterwards })]);
    const { data: [found] } = await ctx.services.batch.getAdjustments({ product_id: product.id });
    return { batchId: batchIds[0], reverse: () => ctx.services.batch.reverseAdjustment(found.id, ADMIN) };
  }

  it('explains why it cannot when the stock is already sold', async () => {
    const { batchId, reverse } = await foundFive(12);
    await expect(reverse()).rejects.toMatchObject({
      statusCode: 422, message: expect.stringMatching(/added 5 units, but only 3 are left/),
    });
    expect((await ctx.services.batch.getById(batchId)).quantity_base).toBe(3);
  });

  it('marks the batch sold out when nothing is left', async () => {
    const { batchId, reverse } = await foundFive(10);
    await reverse();
    expect(await ctx.services.batch.getById(batchId)).toMatchObject({ quantity_base: 0, status: 'sold_out' });
  });
});
