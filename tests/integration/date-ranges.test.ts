/**
 * "From the 10th to the 12th" means the first second of the 10th to the last
 * second of the 12th, in every list and report.
 */
import { createTestContext, type TestContext } from '../helpers/test-db';
import { ADMIN, cartLine, createTill } from '../helpers/till';
import { addDaysISO, todayLocalISO } from '@core/common/dates';

let ctx: TestContext;
let till: ReturnType<typeof createTill>;
const run = (sql: string, ...params: unknown[]) => ctx.repos.base.run(sql, params);

beforeEach(async () => {
  ctx = await createTestContext();
  till = createTill(ctx);
});
afterEach(() => ctx.destroy());

/** A sale of `quantity` boxes at 1,000 each, moved to another time. */
async function soldAt(at: string, productId: number, quantity = 1) {
  const { sale } = await till.sell([cartLine(productId, { unit_price: 1000, quantity })]);
  await run('UPDATE transactions SET created_at = ? WHERE id = ?', at, sale.id);
  return sale;
}

describe('between two days', () => {
  const START = '2026-03-10', END = '2026-03-12';
  // The amount tells which ones were counted.
  const TIMES: Array<[at: string, thousands: number]> = [
    ['2026-03-09 23:59:59', 1],
    ['2026-03-10 00:00:00', 2],
    ['2026-03-12 23:59:59', 4],
    ['2026-03-13 00:00:00', 8],
  ];
  const at = (rows: unknown[], column = 'created_at') => rows.map((row) => (row as Record<string, string>)[column]);
  const RANGES: Array<[string, { start_date?: string; end_date?: string }, string[]]> = [
    ['both days', { start_date: START, end_date: END }, [TIMES[2][0], TIMES[1][0]]],
    ['from a day on', { start_date: START }, [TIMES[3][0], TIMES[2][0], TIMES[1][0]]],
    ['up to a day', { end_date: END }, [TIMES[2][0], TIMES[1][0], TIMES[0][0]]],
    ['one day', { start_date: END, end_date: END }, [TIMES[2][0]]],
  ];

  let productId: number;
  beforeEach(async () => {
    productId = (await till.stock({ price: 1000, cost: 600 })).product.id;
    for (const [time, thousands] of TIMES) await soldAt(time, productId, thousands);
  });

  it.each(RANGES)('lists of sales: %s', async (_name, range, expected) => {
    const { transaction } = ctx.services;
    expect(at((await transaction.getAll({ ...range, limit: 100 })).data)).toEqual(expected);
    expect(at((await transaction.getSalesByProduct({ ...range })).data)).toEqual(expected);
    expect(at((await transaction.getSalesByProduct({ ...range, product_ids: [productId] })).data)).toEqual(expected);
  });

  it.each(RANGES)('cash exchanges, shifts and audit log: %s', async (_name, range, expected) => {
    await run('DELETE FROM audit_logs');
    for (const [time] of TIMES) {
      await run(`INSERT INTO cash_exchanges (user_id, bank_name, reference_number, bank_amount, cash_amount, created_at)
                 VALUES (?, 'Bank', 'R', 100, 100, ?)`, ADMIN, time);
      await run("INSERT INTO shifts (user_id, opened_at, closed_at, opening_amount, status) VALUES (?, ?, ?, 0, 'closed')", ADMIN, time, time);
      await run("INSERT INTO audit_logs (user_id, action, created_at) VALUES (?, 'X', ?)", ADMIN, time);
    }
    const { cashExchange, shift, audit } = ctx.services;
    expect(at((await cashExchange.getAll({ ...range })).data)).toEqual(expected);
    expect(at((await shift.getAll({ ...range })).data, 'opened_at')).toEqual(expected);
    expect(at((await audit.getAll({ ...range })).data)).toEqual(expected);
  });

  it('cash flow and profit & loss', async () => {
    const cashFlow = await ctx.services.report.getCashFlow(START, END);
    expect(cashFlow).toMatchObject({
      total_sales: 6000, cost_of_goods_sold: 3600, sales_by_payment: [{ payment_method: 'cash', total: 6000, count: 2 }],
    });
    const { dailyData, topProducts } = await ctx.services.report.getProfitLoss(START, END);
    expect(dailyData).toEqual([
      { date: START, sales: 2000, returns: 0, profit: 800 },
      { date: END,   sales: 4000, returns: 0, profit: 1600 },
    ]);
    expect(topProducts).toMatchObject([{ total_sold: 6, revenue: 6000, profit: 2400 }]);
  });
});

it('the dashboard counts today from midnight and the month from its first day', async () => {
  const { product } = await till.stock({ price: 1000 });
  const today = todayLocalISO();
  const first = `${today.slice(0, 7)}-01`;
  await soldAt(`${addDaysISO(first, -1)} 23:59:59`, product.id, 1);
  await soldAt(`${first} 00:00:00`, product.id, 2);
  await soldAt(`${today} 00:00:00`, product.id, 4);
  expect(await ctx.services.dashboard.getStats()).toMatchObject({
    today_sales: today === first ? 6000 : 4000, month_sales: 6000, month_transactions: 2,
  });
});

describe('dead capital', () => {
  it('lists what was not sold for so many days, with the last sale that counts', async () => {
    const cutoff = addDaysISO(todayLocalISO(), -90);
    const before = addDaysISO(cutoff, -1);
    const stock = async () => (await till.stock({ price: 1000, cost: 100, batches: [10] })).product.id;
    const [sells, slow, never, voided, soldOut] = [await stock(), await stock(), await stock(), await stock(), await stock()];
    await soldAt(`${before} 23:59:59`, sells);
    await soldAt(`${cutoff} 00:00:00`, sells);
    await soldAt('2020-01-01 12:00:00', slow);
    await soldAt(`${before} 23:59:59`, slow);
    const undone = await soldAt(`${before} 08:00:00`, voided).then(() => soldAt(`${cutoff} 08:00:00`, voided));
    await run('UPDATE transactions SET is_voided = 1 WHERE id = ?', undone.id);
    await soldAt(`${before} 10:00:00`, soldOut, 10);

    const listed = new Map((await ctx.services.report.getDeadCapital(90)).map((item) => [item.id, item]));
    expect([sells, soldOut].filter((id) => listed.has(id))).toEqual([]);
    expect(listed.get(slow)).toMatchObject({ last_sold: `${before} 23:59:59`, stock_quantity: 8, stock_value: 800 });
    expect(listed.get(voided)).toMatchObject({ last_sold: `${before} 08:00:00` });
    expect(listed.get(never)).toMatchObject({ last_sold: null, stock_quantity: 10, stock_value: 1000 });
  });
});

describe('the next receipt number', () => {
  const day = (iso: string) => iso.replace(/-/g, '');
  const today = day(todayLocalISO()), yesterday = day(addDaysISO(todayLocalISO(), -1));
  const next = (prefix = 'TXN') => ctx.repos.transaction.getNextNumber(prefix);
  const used = (number: string) => run(
    `INSERT INTO transactions (transaction_number, user_id, transaction_type, subtotal, total_amount, payment_method)
     VALUES (?, ?, 'sale', 1, 1, 'cash')`, number, ADMIN);

  it('starts at 1 every day and counts each kind on its own', async () => {
    await used(`TXN-${yesterday}-0041`);
    await used(`RTN-${today}-0007`);
    expect(await next()).toBe(`TXN-${today}-0001`);
    expect(await next('RTN')).toBe(`RTN-${today}-0008`);
  });

  it('goes on after the highest one, also beyond 9999', async () => {
    await used(`TXN-${today}-0009`);
    expect(await next()).toBe(`TXN-${today}-0010`);
    await used(`TXN-${today}-9999`);
    expect(await next()).toBe(`TXN-${today}-10000`);
    await used(`TXN-${today}-10000`);
    expect(await next()).toBe(`TXN-${today}-10001`);
  });

  it('counts purchases and orders for each date by themselves', async () => {
    const { base, purchase, purchaseOrder } = ctx.repos;
    const numbers = async (day: string) => [await purchase.getNextNumber(day), await purchaseOrder.nextNumber(day)];
    expect(await numbers('20260105')).toEqual(['PUR-20260105-001', 'PO-20260105-001']);
    const { id } = await ctx.services.purchase.createSupplier({ name: 'Nile Pharma' }, ADMIN);
    for (const [day, seq] of [['20260105', '009'], ['20260105', '010'], ['20260106', '001'], ['20260105', '003']]) {
      base.db.prepare("INSERT INTO purchases (purchase_number, supplier_id, purchase_date, total_amount, user_id) VALUES (?, ?, '2026-01-05', 100, ?)").run(`PUR-${day}-${seq}`, id, ADMIN);
      base.db.prepare("INSERT INTO purchase_orders (po_number, supplier_id, order_date, user_id) VALUES (?, ?, '2026-01-05', ?)").run(`PO-${day}-${seq}`, id, ADMIN);
    }
    expect(await numbers('20260105')).toEqual(['PUR-20260105-011', 'PO-20260105-011']);
    expect(await numbers('20260106')).toEqual(['PUR-20260106-002', 'PO-20260106-002']);
    expect(await numbers('202601')).toEqual(['PUR-202601-001', 'PO-202601-001']);
  });
});
