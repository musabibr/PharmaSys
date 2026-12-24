/** Two products that become one need the same units. Pure: shared by the server, the screens and the tests. */
import { normalizeUnits, stockAfter, suggestRescale, unitsDiffer, type Units } from './purchase-match';

interface InUnits { parent_unit: string; child_unit: string | null; conversion_factor: number }

export const unitsOf = (p: InUnits): Units => ({ parentUnit: p.parent_unit, childUnit: p.child_unit ?? '', convFactor: p.conversion_factor || 1 });

export const haveSameUnits = (a: InUnits, b: InUnits): boolean =>
  unitsOf(a).convFactor === unitsOf(b).convFactor && !unitsDiffer(unitsOf(a), unitsOf(b));

/** What stock keeps when the product changes over. A pack size without a name for the small unit says nothing about it. */
export const rescaleFor = (from: Units, to: Units): 'keep_units' | 'keep_packs' =>
  (normalizeUnits(from).convFactor === normalizeUnits(to).convFactor ? 'keep_packs' : suggestRescale(from, to));

/** The stock of both in the units of `right`, which is one of them. */
export function mergedStock<P extends InUnits & { on_hand: number }>(products: readonly P[], right: P): number {
  return products.reduce((sum, p) => sum + stockAfter(p.on_hand, unitsOf(p), unitsOf(right), rescaleFor(unitsOf(p), unitsOf(right))), 0);
}
