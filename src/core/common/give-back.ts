/** Who the goods of a batch came from, when they are given back before they expire. */

export interface Delivery {
  /** Small units that this line of an invoice brought. */
  units: number;
}

/**
 * Divides what is left of a batch over the deliveries it came with, given the
 * latest first: what came last is what is still there. The rest came another
 * way, for example with a stock count or on an invoice that was deleted.
 */
export function leftOf<D extends Delivery>(quantity: number, deliveries: D[]): { parts: Array<{ delivery: D; units: number }>; rest: number } {
  let rest = quantity;
  const parts: Array<{ delivery: D; units: number }> = [];
  for (const delivery of deliveries) {
    const units = Math.min(rest, Math.max(0, delivery.units));
    if (units > 0) parts.push({ delivery, units });
    rest -= units;
  }
  return { parts, rest };
}

/** So many months from a day: 24/12 + 1 is 24/1, and 31/1 + 1 the last day of February. */
export function addMonths(iso: string, months: number): string {
  const [year, month, day] = iso.split('-').map(Number);
  const index = year * 12 + month - 1 + months;
  const last = new Date(Date.UTC(Math.floor(index / 12), (index % 12) + 1, 0)).getUTCDate();
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}-${String(Math.min(day, last)).padStart(2, '0')}`;
}
