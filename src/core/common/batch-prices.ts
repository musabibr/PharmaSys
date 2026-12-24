/**
 * What a batch costs and what the till charges for it.
 *
 * Every small-unit price has two columns: what the pack's price works out to,
 * and an override that counts when it isn't 0. The pack's price has an override
 * as well, which only batches re-priced as a whole leave at 0.
 */
import { Money } from './money';

type Amount = number | null | undefined;

export interface BatchPrices {
  cost_per_parent: number;
  cost_per_child?: Amount;
  cost_per_child_override?: Amount;
  selling_price_parent?: Amount;
  selling_price_parent_override?: Amount;
  selling_price_child?: Amount;
  selling_price_child_override?: Amount;
}

/** What the till charges for a pack. */
export function packPrice(b: Omit<BatchPrices, 'cost_per_parent'>): number {
  return b.selling_price_parent_override || b.selling_price_parent || 0;
}

/** What the till charges for a small unit. */
export function unitPrice(b: Omit<BatchPrices, 'cost_per_parent'>): number {
  return b.selling_price_child_override || b.selling_price_child || 0;
}

/** What a small unit cost. */
export function unitCost(b: Pick<BatchPrices, 'cost_per_child' | 'cost_per_child_override'>): number {
  return b.cost_per_child_override || b.cost_per_child || 0;
}

/** What a base unit cost: a small unit, or the pack when it isn't sold in parts. */
export function baseUnitCost(b: Pick<BatchPrices, 'cost_per_parent' | 'cost_per_child' | 'cost_per_child_override'>, packSize: number): number {
  return packSize > 1 ? unitCost(b) || Money.costPerChild(b.cost_per_parent, packSize) : b.cost_per_parent;
}

/** What the till charges for a base unit. */
export function baseUnitPrice(b: Omit<BatchPrices, 'cost_per_parent'>, packSize: number): number {
  return packSize > 1 ? unitPrice(b) || Money.divideToChild(packPrice(b), packSize) : packPrice(b);
}

/** What the stock left of a batch cost. */
export function stockCost(b: Parameters<typeof baseUnitCost>[0] & { quantity_base: number }, packSize: number): number {
  return b.quantity_base * baseUnitCost(b, packSize);
}

/** Whether a small unit has a cost of its own instead of its share of the pack's, which older versions rounded down. */
export function hasOwnUnitCost(b: Pick<BatchPrices, 'cost_per_parent' | 'cost_per_child' | 'cost_per_child_override'>, packSize: number): boolean {
  return Math.abs(baseUnitCost(b, packSize) - Money.costPerChild(b.cost_per_parent, packSize)) >= 1;
}

/** Whether a small unit has a price of its own instead of its share of the pack's. */
export function hasOwnUnitPrice(b: Omit<BatchPrices, 'cost_per_parent'>, packSize: number): boolean {
  return baseUnitPrice(b, packSize) !== Money.divideToChild(packPrice(b), packSize);
}

/** The price that earns `percent` % over the cost, in whole SDG. */
export function priceFromMarkup(cost: number, percent: number): number {
  return Math.round(((Number(cost) || 0) * (100 + (Number(percent) || 0))) / 100);
}

export type PriceColumns = Record<keyof BatchPrices, number>;

/** The columns to store. A small unit's cost or price that isn't given follows from the pack's. */
export function priceColumns(
  { cost, costPerUnit, price, pricePerUnit }: { cost: number; costPerUnit?: Amount; price: number; pricePerUnit?: Amount },
  packSize: number,
): PriceColumns {
  const cost_per_parent = Money.roundCost(cost);
  const cost_per_child = Money.costPerChild(cost_per_parent, packSize);
  const selling_price_parent = Money.round(price);
  const selling_price_child = Money.divideToChild(selling_price_parent, packSize);
  return {
    cost_per_parent,
    cost_per_child,
    cost_per_child_override: Money.roundCost(costPerUnit || 0) || cost_per_child,
    selling_price_parent,
    selling_price_parent_override: selling_price_parent,
    selling_price_child,
    selling_price_child_override: Money.round(pricePerUnit || 0) || selling_price_child,
  };
}

/**
 * What editing a batch does to its prices. Forms send back every price they
 * show, so only one that differs from the price in force is a change. Columns
 * that stay as they are come back undefined; `newPrice` tells whether the till
 * will charge something else.
 */
export function editedPrices(
  batch: BatchPrices,
  sent: Partial<BatchPrices>,
  packSize: number,
): { columns: Record<keyof PriceColumns, number | undefined>; newPrice: boolean } {
  const cost = sent.cost_per_parent ?? batch.cost_per_parent;
  const price = sent.selling_price_parent_override ?? sent.selling_price_parent ?? packPrice(batch);
  const edited = priceColumns({
    cost,
    costPerUnit: sent.cost_per_child_override ?? sent.cost_per_child ?? (cost === batch.cost_per_parent ? unitCost(batch) : null),
    price,
    pricePerUnit: sent.selling_price_child_override ?? sent.selling_price_child ?? (price === packPrice(batch) ? unitPrice(batch) : null),
  }, packSize);

  const newPack = packPrice(edited) !== packPrice(batch);
  const hasUnit = packSize > 1;
  const columns: Record<keyof PriceColumns, number | undefined> = {
    cost_per_parent: undefined, cost_per_child: undefined, cost_per_child_override: undefined,
    selling_price_parent: undefined, selling_price_parent_override: undefined,
    selling_price_child: undefined, selling_price_child_override: undefined,
  };
  if (edited.cost_per_parent !== batch.cost_per_parent || (hasUnit && unitCost(edited) !== unitCost(batch))) {
    columns.cost_per_parent = edited.cost_per_parent;
    columns.cost_per_child = edited.cost_per_child;
    columns.cost_per_child_override = edited.cost_per_child_override;
  }
  if (newPack || (hasUnit && unitPrice(edited) !== unitPrice(batch))) {
    columns.selling_price_parent = edited.selling_price_parent;
    columns.selling_price_parent_override = edited.selling_price_parent_override;
    columns.selling_price_child = edited.selling_price_child;
    columns.selling_price_child_override = edited.selling_price_child_override;
  }
  // A small-unit price that was missing and is now worked out isn't a new price.
  const unitBefore = unitPrice(batch) || Money.divideToChild(packPrice(batch), packSize);
  return { columns, newPrice: newPack || (hasUnit && unitPrice(edited) !== unitBefore) };
}
