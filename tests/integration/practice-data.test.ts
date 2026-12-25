/** The invented pharmacy of practice mode: worth practising with, and right in every number. */
import type { TestContext } from '../helpers/test-db';
import { createTill, cartLine, unexplained } from '../helpers/till';
import { MigrationRepository } from '@core/repositories/sql/migration.repository';
import { createRepositories } from '@core/repositories/sql/index';
import { ServiceContainer } from '@core/services/index';
import { EventBus } from '@core/events/event-bus';
import { createPracticeData, PRACTICE_USERS } from '@core/practice/practice-data';
import { addDaysISO, todayLocalISO } from '@core/common/dates';
import { isExpired } from '@core/common/expiry';
import { resolvePermissions } from '@core/common/permissions';
import { PRESETS } from '@core/common/rights';
import type { Product } from '@core/types/models';

let ctx: TestContext;
let products: Product[];
const today = todayLocalISO();
const count = async (sql: string) => (await ctx.repos.base.getOne<{ n: number }>(`SELECT COUNT(*) AS n FROM ${sql}`))!.n;

beforeAll(async () => {
  const repos = createRepositories(':memory:', '/tmp/test-data');
  await new MigrationRepository(repos.base, '/tmp/test-data').initialise(false, false);
  const bus = new EventBus();
  ctx = { repos, bus, services: new ServiceContainer(repos, bus, '/tmp/test-data'), destroy: () => repos.base.close() };
  await createPracticeData(repos, ctx.services, 'en');
  products = await ctx.services.product.getAll();
});
afterAll(() => ctx.destroy());

describe('the invented pharmacy', () => {
  it('has 40 to 60 medicines, each with a price and a barcode of its own', async () => {
    expect(products.length).toBeGreaterThanOrEqual(40);
    expect(products.length).toBeLessThanOrEqual(60);
    expect(new Set(products.map((p) => p.barcode)).size).toBe(products.length);
    for (const { barcode } of products) {
      const digits = [...barcode!].map(Number);
      expect(digits.reduce((sum, digit, i) => sum + digit * (i % 2 ? 3 : 1), 0) % 10).toBe(0);
    }
    expect(products.filter((p) => (p.conversion_factor ?? 1) > 1).length).toBeGreaterThan(20);
  });

  it('has an example of everything that needs attention', async () => {
    const todo = (await ctx.services.dashboard.getToday((await ctx.services.user.getById(1)))).todo;
    expect(todo.expired!.batches).toBe(1);
    expect(todo.running_out!.sold_out).toBe(1);
    expect(products.filter((p) => !p.total_stock_base).length).toBe(2);
    expect(todo.debts!.length).toBe(1);
    expect(todo.drawers!.length).toBe(1);
    expect(todo).toMatchObject({ doubled_sales: 0, no_price: 0, forgotten_shifts: [], parked: { lines: 0 } });
    const low = products.filter((p) => (p.total_stock_base ?? 0) > 0 && (p.total_stock_base ?? 0) < p.min_stock_level);
    expect(low.map((p) => p.name)).toEqual(['Mixtard 30 Insulin']);
    const soon = await count(`batches WHERE quantity_base > 0 AND expiry_date >= '${today}' AND expiry_date <= '${addDaysISO(today, 90)}'`);
    expect(soon).toBeGreaterThanOrEqual(3);
  });

  it('has suppliers with invoices, expenses, and things on the order list', async () => {
    expect(await count('suppliers')).toBe(3);
    expect(await count('purchases')).toBeGreaterThanOrEqual(5);
    expect(await count("purchases WHERE payment_status = 'paid'")).toBeGreaterThan(0);
    expect(await count("purchases WHERE payment_status = 'partial'")).toBe(1);
    expect(await count('expenses')).toBe(4);
    expect(await count('needed_items WHERE closed_at IS NULL')).toBe(2);
  });

  it('was open on each of the last 14 days, with numbers of those days, and not today', async () => {
    const days = await ctx.repos.base.getAll<{ day: string; n: number }>("SELECT DATE(created_at) AS day, COUNT(*) AS n FROM transactions WHERE transaction_type = 'sale' GROUP BY 1 ORDER BY 1");
    expect(days.map(({ day }) => day)).toEqual(Array.from({ length: 14 }, (_, i) => addDaysISO(today, i - 14)));
    expect(Math.min(...days.map(({ n }) => n))).toBeGreaterThanOrEqual(8);
    expect(await count("transactions WHERE substr(transaction_number, 5, 8) <> strftime('%Y%m%d', created_at)")).toBe(0);
    expect(await count('shifts WHERE closed_at IS NULL OR closed_at < opened_at OR DATE(closed_at) <> DATE(opened_at)')).toBe(0);
    expect(await count(`audit_logs WHERE created_at >= '${today}'`)).toBe(0);
    expect(await count("transactions WHERE transaction_type = 'return'")).toBe(1);
  });

  it('has stock without a single difference', async () => {
    expect(await unexplained(ctx)).toEqual([]);
    expect(await count('batches WHERE quantity_base < 0')).toBe(0);
  });

  it('is nobody without rights: the three people have the usual ones, and no password anybody knows', async () => {
    for (const role of ['cashier', 'pharmacist'] as const) {
      const user = (await ctx.services.user.getAll()).find((u) => u.username === PRACTICE_USERS[role])!;
      expect(resolvePermissions(user)).toEqual(PRESETS.find((p) => p.id === role)!.permissions);
    }
    expect((await ctx.services.user.getAll()).map((u) => u.role).sort()).toEqual(['admin', 'cashier', 'pharmacist']);
    expect(await ctx.services.auth.isFirstLaunch()).toBe(false);
  });

  it('can sell everything that is there, and take back what was sold yesterday', async () => {
    const till = createTill(ctx);
    const cashier = (await ctx.repos.user.findByUsername(PRACTICE_USERS.cashier))!.id;
    await ctx.services.shift.open(1, 0);
    await ctx.services.shift.open(cashier, 0);
    let sold = 0;
    for (const p of products) {
      const [batch] = await ctx.repos.batch.getAvailableByProduct(p.id);
      if (!batch) continue;
      expect(isExpired(batch.expiry_date)).toBe(false);
      await till.sell([cartLine(p.id, { conversion_factor: p.conversion_factor ?? 1, unit_type: 'parent' as any })]);
      sold++;
    }
    expect(products.length - sold).toBe(2);
    const last = (await ctx.repos.base.getOne<{ id: number }>("SELECT id FROM transactions WHERE transaction_type = 'sale' AND user_id = ? AND DATE(created_at) = ? ORDER BY id LIMIT 1", [cashier, addDaysISO(today, -1)]))!;
    const { items } = await ctx.services.transaction.getById(last.id);
    await ctx.services.transaction.createReturn({ original_transaction_id: last.id, items: [{ batch_id: items![0].batch_id!, unit_type: items![0].unit_type, quantity: 1 }] }, cashier, 'cashier');
    expect(await unexplained(ctx)).toEqual([]);
  });
});
