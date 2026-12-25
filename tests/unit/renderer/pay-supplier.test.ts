import type { Drawer, OpenInvoice } from '@/api/types';
import { askFor, dueOf, missingFrom, openOf, spread, startWith, type Giving } from '@/components/purchases/pay-supplier';

jest.mock('@/stores/settings.store', () => ({}));

const TODAY = '2026-12-25';
const invoice = (id: number, due: Array<[string, number]>, alert_days_before = 7): OpenInvoice => ({
  id, purchase_number: `PUR-${id}`, invoice_reference: `INV-${id}`, supplier_id: 1, purchase_date: '2026-11-17', alert_days_before,
  total_amount: 900, open: due.reduce((sum, [, amount]) => sum + amount, 0), due: due.map(([due_date, amount]) => ({ due_date, amount })),
});
const late = invoice(1, [['2026-12-20', 100], ['2027-02-01', 200]]);
const soon = invoice(2, [['2026-12-28', 300]]);
const later = invoice(3, [['2027-01-20', 400]]);
const drawer = (shift_id: number, user_id: number, expected_cash = 1000): Drawer => ({ shift_id, user_id, username: `user${user_id}`, expected_cash });
const giving = (values: Partial<Giving>): Giving => ({ amount: 100, from: 'own', drawer: null, bank: '', transfer: '', ...values });

describe('what an amount pays', () => {
  it('is due when it is late or was announced already', () => {
    expect(dueOf([late, soon, later], TODAY)).toBe(400);
    expect(dueOf([invoice(4, [['2026-12-28', 300]], 2)], TODAY)).toBe(0);
    expect(openOf([late, soon, later])).toBe(1000);
  });

  it('goes to what is due first, and leaves out what was not ticked', () => {
    expect(spread(450, [late, soon, later], new Set())).toEqual([
      { invoice: late, now: 100, left: 200, isOff: false }, { invoice: soon, now: 300, left: 0, isOff: false }, { invoice: later, now: 50, left: 350, isOff: false },
    ]);
    expect(spread(450, [late, soon, later], new Set([2])).map(({ now, isOff }) => [now, isOff])).toEqual([[100, false], [0, true], [350, false]]);
  });

  it('is sent with what was open on the screen', () => {
    const rows = spread(350, [late, soon, later], new Set());
    expect(askFor(giving({ from: 'drawer', drawer: drawer(8, 1) }), rows)).toEqual({
      taken_from: 'drawer', shift_id: 8, invoices: [{ id: 1, open: 300, amount: 100 }, { id: 2, open: 300, amount: 250 }],
    });
    expect(askFor(giving({ from: 'bank', bank: ' BOK ', transfer: ' 77 ', drawer: drawer(8, 1) }), rows)).toMatchObject({ taken_from: 'bank', bank_name: 'BOK', reference_number: '77', shift_id: undefined });
    expect(askFor(giving({ from: 'own', bank: 'BOK', transfer: '77' }), rows)).toMatchObject({ taken_from: 'own', bank_name: undefined, reference_number: undefined });
  });
});

describe('what is missing before it can be paid', () => {
  it.each([
    ['an amount', giving({ amount: 0 }), 'amount'],
    ['a smaller amount', giving({ amount: 501 }), 'less'],
    ['where it comes from', giving({ from: null }), 'source'],
    ['whose drawer', giving({ from: 'drawer' }), 'drawer'],
    ['cash in the drawer', giving({ from: 'drawer', drawer: drawer(8, 1, 99) }), 'cash'],
    ['the bank', giving({ from: 'bank', transfer: '77' }), 'bank'],
    ['the number of the transfer', giving({ from: 'bank', bank: 'BOK', transfer: ' ' }), 'transfer'],
    ['nothing for a transfer', giving({ from: 'bank', bank: 'BOK', transfer: '77' }), null],
    ['nothing for all that is in the drawer', giving({ from: 'drawer', drawer: drawer(8, 1, 100) }), null],
    ['nothing for the own pocket', giving({ amount: 500 }), null],
  ])('%s', (_, what, missing) => expect(missingFrom(what, 500, true)).toBe(missing));

  it('is no drawer where nobody opens shifts', () => {
    expect(missingFrom(giving({ from: 'drawer' }), 500, false)).toBeNull();
  });
});

describe('where the money comes from', () => {
  it('is one\'s own drawer, as far as one has one', () => {
    expect(startWith([drawer(8, 1), drawer(9, 2)], 1, true)).toEqual({ from: 'drawer', shiftId: 8 });
    expect(startWith([], 1, false)).toEqual({ from: 'drawer', shiftId: null });
  });

  it('has to be said otherwise', () => {
    expect(startWith([], 1, true)).toEqual({ from: null, shiftId: null });
    expect(startWith([drawer(9, 2)], 1, true)).toEqual({ from: null, shiftId: 9 });
    expect(startWith([drawer(9, 2), drawer(7, 3)], 1, true)).toEqual({ from: null, shiftId: null });
  });
});
