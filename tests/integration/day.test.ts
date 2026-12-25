/** How a day went: for the message to the owner, and the figures of the first page. */
import { createTestContext, type TestContext } from '../helpers/test-db';
import { ADMIN, cartLine, cash, createTill, putOnDay } from '../helpers/till';
import { addDaysISO, todayLocalISO } from '@core/common/dates';
import type { PermissionKey } from '@core/common/permissions';

let ctx: TestContext;
let till: ReturnType<typeof createTill>;
const today = todayLocalISO();
const day = (days: number) => addDaysISO(today, days);
const run = (sql: string, ...params: unknown[]) => ctx.repos.base.run(sql, params);

beforeEach(async () => {
  ctx = await createTestContext();
  till = createTill(ctx);
  await run(`UPDATE batches SET status = 'sold_out', quantity_base = 0`);
});
afterEach(() => ctx.destroy());

const user = async (...permissions: PermissionKey[]) => {
  if (permissions.length === 0) return await ctx.services.user.getById(ADMIN);
  const { id } = await ctx.services.user.create({ username: `u${Math.random()}`, password: 'secret-123', full_name: 'U', role: 'cashier', permissions }, ADMIN);
  return await ctx.services.user.getById(id);
};
const report = async (date?: string) => await ctx.services.day.getDay(date, await user());
const soldOn = async (product: number, at: string, quantity = 1, form = cash) => {
  const { sale } = await till.sell([cartLine(product, { unit_price: 1000, quantity })], form);
  await putOnDay(ctx, sale.id, `${at} 12:00:00`);
  return sale;
};

it('adds up sales, returns, cash and each bank', async () => {
  const { product, batchIds } = await till.stock({ price: 1000, cost: 600, batches: [50] });
  const other = await till.stock({ price: 500, cost: 700, batches: [3] });
  const { sale } = await till.sell([cartLine(product.id, { unit_price: 1000, quantity: 5 })]);
  await till.sell([cartLine(other.product.id, { unit_price: 500, quantity: 3 })], { paymentMethod: 'bank_transfer', extraDiscount: 0, bankName: 'Bankak', referenceNumber: '123456' } as any);
  await till.giveBack(sale.id, batchIds[0], 2);
  const { date, sold, left, below_cost, sold_out } = await report();
  expect(date).toBe(today);
  expect(sold).toEqual({
    amount: 4500, sales: 2, came_back: 2000, cash: 3000, banks: [{ name: 'Bankak', amount: 1500 }], usual: null,
    best: [{ name: product.name, amount: 3000 }, { name: other.product.name, amount: 1500 }],
  });
  expect(left).toBe(3 * 400 - 3 * 200);
  expect(below_cost).toEqual([{ name: other.product.name, lost: 600 }]);
  expect(sold_out).toEqual([other.product.name]);
});

it('is about yesterday while nothing was sold today, or about any day', async () => {
  const { product } = await till.stock({ price: 1000, batches: [50] });
  expect((await report()).date).toBe(day(-1));
  await soldOn(product.id, day(-20), 4);
  const old = await report(day(-20));
  expect(old).toMatchObject({ date: day(-20), until: null, sold: { amount: 4000 } });
  expect([old.bills, old.sold_out, old.expiring]).toEqual([undefined, undefined, undefined]); // those are as of now
  await till.sell([cartLine(product.id, { unit_price: 1000 })]);
  expect((await report()).date).toBe(today);
  await expect(report('24/12/2026')).rejects.toMatchObject({ statusCode: 400 });
});

it('compares a day that is over with the same weekday, if two of the last four had sales', async () => {
  const { product } = await till.stock({ price: 1000, batches: [50] });
  await soldOn(product.id, day(-1), 6);
  await soldOn(product.id, day(-8), 4);
  expect((await report(day(-1))).sold!.usual).toBeNull();
  await soldOn(product.id, day(-22), 2);
  expect((await report(day(-1))).sold!.usual).toBe(3000);
});

it('compares today only with the same hours, also between two shifts', async () => {
  const { product } = await till.stock({ price: 1000, batches: [50] });
  const at = async (day: string, time: string, quantity: number) => {
    const { sale } = await till.sell([cartLine(product.id, { unit_price: 1000, quantity })]);
    await putOnDay(ctx, sale.id, `${day} ${time}`);
  };
  for (const week of [-7, -14]) { await at(day(week), '00:00:00', 4); await at(day(week), '23:59:59', 6); }
  await till.sell([cartLine(product.id, { unit_price: 1000, quantity: 3 })]);
  expect(await report()).toMatchObject({ until: expect.stringMatching(/^\d\d:\d\d$/), sold: { amount: 3000, usual: nowIsLast() ? 10_000 : 4000 } });
});
const nowIsLast = () => new Date().getHours() === 23 && new Date().getMinutes() === 59;

it('says who had what in the drawer, also if it was closed after midnight', async () => {
  const { product } = await till.stock({ price: 1000, batches: [50] });
  const shift = await ctx.services.shift.open(ADMIN, 500);
  await till.sell([cartLine(product.id, { unit_price: 1000 })]);
  expect(await report()).toMatchObject({ until: expect.stringMatching(/^\d\d:\d\d$/), drawers: [{ username: 'admin', is_open: true }] });
  await ctx.services.shift.close(shift.id, 1200, 'Wrong change', ADMIN, 'admin');
  const closed = { username: 'admin', is_open: false, variance: -300, notes: 'Wrong change' };
  expect((await report()).drawers).toEqual([closed]);
  await run('UPDATE shifts SET opened_at = ? WHERE id = ?', `${day(-1)} 15:00:00`, shift.id);
  expect((await report(day(-1))).drawers).toEqual([closed]);
  expect((await report(day(-2))).drawers).toEqual([]);
});

it('lists expenses, goods thrown away and found, what expires and what is due', async () => {
  const [category] = await ctx.services.expense.getCategories();
  await ctx.services.expense.create({ category_id: category.id, amount: 300, expense_date: today, payment_method: 'cash' } as any, ADMIN);
  await ctx.services.expense.create({ category_id: category.id, amount: 700, expense_date: today, payment_method: 'cash', description: 'Guard' } as any, ADMIN);
  const { product, batchIds: [id] } = await till.stock({ price: 900, cost: 600, cf: 3, batches: [30] });
  await ctx.services.batch.reportDamage(id, 3, 'Too old', 'expiry', ADMIN);
  await ctx.services.batch.addFound(product.id, 2, null, ADMIN);
  const [year, month] = today.split('-').map(Number);
  await run('UPDATE batches SET expiry_date = ? WHERE id = ?', new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10), id);
  for (const [number, due, amount] of [['P-1', -3, 100], ['P-1', 2, 200], ['P-1', 30, 400], ['P-2', 8, 800]] as const) {
    await run("INSERT OR IGNORE INTO purchases (purchase_number, purchase_date, total_amount, total_paid, payment_status, user_id) VALUES (?, ?, ?, 0, 'unpaid', 1)", number, today, number === 'P-1' ? 700 : 800);
    await run('INSERT INTO purchase_payments (purchase_id, due_date, amount) VALUES ((SELECT id FROM purchases WHERE purchase_number = ?), ?, ?)', number, day(due), amount);
  }
  expect(await report(today)).toMatchObject({
    expenses: [{ name: 'Guard', amount: 700 }, { name: category.name, amount: 300 }],
    thrown_away: [{ name: product.name, type: 'expiry', cost: 600 }], found: [{ name: product.name, username: 'admin' }],
    expiring: [product.name], bills: [{ supplier: null, due: day(-3), amount: 300 }], left: -1600,
  });
});

it.each<[PermissionKey, string[]]>([
  ['finance.view_totals', ['sold']],
  ['finance.expenses.view', ['expenses']],
  ['reports.cash_flow', ['left']],
  ['reports.profit_loss', ['left']],
  ['finance.shifts.view', ['drawers']],
  ['inventory.view_costs', ['below_cost']],
  ['inventory.expiry_alerts', ['thrown_away', 'expiring']],
  ['purchases.view', ['bills']],
  ['inventory.low_stock', ['sold_out']],
  ['reports.dashboard', []],
])('with %s one sees %j', async (permission, parts) => {
  const { date: _date, until: _until, ...rest } = await ctx.services.day.getDay(today, await user(permission));
  expect(Object.keys(rest)).toEqual(parts);
});

describe('the figures of the first page', () => {
  const figures = async (...permissions: PermissionKey[]) => await ctx.services.dashboard.getToday(await user(...permissions));

  it('are the sums of the reports', async () => {
    const { product } = await till.stock({ price: 1000, cost: 600, batches: [50] });
    await ctx.services.shift.open(ADMIN, 500);
    await till.sell([cartLine(product.id, { unit_price: 1000, quantity: 3 })]);
    await soldOn(product.id, day(-7), 4);
    await soldOn(product.id, day(-14), 6);
    const { sold, left, drawers, owed } = await figures();
    expect(sold).toMatchObject({ today: 3000, sales: 1, usual: 5000, best: [{ name: product.name, amount: 3000 }] });
    expect(sold!.days).toHaveLength(14);
    expect(sold!.days.filter(({ amount }) => amount > 0)).toEqual([{ date: day(-7), amount: 4000 }, { date: today, amount: 3000 }]);
    const month = await ctx.services.report.getProfit(`${today.slice(0, 8)}01`, today, await user());
    expect(left).toEqual({ today: 1200, month: month.left });
    expect(sold!.month).toBe(month.sales);
    expect(drawers).toEqual({ cash: 500 + 13000, open: 1 }); // the sales were moved to other days, not to other shifts
    expect(owed).toBe((await ctx.services.supplierPayment.getDebts()).reduce((sum, d) => sum + d.owed, 0));
  });

  it('are only for those who may see them', async () => {
    const shown = async (permission: PermissionKey) => Object.keys(await figures(permission)).filter((key) => key !== 'todo');
    expect(await shown('finance.view_totals')).toEqual(['sold']);
    expect(await shown('reports.cash_flow')).toEqual(['left']);
    expect(await shown('finance.shifts.view')).toEqual(['drawers']);
    expect(await shown('purchases.manage')).toEqual(['owed', 'payments']);
    expect(await shown('inventory.view_costs')).toEqual(['stock']);
    expect(await shown('reports.dashboard')).toEqual([]);
  });
});
