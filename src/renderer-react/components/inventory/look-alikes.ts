/** Products that look like one another: what the window shows of them, and which product is being typed. */
import type { LookAlikePair, Product, ProductMerge } from '@/api/types';
import type { SOLD_LABELS } from '@/lib/labels';
import { addDaysISO } from '../../../core/common/dates';
import { difference, type Likeness } from '../../../core/common/product-names';
import type { productFinder } from '../../../core/common/purchase-match';

/** What was decided about a pair since the window was opened. */
export type Decision =
  | { kind: 'merged'; merge: ProductMerge }
  | { kind: 'different' }
  | { kind: 'corrected'; id: number; before: string; name: string }
  | { kind: 'later' };

export interface PairCard {
  pair: LookAlikePair;
  done?: Decision;
}

export const keyOf = ({ products: [a, b] }: LookAlikePair): string => `${Math.min(a.id, b.id)}-${Math.max(a.id, b.id)}`;

/**
 * The cards after the server was asked again. What is decided stays where it
 * is, with its Undo; a pair the server still has is open, unless it was put
 * off. New pairs come last.
 */
export function refreshCards(cards: PairCard[], pairs: LookAlikePair[]): PairCard[] {
  const open = new Map(pairs.map((pair) => [keyOf(pair), pair]));
  const before = cards.flatMap((card): PairCard[] => {
    const pair = open.get(keyOf(card.pair));
    open.delete(keyOf(card.pair));
    if (pair) return [card.done?.kind === 'later' ? { pair, done: card.done } : { pair }];
    return card.done && card.done.kind !== 'later' ? [card] : [];
  });
  return [...before, ...[...open.values()].map((pair) => ({ pair }))];
}

/** When a product was last sold: which label says it. */
export function soldWhen(at: string | null, today: string): keyof typeof SOLD_LABELS {
  const day = at?.slice(0, 10);
  if (!day) return 'never';
  return day === today ? 'today' : day === addDaysISO(today, -1) ? 'yesterday' : 'before';
}

// ─── While a product is typed ───────────────────────────────────────────────

export interface SameProduct {
  product: Product;
  reason: Likeness | 'barcode' | 'same';
}

export type Finder = ReturnType<typeof productFinder<Product>>;
interface Typed { name: string; barcode?: string }

const withBarcode = ({ exact }: Finder, barcode = '') => (barcode.trim() ? exact({ name: '', barcode }) : undefined);

/** The product that is being typed, if there is one already and nobody has said that it is another one. */
export function sameProduct(finder: Finder, { name, barcode }: Typed, others: readonly number[] = []): SameProduct | null {
  const same = finder.exact({ name });
  if (same) return { product: same, reason: 'same' };
  const scanned = withBarcode(finder, barcode);
  if (scanned && !others.includes(scanned.id)) return { product: scanned, reason: 'barcode' };
  return finder.likely(name).find(({ product }) => !others.includes(product.id)) ?? null;
}

/** Those of `others` that what was typed in the end still looks like. */
export function stillAlike(finder: Finder, { name, barcode }: Typed, others: readonly number[]): number[] {
  const alike = [withBarcode(finder, barcode), ...finder.likely(name).map(({ product }) => product)];
  return others.filter((id) => alike.some((product) => product?.id === id));
}

/** A product with nearly the same name that is another one all the same, and what makes it one. */
export function neighbour(products: Product[], name: string): { product: Product; by: 'strength' | 'form' | 'company' } | null {
  const start = name.trim().slice(0, 3).toLowerCase();
  if (start.length < 3) return null;
  for (const product of products) {
    const by = product.name.trim().toLowerCase().startsWith(start) ? difference(name, product.name) : null;
    if (by) return { product, by };
  }
  return null;
}
