/** Which products the batches screen lists, and in which order their batches are sold. */
import type { Batch, StockOverviewRow } from '@/api/types';
import { expiryTone } from '@/lib/expiry-words';
import { hasBarcode, searchText } from '../../../../core/common/product-names';
import { searchProducts } from '../../../../core/common/product-search';
import { isExpired } from '../../../../core/common/expiry';

export type Chip = 'all' | 'expired' | 'soon' | 'low' | 'out';

/** Few packs left, but some. Without a minimum nothing is ever low. */
export const isLow = (p: StockOverviewRow): boolean =>
  (p.total_stock_base ?? 0) > 0 && p.min_stock_level > 0 && (p.total_stock_base ?? 0) <= p.min_stock_level * (p.conversion_factor || 1);

/** The products behind each chip. `expired` and `soon` are the batches in question. */
export function productsByChip(rows: StockOverviewRow[], expired: Batch[], soon: Batch[]): Record<Chip, StockOverviewRow[]> {
  const of = (batches: Batch[]) => {
    const ids = new Set(batches.map((b) => b.product_id));
    return rows.filter((p) => ids.has(p.id));
  };
  return { all: rows, expired: of(expired), soon: of(soon), low: rows.filter(isLow), out: rows.filter((p) => p.on_shelf <= 0) };
}

/** By name, barcode, category or batch number, with every word in it. When there is none, those that look or sound like it. */
export function findProducts(rows: StockOverviewRow[], typed: string): StockOverviewRow[] {
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return rows;
  const exact = rows.filter((p) => {
    const text = `${searchText(p)}\n${p.category_name ?? ''}\n${p.batch_numbers ?? ''}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
  return exact.length > 0 ? exact : searchProducts(rows, typed).products;
}

/** What Enter or a scanner opens: the product with that barcode or batch number, or the only one found. */
export function opensOn(found: StockOverviewRow[], typed: string): StockOverviewRow | undefined {
  const text = typed.trim();
  const exact = found.filter((p) => hasBarcode(p, text));
  if (exact.length === 1) return exact[0];
  const numbered = found.filter((p) => p.batch_numbers?.toLowerCase().split('\n').includes(text.toLowerCase()));
  if (numbered.length === 1) return numbered[0];
  return found.length === 1 ? found[0] : undefined;
}

/** Whether the search was for this batch rather than for its product. */
export const isSearched = (batch: Batch, product: StockOverviewRow, typed: string): boolean => {
  const text = typed.trim().toLowerCase();
  return text.length > 2 && !!batch.batch_number?.toLowerCase().includes(text) && !searchText(product).toLowerCase().includes(text);
};

export interface Shelf {
  /** In stock, the one that is sold first at the top. Expired ones and those set aside follow. */
  here: Batch[];
  /** The one the till sells from now. */
  next: Batch | undefined;
  soldOut: Batch[];
}

export function shelfOf(batches: Batch[]): Shelf {
  const inStock = batches.filter((b) => b.quantity_base > 0);
  const sells = (b: Batch) => b.status === 'active' && !isExpired(b.expiry_date);
  const byExpiry = (a: Batch, b: Batch) => a.expiry_date.localeCompare(b.expiry_date) || a.id - b.id;
  const selling = inStock.filter(sells).sort(byExpiry);
  return {
    here: [...selling, ...inStock.filter((b) => !sells(b)).sort(byExpiry)],
    next: selling[0],
    soldOut: batches.filter((b) => b.quantity_base <= 0).sort((a, b) => b.id - a.id),
  };
}

/** The price that counts for the product: that of the batches without one of their own. */
export function usualPrice(batches: Batch[], priceOf: (b: Batch) => number): number | undefined {
  const usual = shelfOf(batches).here.find((b) => b.status === 'active' && !b.price_manually_set_at && expiryTone(b.expiry_date) !== 'expired');
  return usual && priceOf(usual);
}
