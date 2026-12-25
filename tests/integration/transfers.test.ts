/** The message of a bank transfer can be shown twice. The second time it pays for nothing. */
import { createTestContext, type TestContext } from '../helpers/test-db';
import { createTill, cartLine } from '../helpers/till';
import type { CheckoutForm } from '@/lib/checkout';

let ctx: TestContext;
let till: ReturnType<typeof createTill>;
let id: number;
const paid = (referenceNumber: string, over: Partial<CheckoutForm> = {}): CheckoutForm =>
  ({ paymentMethod: 'bank_transfer', extraDiscount: 0, bankName: 'Bank', referenceNumber, ...over });
const sell = async (form: CheckoutForm) => (await till.sell([cartLine(id)], form)).sale;
const exchange = (reference_number: string, transfer_confirmed?: boolean) => ctx.services.cashExchange.create(
  { bank_name: 'Bank', reference_number, bank_amount: 500, cash_amount: 500, transfer_confirmed }, 1, 'admin');

beforeEach(async () => {
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  ctx = await createTestContext();
  till = createTill(ctx);
  id = (await till.stock({ price: 1000 })).product.id;
  await ctx.services.shift.open(1, 100_000);
});
afterEach(() => { ctx.destroy(); jest.restoreAllMocks(); });

it('pays for one sale, however the number is typed', async () => {
  const first = await sell(paid(' 48 213 377 '));
  expect(first.reference_number).toBe('48213377');
  for (const typed of ['48213377', '٤٨٢١٣٣٧٧', '4821 3377']) {
    await expect(sell(paid(typed))).rejects.toMatchObject({ code: 'TRANSFER_USED', message: expect.stringContaining(`has already paid for sale ${first.transaction_number}`) });
    expect(await ctx.services.cashExchange.getTransferUse(typed, 'Bank')).toMatchObject({ transaction_number: first.transaction_number, amount: 1000 });
  }
  await expect(sell(paid('48213377', { paymentMethod: 'mixed', bankAmount: 400 }))).rejects.toMatchObject({ code: 'TRANSFER_USED' });
  await sell(paid('48213378'));
});

it('may have the same number at another bank', async () => {
  await sell(paid('48213377'));
  await sell(paid('48213377', { bankName: 'Other Bank' }));
  await expect(sell(paid('48213377', { bankName: 'other bank' }))).rejects.toMatchObject({ code: 'TRANSFER_USED' });
  // Which bank it was isn't known: better to ask.
  await ctx.repos.base.run('UPDATE transactions SET bank_name = NULL', []);
  await expect(sell(paid('48213377', { bankName: 'Third Bank' }))).rejects.toMatchObject({ code: 'TRANSFER_USED' });
});

it('pays for two when somebody says so', async () => {
  await sell(paid('48213377'));
  await sell(paid('48213377', { transferConfirmed: true }));
});

it('isn’t used up by a sale that was cancelled', async () => {
  const sale = await sell(paid('48213377'));
  await ctx.services.transaction.voidTransaction(sale.id, 'mistake', 1);
  expect(await ctx.services.cashExchange.getTransferUse('48213377', 'Bank')).toBeNull();
  await sell(paid('48213377'));
});

it('is exchanged for cash only once, and not after it has paid', async () => {
  await exchange('48213377');
  await expect(exchange('48213377')).rejects.toThrow('Cash was already handed out for the transfer 48213377');
  await expect(sell(paid('48213377'))).rejects.toMatchObject({ code: 'TRANSFER_USED' });
  await sell(paid('11112222'));
  await expect(exchange('11112222')).rejects.toMatchObject({ code: 'TRANSFER_USED' });
  await exchange('11112222', true);
});

it('may hand back what was sent too much, in the same sale', async () => {
  const sale = await sell(paid('48213377', { bankReceived: 5000 }));
  expect(sale.cash_exchange).toMatchObject({ reference_number: '48213377', cash_amount: 4000 });
});

it('recognizes numbers that were saved the way they were typed, for a month', async () => {
  const sale = await sell(paid('48213377'));
  await ctx.repos.base.run("UPDATE transactions SET reference_number = '48 213 377' WHERE id = ?", [sale.id]);
  await expect(sell(paid('48 213 377'))).rejects.toMatchObject({ code: 'TRANSFER_USED' });
  await ctx.repos.base.run("UPDATE transactions SET created_at = datetime('now', 'localtime', '-40 days') WHERE id = ?", [sale.id]);
  await sell(paid('48 213 377'));
});

it('doesn’t take "123" or "-" for a transfer number', async () => {
  for (const typed of ['123', '-', '0']) { await sell(paid(typed)); await sell(paid(typed)); }
});

it('looks the number up in an index', async () => {
  const plans: string[] = [];
  const { base } = ctx.repos;
  jest.spyOn(base, 'getOne').mockImplementation(async (sql, params = []) => {
    plans.push(...(base.db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params) as Array<{ detail: string }>).map((p) => p.detail)); return undefined;
  });
  await ctx.services.cashExchange.getTransferUse('48213377', 'Bank');
  expect(plans.join('\n')).toMatch(/transactions USING INDEX idx_transactions_reference/);
});
