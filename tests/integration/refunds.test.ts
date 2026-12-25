/**
 * Refunds: whatever is returned, in whatever portions, together they give back
 * exactly what the customer paid.
 */
import { createTestContext, type TestContext } from '../helpers/test-db';
import { cartLine, cash, createTill } from '../helpers/till';

let ctx: TestContext;
let till: ReturnType<typeof createTill>;

beforeAll(async () => {
  ctx = await createTestContext();
  till = createTill(ctx);
});
afterAll(() => ctx.destroy());

describe('refunds add up to what was paid', () => {
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

  it('for a box of 30 sold for 10,000 and returned in three lots', async () => {
    const { product, batchIds } = await till.stock({ price: 10_000, cost: 5000, cf: 30 });
    const { sale } = await till.sell([cartLine(product.id, { unit_price: 10_000 })]);
    const returns = [];
    for (let i = 0; i < 3; i++) returns.push(await till.giveBack(sale.id, batchIds[0], 10));
    expect(sum(returns.map((r) => r.total_amount))).toBe(10_000);
    // Nothing is left of the profit either.
    const profit = sum([...sale.items!, ...returns.flatMap((r) => r.items!)].map((i) => i.gross_profit));
    expect(profit).toBe(0);
  });

  it('after line and checkout discounts, on the drawer as well', async () => {
    const { product, batchIds } = await till.stock({ price: 777, cf: 7 });
    const { sale } = await till.sell(
      [cartLine(product.id, { unit_price: 777, quantity: 3, discount_percent: 7 })], { ...cash, extraDiscount: 191 },
    );
    const returns = [];
    for (const quantity of [1, 5, 4, 11]) returns.push(await till.giveBack(sale.id, batchIds[0], quantity));
    expect(sum(returns.map((r) => r.total_amount))).toBe(sale.total_amount);
    expect(sum(returns.map((r) => r.cash_tendered))).toBe(sale.total_amount);
  });

  it('for a mixed payment, in cash and in the bank', async () => {
    const { product, batchIds } = await till.stock({ price: 1001, cf: 10 });
    const { sale } = await till.sell([cartLine(product.id, { unit_price: 1001 })], {
      paymentMethod: 'mixed', extraDiscount: 0, bankAmount: 334, bankName: 'Bank of Khartoum', referenceNumber: 'R2',
    });
    const returns = [];
    for (let i = 0; i < 10; i++) returns.push(await till.giveBack(sale.id, batchIds[0], 1));
    expect(sum(returns.map((r) => r.total_amount))).toBe(1001);
    expect(sum(returns.map((r) => r.cash_tendered))).toBe(667);
  });

  it('keeps the unit, price and cost of a returned line as they were sold', async () => {
    const { product, batchIds } = await till.stock({ price: 1000, cost: 600, cf: 10 });
    const { sale } = await till.sell([cartLine(product.id, { unit_price: 1000 })]);
    const back = await till.giveBack(sale.id, batchIds[0], 5);
    expect(back.items![0]).toMatchObject({
      quantity_base: 5, unit_type: 'parent', unit_price: 1000, cost_price: 600, line_total: 500, gross_profit: -200,
    });
  });

  it('for a batch that no longer exists, returned in two goes', async () => {
    // Old databases can hold sales of batches that were deleted later.
    const { product, batchIds } = await till.stock({ price: 1000, cost: 600, cf: 3, batches: [3] });
    const { sale } = await till.sell([cartLine(product.id, { unit_price: 1000 })]);
    await ctx.repos.base.exec(`PRAGMA foreign_keys = OFF; DELETE FROM batches WHERE id = ${batchIds[0]}; PRAGMA foreign_keys = ON;`);

    const first = await till.giveBack(sale.id, batchIds[0], 1);
    const second = await till.giveBack(sale.id, batchIds[0], 2);
    expect(first.total_amount + second.total_amount).toBe(1000);
    await expect(till.giveBack(sale.id, batchIds[0], 1)).rejects.toThrow(/Not so much of .* is left of this sale/);

    const restored = await ctx.services.batch.getByProduct(product.id);
    expect(restored).toHaveLength(1);
    expect(restored[0]).toMatchObject({ status: 'quarantine', quantity_base: 3, cost_per_parent: 600, selling_price_parent: 1000 });
  });
});
