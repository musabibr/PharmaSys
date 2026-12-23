/**
 * The unpaid instalments of an invoice always add up to what is still owed on
 * it, whatever happens to the invoice afterwards.
 */
import { createTestContext, type TestContext } from '../helpers/test-db';
import { ADMIN, createTill } from '../helpers/till';
import { addDaysISO, toLocalISODate } from '@core/common/dates';

let ctx: TestContext;
let productId: number;
const today = toLocalISODate(new Date());

beforeAll(async () => {
  ctx = await createTestContext();
  ({ product: { id: productId } } = await createTill(ctx).stock({ price: 1500, batches: [] }));
});
afterAll(() => ctx.destroy());

const line = (cost: number) => ({
  product_id: productId, quantity: 1, cost_per_parent: cost, selling_price_parent: 1500, expiry_date: '06/31',
});

/** An invoice of 10,000 (6,000 + 4,000) in instalments of 5,000, 3,000 and 2,000. */
async function invoice(parts = [5000, 3000, 2000]) {
  const purchase = await ctx.services.purchase.createPurchase({
    purchase_date: today, total_amount: 10_000, items: [line(6000), line(4000)],
    payment_plan: { type: 'installments', installments: parts.map((amount, i) => ({ amount, due_date: addDaysISO(today, 30 * (i + 1)) })) },
  } as any, ADMIN);
  const [big, small] = await ctx.services.purchase.getItems(purchase.id);
  const payments = await ctx.services.purchase.getPayments(purchase.id);
  return { id: purchase.id, big, small, payments };
}

async function state(id: number) {
  const purchase = await ctx.services.purchase.getById(id);
  const payments = await ctx.services.purchase.getPayments(id);
  return {
    total: purchase.total_amount, paid: purchase.total_paid, status: purchase.payment_status,
    unpaid: payments.filter((p) => !p.is_paid).map((p) => p.amount),
  };
}
const pay = (paymentId: number) => ctx.services.purchase.markPaymentPaid(paymentId, 'cash', ADMIN);

it('follow a deleted line, last instalment first', async () => {
  const { id, small } = await invoice();
  await ctx.services.purchase.deletePurchaseItem(small.id, ADMIN);
  expect(await state(id)).toEqual({ total: 6000, paid: 0, status: 'unpaid', unpaid: [5000, 1000] });
});

it('follow a corrected cost or quantity', async () => {
  const { id, small } = await invoice();
  await ctx.services.purchase.updatePurchaseItem(small.id, { cost_per_parent: 4500 }, ADMIN);
  expect(await state(id)).toEqual({ total: 10_500, paid: 0, status: 'unpaid', unpaid: [5000, 3000, 2500] });
  await ctx.services.purchase.updatePurchaseItem(small.id, { quantity_received: 2 }, ADMIN);
  expect((await state(id)).unpaid).toEqual([5000, 3000, 7000]);
});

it('follow a corrected invoice total', async () => {
  const { id } = await invoice();
  await ctx.services.purchase.updatePurchase(id, { total_amount: 9000 }, ADMIN);
  expect(await state(id)).toEqual({ total: 9000, paid: 0, status: 'unpaid', unpaid: [5000, 3000, 1000] });
});

it('disappear when what was paid already covers the invoice', async () => {
  const { id, big, payments } = await invoice();
  await pay(payments[0].id);
  await ctx.services.purchase.deletePurchaseItem(big.id, ADMIN);
  expect(await state(id)).toEqual({ total: 4000, paid: 5000, status: 'paid', unpaid: [] });
});

it('return when lines are added to a paid invoice', async () => {
  const { id, payments } = await invoice([10_000]);
  await pay(payments[0].id);
  await ctx.services.purchase.addItemsToPurchase(id, [line(700)] as any, ADMIN);
  expect(await state(id)).toEqual({ total: 10_700, paid: 10_000, status: 'partial', unpaid: [700] });
});

it('are put right on the next change when they were already off', async () => {
  // Left behind by earlier versions: 10,000 scheduled for an invoice of 6,000.
  const { id, big } = await invoice();
  await ctx.repos.base.exec(`UPDATE purchases SET total_amount = 6000 WHERE id = ${id}`);
  await ctx.services.purchase.updatePurchaseItem(big.id, { cost_per_parent: 6100 }, ADMIN);
  expect(await state(id)).toEqual({ total: 6100, paid: 0, status: 'unpaid', unpaid: [5000, 1100] });
});

it('leaves an invoice without instalments alone', async () => {
  const purchase = await ctx.services.purchase.createPurchase({
    purchase_date: today, total_amount: 10_000, items: [line(6000), line(4000)],
    payment_plan: { type: 'full', payment_method: 'cash' },
  } as any, ADMIN);
  await ctx.services.purchase.updatePurchase(purchase.id, { notes: 'x' }, ADMIN);
  expect(await state(purchase.id)).toEqual({ total: 10_000, paid: 10_000, status: 'paid', unpaid: [] });
});
