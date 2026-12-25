/** What goes into the cart when a product is scanned or clicked. */
import type { Batch, Product } from '@/api/types';
import { takenBase, type CartItem } from '@/stores/cart.store';
import { packPrice, unitCost, unitPrice } from '../../../core/common/batch-prices';

export type Unit = CartItem['unit_type'];

/** What can be sold of these batches, in small units. */
export const stockOf = (batches: Batch[]): number => batches.reduce((sum, batch) => sum + batch.quantity_base, 0);

/**
 * The unit for one more of a product: as in the cart already, or else as it is
 * mostly sold. Where no whole box is left it is the strip.
 */
export function unitFor(product: Product, items: CartItem[], stockBase: number): Unit {
  if (product.conversion_factor <= 1) return 'parent';
  const inCart = items.filter((item) => item.product_id === product.id).pop();
  const wanted = inCart?.unit_type ?? product.usual_unit ?? 'parent';
  return stockBase - takenBase(items, product.id) < product.conversion_factor ? 'child' : wanted;
}

/** One of a product, from the batch that expires first. */
export function oneOf(product: Product, batches: Batch[], unit: Unit): CartItem {
  const [first] = batches;
  const prices = { parent: packPrice(first), child: unitPrice(first) };
  const costs = { parent: first.cost_per_parent, child: unitCost(first) };
  const severalDates = new Set(batches.map((batch) => batch.expiry_date)).size > 1;
  return {
    product_id: product.id,
    product_name: product.name,
    batch_id: first.id,
    batch_number: first.batch_number ?? null,
    quantity: 1,
    unit_type: unit,
    unit_price: prices[unit],
    cost_price: costs[unit],
    discount_percent: 0,
    conversion_factor: product.conversion_factor,
    parent_unit: product.parent_unit,
    child_unit: product.child_unit,
    stock_base: stockOf(batches),
    ...(product.conversion_factor > 1 && { prices, costs }),
    ...(severalDates && { expiry: first.expiry_date }),
  };
}

/** What the goods in the cart were bought for. */
export const costOf = (items: CartItem[]): number => items.reduce((sum, item) => sum + item.quantity * item.cost_price, 0);
