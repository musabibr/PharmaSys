/**
 * What the customer pays, what the till shows and what is recorded must be the
 * same number.
 */
import { createTestContext, type TestContext } from '../helpers/test-db';
import { ADMIN, cartLine, cash, createTill } from '../helpers/till';
import type { CreateTransactionInput } from '@core/types/models';

let ctx: TestContext;
let till: ReturnType<typeof createTill>;

beforeAll(async () => {
  ctx = await createTestContext();
  till = createTill(ctx);
});
afterAll(() => ctx.destroy());

describe('a sale records what the customer paid', () => {
  it('takes a line discount off once', async () => {
    const { product } = await till.stock({ price: 100_000 });
    const { sale } = await till.sell([cartLine(product.id, { unit_price: 100_000, discount_percent: 10 })]);
    expect(sale.total_amount).toBe(90_000);
    expect(sale.cash_tendered).toBe(90_000);
    expect(sale.subtotal).toBe(90_000);
    expect(sale.discount_amount).toBe(0);
  });

  it('takes a line discount and an extra discount off once each', async () => {
    const { product } = await till.stock({ price: 1000 });
    const { sale, shown } = await till.sell(
      [cartLine(product.id, { quantity: 3, discount_percent: 15 })], { ...cash, extraDiscount: 50 },
    );
    expect(shown).toBe(2500);
    expect(sale).toMatchObject({ subtotal: 2550, discount_amount: 50, total_amount: 2500 });
  });

  it('accepts a mixed payment on a discounted line', async () => {
    const { product } = await till.stock({ price: 1000 });
    const { sale } = await till.sell([cartLine(product.id, { discount_percent: 10 })], {
      paymentMethod: 'mixed', extraDiscount: 0, bankAmount: 400, bankName: 'Bank of Khartoum', referenceNumber: 'R1',
    });
    expect(sale).toMatchObject({ total_amount: 900, cash_tendered: 500 });
    expect(JSON.parse(sale.payment as string)).toEqual({ cash: 500, bank: 400 });
  });

  it('records the total the till showed for any price, quantity and discount', async () => {
    const { product: whole } = await till.stock({ price: 1000 });
    const { product: packs } = await till.stock({ price: 1000, cf: 7, batches: Array(12).fill(9000) });
    const differences: string[] = [];
    for (const unit_price of [5, 33, 150, 333, 995, 1250, 7777]) {
      for (const discount_percent of [0, 3, 5, 12, 15, 33]) {
        for (const quantity of [1, 3, 10]) {
          const lines = [
            cartLine(whole.id, { unit_price, discount_percent, quantity }),
            cartLine(packs.id, { unit_price, discount_percent, quantity, unit_type: 'child' }),
            cartLine(packs.id, { unit_price, discount_percent, quantity, unit_type: 'parent' }),
          ];
          const { sale, shown } = await till.sell(lines);
          if (sale.total_amount !== shown) differences.push(`${quantity} × ${unit_price} −${discount_percent}%: ${shown} ≠ ${sale.total_amount}`);
        }
      }
    }
    expect(differences).toEqual([]);
  });

  it('keeps the total when a line is filled from several batches', async () => {
    const { product } = await till.stock({ price: 101, cf: 10, batches: [25, 7, 3, 1, 4] });
    const { sale, shown } = await till.sell([cartLine(product.id, { unit_price: 101, quantity: 4, discount_percent: 7 })]);
    expect(sale.items).toHaveLength(5);
    expect(sale.total_amount).toBe(shown);
    expect(sale.items!.reduce((s, i) => s + i.line_total, 0)).toBe(shown);
    expect(Math.min(...sale.items!.map((i) => i.line_total))).toBeGreaterThanOrEqual(0);
  });

  it('counts fractional unit costs in full', async () => {
    // 1,000 a box of 3: 333.333 a strip. 30 strips cost 10,000, not 30 × 333.
    const { product } = await till.stock({ price: 1500, cost: 1000, cf: 3 });
    const { sale } = await till.sell([cartLine(product.id, { unit_price: 500, quantity: 30, unit_type: 'child' })]);
    expect(sale.items![0].gross_profit).toBe(5000);
  });
});

describe('the server refuses a sale that does not add up', () => {
  const payload = (productId: number, over: object = {}, line: object = {}) => ({
    transaction_type: 'sale', subtotal: 900, discount_amount: 0, total_amount: 900,
    payment_method: 'cash', cash_tendered: 900,
    items: [{ product_id: productId, quantity: 1, unit_type: 'parent', unit_price: 1000, discount_percent: 10, ...line }],
    ...over,
  }) as unknown as CreateTransactionInput;
  const create = (data: CreateTransactionInput) => ctx.services.transaction.createSale(data, ADMIN, 'admin');

  let productId: number;
  let batchId: number;
  beforeAll(async () => {
    const s = await till.stock({ price: 1000, batches: [50] });
    productId = s.product.id;
    batchId = s.batchIds[0];
  });
  afterEach(async () => {
    // Whatever was refused must leave the stock alone.
    expect((await ctx.services.batch.getById(batchId)).quantity_base).toBe(50);
  });

  it('when its total differs from the total the till showed', async () => {
    // What the till used to send: the line discount again as a sale discount.
    await expect(create(payload(productId, { discount_amount: 100 }))).rejects.toThrow(/was 900, is now 800/);
    await expect(create(payload(productId, { total_amount: undefined }))).rejects.toThrow(/total/i);
  });

  it.each([
    ['a fractional price', { unit_price: 0.5 }],
    ['a negative price', { unit_price: -1000 }],
    ['a price that is not a number', { unit_price: 'abc' }],
    ['a discount above 100%', { discount_percent: 101 }],
    ['a negative discount', { discount_percent: -1 }],
    ['an unknown unit', { unit_type: 'box' }],
  ])('for %s', async (_name, line) => {
    await expect(create(payload(productId, {}, line))).rejects.toMatchObject({ statusCode: 400 });
  });

  it('for a mixed payment with a negative part', async () => {
    await expect(create(payload(productId, { payment_method: 'mixed', payment: { cash: -100, bank: 1000 } })))
      .rejects.toMatchObject({ statusCode: 400 });
  });
});
