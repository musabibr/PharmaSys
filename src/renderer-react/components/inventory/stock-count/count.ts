import type { CountableProduct, CountRoundSummary, CycleCountItem, CycleCountSummary } from '@/api/types';
import { addDaysISO, toAsciiDigits } from '../../../../core/common/dates';
import { searchProducts, type SearchedProduct } from '../../../../core/common/product-search';
import { doubtOf } from './doubts';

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

/** The products a new count starts with, apart from those that are being counted already. Others can be added while counting. */
export function productsInScope(products: CountableProduct[], { scope, category, days, chosen }: ScopeChoice, today: string): number[] {
  const since = addDaysISO(today, -days);
  const wanted: Record<Scope, (p: CountableProduct) => boolean> = {
    stock: (p) => p.on_hand > 0,
    category: (p) => p.on_hand > 0 && p.category_name === category,
    stale: (p) => p.on_hand > 0 && (!p.last_counted_at || p.last_counted_at.slice(0, 10) <= since),
    chosen: (p) => chosen.has(p.id),
    empty: () => false,
  };
  return products.filter((p) => !p.open_count_id && wanted[scope](p)).map((p) => p.id);
}

/** Full counts and other counts in one list, those that are going on first. The parts of a full count are on its map. */
export function countsInList(rounds: CountRoundSummary[], counts: CycleCountSummary[]): Array<CountRoundSummary | CycleCountSummary> {
  const isOpen = ({ status }: { status: string }) => status === 'open' || status === 'pending' || status === 'in_progress';
  return [...rounds, ...counts.filter((c) => c.part_id === null && c.kind !== 'walk' && c.kind !== 'absent')]
    .sort((a, b) => Number(isOpen(b)) - Number(isOpen(a)) || b.created_at.localeCompare(a.created_at));
}

// ─── The rows of a count ─────────────────────────────────────────────────────

export type RowFilter = 'all' | 'open' | 'counted' | 'check' | 'left-out' | 'shortage' | 'overage';

export const isCounted = (item: CycleCountItem): boolean => item.counted_quantity !== null;

const FILTERS: Record<RowFilter, (item: CycleCountItem) => boolean> = {
  all: () => true,
  open: (item) => !isCounted(item),
  counted: isCounted,
  check: (item) => doubtOf(item) !== null,
  'left-out': (item) => !!item.left_out,
  shortage: (item) => (item.variance ?? 0) < 0 && !item.left_out,
  overage: (item) => (item.variance ?? 0) > 0 && !item.left_out,
};

/** Whether every word of the search is in one of these texts. */
export function matches(search: string, ...texts: Array<string | null | undefined>): boolean {
  const text = texts.join(' ').toLowerCase();
  return toAsciiDigits(search).toLowerCase().split(/\s+/).every((word) => text.includes(word));
}

export const found = (search: string, item: CycleCountItem): boolean =>
  matches(search.trim(), item.product_name, item.generic_name, item.barcode, item.other_names);

const searchable = new WeakMap<CycleCountItem, SearchedProduct & { item: CycleCountItem }>();
function asProduct(item: CycleCountItem) {
  if (!searchable.has(item)) searchable.set(item, { name: item.product_name ?? '', generic_name: item.generic_name, barcode: item.barcode, other_names: item.other_names, item });
  return searchable.get(item)!;
}

/**
 * The rows on screen. A search looks through all of them: whoever types a name
 * has the product in hand. Without a row that has every word, it shows those
 * that look or sound like them.
 */
export function rowsToShow(items: CycleCountItem[], filter: RowFilter, search: string): CycleCountItem[] {
  if (!search.trim()) return items.filter(FILTERS[filter]);
  const exact = items.filter((item) => found(search, item));
  return exact.length > 0 ? exact : searchProducts(items.map(asProduct), search).products.map(({ item }) => item);
}

/** Put changed and added rows in their place. The rows of a part keep the order of the shelf, new ones go behind them. */
export function mergeRows(items: CycleCountItem[], changed: CycleCountItem[], byName = true): CycleCountItem[] {
  const news = new Map(changed.map((item) => [item.id, item]));
  const merged = items.map((item) => {
    const row = news.get(item.id);
    news.delete(item.id);
    return row ?? item;
  });
  if (news.size === 0) return merged;
  const all = [...merged, ...news.values()];
  return byName ? all.sort((a, b) => (a.product_name ?? '').localeCompare(b.product_name ?? '')) : all;
}

/** What was scanned last comes first, before that what still waits for its number. */
export function newestFirst(items: CycleCountItem[]): CycleCountItem[] {
  const at = (item: CycleCountItem) => item.entered_at ?? '9';
  return [...items].sort((a, b) => at(b).localeCompare(at(a)) || b.id - a.id);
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
  /** Entries with a question that nobody has answered yet. */
  toCheck: number;
  /** Differences that a finished count hasn't booked. */
  leftOut: number;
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
    toCheck: items.filter(FILTERS.check).length,
    leftOut: items.filter(FILTERS['left-out']).length,
    shortages: short.length, overages: over.length,
    shortageValue: value(short), overageValue: value(over),
  };
}

// ─── Finishing ───────────────────────────────────────────────────────────────

/** What finishing a count does with its rows as they are. */
export interface FinishPlan {
  /** Rows that count: the stock changes by their differences. */
  settled: CycleCountItem[];
  /** Rows with an open question. They are left out, because a wrong number is worse than none. */
  doubtful: CycleCountItem[];
  uncounted: CycleCountItem[];
  /** Those of them that can be set to 0. Not what was sold or received during the count: that is on some shelf. */
  absent: CycleCountItem[];
}

export function finishPlan(items: CycleCountItem[]): FinishPlan {
  const uncounted = items.filter(FILTERS.open);
  return {
    settled: items.filter((item) => isCounted(item) && !item.later_count && !doubtOf(item)),
    doubtful: items.filter((item) => isCounted(item) && doubtOf(item)),
    uncounted,
    absent: uncounted.filter((item) => !item.counted_at && !!item.stock_now && item.stock_now === item.expected_quantity),
  };
}
