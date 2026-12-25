/** The purchases page: where a call of it leads, what its list asks for, and when money is due in words. */
import { placeOf } from '@/components/purchases/places';
import { ALL_INVOICES, askedFor, notesText } from '@/components/purchases/invoice-list';
import { dueTone, dueWords } from '@/components/purchases/due';
import { addUp, whomFirst } from '@/components/purchases/debts';
import type { SupplierDebt } from '@/api/types';

jest.mock('@/stores/settings.store', () => ({}));

describe('the four tabs', () => {
  it.each([
    [undefined, { tab: 'invoices' }], ['invoices', { tab: 'invoices' }], ['new', { tab: 'new' }], ['orders', { tab: 'orders' }], ['suppliers', { tab: 'suppliers' }],
  ])('%s', (tab, place) => expect(placeOf({ tab })).toEqual(place));

  it.each([
    ['list', { tab: 'invoices' }],
    ['manage', { tab: 'invoices' }],
    ['archive', { tab: 'invoices', show: 'paid' }],
    ['by-product', { tab: 'invoices', view: 'product' }],
    ['create', { tab: 'new', way: 'file' }],
    ['manual', { tab: 'new', way: 'typed' }],
    ['aging', { tab: 'suppliers', byPayment: true }],
    ['manage-suppliers', { tab: 'suppliers' }],
  ])('are found under the earlier name "%s"', (tab, place) => expect(placeOf({ tab })).toEqual(place));

  it('lead to the lines that were set aside', () => {
    expect(placeOf({ tab: 'invoices', show: 'parked' })).toEqual({ tab: 'invoices', view: 'parked' });
  });

  it('show the invoices for a name that nobody knows', () => {
    expect(placeOf({ tab: 'something' })).toEqual({ tab: 'invoices' });
    expect(placeOf({ tab: 'constructor' })).toEqual({ tab: 'invoices' });
    expect(placeOf(null)).toEqual({ tab: 'invoices' });
  });
});

describe('the list of invoices', () => {
  it('asks for all of them, or for what is chosen', () => {
    expect(askedFor(ALL_INVOICES)).toEqual({});
    expect(askedFor({ search: ' 8617 ', show: 'paid', supplierId: 4, days: { start: '2026-01-01', end: '' } }))
      .toEqual({ search: '8617', payment_status: 'paid', supplier_id: 4, start_date: '2026-01-01' });
  });
  it('puts what is due first on top where something is still to be paid', () => {
    expect(askedFor({ ...ALL_INVOICES, show: 'open' })).toEqual({ payment_status_exclude: 'paid', by_due: true });
    expect(askedFor({ ...ALL_INVOICES, show: 'late' })).toEqual({ late: true, by_due: true });
  });
});

describe('the list of suppliers', () => {
  const debt = (name: string | null, values: Partial<SupplierDebt>, is_active = 1) => ({
    supplier: name === null ? null : { name, is_active }, open_invoices: 0, owed: 0, later: 0, soon: 0, late_15: 0, late_30: 0, late_more: 0, late_since: null, next: null, ...values,
  }) as SupplierDebt;
  const next = (due_date: string) => ({ due_date, amount: 100 });

  it('begins with who has waited longest', () => {
    const debts = [
      debt('Left', {}, 0), debt('Zero', {}), debt('Nothing', {}),
      debt('In a week', { owed: 100, soon: 100, next: next('2026-12-31') }),
      debt('Late', { owed: 300, late_15: 200, later: 100, late_since: '2026-12-20', next: next('2027-02-01') }),
      debt('Very late', { owed: 100, late_more: 100, late_since: '2026-10-01' }),
      debt(null, { owed: 100, soon: 100, next: next('2026-12-26') }),
    ];
    expect(whomFirst(debts).map(({ supplier }) => supplier?.name ?? null)).toEqual(['Very late', 'Late', null, 'In a week', 'Nothing', 'Zero', 'Left']);
    expect(addUp(debts)).toEqual({ owed: 600, late_15: 200, late_30: 0, late_more: 100, soon: 200, later: 100 });
  });
});

describe('when money is due', () => {
  const today = '2026-12-24';
  const said = (due: string, language: string) => {
    const { text, values } = dueWords(due, language, today);
    return Object.entries(values).reduce((all, [name, value]) => all.replace(`{{${name}}}`, value), text);
  };
  it.each([
    ['2026-12-23', '1 day late'], ['2026-12-15', '9 days late'], ['2026-10-05', '80 days late'],
    ['2026-12-24', 'Due today'], ['2026-12-25', 'Due tomorrow'], ['2026-12-31', 'Due in 7 days'], ['2027-03-24', 'Due in 3 months'],
  ])('%s is said as "%s"', (due, words) => expect(said(due, 'en')).toBe(words));

  it('puts the days into the right form in Arabic', () => {
    expect(dueWords('2026-12-15', 'ar', today).values).toEqual({ days: '9 أيام' });
    expect(dueWords('2026-12-13', 'ar', today).values).toEqual({ days: '11 يومًا' });
    expect(dueWords('2026-12-25', 'ar', today).values).toEqual({ when: 'غدًا' });
  });

  it('warns as many days ahead as the invoice says', () => {
    expect(dueTone('2026-12-23', 7, today)).toBe('late');
    expect(dueTone('2026-12-24', 7, today)).toBe('soon');
    expect(dueTone('2026-12-31', 7, today)).toBe('soon');
    expect(dueTone('2027-01-01', 7, today)).toBe('later');
  });
});

it('says in words how far the total of an invoice is from its lines', () => {
  const t = (text: string, { amount }: { amount: string }) => text.replace('{{amount}}', amount);
  expect(notesText('Paid late\n[Delta: -15,000 SDG]', t)).toBe('Paid late\nThe total is 15,000 less than the lines together.');
  expect(notesText('[Delta: +500]', t)).toBe('The total is 500 more than the lines together.');
  expect(notesText('Nothing', t)).toBe('Nothing');
});
