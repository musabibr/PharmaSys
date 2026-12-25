/**
 * Money helper — all amounts are INTEGER whole SDG: the pound has no smaller unit.
 * Only unit costs may have decimals, see COST_DECIMALS.
 * Line totals: `lineTotal`; prices from a cost: `priceFromMarkup`.
 */
export const Money = {
  /** Format for display with currency symbol */
  format(amount: number, currency = 'SDG'): string {
    const value = Math.round(Number(amount) || 0);
    return `${value.toLocaleString('en-US')} ${currency}`;
  },

  /** Integer subtraction (rounds inputs to nearest whole SDG — consistent with round()) */
  subtract(a: number, b: number): number {
    return (Math.round(Number(a)) || 0) - (Math.round(Number(b)) || 0);
  },

  /** Round to nearest whole SDG (ensures integer type) */
  round(value: number): number {
    return Math.round(Number(value) || 0);
  },

  /**
   * Divide parent price by child count using FLOOR division.
   *
   * CRITICAL: Must use floor (not ceil or round) to prevent "Ghost Inventory" —
   * where child unit prices sum to MORE than the parent price.
   *
   * Example: 1 box at 751 SDG containing 10 strips:
   *   ceil(751/10) = 76 per strip -> 76 x 10 = 760 > 751 (ghost inventory!)
   *   floor(751/10) = 75 per strip -> 75 x 10 = 750 <= 751 (correct)
   *
   * The remainder is absorbed at the parent level.
   */
  divideToChild(parentPrice: number, childCount: number): number {
    const parent = Math.trunc(Number(parentPrice)) || 0;
    const count = Math.trunc(Number(childCount)) || 1;
    if (count <= 0) return parent;
    return Math.floor(parent / count);
  },

  /**
   * COST prices are the ONLY monetary values allowed to be fractional
   * (up to 3 decimal places). Selling prices, totals, and cash remain whole SDG.
   * Real-world purchases often have fractional per-unit costs (e.g. a box cost
   * split across many units), and forcing them to integers loses money.
   */
  COST_DECIMALS: 3,

  /** Round a COST value to 3 decimal places (e.g. roundCost(12.3456) → 12.346). */
  roundCost(value: number | string): number {
    const n = Number(value) || 0;
    return Math.round(n * 1000) / 1000;
  },

  /**
   * Per-child COST from a (possibly fractional) parent cost.
   * Floored to 3 dp so child costs never sum above the parent — the cost
   * counterpart of divideToChild (which is integer-only for selling prices).
   */
  costPerChild(parentCost: number, childCount: number): number {
    // Counted in thousandths: 0.072 / 3 * 1000 is 23.999… with decimals, and would lose one.
    const thousandths = Math.round((Number(parentCost) || 0) * 1000);
    const count = Math.max(1, Math.trunc(Number(childCount)) || 1);
    return Math.floor(thousandths / count) / 1000;
  },
} as const;
