/** What is owed on invoices, and which of them an amount pays. Also for the screens. */
import type { DuePart, OpenInvoice, SupplierDebt } from '../types/models';
import { daysBetweenISO } from './dates';

const sum = (parts: DuePart[]): number => parts.reduce((total, { amount }) => total + amount, 0);

/** Instalments have to add up to what is owed on the invoice. The last ones take a difference, down to 0. */
export function fitInstalments<T extends { amount: number }>(instalments: T[], owed: number): T[] {
  let left = owed;
  return instalments.map((instalment, i) => {
    const amount = i === instalments.length - 1 ? left : Math.min(instalment.amount, left);
    left -= amount;
    return { ...instalment, amount };
  });
}

/** What each invoice gets of an amount, by its id: what is due first is paid first. */
export function shareOut(amount: number, invoices: OpenInvoice[]): Map<number, number> {
  const shares = new Map(invoices.map(({ id }) => [id, 0]));
  const parts = invoices.flatMap(({ id, due }) => due.map((part) => ({ ...part, id })))
    .sort((a, b) => (a.due_date < b.due_date ? -1 : a.due_date > b.due_date ? 1 : 0));
  let left = amount;
  for (const part of parts) {
    const now = Math.min(left, part.amount);
    shares.set(part.id, shares.get(part.id)! + now);
    left -= now;
  }
  return shares;
}

/** What the invoices of a supplier add up to, and how late it is. */
export function debtOf(invoices: OpenInvoice[], today: string): Omit<SupplierDebt, 'supplier'> {
  const parts = invoices.flatMap(({ due, alert_days_before }) =>
    due.map((part) => ({ ...part, days: daysBetweenISO(part.due_date, today), alert_days_before })));
  const late = parts.filter(({ days }) => days > 0);
  const ahead = parts.filter(({ days }) => days <= 0);
  const days = (list: DuePart[]) => list.map(({ due_date }) => due_date).sort();
  const next = days(ahead)[0];
  return {
    open_invoices: invoices.length,
    owed: sum(parts),
    later: sum(ahead.filter((part) => -part.days > part.alert_days_before)),
    soon: sum(ahead.filter((part) => -part.days <= part.alert_days_before)),
    late_15: sum(late.filter((part) => part.days <= 15)),
    late_30: sum(late.filter((part) => part.days > 15 && part.days <= 30)),
    late_more: sum(late.filter((part) => part.days > 30)),
    late_since: days(late)[0] ?? null,
    next: next ? { due_date: next, amount: sum(ahead.filter(({ due_date }) => due_date === next)) } : null,
  };
}
