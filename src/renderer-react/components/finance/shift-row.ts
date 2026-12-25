import type { Shift } from '@/api/types';
import { formatAmount } from '@/lib/utils';

/** The amounts of one shift in the list. Opening + cash - expenses - taken out is what has to be in the drawer. */
export function shiftAmounts(shift: Shift) {
  return {
    opening: shift.opening_amount,
    cash: (shift.total_cash_sales ?? 0) - (shift.total_cash_returns ?? 0),
    bank: (shift.total_bank_sales ?? 0) - (shift.total_bank_returns ?? 0),
    expenses: shift.total_cash_expenses ?? 0,
    takenOut: (shift.total_cash_drops ?? 0) + (shift.total_cash_exchanges ?? 0) + (shift.total_supplier_payments ?? 0),
    counted: shift.status === 'closed' ? shift.actual_cash : null,
  };
}

type Translate = (key: string, values?: Record<string, unknown>) => string;

/** What the count of the drawer said, in words. */
export function drawerResult(shift: Shift, t: Translate): { text: string; tone: 'open' | 'right' | 'missing' | 'extra' } {
  const amount = formatAmount(Math.abs(shift.variance ?? 0));
  if (shift.status === 'open') return { text: t('Open'), tone: 'open' };
  if (shift.variance_type === 'shortage') return { text: t('{{amount}} missing', { amount }), tone: 'missing' };
  if (shift.variance_type === 'overage') return { text: t('{{amount}} too much', { amount }), tone: 'extra' };
  return { text: t('Matches'), tone: 'right' };
}
