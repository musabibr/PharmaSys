import type { BulkPriceUpdatePreviewRow, ManualPriceUpdateItem, Product } from '@/api/types';
import { Money } from '../../../core/common/money';
import type { SearchedProduct } from '../../../core/common/product-search';

/** One product on the price page: what it costs, what it is sold for, and the new price. */
export interface PriceRow extends SearchedProduct {
  id: number;
  category: string;
  cf: number;
  parentUnit: string;
  childUnit: string;
  /** What a pack cost in the latest delivery. */
  cost: number;
  sell: number;
  sellChild: number;
  newSell: number;
  newSellChild: number;
  /** The price somebody else has set while a new one was typed here. */
  meanwhile?: number;
}

export type Formula = { basis: 'cost' | 'price'; percent: number; rounding: number };

const childOf = (pack: number, cf: number) => (cf > 1 ? Money.divideToChild(pack, cf) : 0);

export function rowsFrom(preview: BulkPriceUpdatePreviewRow[], products: Product[]): PriceRow[] {
  const byId = new Map(products.map((p) => [p.id, p]));
  return preview.map((r) => {
    const p = byId.get(r.product_id);
    const cf = Math.max(1, r.conversion_factor);
    const sellChild = cf > 1 ? r.current_sell_child || childOf(r.current_sell, cf) : 0;
    return {
      id: r.product_id, name: r.product_name, category: r.category_name ?? '',
      generic_name: p?.generic_name, other_names: p?.other_names, barcode: p?.barcode,
      cf, parentUnit: p?.parent_unit ?? 'Box', childUnit: p?.child_unit ?? '',
      cost: r.basis_cost, sell: r.current_sell, sellChild, newSell: r.current_sell, newSellChild: sellChild,
    };
  });
}

/** Only these are saved. A box that was emptied is not a price. */
export const isChanged = (r: PriceRow): boolean => r.newSell > 0 && (r.newSell !== r.sell || (r.cf > 1 && r.newSellChild !== r.sellChild));

/** Typing the price of a pack takes the small unit along. */
export const withPack = (r: PriceRow, pack: number): PriceRow =>
  ({ ...r, newSell: pack, newSellChild: pack === r.sell ? r.sellChild : childOf(pack, r.cf), meanwhile: undefined });

export const asBefore = (r: PriceRow): PriceRow => ({ ...r, newSell: r.sell, newSellChild: r.sellChild, meanwhile: undefined });

export function filled(r: PriceRow, { basis, percent, rounding }: Formula): PriceRow {
  const from = basis === 'cost' ? r.cost : r.sell;
  if (from <= 0) return r;
  return withPack(r, Math.max(rounding, Math.round((from * (100 + percent)) / 100 / rounding) * rounding));
}

/** Prices as they are now, with what was typed here. Where somebody else changed the same one, the row says so. */
export function refreshed(old: PriceRow[], fresh: PriceRow[]): PriceRow[] {
  const typed = new Map(old.filter(isChanged).map((r) => [r.id, r]));
  return fresh.map((now) => {
    const mine = typed.get(now.id);
    if (!mine) return now;
    const meanwhile = now.sell !== mine.sell ? now.sell : mine.meanwhile;
    return { ...now, newSell: mine.newSell, newSellChild: mine.newSellChild, meanwhile: meanwhile === mine.newSell ? undefined : meanwhile };
  });
}

export const toSave = (rows: PriceRow[]): ManualPriceUpdateItem[] => rows.filter(isChanged).map((r) => ({
  product_id: r.id, selling_price_parent: r.newSell, selling_price_child: r.cf > 1 && r.newSellChild > 0 ? r.newSellChild : null, before: r.sell,
}));

/** What is added to the cost, in percent. */
export const markupOf = (cost: number, sell: number): number | null => (cost > 0 && sell > 0 ? Math.round(((sell - cost) / cost) * 100) : null);
