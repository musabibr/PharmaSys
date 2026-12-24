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
    complete: () => ctx.services.cycleCount.complete(id, { adjust: true }, ADMIN),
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

  it('takes what is missing off the batches that expire first', async () => {
    const { product, batchIds } = await till.stock({ price: 100, batches: [10, 40, 5] });
    const c = await startCount(product.id);
    await c.count(product.id, 35);
    await c.complete();
    const batches = await Promise.all(batchIds.map((id) => ctx.services.batch.getById(id)));
    expect(batches.map((b) => [b.quantity_base, b.status])).toEqual([[0, 'sold_out'], [30, 'active'], [5, 'active']]);
  });
});

describe('when the pack size changes', () => {
  const change = (id: number) => ctx.services.product.update(id, { conversion_factor: 10, rescaleStock: 'keep_packs' } as any, ADMIN);

  it('a product of an open count has to be counted again', async () => {
    const { product } = await till.stock({ cf: 1, price: 1000, cost: 500, batches: [5] });
    const c = await startCount(product.id);
    const { counted_at } = await c.count(product.id, 4);
    await change(product.id);
    const [item] = (await ctx.services.cycleCount.getById(c.id)).items!;
    expect(item).toMatchObject({ status: 'pending', counted_quantity: null, counted_at, expected_quantity: 50, stock_now: 50 });
    await expect(c.complete()).rejects.toThrow(/not been counted/);
    await ctx.services.cycleCount.complete(c.id, { adjust: true, uncounted: 'zero' }, ADMIN); // it is there, just not known how many
    expect(await stockOf(product.id)).toBe(50);
  });

  it('a finished count says what it said, in the new units', async () => {
    const { product } = await till.stock({ cf: 1, price: 1000, cost: 500, batches: [5] });
    const c = await startCount(product.id);
    await c.count(product.id, 4);
    await c.complete();
    await change(product.id);
    const [item] = (await ctx.services.cycleCount.getById(c.id)).items!;
    expect(item).toMatchObject({ counted_quantity: 40, system_quantity: 50, variance: -10, unit_cost: 50 });
    expect(await stockOf(product.id)).toBe(40);
  });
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
    expect(await count(4, first.entered_at)).toMatchObject({ counted_quantity: 4 });
    await ctx.services.cycleCount.clearCount(itemId, ADMIN);
    expect(await count(5, first.entered_at)).toMatchObject({ counted_quantity: 5 });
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
    const end = (adjust: boolean, uncounted?: 'keep' | 'zero') => ctx.services.cycleCount.complete(count.id, { adjust, uncounted }, ADMIN);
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
    expect(await end(true, 'keep')).toMatchObject({ status: 'completed', adjusted: 1 });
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
    await expect(end(true, 'keep')).rejects.toThrow(/closed/);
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

  it('waits when the product has no batch at all; the others are booked', async () => {
    const { product: a } = await till.stock({ price: 100, batches: [] });
    const { product: b } = await till.stock({ price: 100, batches: [5] });
    const count = await startCount(a.id, b.id);
    expect(await count.count(a.id, 3)).toMatchObject({ variance: 3, has_batch: 0 });
    expect(await count.count(b.id, 4)).toMatchObject({ variance: -1, has_batch: 1 });
    const { items } = await count.complete();
    expect(items!.map((i) => [i.status, i.variance])).toEqual([['counted', 3], ['verified', -1]]);
    expect([await stockOf(a.id), await stockOf(b.id)]).toEqual([0, 4]);
  });
});

describe('how a count is finished', () => {
  /** Counted 8 of 10; not counted: 10, 10 of which 3 were sold meanwhile, and one that is sold out. */
  async function half() {
    const made: number[] = [];
    for (const batches of [[10], [6, 4], [10], [2]]) made.push((await till.stock({ price: 100, cost: 60, batches })).product.id);
    await till.sell([cartLine(made[3], { unit_price: 100, quantity: 2 })]);
    const count = await startCount(...made);
    await count.count(made[0], 8);
    await till.sell([cartLine(made[2], { unit_price: 100, quantity: 3 })]);
    return { count, stocks: async () => await Promise.all(made.map(stockOf)), item: (i: number) => count.started.items!.find((x) => x.product_id === made[i])!.id };
  }
  const finish = (id: number, how: object) => ctx.services.cycleCount.complete(id, { adjust: true, ...how }, ADMIN);

  it('products nobody found are not there, unless they were sold during the count', async () => {
    const { count, stocks } = await half();
    const { items } = await finish(count.id, { uncounted: 'zero' });
    expect(await stocks()).toEqual([8, 0, 7, 0]);
    expect(items!.map((i) => [i.status, i.counted_quantity, i.variance, i.entered_at !== null])).toEqual([
      ['verified', 8, -2, true], ['verified', 0, -10, false], ['pending', null, null, false], ['pending', null, null, false],
    ]);
  });

  it('rows can be left out, and keep their stock', async () => {
    const { count, stocks, item } = await half();
    const { items } = await finish(count.id, { uncounted: 'keep', leave_out: [item(0)] });
    expect(await stocks()).toEqual([10, 10, 7, 0]);
    expect(items![0]).toMatchObject({ status: 'counted', variance: -2, left_out: 1 });
    expect((await ctx.services.cycleCount.getAll())[0]).toMatchObject({ differences: 0, shortage_value: 0 });
    expect(await ctx.services.cycleCount.getProducts()).toEqual(expect.arrayContaining([expect.objectContaining({ id: items![0].product_id, last_counted_at: null })]));
  });

  it('a device with an older version is told, instead of finishing without the adjustments', async () => {
    const { count } = await half();
    await expect(ctx.services.cycleCount.complete(count.id, { applyAdjustments: true } as never, ADMIN)).rejects.toMatchObject({ statusCode: 400 });
  });

  it('it can be opened again: every batch gets its stock back', async () => {
    const { count, stocks, item } = await half();
    const batches = async () => (await ctx.services.batch.getByProduct(count.started.items![1].product_id)).map((b) => [b.quantity_base, b.status]);
    await finish(count.id, { uncounted: 'zero' });
    const reopened = await ctx.services.cycleCount.reopen(count.id, ADMIN);
    expect(reopened).toMatchObject({ status: 'in_progress', adjusted: null, completed_at: null });
    expect(reopened.items!.map((i) => [i.status, i.counted_quantity, i.variance])).toEqual([['counted', 8, -2], ['pending', null, null], ['pending', null, null], ['pending', null, null]]);
    expect(await stocks()).toEqual([10, 10, 7, 0]);
    expect(await batches()).toEqual([[6, 'active'], [4, 'active']]);
    await ctx.services.cycleCount.recordCount(item(1), 9, ADMIN);
    await finish(count.id, { uncounted: 'keep' });
    expect(await stocks()).toEqual([8, 9, 7, 0]);
    await expect(ctx.services.cycleCount.reopen(987654, ADMIN)).rejects.toMatchObject({ statusCode: 404 });
  });

  it('found goods that were sold since stay booked when it is opened again', async () => {
    const { product } = await till.stock({ price: 100, batches: [2] });
    const c = await startCount(product.id);
    await c.count(product.id, 7);
    await c.complete();
    await till.sell([cartLine(product.id, { unit_price: 100, quantity: 6 })]);
    expect((await ctx.services.cycleCount.reopen(c.id, ADMIN)).items![0]).toMatchObject({ counted_quantity: 7 });
    expect(await stockOf(product.id)).toBe(0);
    await c.complete();
    expect(await stockOf(product.id)).toBe(1);
  });

  it('a cancelled count still has its entries', async () => {
    const { count, stocks } = await half();
    await ctx.services.cycleCount.cancel(count.id, ADMIN);
    await ctx.services.cycleCount.reopen(count.id, ADMIN);
    await expect(ctx.services.cycleCount.reopen(count.id, ADMIN)).rejects.toThrow(/open already/);
    await finish(count.id, { uncounted: 'keep' });
    expect(await stocks()).toEqual([8, 10, 7, 0]);
  });
});

describe('a product is in one open count at a time', () => {
  it('so that nobody counts it twice, or half of it', async () => {
    const { product: a } = await till.stock({ price: 100, batches: [5] });
    const { product: b } = await till.stock({ price: 100, batches: [6] });
    const shop = await ctx.services.cycleCount.create({ name: 'Shop', product_ids: [a.id] }, ADMIN);
    const store = await ctx.services.cycleCount.create({ name: 'Store', product_ids: [a.id, b.id] }, ADMIN);
    expect(store.items!.map((i) => i.product_id)).toEqual([b.id]);
    await expect(ctx.services.cycleCount.addProducts(store.id, [a.id], ADMIN)).rejects.toMatchObject({ statusCode: 409, message: expect.stringContaining('"Shop"') });
    const listed = (await ctx.services.cycleCount.getProducts()).filter((p) => p.id === a.id || p.id === b.id).map((p) => p.open_count_id);
    expect(listed).toEqual([shop.id, store.id]);

    await ctx.services.cycleCount.cancel(shop.id, ADMIN);
    await ctx.services.cycleCount.addProducts(store.id, [a.id], ADMIN);
    await expect(ctx.services.cycleCount.reopen(shop.id, ADMIN)).rejects.toMatchObject({ statusCode: 409, message: expect.stringContaining('"Store"') });
  });
});

describe('an entry that is looked at again', () => {
  it('keeps the time it was counted, also with another number', async () => {
    const { product } = await till.stock({ cf: 10, price: 100, batches: [30] });
    const c = await startCount(product.id);
    const typed = await c.count(product.id, 270); // 27 boxes instead of 27 strips
    await till.sell([cartLine(product.id, { unit_price: 100, quantity: 1, conversion_factor: 10 })]);
    const itemId = c.started.items![0].id;
    const { confirmCount } = ctx.services.cycleCount;
    const right = await confirmCount.call(ctx.services.cycleCount, itemId, 27, ADMIN, { known: typed.entered_at });
    expect(right).toMatchObject({ counted_quantity: 27, system_quantity: 30, variance: -3, confirmed_variance: -3, counted_at: typed.counted_at });
    await expect(confirmCount.call(ctx.services.cycleCount, itemId, 27, ADMIN, { known: '2020-01-01 08:00:00' })).rejects.toMatchObject({ statusCode: 409 });
    await c.complete();
    expect(await stockOf(product.id)).toBe(17);
  });

  it('has to be there', async () => {
    const { product } = await till.stock({ price: 100, batches: [3] });
    const c = await startCount(product.id);
    await expect(ctx.services.cycleCount.confirmCount(c.started.items![0].id, 3, ADMIN)).rejects.toThrow(/not been counted/);
  });
});

describe('counted in several places', () => {
  it('knows what was sold or received between', async () => {
    const { product } = await till.stock({ price: 100, batches: [50] });
    const c = await startCount(product.id);
    const itemId = c.started.items![0].id;
    const add = (quantity: number) => ctx.services.cycleCount.recordCount(itemId, quantity, ADMIN, { add: true });
    expect(await add(20)).toMatchObject({ moved_between: 0 });
    await till.sell([cartLine(product.id, { unit_price: 100, quantity: 3 })]);
    expect(await add(20)).toMatchObject({ moved_between: -3 });
    expect(await add(10)).toMatchObject({ counted_quantity: 50, system_quantity: 47, variance: 3, moved_between: -3 });
    expect(await ctx.services.cycleCount.recordCount(itemId, 47, ADMIN)).toMatchObject({ variance: 0, moved_between: 0 });
  });
});

describe('a number that replaces an earlier one', () => {
  it('may be the earlier one put right, or a new count: what was sold between makes the difference', async () => {
    const { product } = await till.stock({ price: 100, batches: [50] });
    const c = await startCount(product.id);
    const itemId = c.started.items![0].id;
    const count = (quantity: number) => ctx.services.cycleCount.recordCount(itemId, quantity, ADMIN);
    expect(await count(500)).toMatchObject({ variance: 450, moved_between: 0 });
    await till.sell([cartLine(product.id, { unit_price: 100, quantity: 3 })]);
    expect(await count(50)).toMatchObject({ variance: 3, moved_between: -3 }); // from memory: 50 were there before the sale
    expect(await ctx.services.cycleCount.confirmCount(itemId, 47, ADMIN)).toMatchObject({ variance: 0, moved_between: 0 });
  });

  it('is certain when it is the same', async () => {
    const { product } = await till.stock({ price: 100, batches: [50] });
    const c = await startCount(product.id);
    const itemId = c.started.items![0].id;
    const count = (quantity: number) => ctx.services.cycleCount.recordCount(itemId, quantity, ADMIN);
    expect(await count(5)).toMatchObject({ variance: -45, confirmed_variance: null });
    expect(await count(5)).toMatchObject({ variance: -45, confirmed_variance: -45 });
    expect(await count(6)).toMatchObject({ variance: -44, confirmed_variance: null });
    await till.sell([cartLine(product.id, { unit_price: 100, quantity: 1 })]);
    expect(await count(6)).toMatchObject({ variance: -43, confirmed_variance: null });
  });
});

describe('numbers from a paper list', () => {
  const minutesAgo = (minutes: number) => {
    const d = new Date(Date.now() - minutes * 60_000);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };

  it('are compared with the stock when the shelf was counted', async () => {
    const { product } = await till.stock({ price: 100, batches: [50] });
    const { product: other } = await till.stock({ price: 100, batches: [50] });
    ctx.repos.base.db.exec(`UPDATE batches SET created_at = datetime('now', 'localtime', '-1 day')`);
    const { sale } = await till.sell([cartLine(product.id, { unit_price: 100, quantity: 5 })]);
    ctx.repos.base.db.exec(`UPDATE transactions SET created_at = datetime('now', 'localtime', '-3 hours') WHERE id = ${sale.id}`);
    const c = await startCount(product.id, other.id);
    const itemId = c.started.items!.find((i) => i.product_id === product.id)!.id;
    const at = (minutes: number, quantity: number, add = false) => ctx.services.cycleCount.recordCount(itemId, quantity, ADMIN, { at: minutesAgo(minutes), add });

    expect(await at(240, 50)).toMatchObject({ system_quantity: 50, variance: 0 }); // before the sale
    expect(await at(120, 45)).toMatchObject({ system_quantity: 45, variance: 0, counted_at: `${minutesAgo(120)}:00` }); // after it
    // Two places, typed in the wrong order: the later one is when the total was right.
    await at(120, 20);
    expect(await at(240, 25, true)).toMatchObject({ counted_quantity: 45, system_quantity: 45, counted_at: `${minutesAgo(120)}:00` });
    await ctx.services.cycleCount.complete(c.id, { adjust: true, uncounted: 'keep' }, ADMIN);
    expect(await stockOf(product.id)).toBe(45);
  });

  it('need a time that can be right', async () => {
    const { product } = await till.stock({ price: 100, batches: [5] });
    const c = await startCount(product.id);
    for (const at of [minutesAgo(-10), '2020-01-01 08:00', '2026-13-45 08:00', 'yesterday', '2026-01-01']) {
      await expect(ctx.services.cycleCount.recordCount(c.started.items![0].id, 5, ADMIN, { at })).rejects.toMatchObject({ statusCode: 400 });
    }
  });
});

describe('a finished count', () => {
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
