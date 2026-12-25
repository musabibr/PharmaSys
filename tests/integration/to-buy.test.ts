/** What has to be bought: one rule, asked by the Stock page, the order list and the first page. */
import { createTestContext, type TestContext } from '../helpers/test-db';
import { ADMIN, cartLine, createTill, putOnDay } from '../helpers/till';
import { addDaysISO, todayLocalISO } from '@core/common/dates';
import type { UserPublic } from '@core/types/models';

let ctx: TestContext;
let till: ReturnType<typeof createTill>;
let boss: UserPublic;
beforeEach(async () => {
  ctx = await createTestContext();
  // Without the goods the demo shop begins with.
  await ctx.repos.base.run('UPDATE products SET is_active = 0');
  till = createTill(ctx);
  boss = { ...(await ctx.services.user.getById(ADMIN)) } as UserPublic;
});
afterEach(() => ctx.destroy());

const ago = (days: number) => addDaysISO(todayLocalISO(), -days);
const list = async (days?: number) => (await ctx.services.orderList.getToBuy(boss, days)).products;
const find = async (id: number, days?: number) => (await list(days)).find((p) => p.product_id === id);

/** A product that has been in the shop for 90 days, with its sales: small units per number of days ago. */
async function shelf({ left, sold = {}, cf = 10, min = 0, price = 1000 }: { left: number; sold?: Record<number, number>; cf?: number; min?: number; price?: number }): Promise<{ id: number; batchId: number }> {
  const all = Object.values(sold).reduce((sum, n) => sum + n, left);
  const { product, batchIds: [batchId] } = await till.stock({ cf, price, batches: [all] });
  await ctx.repos.base.run('UPDATE products SET min_stock_level = ? WHERE id = ?', [min, product.id]);
  await ctx.repos.base.run('UPDATE batches SET created_at = ? WHERE id = ?', [`${ago(90)} 08:00:00`, batchId]);
  for (const [days, quantity] of Object.entries(sold).sort((a, b) => Number(b[0]) - Number(a[0]))) {
    const { sale } = await till.sell([cartLine(product.id, { unit_type: cf > 1 ? 'child' : 'parent', conversion_factor: cf, quantity, unit_price: 100 })]);
    await putOnDay(ctx, sale.id, `${ago(Number(days))} 12:00:00`);
  }
  return { id: product.id, batchId };
}

it('says how much of a sold-out product to buy, although it sold less than a pack', async () => {
  const { id } = await shelf({ left: 0, sold: { 5: 4 } });
  expect(await find(id)).toMatchObject({ why: 'sold_out', last_day: ago(5), sold: 4, packs: 1, stock_base: 0 });
});

it('does not take a product for slow because it was sold out most of the month', async () => {
  const { id } = await shelf({ left: 0, sold: { 40: 100, 30: 100, 25: 100 } });
  // In stock from day 59 to day 25; its last 30 days there saw all 300.
  expect(await find(id)).toMatchObject({ daily: 10, days: 30, packs: 30 });
});

it('leaves out what nobody missed for months, voided sales, and hidden products', async () => {
  const forgotten = await shelf({ left: 0, sold: { 70: 50 }, min: 3 });
  const voided = await shelf({ left: 5, sold: { 3: 20 } });
  const hidden = await shelf({ left: 0, sold: { 3: 20 } });
  expect((await list()).map((p) => p.product_id).sort()).toEqual([voided.id, hidden.id].sort());
  await ctx.repos.base.run(`UPDATE transactions SET is_voided = 1 WHERE id IN (SELECT transaction_id FROM transaction_items WHERE product_id = ?)`, [voided.id]);
  await ctx.repos.base.run('UPDATE products SET is_active = 0 WHERE id = ?', [hidden.id]);
  expect(await list()).toEqual([]);
  expect(forgotten.id).toBeGreaterThan(0);
});

it('puts what hurts most first', async () => {
  const minimum = await shelf({ left: 5, min: 2 });
  const later = await shelf({ left: 40, sold: { 3: 60 } });
  const soon = await shelf({ left: 5, sold: { 3: 60 } });
  const cheap = await shelf({ left: 0, sold: { 3: 60 }, price: 100 });
  const dear = await shelf({ left: 0, sold: { 3: 60 }, price: 9000 });
  expect((await list()).map((p) => p.product_id)).toEqual([dear.id, cheap.id, soon.id, later.id, minimum.id]);
});

describe('on the order list', () => {
  it('goes with its number of packs, is marked there, and can be taken back', async () => {
    const a = await shelf({ left: 0, sold: { 3: 90 } });
    const b = await shelf({ left: 0, sold: { 3: 30 } });
    const wanted = (await list()).map((p) => ({ product_id: p.product_id, quantity: p.packs }));
    const { ids } = await ctx.services.orderList.addMany(wanted, ADMIN);
    expect((await ctx.services.orderList.getAll()).map(({ product_id, quantity, unit }) => ({ product_id, quantity, unit })))
      .toEqual([{ product_id: a.id, quantity: 9, unit: 'parent' }, { product_id: b.id, quantity: 3, unit: 'parent' }]);
    expect((await list()).map((p) => p.needed_id).sort()).toEqual([...ids].sort());
    expect(await ctx.services.orderList.getLow()).toEqual([]);
    expect(await ctx.services.orderList.getRunningOut(7)).toEqual({ products: 0, sold_out: 0 });

    for (const id of ids) await ctx.services.orderList.remove(id, boss);
    expect((await list()).map((p) => p.needed_id)).toEqual([null, null]);
  });

  it('refuses a number that is none, and puts nothing on the list then', async () => {
    const a = await shelf({ left: 0, sold: { 3: 90 } });
    const b = await shelf({ left: 0, sold: { 3: 30 } });
    await expect(ctx.services.orderList.addMany([{ product_id: a.id, quantity: 2 }, { product_id: b.id, quantity: 1.5 }], ADMIN)).rejects.toThrow('Quantity');
    expect(await ctx.services.orderList.getAll()).toEqual([]);
  });
});

it('every screen counts the same products', async () => {
  await shelf({ left: 0, sold: { 3: 90 } });        // sold out
  await shelf({ left: 9, sold: { 3: 90 } });        // 3 days
  await shelf({ left: 60, sold: { 3: 90 } });       // 20 days
  await shelf({ left: 5, min: 2 });                 // only below its minimum
  await shelf({ left: 900, sold: { 3: 90 } });      // enough
  expect(await list()).toHaveLength(4);
  expect(await ctx.services.orderList.getLow()).toHaveLength(4);
  expect(await list(7)).toHaveLength(3);
  expect(await ctx.services.orderList.getRunningOut(7)).toEqual({ products: 2, sold_out: 1 });
  expect((await ctx.services.dashboard.getToday(boss)).todo.running_out).toEqual({ products: 2, sold_out: 1 });

  // The shop chooses for how many days it buys, and all of them follow.
  await ctx.services.settings.set('buy_for_days', '14', ADMIN);
  expect(await ctx.services.orderList.getToBuy(boss)).toMatchObject({ days: 14, products: { length: 3 } });
  expect(await ctx.services.orderList.getLow()).toHaveLength(3);
});

it('tells from whom it came last and what it cost, but only to people who may see costs', async () => {
  const { id } = await shelf({ left: 0, sold: { 3: 90 } });
  const { id: supplier } = await ctx.services.purchase.createSupplier({ name: 'Blue Nile' }, ADMIN);
  await ctx.services.purchase.createPurchase({
    supplier_id: supplier, purchase_date: ago(8), total_amount: 750, payment_plan: { type: 'full', payment_method: 'cash' },
    items: [{ product_id: id, quantity: 1, cost_per_parent: 750, selling_price_parent: 1000, expiry_date: '06/60' }],
  } as never, ADMIN);
  expect((await find(id))!.last_bought).toEqual({ supplier_name: 'Blue Nile', cost_per_parent: 750, purchase_date: ago(8) });
  const keeper = { ...boss, role: 'pharmacist', permissions_json: JSON.stringify(['inventory.reorder']) } as unknown as UserPublic;
  expect(Object.keys((await ctx.services.orderList.getToBuy(keeper)).products[0])).not.toContain('last_bought');
  expect(JSON.stringify(await ctx.services.orderList.getToBuy(keeper))).not.toMatch(/750|Blue Nile/);
});
