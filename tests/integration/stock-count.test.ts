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
  expect(item).toMatchObject({ counted_quantity: 40, system_quantity: 50, variance: -10, stock_now: 50, unit_cost: 50 });
  await c.complete();
  expect(await stockOf(product.id)).toBe(40);
});

describe('what a count covers', () => {
  it('is every product with stock on hand when none are picked', async () => {
    for (let i = 0; i < 130; i++) await till.stock({ price: 100, batches: [5] });
    const { product: soldOut } = await till.stock({ price: 100, batches: [3] });
    await till.sell([cartLine(soldOut.id, { unit_price: 100, quantity: 3 })]);
    const { product: gone } = await till.stock({ price: 100, batches: [3] });
    ctx.repos.base.db.prepare('UPDATE products SET is_active = 0 WHERE id = ?').run(gone.id);
    const { product: expired } = await till.stock({ price: 100, batches: [7] });
    ctx.repos.base.db.prepare(`UPDATE batches SET expiry_date = '2020-01-31' WHERE product_id = ?`).run(expired.id);

    const { started } = await startCount();
    const products = started.items!.map((i) => i.product_id);
    expect(products.length).toBeGreaterThan(130);
    expect(new Set(products).size).toBe(products.length);
    expect(products).not.toContain(soldOut.id);
    expect(products).not.toContain(gone.id);
    // It is still on the shelf, so it has to be counted, but it can't be sold.
    expect(started.items!.find((i) => i.product_id === expired.id)).toMatchObject({ stock_now: 7, unsellable_now: 7 });
    expect(started.items!.filter((i) => i.expected_quantity === 0)).toEqual([]);
  });

  it('is chosen when it is created, and it starts at once', async () => {
    const { product: a } = await till.stock({ price: 100, batches: [5] });
    const { product: b } = await till.stock({ price: 100, batches: [6] });
    const count = await ctx.services.cycleCount.create({ name: 'Shelf', product_ids: [b.id, a.id, b.id] }, ADMIN);
    expect(count).toMatchObject({ status: 'in_progress', adjusted: null, started_at: expect.any(String) });
    expect(count.items!.map((i) => [i.product_id, i.expected_quantity, i.status])).toEqual([[a.id, 5, 'pending'], [b.id, 6, 'pending']]);
    await expect(ctx.services.cycleCount.start(count.id, ADMIN)).rejects.toThrow(/already been started/);
    await expect(ctx.services.cycleCount.create({ name: 'x', product_ids: ['1; --'] as never }, ADMIN)).rejects.toMatchObject({ statusCode: 400 });
  });

  it('grows while the shelves are counted', async () => {
    const { product: a } = await till.stock({ price: 100, batches: [5] });
    const { product: b } = await till.stock({ price: 100, batches: [6] });
    const { id, items } = await ctx.services.cycleCount.create({ name: 'Scan as you go', product_ids: [] }, ADMIN);
    expect(items).toEqual([]);
    const [row] = await ctx.services.cycleCount.addProducts(id, [a.id], ADMIN);
    await ctx.services.cycleCount.recordCount(row.id, 4, ADMIN);
    const both = await ctx.services.cycleCount.addProducts(id, [a.id, b.id], ADMIN);
    expect(both.map((i) => [i.product_id, i.counted_quantity])).toEqual([[a.id, 4], [b.id, null]]);
    expect((await ctx.services.cycleCount.getById(id)).items).toHaveLength(2);
    await expect(ctx.services.cycleCount.addProducts(id, [987654], ADMIN)).rejects.toMatchObject({ statusCode: 404 });
  });

  it('can be chosen by when the products were last counted', async () => {
    const { product: a } = await till.stock({ price: 100, batches: [5, 2] });
    const { product: b } = await till.stock({ price: 100, batches: [6] });
    const lastCounted = async () => {
      const products = await ctx.services.cycleCount.getProducts();
      return [a, b].map((p) => products.find((x) => x.id === p.id)).map((p) => [p!.on_hand, p!.last_counted_at]);
    };
    expect(await lastCounted()).toEqual([[7, null], [6, null]]);
    const c = await startCount(a.id, b.id);
    await c.count(a.id, 7);
    expect(await lastCounted()).toEqual([[7, expect.stringMatching(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/)], [6, null]]);
    await ctx.services.cycleCount.cancel(c.id, ADMIN);
    expect(await lastCounted()).toEqual([[7, null], [6, null]]);
  });
});

describe('an entry', () => {
  it('says who counted, when, and what a unit cost', async () => {
    const { product } = await till.stock({ cf: 10, price: 1000, cost: 505, batches: [30] });
    const { started } = await startCount(product.id);
    const row = await ctx.services.cycleCount.recordCount(started.items![0].id, 27, ADMIN);
    expect(row).toMatchObject({
      counted_quantity: 27, system_quantity: 30, variance: -3, status: 'counted',
      counted_by: ADMIN, counted_by_username: 'admin', counted_at: expect.any(String), unit_cost: 50.5,
    });
  });

  it('can be added to when the product is kept in two places', async () => {
    const { product } = await till.stock({ price: 100, batches: [10] });
    const { started } = await startCount(product.id);
    const itemId = started.items![0].id;
    const add = (quantity: number) => ctx.services.cycleCount.recordCount(itemId, quantity, ADMIN, { add: true });
    expect(await add(4)).toMatchObject({ counted_quantity: 4, variance: -6 });
    // Two people at the same time: neither entry gets lost.
    await Promise.all([add(5), add(1)]);
    expect(await add(0)).toMatchObject({ counted_quantity: 10, variance: 0 });
    expect(await ctx.services.cycleCount.recordCount(itemId, 3, ADMIN)).toMatchObject({ counted_quantity: 3, variance: -7 });
  });

  it('does not replace one the user has not seen', async () => {
    const { product } = await till.stock({ price: 100, batches: [10] });
    const { started } = await startCount(product.id);
    const itemId = started.items![0].id;
    const count = (quantity: number, known: string | null) => ctx.services.cycleCount.recordCount(itemId, quantity, ADMIN, { known });
    const first = await count(6, null);
    await expect(count(4, null)).rejects.toMatchObject({ statusCode: 409 });
    await expect(count(4, '2020-01-01 08:00:00')).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(await count(4, first.counted_at)).toMatchObject({ counted_quantity: 4 });
    await ctx.services.cycleCount.clearCount(itemId, ADMIN);
    expect(await count(5, first.counted_at)).toMatchObject({ counted_quantity: 5 });
  });

  it('can be taken back', async () => {
    const { product } = await till.stock({ price: 100, batches: [10] });
    const { started } = await startCount(product.id);
    const itemId = started.items![0].id;
    await ctx.services.cycleCount.recordCount(itemId, 3, ADMIN);
    expect(await ctx.services.cycleCount.clearCount(itemId, ADMIN)).toMatchObject({
      counted_quantity: null, system_quantity: null, variance: null, status: 'pending', counted_by: null, counted_at: null,
    });
  });
});

describe('ending a count', () => {
  async function halfCounted() {
    const { product: a } = await till.stock({ price: 100, cost: 60, batches: [10] });
    const { product: b } = await till.stock({ price: 100, cost: 30, batches: [10] });
    const { product: c } = await till.stock({ price: 100, cost: 10, batches: [10] });
    const count = await startCount(a.id, b.id, c.id);
    await count.count(a.id, 8);
    await count.count(b.id, 11);
    const end = (adjust: boolean, skipUncounted?: boolean) => ctx.services.cycleCount.complete(count.id, adjust, ADMIN, skipUncounted);
    const stock = async () => [await stockOf(a.id), await stockOf(b.id), await stockOf(c.id)];
    const listed = async () => (await ctx.services.cycleCount.getAll()).find((x) => x.id === count.id);
    return { id: count.id, end, stock, listed };
  }

  it('shows in the list how far it got and what it found', async () => {
    const { listed } = await halfCounted();
    expect(await listed()).toMatchObject({ products: 3, counted: 2, differences: 2, shortage_value: 120, overage_value: 30 });
  });

  it('asks before products nobody counted are left out', async () => {
    const { end, stock, listed } = await halfCounted();
    await expect(end(true)).rejects.toThrow(/1 item\(s\) have not been counted yet/);
    expect(await listed()).toMatchObject({ status: 'in_progress' });
    expect(await end(true, true)).toMatchObject({ status: 'completed', adjusted: 1 });
    expect(await stock()).toEqual([8, 11, 10]);
  });

  it('can keep the stock as it is', async () => {
    const { end, stock } = await halfCounted();
    expect(await end(false)).toMatchObject({ status: 'completed', adjusted: 0 });
    expect(await stock()).toEqual([10, 10, 10]);
  });

  it('can be cancelled, which leaves the stock alone', async () => {
    const { id, end, stock } = await halfCounted();
    expect(await ctx.services.cycleCount.cancel(id, ADMIN)).toMatchObject({ status: 'cancelled', adjusted: 0 });
    expect(await stock()).toEqual([10, 10, 10]);
    await expect(end(true, true)).rejects.toThrow(/closed/);
    await expect(ctx.services.cycleCount.cancel(id, ADMIN)).rejects.toThrow(/closed/);
    const { id: unstarted } = await ctx.services.cycleCount.create({ name: 'Never started' }, ADMIN);
    expect(await ctx.services.cycleCount.cancel(unstarted, ADMIN)).toMatchObject({ status: 'cancelled' });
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

  it('names every product without a batch, and books nothing until they have one', async () => {
    const { product: a } = await till.stock({ price: 100, batches: [] });
    const { product: b } = await till.stock({ price: 100, batches: [] });
    const { product: c } = await till.stock({ price: 100, batches: [5] });
    const count = await startCount(a.id, b.id, c.id);
    for (const p of [a, b, c]) await count.count(p.id, 1);
    await expect(count.complete()).rejects.toThrow(new RegExp(`${a.name}, ${b.name}\\.`));
    expect(await stockOf(c.id)).toBe(5);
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
    await expect(c.count(product.id, 5)).rejects.toThrow(/closed/);
    await expect(ctx.services.cycleCount.clearCount(c.started.items![0].id, ADMIN)).rejects.toThrow(/closed/);
    await expect(ctx.services.cycleCount.addProducts(c.id, [product.id], ADMIN)).rejects.toThrow(/closed/);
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
