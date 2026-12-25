/** Every report has to show the same profit for the same sales. */
import { createTestContext, type TestContext } from '../helpers/test-db';
import { ADMIN, cartLine, cash, createTill } from '../helpers/till';
import { addDaysISO, todayLocalISO } from '@core/common/dates';

let ctx: TestContext;
let till: ReturnType<typeof createTill>;
const today = todayLocalISO();

beforeEach(async () => {
  ctx = await createTestContext();
  till = createTill(ctx);
});
afterEach(() => ctx.destroy());

const boss = async () => await ctx.services.user.getById(ADMIN);
const profit = async (from = today, to = today) => await ctx.services.report.getProfit(from, to, await boss());

async function profits() {
  const { left, days, products } = await profit();
  return {
    left,
    daily: days!.reduce((s, d) => s + d.left, 0),
    products: products!.reduce((s, p) => s + p.sales - p.cost, 0),
  };
}
const all = (sum: number) => ({ left: sum, daily: sum, products: sum });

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
  expect((await profit()).cost).toBe(10_000);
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

  expect(await profit()).toMatchObject({ sales: 2400 - returned.total_amount, returned: returned.total_amount });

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

  expect(await profit()).toMatchObject({
    expenses: 300, left: -300, expense_kinds: [{ category: category.name, count: 1, amount: 300 }],
    money: { expenses: { cash: -300, bank: 0 } },
  });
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

it('takes off what broken and expired goods had cost, until that is taken back', async () => {
  const { product, batchIds: [id] } = await till.stock({ price: 900, cost: 600, cf: 3, batches: [30] });
  await till.sell([cartLine(product.id, { unit_price: 900 })]);
  await ctx.services.batch.reportDamage(id, 4, 'Fell down', 'damage', ADMIN);
  await ctx.services.batch.reportDamage(id, 2, 'Too old', 'expiry', ADMIN);
  expect(await profit()).toMatchObject({ sales: 900, cost: 600, losses: 1200, expenses: 0, left: -900 });

  const { data } = await ctx.services.batch.getAdjustments({ product_id: product.id });
  await ctx.services.batch.reverseAdjustment(data.find((a) => a.type === 'damage')!.id, ADMIN);
  expect(await profit()).toMatchObject({ losses: 400, left: -100 });
});

it('is not changed by a stock count, a voided sale, an exchange or paying a supplier', async () => {
  const { product, batchIds: [id] } = await till.stock({ price: 900, cost: 600, batches: [30] });
  await till.sell([cartLine(product.id, { unit_price: 900 })]);
  const { sale } = await till.sell([cartLine(product.id, { unit_price: 900 })]);
  await ctx.services.transaction.voidTransaction(sale.id, 'By mistake', ADMIN, true);
  const batch = await ctx.services.batch.getById(id);
  await ctx.services.batch.update(id, { quantity_base: 20, version: batch.version, reason: 'Counted' } as any, ADMIN);
  await ctx.repos.base.run("INSERT INTO cash_exchanges (user_id, bank_name, reference_number, bank_amount, cash_amount) VALUES (?, 'Bank', 'R', 550, 500)", [ADMIN]);
  await ctx.repos.base.run("INSERT INTO purchases (purchase_number, purchase_date, total_amount, total_paid, payment_status, user_id) VALUES ('P-1', ?, 700, 700, 'paid', ?)", [today, ADMIN]);
  const { id: purchase } = (await ctx.repos.base.getOne<{ id: number }>("SELECT id FROM purchases WHERE purchase_number = 'P-1'"))!;
  await ctx.repos.base.run("INSERT INTO purchase_payments (purchase_id, due_date, amount, is_paid, paid_date, paid_amount, payment_method) VALUES (?, ?, 700, 1, ?, 700, 'bank_transfer')", [purchase, today, today]);

  expect(await profit()).toMatchObject({
    sales: 900, cost: 600, losses: 0, expenses: 0, left: 300,
    money: { sales: { cash: 900, bank: 0 }, returns: { cash: 0, bank: 0 }, expenses: { cash: 0, bank: 0 }, suppliers: { cash: 0, bank: -700 }, exchanges: { cash: -500, bank: 550 } },
    payments: [{ payment_method: 'cash', count: 1, amount: 900 }],
  });
});

it('says which products were sold below cost, but not for a pound of rounding', async () => {
  const cheap = await till.stock({ price: 1000, cost: 600 });
  const strips = await till.stock({ price: 1000, cost: 1000, cf: 3 }); // 333 for a strip that cost 333.333
  await till.sell([cartLine(cheap.product.id, { unit_price: 1000, quantity: 2, discount_percent: 50 })]);
  await till.sell([cartLine(strips.product.id, { unit_price: 333, quantity: 3, unit_type: 'child' })]);
  const lost = Object.fromEntries((await profit()).products!.map((p) => [p.product_id, p.lost]));
  expect(lost).toEqual({ [cheap.product.id]: 200, [strips.product.id]: 0 });
});

it('finds a loss on large packs, and none on what came back', async () => {
  const large = await till.stock({ price: 1000, cost: 1090, cf: 100, batches: [900] });
  const back = await till.stock({ price: 500, cost: 800, cf: 10, batches: [100] });
  await till.sell([cartLine(large.product.id, { unit_price: 1000, quantity: 5 })]);
  const { sale } = await till.sell([cartLine(back.product.id, { unit_price: 500, quantity: 2 })]);
  const lost = async () => Object.fromEntries((await profit()).products!.map((p) => [p.product_id, p.lost]));
  expect(await lost()).toEqual({ [large.product.id]: 450, [back.product.id]: 600 });
  await till.giveBack(sale.id, back.batchIds[0], 10);
  expect((await lost())[back.product.id]).toBe(300);
  await till.giveBack(sale.id, back.batchIds[0], 10);
  expect((await lost())[back.product.id]).toBe(0);
});

it('keeps what thrown-away goods had cost, whatever happens to the batch later', async () => {
  const { product, batchIds: [id] } = await till.stock({ price: 1000, cost: 600, cf: 10, batches: [50] });
  await ctx.services.batch.reportDamage(id, 10, 'Fell down', 'damage', ADMIN);
  await ctx.services.product.update(product.id, { conversion_factor: 20 } as any, ADMIN);
  await ctx.repos.base.run('UPDATE batches SET cost_per_parent = 900, cost_per_child = 45 WHERE id = ?', [id]);
  expect((await profit()).losses).toBe(600);
  const { data } = await ctx.services.batch.getAdjustments({ product_id: product.id });
  expect(data.length).toBeGreaterThan(0);
  expect(data.some((row) => 'cost' in row)).toBe(false); // that list is not only for people who may see costs
});

it('does not count as money of the shop what somebody paid out of their own pocket', async () => {
  for (const from of ['own', 'bank']) {
    await ctx.repos.base.run("INSERT INTO supplier_payments (amount, taken_from, invoices, user_id) VALUES (100, ?, '[]', ?)", [from, ADMIN]);
    await ctx.repos.base.run("INSERT INTO purchases (purchase_number, purchase_date, total_amount, total_paid, payment_status, user_id) VALUES (?, ?, 100, 100, 'paid', ?)", [from, today, ADMIN]);
    await ctx.repos.base.run(`INSERT INTO purchase_payments (purchase_id, due_date, amount, is_paid, paid_date, paid_amount, payment_method, supplier_payment_id)
      VALUES ((SELECT id FROM purchases WHERE purchase_number = ?), ?, 100, 1, ?, 100, ?, (SELECT MAX(id) FROM supplier_payments))`, [from, today, today, from === 'own' ? 'cash' : 'bank_transfer']);
  }
  expect((await profit()).money!.suppliers).toEqual({ cash: 0, bank: -100 });
});

it('compares with the days before, if there were any', async () => {
  const { product } = await till.stock({ price: 1000, cost: 600 });
  const { sale } = await till.sell([cartLine(product.id, { unit_price: 1000, quantity: 2 })]);
  expect((await profit()).before).toBeNull();
  await ctx.repos.base.run('UPDATE transactions SET created_at = ? WHERE id = ?', [`${addDaysISO(today, -7)} 12:00:00`, sale.id]);
  expect((await profit()).before).toEqual({ from: addDaysISO(today, -7), to: addDaysISO(today, -7), sales: 2000, left: 800 });
  await expect(profit(today, addDaysISO(today, -1))).rejects.toMatchObject({ statusCode: 400 });
  await expect(profit('x', today)).rejects.toMatchObject({ statusCode: 400 });
});

it('shows each part to those who could see it on the old pages', async () => {
  const parts = async (permission: string) => {
    const { id } = await ctx.services.user.create({ username: permission.slice(8), full_name: 'Mona', password: 'secret-123', role: 'pharmacist', permissions: [permission] } as any, ADMIN);
    return Object.keys(await ctx.services.report.getProfit(today, today, await ctx.services.user.getById(id))).slice(9);
  };
  expect(await parts('reports.profit_loss')).toEqual(['days', 'products', 'expense_kinds']);
  expect(await parts('reports.cash_flow')).toEqual(['money', 'payments']);
});
