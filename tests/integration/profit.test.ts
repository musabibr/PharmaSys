/** Every report has to show the same profit for the same sales. */
import { createTestContext, type TestContext } from '../helpers/test-db';
import { ADMIN, cartLine, cash, createTill } from '../helpers/till';
import { todayLocalISO } from '@core/common/dates';

let ctx: TestContext;
let till: ReturnType<typeof createTill>;
const today = todayLocalISO();

beforeEach(async () => {
  ctx = await createTestContext();
  till = createTill(ctx);
});
afterEach(() => ctx.destroy());

async function profits() {
  const cashFlow = await ctx.services.report.getCashFlow(today, today);
  const pl = await ctx.services.report.getProfitLoss(today, today);
  return {
    cashFlow: cashFlow.gross_profit,
    daily: pl.dailyData.reduce((s, d) => s + d.profit, 0),
    topProducts: pl.topProducts.reduce((s, p) => s + p.profit, 0),
  };
}
const all = (profit: number) => ({ cashFlow: profit, daily: profit, topProducts: profit });

it('takes a checkout discount off the profit everywhere', async () => {
  const { product } = await till.stock({ price: 5000, cost: 3500 });
  await till.sell([cartLine(product.id, { unit_price: 5000 })], { ...cash, extraDiscount: 500 });
  expect(await profits()).toEqual(all(1000));
});

it('counts the full cost of strips from a box whose cost does not divide evenly', async () => {
  // 1,000 a box of 3: 30 strips cost 10,000.
  const { product } = await till.stock({ price: 1500, cost: 1000, cf: 3 });
  await till.sell([cartLine(product.id, { unit_price: 500, quantity: 30, unit_type: 'child' })]);
  expect(await profits()).toEqual(all(5000));
  expect((await ctx.services.report.getCashFlow(today, today)).cost_of_goods_sold).toBe(10_000);
});

it('gives back the profit of what is returned', async () => {
  const { product, batchIds } = await till.stock({ price: 1000, cost: 600, cf: 10 });
  const other = await till.stock({ price: 700, cost: 500 });
  const { sale } = await till.sell(
    [cartLine(product.id, { unit_price: 1000, quantity: 2, discount_percent: 10 }), cartLine(other.product.id, { unit_price: 700 })],
    { ...cash, extraDiscount: 100 },
  );
  // 1,800 + 700 − 100 collected; 1,200 + 500 cost.
  expect(await profits()).toEqual(all(700));

  await till.giveBack(sale.id, batchIds[0], 5); // a quarter of the two boxes
  const [returned] = (await ctx.services.transaction.getById(sale.id)).returns!;
  expect(await profits()).toEqual(all(2400 - returned.total_amount - (1700 - 300)));

  await till.giveBack(sale.id, batchIds[0], 15);
  await till.giveBack(sale.id, other.batchIds[0], 1);
  expect(await profits()).toEqual(all(0));
});

it('leaves out expenses that were deleted', async () => {
  const [category] = await ctx.services.expense.getCategories();
  const recurring = await ctx.services.recurringExpense.create({
    name: 'Rent', category_id: category.id, amount: 5000, amount_type: 'daily',
  } as any, ADMIN);
  await ctx.services.recurringExpense.generateForMissedDays(ADMIN, [recurring.id]);
  const kept = await ctx.services.expense.create({ category_id: category.id, amount: 300, expense_date: today, payment_method: 'cash' } as any, ADMIN);
  const { data } = await ctx.services.expense.getAll({ start_date: today, end_date: today });
  await ctx.services.expense.delete(data.find((e) => e.id !== kept.id)!.id, ADMIN, 'admin', 'Booked by mistake');

  const cashFlow = await ctx.services.report.getCashFlow(today, today);
  expect(cashFlow).toMatchObject({ operational_expenses: 300, cash_expenses: 300 });
  const pl = await ctx.services.report.getProfitLoss(today, today);
  expect(pl.expensesByCategory).toEqual([{ category: category.name, total: 300 }]);
});

it('counts the full cost of strips sold before decimals were kept', async () => {
  // Earlier versions booked 30 strips at 333.333 as 30 × 333.
  const { product, batchIds } = await till.stock({ price: 1500, cost: 1000, cf: 3 });
  const { sale } = await till.sell([cartLine(product.id, { unit_price: 500, quantity: 30, unit_type: 'child' })]);
  await ctx.repos.base.exec(`UPDATE transaction_items SET gross_profit = 15000 - 9990 WHERE transaction_id = ${sale.id}`);
  expect(await profits()).toEqual(all(5000));

  const back = await till.giveBack(sale.id, batchIds[0], 30);
  await ctx.repos.base.exec(`UPDATE transaction_items SET gross_profit = 9990 - 15000 WHERE transaction_id = ${back.id}`);
  expect(await profits()).toEqual(all(0));
});
