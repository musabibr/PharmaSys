/**
 * Cost and prices while goods are entered by hand, and what follows from what:
 * the pack's price from its cost, and both amounts of a small unit from the
 * pack's. Only what the user typed is kept; the rest is worked out from it.
 */
import {
  baseUnitCost, baseUnitPrice, hasOwnUnitCost, hasOwnUnitPrice, packPrice, type BatchPrices,
} from '../../../core/common/batch-prices';
import { Money } from '../../../core/common/money';
import { usualPrices } from '../../../core/common/purchase-match';

export type PriceField = 'cost' | 'price' | 'unitCost' | 'unitPrice';
export type Prices = Record<PriceField, number>;
export type TypedPrices = Partial<Prices>;

export interface PriceRules {
  /** Small units in a pack, 1 when it isn't sold in parts. */
  packSize: number;
  /** The usual markup in %. */
  markup: number;
  /** What the product sells for now, when it has a price. */
  now?: { pack: number | null | undefined; unit: number | null | undefined };
}

/** All four amounts: those typed, and what the others work out to. */
export function workOutPrices(typed: TypedPrices, { packSize, markup, now }: PriceRules): Prices {
  const cost = typed.cost ?? 0;
  const usual = usualPrices(now ?? { pack: 0, unit: 0 }, cost, markup);
  const price = typed.price ?? usual.pack;
  if (packSize <= 1) return { cost, price, unitCost: 0, unitPrice: 0 };
  const usualUnit = typed.price === undefined ? usual.unit : null;
  return {
    cost,
    price,
    unitCost: typed.unitCost ?? Money.costPerChild(cost, packSize),
    unitPrice: typed.unitPrice ?? (usualUnit || Money.divideToChild(price, packSize)),
  };
}

/** One amount was typed. While the two prices are linked, a small unit's price sets the pack's. */
export function typePrice(typed: TypedPrices, field: PriceField, amount: number, packSize: number, linked = false): TypedPrices {
  if (linked && field === 'price') return { ...typed, price: amount, unitPrice: undefined };
  if (linked && field === 'unitPrice' && amount > 0) return { ...typed, price: amount * packSize, unitPrice: undefined };
  return { ...typed, [field]: amount };
}

/** What counts as typed when the form opens with prices that are in force already. */
export function typedPricesOf(b: BatchPrices, packSize: number): TypedPrices {
  return {
    cost: b.cost_per_parent,
    price: packPrice(b) || undefined,
    unitCost: hasOwnUnitCost(b, packSize) ? baseUnitCost(b, packSize) : undefined,
    unitPrice: hasOwnUnitPrice(b, packSize) ? baseUnitPrice(b, packSize) : undefined,
  };
}

/**
 * How many of the product's other batches on sale get the price of a new batch,
 * or of `editedId` when it is the latest delivery, and how many keep one that
 * was set by hand (BatchService.receive and update).
 */
export function priceReach(
  batches: Array<{ id: number; status: string; quantity_base: number; price_manually_set_at?: string | null }>,
  editedId?: number,
): { following: number; own: number } {
  const others = batches.filter((b) => b.id !== editedId && b.status === 'active' && b.quantity_base > 0);
  const own = others.filter((b) => b.price_manually_set_at).length;
  const passedOn = editedId === undefined || batches.every((b) => b.id <= editedId);
  return { following: passedOn ? others.length - own : 0, own };
}

/** The prices as the server takes them. */
export function priceInput(prices: Prices, packSize: number) {
  return {
    cost_per_parent: prices.cost,
    selling_price_parent: prices.price,
    ...(packSize > 1 && { cost_per_child: prices.unitCost || undefined, selling_price_child: prices.unitPrice || undefined }),
  };
}
