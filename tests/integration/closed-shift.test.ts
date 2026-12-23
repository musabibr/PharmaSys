/** A closed shift was reconciled with the expenses it had; they can't change behind its back. */
import { createTestContext, type TestContext } from '../helpers/test-db';
import { ADMIN } from '../helpers/till';
import { todayLocalISO } from '@core/common/dates';

let ctx: TestContext;
beforeAll(async () => { ctx = await createTestContext(); });
afterAll(() => ctx.destroy());

/** A cash expense of 500 booked by a cashier; the shift is closed when `close` is set. */
async function expense(close: boolean) {
  const cashier = await ctx.services.user.create({
    username: `cashier${Math.random()}`, full_name: 'Cashier', password: 'password123', role: 'cashier',
  } as any, ADMIN);
  const shift = await ctx.services.shift.open(cashier.id, 1000);
  const [category] = await ctx.services.expense.getCategories();
  const { id } = await ctx.services.expense.create({
    category_id: category.id, amount: 500, expense_date: todayLocalISO(), payment_method: 'cash',
  } as any, cashier.id);
  if (close) await ctx.services.shift.close(shift.id, 500, '', cashier.id);
  return { id, cashierId: cashier.id };
}

it('a cashier can correct an expense while the shift is open', async () => {
  const { id, cashierId } = await expense(false);
  expect((await ctx.services.expense.update(id, { amount: 400 }, cashierId, 'cashier')).amount).toBe(400);
});

it('but not once it is closed', async () => {
  const { id, cashierId } = await expense(true);
  await expect(ctx.services.expense.update(id, { amount: 1 }, cashierId, 'cashier')).rejects.toMatchObject({ statusCode: 422 });
  expect((await ctx.services.expense.update(id, { description: 'Taxi' }, cashierId, 'cashier')).description).toBe('Taxi');
});

it('an administrator can, and the audit log says so', async () => {
  const { id } = await expense(true);
  await ctx.services.expense.update(id, { payment_method: 'bank_transfer' }, ADMIN, 'admin');
  await new Promise((resolve) => setTimeout(resolve, 10));
  const { data } = await ctx.services.audit.getAll({ action: 'UPDATE_EXPENSE', record_id: id } as any);
  expect(JSON.parse(data[0].new_values as string)).toMatchObject({ payment_method: 'bank_transfer', closedShiftOverride: true });
});

describe('checking the drawer before cash is handed out', () => {
  it('is on unless it was switched off, as Settings shows it', async () => {
    const enabled = async () => (await ctx.services.cashExchange.getValidationSettings()).enabled;
    expect(await enabled()).toBe(true);
    await ctx.services.settings.set('cash_exchange_validation_enabled', 'false', ADMIN);
    expect(await enabled()).toBe(false);
    await ctx.services.settings.set('cash_exchange_validation_enabled', 'true', ADMIN);
    expect(await enabled()).toBe(true);
  });

  it('warns only when there is too little', async () => {
    const shift = await ctx.services.shift.open(ADMIN, 1000);
    const check = async (amount: number, override: boolean) =>
      (await ctx.services.cashExchange.validateCashAvailability(amount, shift.id, 'admin', override)).warning;
    expect([await check(900, false), await check(900, true)]).toEqual([undefined, undefined]);
    expect([await check(1100, false), await check(1100, true)]).toEqual(['insufficient_cash_warning', 'insufficient_cash_admin_override']);
  });
});
