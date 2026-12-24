import type { CountableProduct, CycleCountItem } from '@/api/types';
import { formatQuantity, unitLabel } from '@/lib/utils';
import { addDaysISO, toAsciiDigits } from '../../../../core/common/dates';

// ─── What to count ───────────────────────────────────────────────────────────

/** Ways to start a count: all stock, one category, what wasn't counted lately, a hand-picked list, or nothing yet. */
export type Scope = 'stock' | 'category' | 'stale' | 'chosen' | 'empty';

export interface ScopeChoice {
  scope: Scope;
  category: string;
  /** For 'stale': not counted for this many days. */
  days: number;
  chosen: ReadonlySet<number>;
}

/** The products a new count starts with. Others can be added while counting. */
export function productsInScope(products: CountableProduct[], { scope, category, days, chosen }: ScopeChoice, today: string): number[] {
  const since = addDaysISO(today, -days);
  const wanted: Record<Scope, (p: CountableProduct) => boolean> = {
    stock: (p) => p.on_hand > 0,
    category: (p) => p.on_hand > 0 && p.category_name === category,
    stale: (p) => p.on_hand > 0 && (!p.last_counted_at || p.last_counted_at.slice(0, 10) <= since),
    chosen: (p) => chosen.has(p.id),
    empty: () => false,
  };
  return products.filter(wanted[scope]).map((p) => p.id);
}

// ─── The rows of a count ─────────────────────────────────────────────────────

export type RowFilter = 'all' | 'open' | 'counted' | 'shortage' | 'overage';

export const isCounted = (item: CycleCountItem): boolean => item.counted_quantity !== null;

const FILTERS: Record<RowFilter, (item: CycleCountItem) => boolean> = {
  all: () => true,
  open: (item) => !isCounted(item),
  counted: isCounted,
  shortage: (item) => (item.variance ?? 0) < 0,
  overage: (item) => (item.variance ?? 0) > 0,
};

/** Whether every word of the search is in one of these texts. */
export function matches(search: string, ...texts: Array<string | null | undefined>): boolean {
  const text = texts.join(' ').toLowerCase();
  return toAsciiDigits(search).toLowerCase().split(/\s+/).every((word) => text.includes(word));
}

export const found = (search: string, item: CycleCountItem): boolean =>
  matches(search.trim(), item.product_name, item.generic_name, item.barcode);

/** The rows on screen. A search looks through all of them: whoever types a name has the product in hand. */
export function rowsToShow(items: CycleCountItem[], filter: RowFilter, search: string): CycleCountItem[] {
  if (search.trim()) return items.filter((item) => found(search, item));
  return items.filter(FILTERS[filter]);
}

/** Put changed and added rows in their place. */
export function mergeRows(items: CycleCountItem[], changed: CycleCountItem[]): CycleCountItem[] {
  const news = new Map(changed.map((item) => [item.id, item]));
  const merged = items.map((item) => {
    const row = news.get(item.id);
    news.delete(item.id);
    return row ?? item;
  });
  if (news.size === 0) return merged;
  return [...merged, ...news.values()].sort((a, b) => (a.product_name ?? '').localeCompare(b.product_name ?? ''));
}

/**
 * What the system says there should be: as it was when the product was counted,
 * the stock of this moment while it waits for that, and in a closed count that
 * left it out, the stock at the start.
 */
export function systemQuantity(item: CycleCountItem, open: boolean): number {
  if (isCounted(item)) return item.system_quantity ?? item.expected_quantity;
  return open ? item.stock_now ?? item.expected_quantity : item.expected_quantity;
}

/** What a difference is worth at cost, in whole SDG. 0 when the cost isn't known, as in counts of earlier versions. */
export const differenceValue = (item: CycleCountItem): number => Math.round(Math.abs(item.variance ?? 0) * (item.unit_cost ?? 0));

export interface Totals {
  products: number;
  counted: number;
  shortages: number;
  overages: number;
  shortageValue: number;
  overageValue: number;
}

export function totalsOf(items: CycleCountItem[]): Totals {
  const short = items.filter(FILTERS.shortage);
  const over = items.filter(FILTERS.overage);
  const value = (rows: CycleCountItem[]) => rows.reduce((sum, item) => sum + differenceValue(item), 0);
  return {
    products: items.length,
    counted: items.filter(isCounted).length,
    shortages: short.length, overages: over.length,
    shortageValue: value(short), overageValue: value(over),
  };
}

// ─── Quantities ──────────────────────────────────────────────────────────────

type Units = Pick<CycleCountItem, 'parent_unit' | 'child_unit' | 'conversion_factor'>;
type Translate = (text: string) => string;

export const packSize = (item: Units): number => Math.max(1, item.conversion_factor ?? 1);
export const packName = (item: Units, t: Translate): string => unitLabel(item.parent_unit, t, t('box'));
export const unitName = (item: Units, t: Translate): string => unitLabel(item.child_unit, t, t('unit'));

export const quantityText = (quantity: number, item: Units, t: Translate): string =>
  formatQuantity(quantity, packName(item, t), unitName(item, t), packSize(item));

/** The two fields of a quantity, as text: packs and, when a pack is sold in parts, small units. */
export interface Typed {
  packs: string;
  units: string;
}

/** What went into a quantity field, with plain digits. */
export const plain = (typed: string): string => toAsciiDigits(typed).replace(/\s/g, '');

/** Whether this can be a quantity (or nothing yet). Longer numbers are barcodes, and "2.5" is no number of boxes. */
export const isQuantity = (typed: string): boolean => /^\d{0,6}$/.test(typed);

/** What was typed, in base units: null when nothing was, NaN when it is no quantity. */
export function typedQuantity({ packs, units }: Typed, size: number): number | null {
  if (packs === '' && units === '') return null;
  if (!isQuantity(packs) || !isQuantity(units)) return NaN;
  return Number(packs) * size + Number(units);
}

/** What was typed in a row and isn't saved yet. */
export interface Draft extends Typed {
  /** Typed before a "+", in base units. */
  before: number | null;
  /** Comes on top of the entry instead of replacing it. */
  add: boolean;
}

export const BLANK: Typed = { packs: '', units: '' };

/** The quantity that is saved for a draft: null when nothing was typed, NaN when it is no quantity. */
export function draftQuantity(draft: Draft, size: number): number | null {
  const last = typedQuantity(draft, size);
  return last === null ? draft.before : (draft.before ?? 0) + last;
}

/** After "+": what was typed so far, or else the entry, stays, and the fields take what was found in the next place. */
export function addMore(draft: Draft | null, counted: boolean, size: number): Draft | null {
  const soFar = draft && draftQuantity(draft, size);
  if (Number.isNaN(soFar) || (soFar === null && !counted)) return draft;
  return { ...BLANK, before: soFar, add: soFar === null || draft!.add };
}

/** A counted quantity as it stands in its fields. Without small units it is a number of packs. */
export function asTyped(quantity: number | null, size: number): Typed {
  if (quantity === null) return BLANK;
  return size > 1
    ? { packs: String(Math.floor(quantity / size)), units: String(quantity % size) }
    : { packs: String(quantity), units: '' };
}

/**
 * A product scanned while a quantity field had the focus: its barcode went
 * behind what had been typed there. Takes the two apart again.
 */
export function scannedInto(text: string, isBarcode: (code: string) => boolean): { typed: string; barcode: string } {
  for (let at = 0; at < text.length && isQuantity(text.slice(0, at)); at++) {
    if (isBarcode(text.slice(at))) return { typed: text.slice(0, at), barcode: text.slice(at) };
  }
  return { typed: '', barcode: text };
}
