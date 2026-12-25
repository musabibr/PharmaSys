import { type ClassValue, clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';
import i18n from '@/i18n';
import { Money } from '../../core/common/money';
import { keptUnit, unitKey } from '../../core/common/purchase-match';

/** Merge Tailwind class names (Shadcn/ui convention) */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** A name inside a sentence that may be in the other writing direction: it keeps its own, with its numbers. */
export const isolated = (text: string): string => `\u2068${text}\u2069`;

/** Format a money amount as whole SDG with thousands separator */
export function formatCurrency(amount: number | null | undefined, symbol = 'SDG'): string {
  const value = Math.round(Number(amount) || 0);
  return `${value.toLocaleString()} ${symbol}`;
}

/** A money amount where it is clear that it is money: whole SDG with thousands separators, without "SDG". */
export const formatAmount = (amount: number | null | undefined): string => Math.round(Number(amount) || 0).toLocaleString();

/**
 * Parse a user-entered COST into a number rounded to 3 decimal places.
 * Cost is the only monetary value allowed to be fractional (SDG has no coins,
 * but per-unit purchase cost needs precision). Use this instead of
 * `Math.round(Number(...))` for cost inputs.
 */
export function parseCost(value: string | number | null | undefined): number {
  const n = parseFloat(String(value ?? ''));
  return Number.isFinite(n) ? Money.roundCost(n) : 0;
}

/**
 * Format a (possibly fractional) COST with up to 3 decimals + currency symbol.
 * Trailing zeros are trimmed (12.5 → "12.5 SDG", 12 → "12 SDG").
 */
export function formatCost(amount: number | null | undefined, symbol = 'SDG'): string {
  const value = Money.roundCost(amount ?? 0).toLocaleString(undefined, { maximumFractionDigits: 3 });
  return `${value} ${symbol}`;
}

// Expiry is entered and shown as MM/YY and stored as an end-of-month ISO date.
export { formatExpiryMMYY, isNoExpiry, normalizeExpiry, typedExpiry, NO_EXPIRY_SENTINEL } from '../../core/common/expiry';

/** Format ISO date string (YYYY-MM-DD) as DD-MM-YYYY for display */
export function formatDate(isoString: string | null | undefined): string {
  if (!isoString) return '';
  const [y, m, d] = isoString.split('-');
  if (!y || !m || !d) return isoString;
  return `${d}-${m}-${y}`;
}

/** Show invoice_reference if available, otherwise fall back to purchase_number */
export function displayInvoiceId(purchase: { invoice_reference?: string | null; purchase_number: string }): string {
  return purchase.invoice_reference?.trim() || purchase.purchase_number;
}

/**
 * The name of a unit in the user's language. Units are typed freely and stored
 * as typed ("Box", "strips", "Bottl."); one without a translation stays as it is.
 */
export function unitLabel(unit: string | null | undefined, fallback = ''): string {
  const name = keptUnit((unit ?? '').trim()) || fallback;
  if (!name) return '';
  const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1).toLowerCase();
  const key = unitKey(name);
  for (const text of [name.toLowerCase(), capital(name), key, capital(key)]) {
    const translated = i18n.getResource(i18n.language, 'translation', text);
    if (translated) return translated;
  }
  return name;
}

/** The usual units, offered where one is typed. */
export const UNIT_NAMES = [
  'Box', 'Carton', 'Pack', 'Strip', 'Tablet', 'Capsule', 'Pill', 'Bottle', 'Syrup', 'Vial', 'Ampoule', 'Injection',
  'Sachet', 'Tube', 'Cream', 'Gel', 'Suppository', 'Drop', 'Jar', 'Bag', 'Dozen', 'Piece', 'Unit',
];

/** What is stored for a unit typed in the user's language: the English name of the usual ones, or else the text itself. */
export function storedUnit(typed: string): string {
  const text = typed.trim().toLowerCase();
  return UNIT_NAMES.find((unit) => unitLabel(unit).toLowerCase() === text) ?? typed;
}

/** A quantity in base units as packs and small units, such as "2 Box + 3 Strip". */
export function formatQuantity(
  quantityBase: number,
  packUnit: string | null | undefined,
  smallUnit: string | null | undefined,
  conversionFactor: number | null | undefined
): string {
  const cf = conversionFactor || 1;
  const parentUnit = unitLabel(packUnit, 'unit');
  const childUnit = unitLabel(smallUnit, 'unit');
  if (cf <= 1) return `${quantityBase} ${parentUnit}`;

  const base = Math.abs(quantityBase);
  const parents = Math.floor(base / cf);
  const children = base % cf;
  const parts: string[] = [];
  if (parents > 0) parts.push(`${parents} ${parentUnit}`);
  if (children > 0) parts.push(`${children} ${childUnit}`);
  if (parts.length === 0) return '0';
  if (quantityBase > 0) return parts.join(' + ');
  return parts.length > 1 ? `-(${parts.join(' + ')})` : `-${parts[0]}`;
}

/** A list shown in pages of `size` rows. A page past the end, such as after removing rows, is the last one. */
export function pageOf<T>(list: T[], page: number, size: number) {
  const pages = Math.max(1, Math.ceil(list.length / size));
  const current = Math.min(Math.max(1, page), pages);
  const first = (current - 1) * size;
  return { rows: list.slice(first, first + size), first, page: current, pages };
}
