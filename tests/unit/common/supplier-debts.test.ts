/** What is owed to a supplier, and how one amount is shared out over the invoices. */
import { debtOf, fitInstalments, shareOut } from '@core/common/supplier-debts';
import type { DuePart, OpenInvoice } from '@core/types/models';

const part = (due_date: string, amount: number): DuePart => ({ due_date, amount });

function invoice(id: number, ...due: DuePart[]): OpenInvoice {
  const open = due.reduce((sum, { amount }) => sum + amount, 0);
  return {
    id, purchase_number: `PUR-${id}`, invoice_reference: null, supplier_id: 1, purchase_date: '2026-10-01',
    alert_days_before: 7, total_amount: open, open, due,
  };
}

describe('sharing out an amount', () => {
  const invoices = [
    invoice(1, part('2026-12-01', 5000), part('2027-03-01', 3000)),
    invoice(2, part('2026-12-10', 1000)),
    invoice(3, part('2026-11-20', 400), part('2026-12-20', 600)),
  ];
  const shares = (amount: number) => invoices.map(({ id }) => shareOut(amount, invoices).get(id));

  it('pays what is due first, whatever invoice it is on', () => {
    expect(shares(400)).toEqual([0, 0, 400]);
    expect(shares(2400)).toEqual([2000, 0, 400]);
    expect(shares(5900)).toEqual([5000, 500, 400]);
    expect(shares(7000)).toEqual([5000, 1000, 1000]);
    expect(shares(7001)).toEqual([5001, 1000, 1000]);
  });

  it('gives everything to the pound, and never more than is owed', () => {
    for (const amount of [0, 1, 399, 401, 5401, 6399, 9999, 10_000]) {
      expect(shares(amount).reduce((sum, share) => sum! + share!, 0)).toBe(amount);
    }
    expect(shares(25_000)).toEqual([8000, 1000, 1000]);
  });

  it('pays the first of the list first when two are due on the same day', () => {
    const same = [invoice(9, part('2026-12-01', 100)), invoice(4, part('2026-12-01', 100))];
    expect([...shareOut(150, same)]).toEqual([[9, 100], [4, 50]]);
  });
});

describe('instalments that don\'t add up to what is owed', () => {
  const plan = [part('2026-12-01', 5000), part('2027-01-01', 3000), part('2027-02-01', 2000)];
  const amounts = (owed: number, parts = plan) => fitInstalments(parts, owed).map(({ amount }) => amount);

  it('are left alone when they do', () => {
    expect(fitInstalments(plan, 10_000)).toEqual(plan);
  });

  it('change from the last one on', () => {
    expect(amounts(10_500)).toEqual([5000, 3000, 2500]);
    expect(amounts(9000)).toEqual([5000, 3000, 1000]);
    expect(amounts(6000)).toEqual([5000, 1000, 0]);
    expect(amounts(0)).toEqual([0, 0, 0]);
    expect(amounts(700, [])).toEqual([]);
  });
});

describe('what is owed to a supplier', () => {
  const today = '2026-12-25';

  it('is told apart by how late it is', () => {
    const debt = debtOf([
      invoice(1, part('2026-12-24', 1), part('2026-12-10', 10), part('2026-12-09', 100), part('2026-11-25', 1000), part('2026-11-24', 10_000)),
      invoice(2, part('2026-12-25', 100_000), part('2027-01-01', 1_000_000), part('2027-01-02', 10_000_000)),
    ], today);
    expect(debt).toMatchObject({ late_15: 11, late_30: 1100, late_more: 10_000, soon: 1_100_000, later: 10_000_000 });
    expect(debt).toMatchObject({ open_invoices: 2, owed: 11_111_111, late_since: '2026-11-24' });
  });

  it('knows the next day to pay, with everything that is due then', () => {
    const debt = debtOf([
      invoice(1, part('2026-12-01', 5), part('2027-01-10', 30)), invoice(2, part('2027-01-10', 40)), invoice(3, part('2027-02-10', 900)),
    ], today);
    expect(debt.next).toEqual({ due_date: '2027-01-10', amount: 70 });
    expect(debtOf([invoice(1, part('2026-12-01', 5))], today).next).toBeNull();
  });

  it('is nothing without open invoices', () => {
    expect(debtOf([], today)).toEqual({
      open_invoices: 0, owed: 0, later: 0, soon: 0, late_15: 0, late_30: 0, late_more: 0, late_since: null, next: null,
    });
  });
});
