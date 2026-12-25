/** The clock of the main computer after a power cut: years ago, or far ahead. */
import { createTestContext, type TestContext } from '../helpers/test-db';
import { cartLine, createTill } from '../helpers/till';
import { addDaysISO, todayLocalISO } from '@core/common/dates';
import { AuditRepository } from '@core/repositories/sql/audit.repository';

const today = todayLocalISO();
let ctx: TestContext, sell: () => Promise<{ sale: { id: number } }>, saleId: number;

beforeEach(async () => {
  ctx = await createTestContext();
  const till = createTill(ctx);
  const { product } = await till.stock({ price: 1000 });
  sell = () => till.sell([cartLine(product.id, { unit_price: 1000 })]);
  saleId = (await sell()).sale.id;
});
afterEach(() => ctx.destroy());

/** As if the last sale had been so many days ago: the clock has jumped by that much since. */
const lastSale = (days: number) => ctx.repos.base.run('UPDATE transactions SET created_at = ? WHERE id = ?', [`${addDaysISO(today, -days)} 12:00:00`, saleId]);

it('has no doubt on a normal day, after a holiday, or with a new shop', async () => {
  expect(await ctx.services.clock.getDoubt()).toBeNull();
  await lastSale(45);
  expect(await ctx.services.clock.getDoubt()).toBeNull();
  const fresh = await createTestContext();
  expect(await fresh.services.clock.getDoubt()).toBeNull();
  fresh.destroy();
});

it('sells nothing while the clock is years behind', async () => {
  await lastSale(-4000);
  expect(await ctx.services.clock.getDoubt()).toMatchObject({ last_sale: `${addDaysISO(today, 4000)} 12:00:00` });
  await expect(sell()).rejects.toMatchObject({ code: 'WRONG_CLOCK' });
  await lastSale(0); // the clock was set
  await sell();
});

it('goes on when an administrator says that the date is right', async () => {
  await lastSale(-300);
  await ctx.services.clock.confirm(1);
  expect(await ctx.services.clock.getDoubt()).toBeNull();
  const { sale } = await sell();
  expect((await ctx.services.audit.getAll({ action: 'CONFIRM_CLOCK' })).total).toBe(1);
  await ctx.repos.base.run('UPDATE transactions SET created_at = ? WHERE id = ?', [`${addDaysISO(today, 300)} 12:00:00`, sale.id]);
  expect(await ctx.services.clock.getDoubt()).not.toBeNull(); // the next time it asks again
});

it('books no regular expenses and clears no log with a clock that is years ahead', async () => {
  const [category] = await ctx.services.expense.getCategories();
  const { id } = await ctx.services.recurringExpense.create({ name: 'Rent', category_id: category.id, amount_type: 'monthly', amount: 450_000, day_of_month: 1 }, 1);
  await ctx.repos.base.run('UPDATE recurring_expenses SET created_at = ? WHERE id = ?', [`${addDaysISO(today, -1500)} 09:00:00`, id]);
  await ctx.repos.base.run(`INSERT INTO audit_logs (user_id, action, created_at) VALUES (1, 'LOGIN', ?)`, [`${addDaysISO(today, -1500)} 09:00:00`]);
  await lastSale(1500);

  expect(await ctx.services.recurringExpense.generateForMissedDays(1)).toBe(0);
  expect(await new AuditRepository(ctx.repos.base).purgeOlderThan(365)).toBe(0);

  await ctx.services.clock.confirm(1); // the shop was really closed that long
  expect(await ctx.services.recurringExpense.generateForMissedDays(1)).toBeGreaterThan(40);
});
