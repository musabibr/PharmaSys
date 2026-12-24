/**
 * What is entered about a purchase besides its lines: whose invoice it is,
 * and how it is paid. The field names are also those of a held purchase
 * (purchase-draft), so one held before an update can still be resumed.
 */
import type { CreatePurchaseInput, ExpensePaymentMethod } from '@/api/types';
import { formatCurrency } from '@/lib/utils';
import { todayLocalISO } from '../../../core/common/dates';

export interface Installment {
  _key: string;
  dueDate: string;
  /** As typed; 0 while it is left to the app, see `filledIn`. */
  amount: number;
}

export interface PurchaseDetails {
  supplierId: number | null;
  invoiceRef: string;
  purchaseDate: string;
  /** The total as typed, for an invoice without lines. */
  totalAmount: number;
  /** The total as typed over the one worked out from the lines. */
  totalOverride: number | null;
  alertDays: number;
  notes: string;
  paymentType: 'full' | 'installments';
  /** Paid in full. */
  paymentMethod: ExpensePaymentMethod;
  bankReference: string;
  /** Paid in instalments; the first part may be paid already. */
  initialPayment: number;
  initialPayMethod: ExpensePaymentMethod;
  initialPayRef: string;
  /** The schedule is made after saving. */
  deferInstallments: boolean;
  installments: Installment[];
}

export function newInstallment(values: Partial<Installment> = {}): Installment {
  return { _key: crypto.randomUUID(), dueDate: '', amount: 0, ...values };
}

export function newDetails(values: Partial<PurchaseDetails> = {}): PurchaseDetails {
  return {
    supplierId: null, invoiceRef: '', purchaseDate: todayLocalISO(), totalAmount: 0, totalOverride: null, alertDays: 7, notes: '',
    paymentType: 'installments', paymentMethod: 'cash', bankReference: '',
    initialPayment: 0, initialPayMethod: 'cash', initialPayRef: '', deferInstallments: false, installments: [newInstallment()],
    ...values,
  };
}

const sum = (installments: Installment[]) => installments.reduce((total, i) => total + (i.amount || 0), 0);

/**
 * The instalments with their amounts: those nobody typed an amount for share
 * what is left of the total, so that it never has to be worked out by hand.
 */
export function filledIn(d: PurchaseDetails, total: number): Installment[] {
  const empty = d.installments.filter(i => !i.amount).length;
  const left = Math.max(0, total - (d.initialPayment || 0) - sum(d.installments));
  let n = 0;
  return d.installments.map(i => (i.amount ? i : { ...i, amount: Math.floor(left / empty) + (++n === empty ? left % empty : 0) }));
}

/** What the instalments leave open of the total; below 0 when they are too much. */
export function stillOpen(d: PurchaseDetails, total: number): number {
  return total - (d.initialPayment || 0) - sum(filledIn(d, total));
}

/** The schedule with the last instalment changed so that it all adds up, if that leaves something of it. */
export function withLastCorrected(d: PurchaseDetails, total: number): Installment[] | null {
  const last = d.installments[d.installments.length - 1];
  const amount = (last?.amount ?? 0) + stillOpen(d, total);
  return last?.amount && amount > 0 ? [...d.installments.slice(0, -1), { ...last, amount }] : null;
}

/** The instalments that are saved: without empty ones when nothing is left for them. */
function toSave(d: PurchaseDetails, total: number): Installment[] {
  const nothingLeft = total > 0 && total - (d.initialPayment || 0) - sum(d.installments) <= 0;
  return nothingLeft ? d.installments.filter(i => i.amount) : filledIn(d, total);
}

type Translate = (key: string, values?: Record<string, unknown>) => string;

/** What has to be put right about the payment before the purchase can be saved. */
export function paymentProblem(d: PurchaseDetails, total: number, t: Translate): string | null {
  const noReference = t('Reference number is required for bank transfers');
  if (d.paymentType === 'full') return d.paymentMethod === 'bank_transfer' && !d.bankReference.trim() ? noReference : null;

  const paid = d.initialPayment || 0;
  if (paid > 0 && d.initialPayMethod === 'bank_transfer' && !d.initialPayRef.trim()) return noReference;
  if (!d.deferInstallments) {
    const installments = toSave(d, total);
    if (installments.length === 0 && !paid) return t('At least one installment is required');
    for (const [i, { dueDate, amount }] of installments.entries()) {
      if (!dueDate) return t('Installment {{n}} is missing a due date', { n: i + 1 });
      if (!(amount > 0)) return t('Installment {{n}} amount must be greater than 0', { n: i + 1 });
    }
    if (stillOpen(d, total) > 0) return t('Installment amounts do not cover the invoice total');
  }
  const over = d.deferInstallments ? paid - total : -stillOpen(d, total);
  return over > 0 ? t('Installment amounts exceed invoice total by {{amount}}', { amount: formatCurrency(over) }) : null;
}

/** The payment as the server takes it. What is paid already is the first instalment, due on the day of the purchase. */
export function paymentInput(d: PurchaseDetails, total: number): Pick<CreatePurchaseInput, 'payment_plan' | 'initial_payment'> {
  const reference = (method: ExpensePaymentMethod, text: string) => (method === 'bank_transfer' ? text.trim() : undefined);
  if (d.paymentType === 'full') {
    return { payment_plan: { type: 'full', payment_method: d.paymentMethod, reference_number: reference(d.paymentMethod, d.bankReference) } };
  }
  const paid = d.initialPayment || 0;
  // One instalment for all the rest stands in for a schedule that is made later.
  const rest = d.deferInstallments
    ? [{ due_date: d.purchaseDate, amount: total - paid }]
    : toSave(d, total).map(i => ({ due_date: i.dueDate, amount: i.amount }));
  return {
    payment_plan: { type: 'installments', installments: [{ due_date: d.purchaseDate, amount: paid }, ...rest].filter(i => i.amount > 0) },
    initial_payment: paid > 0
      ? { amount: paid, payment_method: d.initialPayMethod, reference_number: reference(d.initialPayMethod, d.initialPayRef) }
      : undefined,
  };
}
