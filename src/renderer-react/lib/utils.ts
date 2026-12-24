import { type ClassValue, clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

/** Merge Tailwind class names (Shadcn/ui convention) */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** Format a money amount as whole SDG with thousands separator */
export function formatCurrency(amount: number | null | undefined, symbol = 'SDG'): string {
  const value = Math.round(Number(amount) || 0);
  return `${value.toLocaleString()} ${symbol}`;
}

/**
 * Parse a user-entered COST into a number rounded to 3 decimal places.
 * Cost is the only monetary value allowed to be fractional (SDG has no coins,
 * but per-unit purchase cost needs precision). Use this instead of
 * `Math.round(Number(...))` for cost inputs.
 */
export function parseCost(value: string | number | null | undefined): number {
  const n = parseFloat(String(value ?? ''));
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 1000) / 1000;
}

/**
 * Format a (possibly fractional) COST with up to 3 decimals + currency symbol.
 * Trailing zeros are trimmed (12.5 → "12.5 SDG", 12 → "12 SDG").
 */
export function formatCost(amount: number | null | undefined, symbol = 'SDG'): string {
  const n = Math.round((Number(amount) || 0) * 1000) / 1000;
  const value = n.toLocaleString(undefined, { maximumFractionDigits: 3 });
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
 * Translate a stored unit name (e.g. "Box", "strip") for display.
 * Units are free-text user data, so this only maps the common names that have
 * translations (case-insensitively); unknown units pass through unchanged.
 */
export function unitLabel(
  unit: string | null | undefined,
  t: (key: string) => string,
  fallback = '',
): string {
  const u = (unit ?? '').trim();
  if (!u) return fallback;
  const norm = u.charAt(0).toUpperCase() + u.slice(1).toLowerCase();
  const translated = t(norm);
  return translated === norm ? u : translated;
}

/** Format base quantity into parent + child units */
export function formatQuantity(
  quantityBase: number,
  parentUnit: string,
  childUnit: string,
  conversionFactor: number
): string {
  const cf = conversionFactor || 1;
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
