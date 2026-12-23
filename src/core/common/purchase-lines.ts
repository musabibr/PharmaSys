/**
 * What invoice lines come to. Costs may have up to three decimals, totals are
 * whole pounds: every line is rounded, then added up, on the screens and on
 * the server alike.
 *
 * Pure: shared by the renderer, the services and the tests.
 */
import { Money } from './money';

export function lineTotal(quantity: number, cost: number): number {
  return Money.round((Number(quantity) || 0) * (Number(cost) || 0));
}

/** What a parked line adds to its invoice; `rawData` is the line as the screen kept it. */
export function parkedLineTotal(rawData: string): number {
  try {
    const line = JSON.parse(rawData) as { quantity?: number; costPerParent?: number };
    return Math.max(0, lineTotal(line.quantity ?? 0, line.costPerParent ?? 0));
  } catch {
    return 0;
  }
}
