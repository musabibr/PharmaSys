/**
 * An expiry date that can't be read must never turn into "never expires":
 * that keeps the stock on sale for good and out of every expiry report.
 */
import { createTestContext, type TestContext } from '../helpers/test-db';
import { ADMIN, createTill } from '../helpers/till';
import { addDaysISO, todayLocalISO, toLocalISODate } from '@core/common/dates';
import type { Batch } from '@core/types/models';

let ctx: TestContext;
let till: ReturnType<typeof createTill>;
let n = 0;

beforeAll(async () => {
  ctx = await createTestContext();
  till = createTill(ctx);
});
afterAll(() => ctx.destroy());

const count = (table: string) => (ctx.repos.base.db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get() as { c: number }).c;

async function receive(expiry_date: unknown, name = `Expiry Test ${++n}`) {
  const purchase = await ctx.services.purchase.createPurchase({
    purchase_date: toLocalISODate(new Date()), total_amount: 0,
    payment_plan: { type: 'full', payment_method: 'cash' },
    items: [{
      new_product: { name, parent_unit: 'Box' }, quantity: 5, cost_per_parent: 1000, selling_price_parent: 1200, expiry_date,
    }] as any,
  }, ADMIN);
  const [item] = await ctx.services.purchase.getItems(purchase.id);
  return { item, batch: await ctx.services.batch.getById(item.batch_id!) };
}

describe('receiving an invoice', () => {
  it.each(['13/27', 'Jun 2027', '31/31/2027'])('refuses an expiry of "%s", names the product and saves nothing', async (expiry) => {
    const before = [count('purchases'), count('products'), count('batches')];
    await expect(receive(expiry, 'Unreadable Expiry')).rejects.toThrow(/Unreadable Expiry/);
    expect([count('purchases'), count('products'), count('batches')]).toEqual(before);
  });

  it('reads a full date as printed on the invoice', async () => {
    const { item, batch } = await receive('31-12-2031');
    expect(batch).toMatchObject({ expiry_date: '2031-12-31', status: 'active' });
    expect(item.expiry_date).toBe('2031-12-31');
  });

  it('keeps a blank expiry as "never expires"', async () => {
    expect((await receive('')).batch.expiry_date).toBe('2099-12-31');
  });
});

describe('importing products from a file', () => {
  const row = (over: object) => ({
    name: `Import Test ${++n}`, parent_unit: 'Box', child_unit: 'Strip', conversion_factor: 3, min_stock_level: 0,
    quantity_base: 9, expiry_date: '2031-06-01', cost_per_parent: 1000, selling_price_parent: 1500, ...over,
  });
  const load = async (...rows: object[]) => await ctx.services.product.bulkCreate(rows as any, ADMIN);
  const batchOf = async (id: number): Promise<Batch> => (await ctx.services.batch.getByProduct(id))[0];

  it('stores the last day of the expiry month, like every other batch', async () => {
    const [result] = await load(row({}));
    expect((await batchOf(result.id!)).expiry_date).toBe('2031-06-30');
  });

  it('reports the row whose expiry it cannot read and imports the others', async () => {
    const results = await load(row({ name: 'Bad Row', expiry_date: '13/27' }), row({}));
    expect(results.map((r) => r.success)).toEqual([false, true]);
    expect(results[0].error).toMatch(/13\/27/);
  });

  it('does not put expired stock on sale', async () => {
    const [result] = await load(row({ expiry_date: '2020-01-31' }));
    expect((await batchOf(result.id!)).status).toBe('quarantine');
  });

  it('keeps the decimals of a small unit\'s cost', async () => {
    const [result] = await load(row({}));
    expect((await batchOf(result.id!)).cost_per_child).toBe(333.333);
  });

  it('adds stock without an expiry instead of dropping it silently', async () => {
    const [result] = await load(row({ expiry_date: '' }));
    expect(await batchOf(result.id!)).toMatchObject({ quantity_base: 9, expiry_date: '2099-12-31' });
  });

  it('leaves a price someone set by hand alone', async () => {
    const { product, batchIds } = await till.stock({ price: 1000 });
    const before = await ctx.services.batch.getById(batchIds[0]);
    await ctx.services.batch.update(batchIds[0], {
      selling_price_parent: 900, selling_price_parent_override: 900, version: before.version,
    } as any, ADMIN);
    await load(row({ product_id: product.id, name: product.name, selling_price_parent: 1500 }));
    expect((await ctx.services.batch.getById(batchIds[0])).selling_price_parent).toBe(900);
  });
});

describe('editing a batch', () => {
  it('lets the expiry be cleared', async () => {
    const { batchIds } = await till.stock({ price: 1000 });
    const before = await ctx.services.batch.getById(batchIds[0]);
    const after = await ctx.services.batch.update(batchIds[0], { expiry_date: '', version: before.version } as any, ADMIN);
    expect(after.expiry_date).toBe('2099-12-31');
  });
});

describe('on the last day of its expiry date', () => {
  afterEach(() => { jest.useRealTimers(); });

  it('stock can still be sold, and no screen calls it expired', async () => {
    const { product, batchIds: [id] } = await till.stock({ price: 1000, batches: [5] });
    const set = (day: string) => ctx.repos.base.exec(`UPDATE batches SET expiry_date = '${day}' WHERE id = ${id}`);
    const seen = async () => {
      const { todo } = await ctx.services.dashboard.getToday(await ctx.services.user.getById(ADMIN));
      const listed = (batches: Array<{ id: number }>) => batches.some((b) => b.id === id);
      return { expired: todo.expired!.batches, listedExpired: listed(await ctx.services.batch.getExpired()), listedSoon: listed(await ctx.services.batch.getExpiring(90)) };
    };
    const before = await seen(); // valid for years

    await set(todayLocalISO());
    expect(await ctx.services.batch.getAvailable(product.id)).toHaveLength(1);
    expect(await seen()).toEqual({ ...before, listedSoon: true });

    await set(addDaysISO(todayLocalISO(), -1));
    expect(await ctx.services.batch.getAvailable(product.id)).toHaveLength(0);
    expect(await seen()).toEqual({ ...before, expired: before.expired + 1, listedExpired: true });
  });

  it('the list of what expires soon goes as far as the setting allows', async () => {
    const { batchIds: [id] } = await till.stock({ price: 1000, batches: [5] });
    await ctx.repos.base.exec(`UPDATE batches SET expiry_date = '${addDaysISO(todayLocalISO(), 500)}' WHERE id = ${id}`);
    const listed = async (days: number) => (await ctx.services.batch.getExpiring(days)).some((b) => b.id === id);
    expect([await listed(499), await listed(500), await listed(3650)]).toEqual([false, true, true]);
  });

  it('new stock goes on sale, and the day after into quarantine', async () => {
    const { product } = await till.stock({ price: 1000, batches: [] });
    const status = async (at: Date) => {
      jest.useFakeTimers({ now: at, doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask', 'setTimeout', 'setInterval'] });
      const entered = await ctx.services.batch.create({
        product_id: product.id, quantity_base: 1, cost_per_parent: 100, selling_price_parent: 200, expiry_date: '06/31',
      } as any, ADMIN);
      const { batch: received } = await receive('06/31');
      const [imported] = await ctx.services.product.bulkCreate([{
        name: `Last Day ${++n}`, quantity_base: 1, cost_per_parent: 100, selling_price_parent: 200, expiry_date: '06/31',
      }] as any, ADMIN);
      const [importedBatch] = await ctx.services.batch.getByProduct(imported.id!);
      return [entered.status, received.status, importedBatch.status];
    };
    expect(await status(new Date(2031, 5, 30, 12))).toEqual(['active', 'active', 'active']);
    expect(await status(new Date(2031, 6, 1, 12))).toEqual(['quarantine', 'quarantine', 'quarantine']);
  });
});
