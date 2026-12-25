/** The list of invoices: what is open, what is late, and what is due next. */
import { createTestContext, type TestContext } from '../helpers/test-db';
import { ADMIN, createTill } from '../helpers/till';
import { addDaysISO, todayLocalISO } from '@core/common/dates';
import type { PurchaseFilters } from '@core/types/models';

const today = todayLocalISO();
const inDays = (days: number) => addDaysISO(today, days);

let ctx: TestContext;
let productId: number;

beforeEach(async () => {
  ctx = await createTestContext();
  ({ product: { id: productId } } = await createTill(ctx).stock({ price: 1500, batches: [] }));
});
afterEach(() => ctx.destroy());

/** An invoice with instalments: `[days from today, amount]`. */
async function invoice(invoice_reference: string, ...parts: Array<[number, number]>) {
  const total = parts.reduce((sum, [, amount]) => sum + amount, 0);
  const { id } = await ctx.services.purchase.createPurchase({
    invoice_reference, purchase_date: inDays(-90), total_amount: total,
    items: [{ product_id: productId, quantity: 1, cost_per_parent: total, selling_price_parent: total * 2, expiry_date: '06/31' }],
    payment_plan: { type: 'installments', installments: parts.map(([days, amount]) => ({ due_date: inDays(days), amount })) },
  } as any, ADMIN);
  return id;
}

async function payFirst(id: number) {
  const [first] = await ctx.services.purchase.getPayments(id);
  await ctx.services.purchase.markPaymentPaid(first.id, 'cash', ADMIN);
}

const list = async (filters: PurchaseFilters) =>
  (await ctx.services.purchase.getAll(filters)).data.map((p) => [p.invoice_reference, p.next_due]);

it('says when the next money is due, and puts what is due first on top', async () => {
  await invoice('A', [20, 500]);
  await payFirst(await invoice('B', [-30, 400], [3, 400]));
  await invoice('C', [-9, 300], [21, 300]);
  await payFirst(await invoice('D', [-5, 200]));

  expect(await list({})).toEqual([['D', null], ['C', inDays(-9)], ['B', inDays(3)], ['A', inDays(20)]]);
  expect(await list({ payment_status_exclude: 'paid', by_due: true })).toEqual([['C', inDays(-9)], ['B', inDays(3)], ['A', inDays(20)]]);
  expect(await list({ payment_status: 'paid' })).toEqual([['D', null]]);
});

it('counts an invoice as late from the day after it was due', async () => {
  await invoice('today', [0, 500]);
  await invoice('yesterday', [-1, 500]);
  await payFirst(await invoice('late, but paid', [-9, 500], [9, 500]));

  expect(await list({ late: true })).toEqual([['yesterday', inDays(-1)]]);
  expect((await ctx.services.purchase.getAll({ late: true })).total).toBe(1);
});

it('leaves nothing due where nothing is owed any more', async () => {
  const id = await invoice('A', [-9, 500], [9, 500]);
  await ctx.repos.base.run("UPDATE purchases SET total_paid = 1000, payment_status = 'paid' WHERE id = ?", [id]);
  expect(await list({ late: true })).toEqual([]);
  expect(await list({})).toEqual([['A', null]]);
});
