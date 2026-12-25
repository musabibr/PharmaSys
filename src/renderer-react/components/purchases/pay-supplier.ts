/** Paying a supplier: what an amount pays, and what has to be known before it can be paid. */
import type { Drawer, OpenInvoice, PaidFrom, PaySupplierInput } from '@/api/types';
import { todayLocalISO } from '../../../core/common/dates';
import { shareOut } from '../../../core/common/supplier-debts';
import { dueTone } from './due';

export interface Giving {
  amount: number;
  from: PaidFrom | null;
  drawer: Drawer | null;
  bank: string;
  transfer: string;
}

export interface Share {
  invoice: OpenInvoice;
  now: number;
  left: number;
  /** Left out: it gets nothing this time. */
  isOff: boolean;
}

/** What is missing, in the order in which it is asked for. */
export type Missing = 'amount' | 'less' | 'source' | 'drawer' | 'cash' | 'bank' | 'transfer';

export const openOf = (invoices: OpenInvoice[]): number => invoices.reduce((sum, { open }) => sum + open, 0);

/** What is late, or was announced already. */
export const dueOf = (invoices: OpenInvoice[], today = todayLocalISO()): number => invoices
  .flatMap(({ due, alert_days_before }) => due.filter(({ due_date }) => dueTone(due_date, alert_days_before, today) !== 'later'))
  .reduce((sum, { amount }) => sum + amount, 0);

/** What each invoice gets of an amount, and what is left on it then. */
export function spread(amount: number, invoices: OpenInvoice[], off: ReadonlySet<number>): Share[] {
  const shares = shareOut(amount, invoices.filter(({ id }) => !off.has(id)));
  return invoices.map((invoice) => {
    const now = shares.get(invoice.id) ?? 0;
    return { invoice, now, left: invoice.open - now, isOff: off.has(invoice.id) };
  });
}

/** One's own drawer if there is one; otherwise it has to be said. */
export function startWith(drawers: Drawer[], userId: number | undefined, hasShifts: boolean): { from: PaidFrom | null; shiftId: number | null } {
  const own = drawers.find(({ user_id }) => user_id === userId) ?? null;
  return { from: own || !hasShifts ? 'drawer' : null, shiftId: (own ?? (drawers.length === 1 ? drawers[0] : null))?.shift_id ?? null };
}

export function missingFrom({ amount, from, drawer, bank, transfer }: Giving, open: number, hasShifts: boolean): Missing | null {
  if (amount <= 0) return 'amount';
  if (amount > open) return 'less';
  if (!from) return 'source';
  if (from === 'drawer' && hasShifts) return !drawer ? 'drawer' : amount > drawer.expected_cash ? 'cash' : null;
  if (from === 'bank') return !bank.trim() ? 'bank' : !transfer.trim() ? 'transfer' : null;
  return null;
}

export function askFor({ from, drawer, bank, transfer }: Giving, shares: Share[]): PaySupplierInput {
  return {
    invoices: shares.filter(({ now }) => now > 0).map(({ invoice: { id, open }, now }) => ({ id, open, amount: now })),
    taken_from: from!,
    shift_id: from === 'drawer' ? drawer?.shift_id : undefined,
    bank_name: from === 'bank' ? bank.trim() : undefined,
    reference_number: from === 'bank' ? transfer.trim() : undefined,
  };
}
