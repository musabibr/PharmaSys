/** The list of suppliers: whom to pay first, and what the debts add up to. */
import type { SupplierDebt } from '@/api/types';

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
