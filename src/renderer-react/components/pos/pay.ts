/** How a sale is paid, and what is still missing before it can be finished. */
import type { PaymentMethod } from '@/api/types';

/** What is typed, in whole SDG. 0 is an empty box. */
export interface Payment {
  method: PaymentMethod;
  /** Cash that was handed over, or what arrived in the bank. */
  received: number;
  /** Paid in both ways: the part in cash. */
  cashPart: number;
  bank: string;
  transfer: string;
}

export const NOTHING_PAID: Payment = { method: 'cash', received: 0, cashPart: 0, bank: '', transfer: '' };

const ROUND_AMOUNTS = [1000, 5000, 10_000, 20_000, 50_000, 100_000];

/** Amounts a customer may hand over for this total: rounded up to the next notes. */
export function likelyAmounts(total: number): number[] {
  return [...new Set(ROUND_AMOUNTS.map((step) => Math.ceil((total + 1) / step) * step))].sort((a, b) => a - b).slice(0, 3);
}

export type Missing = 'goods' | 'money' | 'cash part' | 'bank' | 'transfer number' | null;

export interface Settled {
  /** What the customer gets back. */
  change: number;
  /** What the customer handed over too little. */
  short: number;
  /** What arrives in the bank for the goods. */
  byBank: number;
  missing: Missing;
}

export function settle(total: number, { method, received, cashPart, bank, transfer }: Payment): Settled {
  const short = method !== 'mixed' && received > 0 ? Math.max(0, total - received) : 0;
  const change = method !== 'mixed' && received > total ? received - total : 0;
  const byBank = method === 'cash' ? 0 : method === 'mixed' ? Math.max(0, total - cashPart) : total;
  const missing = total <= 0 ? 'goods'
    : short > 0 ? 'money'
    : method === 'cash' ? null
    : method === 'mixed' && (cashPart <= 0 || cashPart >= total) ? 'cash part'
    : !bank ? 'bank'
    : !transfer.trim() ? 'transfer number'
    : null;
  return { change, short, byBank, missing };
}
