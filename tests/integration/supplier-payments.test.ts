/** Paying a supplier: one amount for several invoices, and where the money comes from. */
import { createTestContext, type TestContext } from '../helpers/test-db';
import { ADMIN, cartLine, createTill } from '../helpers/till';
import { addDaysISO, todayLocalISO } from '@core/common/dates';
import { shareOut } from '@core/common/supplier-debts';
import type { PaySupplierInput, UserRole } from '@core/types/models';

const today = todayLocalISO();
const boss = { id: ADMIN, role: 'admin' as UserRole };
const own: Omit<PaySupplierInput, 'invoices'> = { taken_from: 'own' };
const drawer: Omit<PaySupplierInput, 'invoices'> = { taken_from: 'drawer' };

let ctx: TestContext;
let productId: number;
let counter = 0;

beforeEach(async () => {
  ctx = await createTestContext();
  ({ product: { id: productId } } = await createTill(ctx).stock({ price: 1500, batches: [] }));
});
afterEach(() => ctx.destroy());

const supplier = async () => (await ctx.services.purchase.createSupplier({ name: `Supplier ${++counter}` }, ADMIN)).id;

/** An invoice with instalments: `[days from today, amount]`. */
async function invoice(supplier_id: number | null, ...parts: Array<[number, number]>) {
  const total = parts.reduce((sum, [, amount]) => sum + amount, 0);
  const { id } = await ctx.services.purchase.createPurchase({
    supplier_id, purchase_date: addDaysISO(today, -200), total_amount: total,
    items: [{ product_id: productId, quantity: 1, cost_per_parent: total, selling_price_parent: total * 2, expiry_date: '06/31' }],
    payment_plan: { type: 'installments', installments: parts.map(([days, amount]) => ({ due_date: addDaysISO(today, days), amount })) },
  } as any, ADMIN);
  return id;
}

async function cashier(name = `cashier${++counter}`) {
  const { id } = await ctx.services.user.create({ username: name, full_name: name, password: 'password123', role: 'cashier' } as any, ADMIN);
  return { id, role: 'cashier' as UserRole };
}

/** Pays the way the screen does: shares the amount out over what is open there. */
async function pay(supplierId: number | null, amount: number, how: Omit<PaySupplierInput, 'invoices'> = own, user = boss) {
  const invoices = await ctx.services.supplierPayment.getOpenInvoices(supplierId);
  const shares = shareOut(amount, invoices);
  return await ctx.services.supplierPayment.pay({
    ...how, invoices: invoices.map(({ id, open }) => ({ id, open, amount: shares.get(id)! })).filter((share) => share.amount > 0),
  }, user);
}

const rows = async (table: string) => await ctx.repos.base.getAll(`SELECT * FROM ${table} ORDER BY id`);
const tables = async () => ({ purchases: await rows('purchases'), purchase_payments: await rows('purchase_payments') });
const expected = async (shiftId: number) => (await ctx.services.shift.getExpectedCash(shiftId)).expected_cash;

async function state(id: number) {
  const { total_paid, payment_status } = await ctx.services.purchase.getById(id);
  const payments = await ctx.services.purchase.getPayments(id);
  return [total_paid, payment_status, payments.map((p) => `${p.is_paid ? 'paid' : 'open'} ${p.paid_amount ?? p.amount}`)];
}

describe('one amount for several invoices', () => {
  it('pays what is due first, instalment by instalment, to the pound', async () => {
    const store = await supplier();
    const a = await invoice(store, [-20, 5000], [30, 3000]);
    const b = await invoice(store, [-10, 1000]);
    const c = await invoice(store, [-40, 400], [10, 601]);

    const payment = await pay(store, 6701);
    expect(payment).toMatchObject({ amount: 6701, taken_from: 'own', payment_method: 'cash', supplier_id: store });
    expect(payment.invoices.map(({ id, amount }) => [id, amount])).toEqual([[c, 701], [a, 5000], [b, 1000]]);
    expect(await state(a)).toEqual([5000, 'partial', ['paid 5000', 'open 3000']]);
    expect(await state(b)).toEqual([1000, 'paid', ['paid 1000']]);
    // A part of an instalment: the rest stays due on the same day
    expect(await state(c)).toEqual([701, 'partial', ['paid 400', 'paid 301', 'open 300']]);

    await pay(store, 3300);
    expect([await state(a), await state(c)].map(([, status]) => status)).toEqual(['paid', 'paid']);
    expect(await ctx.services.supplierPayment.getOpenInvoices(store)).toEqual([]);
  });

  it('leaves what is late late, however little is paid', async () => {
    const store = await supplier();
    const id = await invoice(store, [-20, 5000], [30, 3000]);
    const debt = async () => (await ctx.services.supplierPayment.getDebts()).find((entry) => entry.supplier?.id === store);
    await pay(store, 1000);
    await pay(store, 500);
    expect(await state(id)).toEqual([1500, 'partial', ['paid 1000', 'paid 500', 'open 3500', 'open 3000']]);
    expect(await debt()).toMatchObject({ owed: 6500, late_30: 3500, late_since: addDaysISO(today, -20), next: { due_date: addDaysISO(today, 30), amount: 3000 } });
  });

  it('also works for invoices whose instalments don\'t add up to what is owed', async () => {
    const store = await supplier();
    const [much, none] = [await invoice(store, [-20, 5000], [30, 3000]), await invoice(store, [5, 700])];
    await ctx.repos.base.run('UPDATE purchase_payments SET amount = amount + 500 WHERE purchase_id = ?', [much]);
    await ctx.repos.base.run('DELETE FROM purchase_payments WHERE purchase_id = ?', [none]);
    const open = await ctx.services.supplierPayment.getOpenInvoices(store);
    expect(open.map(({ id, open, due }) => [id, open, due.map(({ amount }) => amount)])).toEqual([[much, 8000, [5500, 2500]], [none, 700, [700]]]);
    await pay(store, 8700);
    expect([await state(much), await state(none)].map(([paid, status]) => [paid, status])).toEqual([[8000, 'paid'], [700, 'paid']]);
  });

  it('can be for invoices that name no supplier, but not for two suppliers', async () => {
    const [first, second] = [await invoice(null, [1, 300]), await invoice(await supplier(), [1, 200])];
    expect((await pay(null, 300)).supplier_name).toBeNull();
    expect((await state(first))[1]).toBe('paid');
    const third = await invoice(null, [1, 300]);
    await expect(ctx.services.supplierPayment.pay({
      ...own, invoices: [{ id: second, open: 200, amount: 200 }, { id: third, open: 300, amount: 300 }],
    }, boss)).rejects.toMatchObject({ statusCode: 400 });
  });

  it('is never more than what is owed', async () => {
    const id = await invoice(await supplier(), [1, 300]);
    await expect(ctx.services.supplierPayment.pay({ ...own, invoices: [{ id, open: 300, amount: 301 }] }, boss))
      .rejects.toMatchObject({ statusCode: 422, message: 'That is 1 SDG more than you owe' });
    for (const amount of [0, -5, 1.5, 'x']) {
      await expect(ctx.services.supplierPayment.pay({ ...own, invoices: [{ id, open: 300, amount: amount as number }] }, boss)).rejects.toMatchObject({ statusCode: 400 });
    }
    await expect(ctx.services.supplierPayment.pay({ ...own, invoices: [] }, boss)).rejects.toMatchObject({ statusCode: 400 });
    await expect(ctx.services.supplierPayment.pay({
      ...own, invoices: [{ id, open: 300, amount: 200 }, { id, open: 300, amount: 200 }],
    }, boss)).rejects.toMatchObject({ statusCode: 400 });
    expect(await state(id)).toEqual([0, 'unpaid', ['open 300']]);
  });

  it('tells the second of two people who pay at the same time', async () => {
    const store = await supplier();
    const [a, b] = [await invoice(store, [1, 300]), await invoice(store, [2, 500])];
    const both = { ...own, invoices: [{ id: b, open: 500, amount: 500 }, { id: a, open: 300, amount: 300 }] };
    const results = await Promise.allSettled([ctx.services.supplierPayment.pay(both, boss), ctx.services.supplierPayment.pay(both, boss)]);
    expect(results.map(({ status }) => status)).toEqual(['fulfilled', 'rejected']);
    expect((results[1] as PromiseRejectedResult).reason).toMatchObject({ statusCode: 409 });
    expect(await state(a)).toEqual([300, 'paid', ['paid 300']]);
    expect(await rows('supplier_payments')).toHaveLength(1);
  });

  it('saves nothing when one of the invoices was deleted meanwhile', async () => {
    const store = await supplier();
    const [a, b] = [await invoice(store, [1, 300]), await invoice(store, [2, 500])];
    await ctx.services.purchase.deletePurchase(b, ADMIN);
    const before = await tables();
    await expect(ctx.services.supplierPayment.pay({
      ...own, invoices: [{ id: a, open: 300, amount: 300 }, { id: b, open: 500, amount: 500 }],
    }, boss)).rejects.toMatchObject({ statusCode: 409 });
    expect(await tables()).toEqual(before);
    expect(await rows('supplier_payments')).toEqual([]);
  });
});

describe('money out of the drawer', () => {
  it('is no longer expected in it: while the shift is open, when it is closed, in its report', async () => {
    const store = await supplier();
    await invoice(store, [1, 80_000]);
    const till = createTill(ctx);
    const goods = await till.stock({ price: 20_000 });
    const shift = await ctx.services.shift.open(ADMIN, 50_000);
    await till.sell([cartLine(goods.product.id, { unit_price: 20_000 })]);
    expect(await expected(shift.id)).toBe(70_000);

    const payment = await pay(store, 30_000, drawer);
    expect(payment).toMatchObject({ taken_from: 'drawer', drawer_of: 'admin' });
    expect(await ctx.services.shift.getExpectedCash(shift.id)).toMatchObject({ total_supplier_payments: 30_000, expected_cash: 40_000 });

    // Cash for a transfer comes out of the same drawer
    expect((await ctx.services.cashExchange.validateCashAvailability(40_001, shift.id, 'admin', true)).availableCash).toBe(40_000);

    const closed = await ctx.services.shift.close(shift.id, 40_000, '', ADMIN);
    expect(closed).toMatchObject({ expected_cash: 40_000, variance: 0, variance_type: 'balanced' });
    const report = await ctx.services.shift.getReport(shift.id);
    expect(report.summary.total_supplier_payments).toBe(30_000);
    expect(report.supplier_payments).toEqual([expect.objectContaining({ amount: 30_000, supplier_name: payment.supplier_name, username: 'admin' })]);
  });

  it('is not an expense, and leaves the profit as it is', async () => {
    const store = await supplier();
    await invoice(store, [1, 80_000]);
    await ctx.services.shift.open(ADMIN, 50_000);
    const left = async () => (await ctx.services.report.getProfit(today, today, await ctx.services.user.getById(ADMIN))).left;
    const [profit, expenses] = [await left(), await rows('expenses')];
    await pay(store, 30_000, drawer);
    expect(await left()).toBe(profit);
    expect(await rows('expenses')).toEqual(expenses);
  });

  it('can\'t be more than there should be', async () => {
    const store = await supplier();
    const id = await invoice(store, [1, 80_000]);
    const shift = await ctx.services.shift.open(ADMIN, 5000);
    await expect(pay(store, 5001, drawer)).rejects.toMatchObject({ statusCode: 422, message: 'There should be only 5,000 SDG in the drawer' });
    expect(await state(id)).toEqual([0, 'unpaid', ['open 80000']]);
    await pay(store, 5000, drawer);
    expect(await expected(shift.id)).toBe(0);
    await expect(pay(store, 1, drawer)).rejects.toMatchObject({ statusCode: 422 });
  });

  it('needs an open shift; the bank and one\'s own pocket don\'t', async () => {
    const store = await supplier();
    await invoice(store, [1, 80_000]);
    const sara = await cashier();
    await ctx.services.shift.open(ADMIN, 5000);
    await expect(pay(store, 100, drawer, sara)).rejects.toMatchObject({ statusCode: 422 });
    await pay(store, 100, own, sara);
    await pay(store, 100, { taken_from: 'bank', bank_name: 'BOK', reference_number: '12345678' }, sara);
    expect(await ctx.services.supplierPayment.getDrawers(sara)).toEqual([]);
  });

  it('comes out of one\'s own; an administrator can choose another one', async () => {
    const store = await supplier();
    await invoice(store, [1, 80_000]);
    const [sara, huda] = [await cashier('sara'), await cashier('huda')];
    const [first, second] = [await ctx.services.shift.open(sara.id, 1000), await ctx.services.shift.open(huda.id, 2000)];

    expect((await ctx.services.supplierPayment.getDrawers(sara)).map(({ username, expected_cash }) => [username, expected_cash])).toEqual([['sara', 1000]]);
    expect((await ctx.services.supplierPayment.getDrawers(boss)).map(({ username }) => username).sort()).toEqual(['huda', 'sara']);

    await expect(pay(store, 100, { ...drawer, shift_id: second.id }, sara)).rejects.toMatchObject({ statusCode: 403 });
    await expect(pay(store, 100, drawer)).rejects.toMatchObject({ statusCode: 422 });
    expect(await pay(store, 100, { ...drawer, shift_id: second.id })).toMatchObject({ drawer_of: 'huda', username: 'admin' });
    await pay(store, 100, drawer, sara);
    expect([await expected(first.id), await expected(second.id)]).toEqual([900, 1900]);

    await ctx.services.shift.open(ADMIN, 10);
    expect((await ctx.services.supplierPayment.getDrawers(boss))[0]).toMatchObject({ user_id: ADMIN, expected_cash: 10 });
    await ctx.services.shift.close(second.id, 1900, '', huda.id);
    await expect(pay(store, 100, { ...drawer, shift_id: second.id })).rejects.toMatchObject({ statusCode: 409 });
  });

  it('is only noted when the shop works without shifts', async () => {
    const store = await supplier();
    await invoice(store, [1, 80_000]);
    await ctx.services.settings.set('shifts_enabled', 'false', ADMIN);
    expect(await pay(store, 100, drawer)).toMatchObject({ taken_from: 'drawer', drawer_of: null, undo_blocked: null });
  });
});

describe('money from the bank', () => {
  it('needs the bank and the number of the transfer, which every instalment gets', async () => {
    const store = await supplier();
    const id = await invoice(store, [-1, 100], [1, 200]);
    for (const missing of [{ bank_name: 'BOK' }, { reference_number: '12345678' }, { bank_name: ' ', reference_number: '12345678' }]) {
      await expect(pay(store, 100, { taken_from: 'bank', ...missing })).rejects.toMatchObject({ statusCode: 400 });
    }
    expect(await pay(store, 300, { taken_from: 'bank', bank_name: 'BOK', reference_number: ' ١٢٣٤٥٦٧٨ ' }))
      .toMatchObject({ payment_method: 'bank_transfer', bank_name: 'BOK', reference_number: '12345678' });
    expect(await ctx.services.purchase.getPayments(id)).toEqual([100, 200].map((amount) => expect.objectContaining({
      amount, is_paid: 1, payment_method: 'bank_transfer', reference_number: '12345678', taken_from: 'bank', bank_name: 'BOK',
    })));
  });
});

describe('undo', () => {
  it('puts back every invoice, instalment and the drawer', async () => {
    const store = await supplier();
    await invoice(store, [-20, 5000], [30, 3000]);
    await invoice(store, [-10, 1000]);
    await invoice(store, [-40, 400], [10, 600]);
    const shift = await ctx.services.shift.open(ADMIN, 50_000);
    await pay(store, 700, drawer); // partly paid before
    const before = await tables();
    const cash = await expected(shift.id);

    const { id } = await pay(store, 6650, drawer);
    expect(await tables()).not.toEqual(before);
    expect(await expected(shift.id)).toBe(cash - 6650);
    await ctx.services.supplierPayment.undo(id!, boss);
    expect(await tables()).toEqual(before);
    expect(await expected(shift.id)).toBe(cash);
    expect((await ctx.services.shift.getReport(shift.id)).summary.total_supplier_payments).toBe(700);
    await expect(ctx.services.supplierPayment.undo(id!, boss)).rejects.toMatchObject({ statusCode: 422 });
  });

  it('goes back one payment after the other', async () => {
    const store = await supplier();
    await invoice(store, [-20, 5000], [30, 3000]);
    const before = await tables();
    const first = await pay(store, 1000);
    const second = await pay(store, 2000);
    const listed = async () => (await ctx.services.supplierPayment.getPayments(store, boss)).data.map(({ amount, undo_blocked }) => [amount, undo_blocked === null]);
    expect(await listed()).toEqual([[2000, true], [1000, false]]);
    await expect(ctx.services.supplierPayment.undo(first.id!, boss)).rejects.toMatchObject({ statusCode: 422 });
    await ctx.services.supplierPayment.undo(second.id!, boss);
    expect(await listed()).toEqual([[1000, true]]);
    await ctx.services.supplierPayment.undo(first.id!, boss);
    expect(await tables()).toEqual(before);
  });

  it('is not possible once the shift was counted, or an invoice changed', async () => {
    const store = await supplier();
    const id = await invoice(store, [-20, 5000], [30, 3000]);
    const shift = await ctx.services.shift.open(ADMIN, 50_000);
    const fromDrawer = await pay(store, 1000, drawer);
    await ctx.services.shift.close(shift.id, 49_000, '', ADMIN);
    await expect(ctx.services.supplierPayment.undo(fromDrawer.id!, boss)).rejects.toMatchObject({ statusCode: 422 });

    const later = await pay(store, 1000);
    await ctx.services.purchase.updatePurchase(id, { notes: 'Asked for a receipt' } as any, ADMIN);
    expect((await ctx.services.supplierPayment.getPayments(store, boss)).data[0].undo_blocked).toBeNull();
    await ctx.services.purchase.updatePurchase(id, { total_amount: 8500 }, ADMIN);
    const before = await tables();
    await expect(ctx.services.supplierPayment.undo(later.id!, boss)).rejects.toMatchObject({ statusCode: 422 });
    expect(await tables()).toEqual(before);
  });

  it('is for who paid, and for administrators', async () => {
    const store = await supplier();
    await invoice(store, [1, 5000]);
    const [sara, huda] = [await cashier(), await cashier()];
    const { id } = await pay(store, 1000, own, sara);
    expect((await ctx.services.supplierPayment.getPayments(store, huda)).data[0].undo_blocked).not.toBeNull();
    await expect(ctx.services.supplierPayment.undo(id!, huda)).rejects.toMatchObject({ statusCode: 403 });
    await ctx.services.supplierPayment.undo(id!, sara);
    await ctx.services.supplierPayment.undo((await pay(store, 1000, own, sara)).id!, boss);
  });
});

describe('a correction on the invoice itself', () => {
  it('leaves instalments that add up to what is owed, whatever was paid', async () => {
    const plan: Array<[number, number]> = [[-20, 5000], [30, 3000]];
    const corrected = async (amount: number) => {
      const id = await invoice(await supplier(), ...plan);
      const [first] = await ctx.services.purchase.getPayments(id);
      await ctx.services.purchase.markPaymentPaid(first.id, 'cash', ADMIN, undefined, amount);
      const paid = await state(id);
      await ctx.services.purchase.unmarkPaymentPaid(first.id, ADMIN);
      return [paid[2], (await state(id))[2]];
    };
    expect(await corrected(2000)).toEqual([['paid 2000', 'open 6000'], ['open 2000', 'open 6000']]);
    expect(await corrected(6000)).toEqual([['paid 6000', 'open 2000'], ['open 6000', 'open 2000']]);
    expect(await corrected(8000)).toEqual([['paid 8000', 'paid 0'], ['open 8000', 'paid 0']]);
  });

  it('is done on the instalment that was paid, not on one that was covered with it', async () => {
    const id = await invoice(await supplier(), [-20, 5000], [30, 3000]);
    const [first, covered] = await ctx.services.purchase.getPayments(id);
    await ctx.services.purchase.markPaymentPaid(first.id, 'cash', ADMIN, undefined, 8000);
    await expect(ctx.services.purchase.unmarkPaymentPaid(covered.id, ADMIN)).rejects.toMatchObject({ statusCode: 422 });
    expect(await state(id)).toEqual([8000, 'paid', ['paid 8000', 'paid 0']]);
  });

  it('works when the invoice needs no more money', async () => {
    const id = await invoice(await supplier(), [-20, 5000], [30, 3000]);
    await pay((await ctx.services.purchase.getById(id)).supplier_id, 8000);
    await ctx.services.purchase.updatePurchase(id, { total_amount: 3000 }, ADMIN);
    const [first] = await ctx.services.purchase.getPayments(id);
    expect(await ctx.services.purchase.unmarkPaymentPaid(first.id, ADMIN)).toMatchObject({ is_paid: 0 });
    expect(await state(id)).toEqual([3000, 'paid', ['paid 3000']]);
  });

  it('takes its part out of the payment and brings it back to the drawer', async () => {
    const store = await supplier();
    const [a, b] = [await invoice(store, [-20, 500]), await invoice(store, [30, 3000])];
    const shift = await ctx.services.shift.open(ADMIN, 50_000);
    await pay(store, 1500, drawer);
    const [ofA] = await ctx.services.purchase.getPayments(a);
    await ctx.services.purchase.unmarkPaymentPaid(ofA.id, ADMIN);
    expect(await state(a)).toEqual([0, 'unpaid', ['open 500']]);
    expect(await expected(shift.id)).toBe(49_000);
    const { data } = await ctx.services.supplierPayment.getPayments(store, boss);
    expect(data.map(({ amount, invoices }) => [amount, invoices.map(({ id }) => id)])).toEqual([[1000, [b]]]);

    await ctx.services.purchase.deletePurchase(b, ADMIN, true);
    expect(await expected(shift.id)).toBe(50_000);
    expect((await ctx.services.supplierPayment.getPayments(store, boss)).data).toEqual([]);
  });

  it('changes nothing in a drawer that was counted', async () => {
    const store = await supplier();
    const id = await invoice(store, [-20, 500]);
    const shift = await ctx.services.shift.open(ADMIN, 50_000);
    await pay(store, 500, drawer);
    await ctx.services.shift.close(shift.id, 49_500, '', ADMIN);
    const [instalment] = await ctx.services.purchase.getPayments(id);
    await ctx.services.purchase.unmarkPaymentPaid(instalment.id, ADMIN);
    expect(await state(id)).toEqual([0, 'unpaid', ['open 500']]);
    expect(await expected(shift.id)).toBe(49_500);
  });
});

describe('what the shop owes', () => {
  it('counts every invoice, however many there are', async () => {
    const store = await supplier();
    for (let i = 0; i < 120; i++) await invoice(store, [i - 60, 100]);
    const debt = (await ctx.services.supplierPayment.getDebts()).find((entry) => entry.supplier?.id === store)!;
    expect(debt).toMatchObject({ open_invoices: 120, owed: 12_000, late_15: 1500, late_30: 1500, late_more: 3000, late_since: addDaysISO(today, -60) });
    expect(debt.next).toEqual({ due_date: today, amount: 100 });
    expect(debt.soon + debt.later).toBe(6000);
  });

  it('has a line for every supplier, and one for invoices without', async () => {
    const [store, former] = [await supplier(), await supplier()];
    await ctx.services.purchase.updateSupplier(former, { is_active: 0 } as any, ADMIN);
    const before = await ctx.services.supplierPayment.getDebts();
    expect(before.filter(({ supplier }) => supplier && [store, former].includes(supplier.id)).map(({ owed, next }) => [owed, next])).toEqual([[0, null], [0, null]]);
    expect(before.some(({ supplier }) => !supplier)).toBe(false);
    await invoice(null, [1, 300]);
    expect((await ctx.services.supplierPayment.getDebts()).find(({ supplier }) => !supplier)).toMatchObject({ owed: 300, open_invoices: 1 });
  });
});

describe('the payments of a supplier', () => {
  it('also show what was marked as paid on an invoice, once each', async () => {
    const store = await supplier();
    const id = await invoice(store, [-20, 500], [10, 300], [20, 200]);
    const [first] = await ctx.services.purchase.getPayments(id);
    await ctx.services.purchase.markPaymentPaid(first.id, 'bank_transfer', ADMIN, 'CH-77', 800); // pays the second one too
    await pay(store, 200);
    const { data, total } = await ctx.services.supplierPayment.getPayments(store, boss);
    expect(total).toBe(2);
    expect(data[0]).toMatchObject({ amount: 200, taken_from: 'own', username: 'admin', invoices: [{ id, amount: 200 }] });
    expect(data[1]).toMatchObject({
      id: null, paid_at: today, amount: 800, taken_from: null, payment_method: 'bank_transfer', reference_number: 'CH-77', invoices: [{ id, amount: 800 }],
    });
  });

  it('come in pages, the latest first', async () => {
    const store = await supplier();
    await invoice(store, [1, 5000]);
    for (let i = 1; i <= 5; i++) await pay(store, i);
    const page = await ctx.services.supplierPayment.getPayments(store, boss, 2, 2);
    expect(page).toMatchObject({ total: 5, page: 2, totalPages: 3 });
    expect(page.data.map(({ amount }) => amount)).toEqual([3, 2]);
  });
});

it('the audit log says who paid what, and who took it back', async () => {
  const store = await supplier();
  await invoice(store, [1, 5000]);
  const { id } = await pay(store, 1000);
  await ctx.services.supplierPayment.undo(id!, boss);
  await new Promise((resolve) => setTimeout(resolve, 10));
  const log = async (action: string) => (await ctx.services.audit.getAll({ action, record_id: id } as any)).data;
  expect(JSON.parse((await log('PAY_SUPPLIER'))[0].new_values as string)).toMatchObject({ amount: 1000, taken_from: 'own' });
  expect(await log('UNDO_SUPPLIER_PAYMENT')).toHaveLength(1);
});

it('lists every single payment that is open, the oldest first, and what was paid is gone', async () => {
  const [nile, store] = [await supplier(), await supplier()];
  const first = await invoice(nile, [-5, 300], [20, 500]);
  const second = await invoice(store, [-9, 200]);
  await invoice(null, [2, 70]);
  const due = async () => (await ctx.services.supplierPayment.getDuePayments()).map(({ purchase_id, supplier_id, due: day, amount }) => [purchase_id, supplier_id, day, amount]);
  const day = (days: number) => addDaysISO(today, days);
  expect(await due()).toEqual([[second, store, day(-9), 200], [first, nile, day(-5), 300], [expect.any(Number), null, day(2), 70], [first, nile, day(20), 500]]);
  await pay(store, 200);
  await pay(nile, 100);
  expect(await due()).toEqual([[first, nile, day(-5), 200], [expect.any(Number), null, day(2), 70], [first, nile, day(20), 500]]);
});
