/**
 * Days are the shop's days. Sudan is two hours ahead of UTC, so a UTC date is
 * yesterday's until two in the morning, and midnight turned into a UTC date is
 * always the day before. The suite also runs with TZ=Africa/Khartoum.
 */
import * as fs from 'fs';
import * as path from 'path';
import { createTestContext, type TestContext } from '../helpers/test-db';
import { ADMIN, createTill } from '../helpers/till';
import { addDaysISO, toLocalISODate } from '@core/common/dates';

let ctx: TestContext;

beforeAll(async () => { ctx = await createTestContext(); });
afterAll(() => ctx.destroy());
afterEach(() => { jest.useRealTimers(); });

/** Only the clock is faked; the database works on real microtasks. */
const setClock = (...at: [number, number, number, number, number]) =>
  jest.useFakeTimers({ now: new Date(...at), doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask', 'setTimeout', 'setInterval', 'performance'] });

describe('recurring expenses', () => {
  const booked = (id: number) => (ctx.repos.base.db
    .prepare('SELECT expense_date FROM expenses WHERE recurring_expense_id = ? ORDER BY expense_date').all(id) as Array<{ expense_date: string }>)
    .map((r) => r.expense_date);

  /** `created` belongs to the faked clock; the database would write the real time. */
  async function rule(created: string, amount_type: 'monthly' | 'daily', day_of_month?: number) {
    const [category] = await ctx.services.expense.getCategories();
    const { id } = await ctx.services.recurringExpense.create({
      name: `Rent ${Math.random()}`, category_id: category.id, amount: 500, amount_type, day_of_month,
    } as any, ADMIN);
    await ctx.repos.base.exec(`UPDATE recurring_expenses SET created_at = '${created} 12:00:00' WHERE id = ${id}`);
    return id;
  }
  const generate = (id: number) => ctx.services.recurringExpense.generateForMissedDays(ADMIN, [id]);

  it('books rent for 1 January in January, not in December', async () => {
    const id = await rule('2026-12-20', 'monthly', 1);
    setClock(2026, 11, 20, 9, 0);
    await generate(id);
    setClock(2027, 0, 1, 0, 30); // half past midnight
    await generate(id);
    setClock(2027, 1, 14, 9, 0);
    await generate(id);
    expect(booked(id)).toEqual(['2027-01-01', '2027-02-01']);
  });

  it('books a daily expense once for every day, today included', async () => {
    const id = await rule('2026-02-27', 'daily');
    setClock(2026, 1, 27, 0, 30);
    await generate(id);
    expect(booked(id)).toEqual(['2026-02-27']);
    setClock(2026, 2, 2, 23, 30);
    await generate(id);
    await generate(id);
    expect(booked(id)).toEqual(['2026-02-27', '2026-02-28', '2026-03-01', '2026-03-02']);
  });

  it('books the first due day of a new expense even if the shop was closed on it', async () => {
    const id = await rule('2026-10-20', 'monthly', 1);
    setClock(2026, 10, 3, 9, 0); // started on the 3rd, not on the 1st
    await generate(id);
    expect(booked(id)).toEqual(['2026-11-01']);
  });

  it('previews the same dates it books', async () => {
    const id = await rule('2026-06-01', 'monthly', 15);
    setClock(2026, 5, 15, 8, 0);
    const { items } = await ctx.services.recurringExpense.previewGeneration();
    expect(items.find((i) => i.itemId === id)!.dates).toEqual(['2026-06-15']);
  });

  it('catches up at most 90 days, and says so', async () => {
    const id = await rule('2025-01-01', 'daily');
    setClock(2025, 0, 1, 8, 0);
    await generate(id);
    setClock(2025, 11, 31, 8, 0);
    const preview = await ctx.services.recurringExpense.previewGeneration();
    expect(preview.capped).toBe(true);
    expect(preview.items.find((i) => i.itemId === id)!.dates).toHaveLength(90);
  });
});

describe('supplier payments', () => {
  const today = toLocalISODate(new Date());

  async function due(daysFromNow: number) {
    const { product } = await createTill(ctx).stock({ price: 1500, batches: [] });
    const { id } = await ctx.services.purchase.createPurchase({
      purchase_date: today, total_amount: 1000,
      items: [{ product_id: product.id, quantity: 1, cost_per_parent: 1000, selling_price_parent: 1500, expiry_date: '06/31' }],
      payment_plan: { type: 'installments', installments: [{ due_date: addDaysISO(today, daysFromNow), amount: 1000 }] },
    } as any, ADMIN);
    return id;
  }

  it('are due tomorrow in 1 day, today in 0, and overdue from yesterday', async () => {
    const [tomorrow, now, yesterday, nextWeek, later] = [await due(1), await due(0), await due(-1), await due(7), await due(8)];
    const upcoming = new Map((await ctx.services.purchase.getUpcomingPayments()).map((p) => [p.purchase_id, p.days_until_due]));
    expect([upcoming.get(tomorrow), upcoming.get(now), upcoming.get(nextWeek)]).toEqual([1, 0, 7]);
    expect(upcoming.has(yesterday) || upcoming.has(later)).toBe(false); // the alert starts 7 days ahead
    const overdue = await ctx.services.purchase.getAgingPayments();
    expect(overdue.map((p) => [p.purchase_id, p.days_overdue])).toEqual([[yesterday, 1]]);
    expect(await ctx.services.purchase.getOverdueSummary()).toEqual({ count: 1, total: 1000 });
    expect((await ctx.services.purchase.getUpcomingSummary()).count).toBe(3);
  });

  it('are dated on the day they were paid, also after midnight', async () => {
    const [payment] = await ctx.services.purchase.getPayments(await due(5));
    setClock(2027, 2, 10, 0, 30);
    expect((await ctx.services.purchase.markPaymentPaid(payment.id, 'cash', ADMIN)).paid_date).toBe('2027-03-10');
  });
});

it('no code turns a moment into a UTC date', () => {
  const root = path.join(__dirname, '../../src');
  const found: string[] = [];
  const scan = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) { scan(file); continue; }
      if (!/\.tsx?$/.test(entry.name) || /[\\/]pg[\\/]/.test(file)) continue;
      fs.readFileSync(file, 'utf8').split('\n').forEach((text, i) => {
        const code = text.replace(/\/\/.*|^\s*\*.*/, '');
        const utcDate = /toISOString\(\)\s*\.(slice|substring)\(0, ?1\d\)/.test(code) || /toISOString\(\)\.split\('T'\)/.test(code);
        const utcNow = /'now'(?!\s*,\s*'localtime')/.test(code);
        if (utcDate || utcNow) found.push(`${path.relative(root, file)}:${i + 1} ${code.trim()}`);
      });
    }
  };
  for (const dir of ['core', 'transport', 'platform', 'renderer-react']) scan(path.join(root, dir));
  // Calendar arithmetic that starts and ends in UTC is fine.
  expect(found.filter((line) => !/^core[\\/]common[\\/]validation\.ts/.test(line))).toEqual([]);
});
