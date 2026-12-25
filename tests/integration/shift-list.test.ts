/** The list of shifts: its amounts add up to what has to be in the drawer. */
import { createTestContext, type TestContext } from '../helpers/test-db';
import { ADMIN, cartLine, createTill } from '../helpers/till';
import { drawerResult, shiftAmounts } from '@/components/finance/shift-row';
import { todayLocalISO } from '@core/common/dates';
import type { Shift } from '@/api/types';

let ctx: TestContext;
beforeEach(async () => { ctx = await createTestContext(); });
afterEach(() => ctx.destroy());

const words = (key: string, values?: Record<string, unknown>) => key.replace('{{amount}}', String(values?.amount));
const listed = async () => (await ctx.services.shift.getAll({})).data as unknown as Shift[];

/** A day with everything that can happen to a drawer. */
async function shiftWithEverything() {
  const till = createTill(ctx);
  const { product, batchIds } = await till.stock({ price: 1000, cf: 10 });
  const shift = await ctx.services.shift.open(ADMIN, 5000);
  const { sale } = await till.sell([cartLine(product.id, { conversion_factor: 10, quantity: 8 })]);
  await till.sell([cartLine(product.id, { conversion_factor: 10, quantity: 3 })], { paymentMethod: 'bank_transfer', extraDiscount: 0, bankName: 'BOK', referenceNumber: '99887766' } as never);
  await till.giveBack(sale.id, batchIds[0], 10);
  const [category] = await ctx.services.expense.getCategories();
  const expense = (amount: number, payment_method: string) => ctx.services.expense.create({ category_id: category.id, amount, expense_date: todayLocalISO(), payment_method } as never, ADMIN);
  await expense(700, 'cash');
  await expense(400, 'bank_transfer');
  await ctx.services.expense.createCashDrop({ amount: 2000, reason: 'To the safe' } as never, ADMIN);
  const { id, total_amount } = await ctx.services.purchase.createPurchase({ purchase_date: todayLocalISO(), total_amount: 900, items: [] , payment_plan: { type: 'installments', installments: [{ due_date: todayLocalISO(), amount: 900 }] } } as never, ADMIN);
  await ctx.services.supplierPayment.pay({ invoices: [{ id, open: total_amount, amount: 300 }], taken_from: 'drawer' }, { id: ADMIN, role: 'admin' });
  await ctx.services.supplierPayment.pay({ invoices: [{ id, open: 600, amount: 100 }], taken_from: 'own' }, { id: ADMIN, role: 'admin' });
  await ctx.services.cashExchange.create({ cash_amount: 500, bank_amount: 500, bank_name: 'BOK', reference_number: '11223344' } as never, ADMIN, 'admin');
  return shift;
}

it('adds up to the cash that is expected, whatever was paid by bank', async () => {
  const shift = await shiftWithEverything();
  const [row] = await listed();
  const { opening, cash, bank, expenses, takenOut, counted } = shiftAmounts(row);
  expect({ opening, cash, bank, expenses, takenOut, counted }).toEqual({ opening: 5000, cash: 7000, bank: 3000, expenses: 700, takenOut: 2800, counted: null });
  expect(opening + cash - expenses - takenOut).toBe((await ctx.services.shift.getExpectedCash(shift.id)).expected_cash);
  expect(drawerResult(row, words)).toEqual({ text: 'Open', tone: 'open' });
});

it.each([[7500, '1,000 missing', 'missing'], [8500, 'Matches', 'right'], [8750, '250 too much', 'extra']])('says in words what a count of %i means', async (counted, text, tone) => {
  const shift = await shiftWithEverything();
  await ctx.services.shift.close(shift.id, counted, '', ADMIN);
  const [row] = await listed();
  expect(shiftAmounts(row).counted).toBe(counted);
  expect(drawerResult(row, words)).toEqual({ text, tone });
});
