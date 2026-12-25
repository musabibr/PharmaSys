/** The first page lists what somebody should do, only to those who may do it, and only until it is done. */
import { createTestContext, type TestContext } from '../helpers/test-db';
import { ADMIN, cartLine, createTill } from '../helpers/till';
import { linesOf } from '@/components/dashboard/to-do';
import { addDaysISO, todayLocalISO } from '@core/common/dates';
import { ALL_PERMISSION_KEYS, type PermissionKey } from '@core/common/permissions';
import type { ToDo, UserPublic } from '@core/types/models';

let ctx: TestContext;
let till: ReturnType<typeof createTill>;
const today = todayLocalISO();
const day = (days: number) => addDaysISO(today, days);
const run = (sql: string, ...params: unknown[]) => ctx.repos.base.run(sql, params);

beforeEach(async () => {
  ctx = await createTestContext();
  till = createTill(ctx);
  await run(`UPDATE batches SET status = 'sold_out', quantity_base = 0`); // only what a test puts there is in stock
});
afterEach(() => ctx.destroy());

const user = async (permissions?: PermissionKey[]): Promise<UserPublic> => {
  if (!permissions) return await ctx.services.user.getById(ADMIN);
  const { id } = await ctx.services.user.create({
    username: `u${Math.random()}`, password: 'secret-123', full_name: 'U', role: 'cashier', permissions,
  }, ADMIN);
  return await ctx.services.user.getById(id);
};
const todo = async (permissions?: PermissionKey[]): Promise<ToDo> => (await ctx.services.dashboard.getToday(await user(permissions))).todo;
/** The lines of the page as "title | detail", with the values filled in. */
const page = async () => linesOf(await todo(), {
  may: () => true, seen: new Set(), t: (key, values = {}) => key.replace(/{{(\w+)}}/g, (_, name) => String(values[name])),
}).map(({ title, detail }) => `${title} | ${detail}`.replace(/[\u2068\u2069]/g, ''));

it('is empty when there is nothing to do', async () => {
  await till.stock({ price: 1000 });
  expect(await page()).toEqual([]);
});

it('expired goods, until they are taken out', async () => {
  const { batchIds: [id] } = await till.stock({ price: 1000, cost: 600, batches: [4] });
  await run('UPDATE batches SET expiry_date = ? WHERE id = ?', day(-1), id);
  expect(await page()).toEqual(['Expired goods still in stock: 1 | They have cost 2,400. Take them off the shelf, so that nobody gets them.']);
  await ctx.services.batch.takeOut([{ batch_id: id, quantity_base: 4 }], 'Expired', 'expiry', ADMIN);
  expect(await page()).toEqual([]);
});

describe('suppliers', () => {
  async function invoice(name: string | null, ...parts: Array<[number, number]>) {
    const { product } = await till.stock({ price: 10_000, batches: [] });
    const supplier_id = name === null ? null : (await ctx.services.purchase.createSupplier({ name }, ADMIN)).id;
    const total_amount = parts.reduce((sum, [, amount]) => sum + amount, 0);
    return await ctx.services.purchase.createPurchase({
      supplier_id, purchase_date: day(-90), total_amount,
      items: [{ product_id: product.id, quantity: 1, cost_per_parent: total_amount, selling_price_parent: total_amount * 2, expiry_date: '06/60' }],
      payment_plan: { type: 'installments', installments: parts.map(([days, amount]) => ({ due_date: day(days), amount })) },
    } as never, ADMIN);
  }

  it('who can ask for money by tomorrow, the longest wait first', async () => {
    await invoice('Later', [2, 900]);
    await invoice('Tomorrow', [1, 500], [30, 900]);
    await invoice('Late', [-10, 100], [0, 200], [9, 900]);
    await invoice(null, [0, 50]);
    expect(await page()).toEqual([
      `Late is waiting for 300 | Late since ${day(-10).split('-').reverse().join('/')}`,
      'Invoices without a supplier: 50 to pay | Due today',
      'Tomorrow is waiting for 500 | Due tomorrow',
    ]);
  });

  it('are gone once they are paid, and many of them take one line', async () => {
    for (const n of [1, 2, 3, 4, 5]) await invoice(`S${n}`, [-n, n * 100]);
    expect((await page()).slice(2)).toEqual([`S3 is waiting for 300 | Late since ${day(-3).split('-').reverse().join('/')}`, 'More suppliers who are waiting: 2 | Together: 300']);
    const { supplier } = (await ctx.services.supplierPayment.getDebts()).find((d) => d.supplier?.name === 'S5')!;
    const [{ id, open }] = await ctx.services.supplierPayment.getOpenInvoices(supplier!.id);
    await ctx.services.supplierPayment.pay({ invoices: [{ id, open, amount: open }], taken_from: 'own' }, { id: ADMIN, role: 'admin' });
    expect((await page())[0]).toMatch(/^S4/);
  });
});

describe('shifts', () => {
  const closed = async (counted: number, notes = '') => {
    const shift = await ctx.services.shift.open(ADMIN, 1000);
    await ctx.services.shift.close(shift.id, counted, notes, ADMIN);
    return shift.id;
  };

  it('a drawer that did not match, for three days', async () => {
    await closed(1000);
    const id = await closed(250, 'Wrong change');
    await closed(1100);
    const [extra, missing] = await page();
    expect(missing).toMatch(/^admin: 750 missing in the drawer \| Closed on .* · “Wrong change”$/);
    expect(extra).toMatch(/^admin: 100 too much in the drawer/);
    await run('UPDATE shifts SET closed_at = ? WHERE id = ?', `${day(-2)} 00:00:00`, id);
    expect(await page()).toHaveLength(2);
    await run('UPDATE shifts SET closed_at = ? WHERE id = ?', `${day(-3)} 23:59:59`, id);
    expect(await page()).toEqual([extra]);
  });

  it('one that is open for more than a day', async () => {
    const { id } = await ctx.services.shift.open(ADMIN, 1000);
    expect(await page()).toEqual([]);
    await run("UPDATE shifts SET opened_at = datetime('now', 'localtime', '-25 hours') WHERE id = ?", id);
    expect((await page())[0]).toMatch(/^The shift of admin was not closed \| Open since /);
  });
});

it('goods without a price, as many as the price page shows', async () => {
  const { batchIds } = await till.stock({ price: 1000, batches: [5, 5] });
  await run('UPDATE batches SET selling_price_parent = 0, selling_price_parent_override = 0 WHERE id = ?', batchIds[0]); // the one that is sold first
  expect(await page()).toEqual(['Products without a price: 1 | They are on the shelf, but nobody can sell them.']);
  await run(`UPDATE batches SET selling_price_parent_override = 900 WHERE id = ?`, batchIds[0]);
  expect(await page()).toEqual([]);
});

it('lines of an invoice that were kept for later', async () => {
  const { product } = await till.stock({ price: 1000, batches: [] });
  await ctx.services.purchase.createPurchase({
    supplier_id: null, purchase_date: today, total_amount: 300, payment_plan: { type: 'full', payment_method: 'cash' },
    items: [{ product_id: product.id, quantity: 1, cost_per_parent: 100, selling_price_parent: 200, expiry_date: '06/60' }],
    pending_items: [{ raw_data: JSON.stringify({ name: 'Unknown', quantity: 2, costPerParent: 100 }) }],
  } as never, ADMIN);
  expect(await page()).toContain('Lines of invoices that are not in stock yet: 1 | They were kept for later. Until then these goods can’t be sold.');
});

it('what runs out within a week, until it is on the order list', async () => {
  const sell = async (stock: number, sold: number) => {
    const { product } = await till.stock({ price: 100, batches: [stock + sold] });
    await run("UPDATE products SET created_at = datetime('now', 'localtime', '-60 days') WHERE id = ?", product.id);
    await till.sell([cartLine(product.id, { quantity: sold, unit_price: 100, conversion_factor: 1 })]);
    return product.id;
  };
  await sell(100, 30); // lasts for months
  const ends = await sell(5, 30);
  const over = await sell(0, 30);
  expect(await page()).toEqual(['Products that run out this week: 2 | Sold out already: 1. Nobody has put them on the order list yet.']);
  await ctx.services.orderList.addMany([{ product_id: over }], ADMIN);
  expect(await page()).toEqual(['Products that run out this week: 1 | Going by the last 30 days. Nobody has put them on the order list yet.']);
  await ctx.services.orderList.addMany([{ product_id: ends }], ADMIN);
  expect(await page()).toEqual([]);
});

describe('stock counts', () => {
  beforeEach(async () => { for (let i = 0; i < 4; i++) await till.stock({ price: 100, batches: [10] }); });

  it('the few products of today', async () => {
    await ctx.services.settings.set('daily_count_products', '3', ADMIN);
    expect(await page()).toEqual(['Products to count today: 3 | Those that nobody has counted for the longest time.']);
    const count = await ctx.services.cycleCount.startDaily('Today', ADMIN);
    await ctx.services.cycleCount.recordCount(count.items![0].id, 10, ADMIN);
    expect((await page())[0]).toMatch(/^Products to count today: 2/);
  });

  it('a full count that goes on, and one that everybody has forgotten', async () => {
    const { id } = await ctx.services.cycleCount.create({ name: 'Old' } as never, ADMIN);
    await ctx.services.cycleCount.start(id, ADMIN);
    expect(await page()).toEqual([]);
    await run("UPDATE cycle_counts SET started_at = datetime('now', 'localtime', '-1 day')");
    expect(await page()).toEqual(['Stock counts that nobody has finished: 1 | Until then the stock stays as it was.']);
    await ctx.services.cycleCount.cancel(id, ADMIN);
    await ctx.services.countRound.create({ name: 'All', order_by: 'name', part_size: 2 } as never, { id: ADMIN, role: 'admin' });
    expect(await page()).toEqual(['The full stock count is not finished | Counted: 0. Still to count: 4.']);
  });
});

it('goods that the till has found, and the last copy of the data', async () => {
  const { product } = await till.stock({ price: 100, batches: [1] });
  await ctx.services.batch.addFound(product.id, 2, null, ADMIN);
  expect(await page()).toEqual(['Found at the till, although the records said there is none: 1 | Look who has found what. These products should be counted.']);
  jest.spyOn(ctx.services.copies, 'getPlaces').mockResolvedValue({ main: '', keepers: [], outside: null, newest: null, due: true });
  expect((await page())[0]).toBe('All data of the shop is on one computer | If it breaks or is stolen, everything is lost.');
});

describe('who sees what', () => {
  const OF: Array<[PermissionKey[], string[]]> = [
    [['reports.dashboard'], []],
    [['inventory.expiry_alerts'], ['expired']],
    [['purchases.view'], ['debts']],
    [['purchases.manage'], ['debts', 'parked']],
    [['finance.shifts.view'], ['drawers', 'forgotten_shifts']],
    [['finance.shifts.view_own', 'finance.transactions.view_own'], []],
    [['inventory.low_stock'], ['running_out']],
    [['inventory.batches.adjust'], []], // the tab of the counts needs the batches too
    [['inventory.batches.adjust', 'inventory.batches.view'], ['daily_count', 'expired', 'forgotten_counts']],
    [ALL_PERMISSION_KEYS, ['daily_count', 'debts', 'drawers', 'expired', 'forgotten_counts', 'forgotten_shifts', 'no_price', 'parked', 'running_out']],
  ];
  it.each(OF)('%j', async (permissions, parts) => {
    expect(Object.keys(await todo(permissions)).sort()).toEqual(parts);
  });

  it('and which figures', async () => {
    const figures = async (...permissions: PermissionKey[]) => {
      const { sold, stock, todo: { expired } } = await ctx.services.dashboard.getToday(await user(permissions));
      return { sold: !!sold, stock: !!stock, worth: expired?.worth !== undefined };
    };
    expect(await figures('inventory.batches.view')).toEqual({ sold: false, stock: false, worth: false });
    expect(await figures('inventory.batches.view', 'inventory.view_costs')).toEqual({ sold: false, stock: true, worth: true });
    expect(await figures('finance.view_totals')).toEqual({ sold: true, stock: false, worth: false });
  });
});

describe('the lists', () => {
  const lists = async (permissions?: PermissionKey[]) => {
    const { expiring, to_buy, payments } = await ctx.services.dashboard.getToday(await user(permissions));
    return { expiring, to_buy, payments };
  };

  it('has the first of what expires soon, of what has to be bought and of what has to be paid, and counts all of it', async () => {
    const { product, batchIds } = await till.stock({ price: 1000, cost: 600, batches: [4, 5, 6, 7, 8, 9, 10] });
    for (const [i, id] of batchIds.entries()) await run('UPDATE batches SET expiry_date = ? WHERE id = ?', day(i === 6 ? 900 : 10 - i), id);
    await run('UPDATE products SET min_stock_level = 100 WHERE id = ?', product.id);
    const { id: supplier_id } = await ctx.services.purchase.createSupplier({ name: 'Nile' }, ADMIN);
    const { id } = await ctx.services.purchase.createPurchase({
      supplier_id, purchase_date: day(-90), total_amount: 900, invoice_reference: 'A-7',
      items: [{ product_id: product.id, quantity: 1, cost_per_parent: 900, selling_price_parent: 1800, expiry_date: '06/60' }],
      payment_plan: { type: 'installments', installments: [{ due_date: day(20), amount: 600 }, { due_date: day(-3), amount: 300 }] },
    } as never, ADMIN);

    const { expiring, to_buy, payments } = await lists();
    expect(expiring!.batches).toBe(6);
    expect(expiring!.first.map((b) => b.expiry_date)).toEqual([5, 6, 7, 8, 9].map(day));
    expect(to_buy).toMatchObject({ products: 1, first: [{ product_id: product.id, min_stock_level: 100 }] });
    expect(payments).toMatchObject({ payments: 2, amount: 900 });
    expect(payments!.first).toEqual([[-3, 300], [20, 600]].map(([days, amount]) =>
      expect.objectContaining({ purchase_id: id, invoice_reference: 'A-7', supplier_id, supplier: 'Nile', due: day(days), amount })));
  });

  it('are only there for those who may open them', async () => {
    const shown = async (...permissions: PermissionKey[]) => Object.entries(await lists(permissions)).filter(([, list]) => list).map(([name]) => name);
    expect(await shown('reports.dashboard')).toEqual([]);
    expect(await shown('inventory.expiry_alerts')).toEqual(['expiring']);
    expect(await shown('inventory.low_stock')).toEqual(['to_buy']);
    expect(await shown('purchases.view')).toEqual(['payments']);
  });
});
