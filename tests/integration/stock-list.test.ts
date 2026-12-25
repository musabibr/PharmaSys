/** The list of the stock agrees with the till, and its filters with the screens they are about. */
import { createTestContext, type TestContext } from '../helpers/test-db';
import { ADMIN, cartLine, createTill } from '../helpers/till';
import { addDaysISO, todayLocalISO } from '@core/common/dates';
import type { StockListFilters, UserPublic } from '@core/types/models';

let ctx: TestContext;
let till: ReturnType<typeof createTill>;
let boss: UserPublic;
const today = todayLocalISO();
const run = (sql: string, ...params: unknown[]) => ctx.repos.base.run(sql, params);
const list = (filters: StockListFilters = {}, user = boss) => ctx.services.product.getStockList({ limit: 100, ...filters }, user);
const names = async (filters: StockListFilters) => (await list(filters)).data.map((p) => p.name);

beforeEach(async () => {
  ctx = await createTestContext();
  till = createTill(ctx);
  boss = await ctx.services.user.getById(ADMIN);
  await run('UPDATE products SET is_active = 0'); // only what a test puts there
  await run(`UPDATE batches SET status = 'sold_out', quantity_base = 0`);
});
afterEach(() => ctx.destroy());

/** A product with one batch for each expiry (in days from today). */
async function stock(name: string, expiries: number[]) {
  const { product, batchIds } = await till.stock({ price: 1000, cf: 10, batches: expiries.map(() => 40) });
  await run('UPDATE products SET name = ? WHERE id = ?', name, product.id);
  for (const [i, days] of expiries.entries()) await run('UPDATE batches SET expiry_date = ? WHERE id = ?', addDaysISO(today, days), batchIds[i]);
  return { id: product.id, batchIds };
}

it('shows the stock and the price of the till, and the nearest expiry of what lies there', async () => {
  const { id, batchIds } = await stock('Amoxil', [-3, 400, 700]);
  await run('UPDATE batches SET selling_price_parent_override = 1250 WHERE id = ?', batchIds[1]);
  await till.sell([cartLine(id, { conversion_factor: 10, unit_type: 'child', quantity: 4 })]);
  const [row] = (await list()).data;
  const [atTill] = (await ctx.services.product.getList({ search: 'Amoxil' })).data;
  expect(row).toMatchObject({ total_stock_base: 76, selling_price: 1250, on_shelf: 116, next_expiry: addDaysISO(today, -3) });
  expect([row.total_stock_base, row.selling_price, row.selling_price_child]).toEqual([atTill.total_stock_base, atTill.selling_price, atTill.selling_price_child]);
});

describe('filters', () => {
  beforeEach(async () => {
    await stock('Fine', [500]);
    await stock('Empty', []);
    await stock('Expired only', [-10]);
    await stock('Soon B', [60]);
    await stock('Soon A', [20, 500]);
    const { batchIds } = await stock('Free', [500]);
    await run('UPDATE batches SET selling_price_parent = 0, selling_price_parent_override = NULL WHERE id = ?', batchIds[0]);
  });

  it('say how many there are, and show exactly those', async () => {
    const { counts } = await list();
    expect(counts).toEqual({ all: 6, 'sold-out': 2, soon: 2, slow: 4, 'no-price': 1 });
    expect(await names({ show: 'sold-out' })).toEqual(['Empty', 'Expired only']);
    expect(await names({ show: 'soon' })).toEqual(['Soon A', 'Soon B']);
    expect(await names({ show: 'no-price' })).toEqual(['Free']);
    for (const show of ['sold-out', 'soon', 'slow', 'no-price'] as const) expect((await list({ show })).total).toBe(counts[show]);
  });

  it('count only what was searched for', async () => {
    expect((await list({ search: 'soon' })).counts).toMatchObject({ all: 2, 'sold-out': 0, soon: 2 });
  });

  it('go by the days before the expiry that are set', async () => {
    await ctx.services.settings.set('expiry_warning_days', '30', ADMIN);
    expect(await names({ show: 'soon' })).toEqual(['Soon A']);
  });

  it('agree with the screens about expiring goods, what hardly sells, and prices', async () => {
    const id = (products: Array<{ id: number }>) => products.map((p) => p.id).sort();
    const { product } = await till.stock({ price: 500 });
    await till.sell([cartLine(product.id)]);
    expect(id((await list({ show: 'slow' })).data)).toEqual(id(await ctx.services.report.getDeadCapital()));
    expect(id((await list({ show: 'soon' })).data)).toEqual([...new Set((await ctx.services.batch.getExpiring(90)).map((b) => b.product_id))].sort());
    expect(await names({ show: 'slow' })).not.toContain(product.name);
  });

  it('refuse what does not exist', async () => {
    await expect(list({ show: 'nonsense' as any })).rejects.toThrow('Unknown filter');
  });

  it('say what hardly sells only to those who may know', async () => {
    const { id } = await ctx.services.user.create({ username: 'keeper', password: 'secret-123', full_name: 'K', role: 'cashier', permissions: ['inventory.products.view'] }, ADMIN);
    const keeper = await ctx.services.user.getById(id);
    expect((await list({}, keeper)).counts).toEqual({ all: 6, 'sold-out': 2, soon: 2, 'no-price': 1 });
    await expect(list({ show: 'slow' }, keeper)).rejects.toThrow();
  });
});

it('turns pages without losing or repeating a product, the newest first if wanted', async () => {
  for (const name of ['C', 'A', 'B']) await stock(name, [300]);
  const pages = await Promise.all([1, 2].map((page) => list({ page, limit: 2 })));
  expect(pages.flatMap((p) => p.data.map((one) => one.name))).toEqual(['A', 'B', 'C']);
  expect(pages[0]).toMatchObject({ total: 3, totalPages: 2 });
  expect(await names({ sort_by: 'created_at' })).toEqual(['B', 'A', 'C']);
});
