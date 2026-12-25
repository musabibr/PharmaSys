/** The list of suppliers: whom to pay first, and what the debts add up to. */
import type { OpenPayment, SupplierDebt } from '@/api/types';
import { dueTone } from './due';

const PARTS = ['owed', 'late_15', 'late_30', 'late_more', 'soon', 'later'] as const;
/** How old a debt is. */
export type DebtParts = Record<typeof PARTS[number], number>;

export const addUp = (debts: DebtParts[]): DebtParts =>
  Object.fromEntries(PARTS.map((part) => [part, debts.reduce((sum, debt) => sum + debt[part], 0)])) as DebtParts;

export const lateOf = ({ late_15, late_30, late_more }: DebtParts): number => late_15 + late_30 + late_more;

/** Who has waited longest, then who is due next, then those who get nothing. */
export function whomFirst(debts: SupplierDebt[]): SupplierDebt[] {
  const place = ({ supplier, owed, late_since, next }: SupplierDebt) =>
    owed > 0 ? late_since ?? next?.due_date ?? '' : supplier?.is_active ? 'nothing' : 'off';
  const name = ({ supplier }: SupplierDebt) => supplier?.name ?? '';
  return [...debts].sort((a, b) => (place(a) < place(b) ? -1 : place(a) > place(b) ? 1 : name(a).localeCompare(name(b))));
}

export type When = 'all' | 'late' | 'soon' | 'later';

/** The single payments that have this text in the invoice number or the name of the supplier, and when they are due. */
export function paymentsOf(payments: OpenPayment[], search: string, today?: string): Record<When, OpenPayment[]> {
  const text = search.trim().toLowerCase();
  const all = payments.filter(({ supplier, invoice_reference, purchase_number }) =>
    [supplier, invoice_reference, purchase_number].some((value) => (value ?? '').toLowerCase().includes(text)));
  const due = (when: Exclude<When, 'all'>) => all.filter((payment) => dueTone(payment.due, payment.alert_days_before, today) === when);
  return { all, late: due('late'), soon: due('soon'), later: due('later') };
}
