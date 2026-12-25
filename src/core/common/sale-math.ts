/**
 * Money math of a sale: line totals, split lines and refunds.
 *
 * The till, the window for returned goods and the server compute from
 * this one module, so what the cashier sees, what the customer pays and what is
 * recorded are the same number. They used to be computed separately and
 * disagreed: the till rounded the discount of a line, the server rounded the
 * discounted unit price.
 *
 * All amounts are whole SDG. Pure module: no Node or DOM APIs.
 */

/** Absorbs binary noise such as 322.99999999999994 before rounding down. */
const EPSILON = 1e-6;

export interface LineAmounts {
  /** Price × quantity. */
  gross: number;
  /** What the line discount takes off, rounded down. */
  discount: number;
  /** What the customer pays for the line. */
  net: number;
}

/** Amounts of one line: `quantity` units at `unitPrice`, less `discountPercent`. */
export function lineAmounts(unitPrice: number, quantity: number, discountPercent: number | null | undefined = 0): LineAmounts {
  const gross = Math.round((Number(unitPrice) || 0) * (Number(quantity) || 0));
  const percent = Math.min(100, Math.max(0, Number(discountPercent) || 0));
  const discount = Math.floor((gross * percent) / 100 + EPSILON);
  return { gross, discount, net: gross - discount };
}

/**
 * The part of `total` that falls between two points of a whole. Consecutive
 * shares always add up to `total` exactly, however the whole is cut.
 */
function share(total: number, from: number, to: number, whole: number): number {
  if (whole <= 0) return 0;
  return Math.round((total * to) / whole) - Math.round((total * from) / whole);
}

/** Split a whole amount in proportion to `weights`. The parts add up to exactly `total`. */
export function splitAmount(total: number, weights: readonly number[]): number[] {
  const whole = weights.reduce((sum, w) => sum + w, 0);
  let at = 0;
  return weights.map((w) => {
    const from = at;
    at += w;
    return share(total, from, at, whole);
  });
}

/** What a refund needs to know about a sold line (a transaction_items row). */
export interface SoldLine {
  id?: number;
  /** Units sold, in the product's smallest unit. */
  quantity_base: number;
  /** Paid for the line after its own discount, before the checkout discount. */
  line_total: number;
  gross_profit?: number | null;
  /** The line's part of the discount given on the whole sale. */
  checkout_discount_allocation?: number | null;
}

export interface RefundSlice<L extends SoldLine> {
  /** The sold line these units came from. */
  line: L;
  quantityBase: number;
  /** refund + discount */
  lineTotal: number;
  /** Share of the checkout discount the customer already had. */
  discount: number;
  cost: number;
  /** What goes back to the customer. */
  refund: number;
}

/**
 * Refund for returning `returnBase` units of one batch, after
 * `alreadyReturnedBase` units of it came back earlier.
 *
 * Units go back against the lines that sold them, oldest line first, and each
 * is worth its share of what was actually paid for that line. However the
 * returns are cut up, together they refund exactly what was collected: never
 * more, and nothing lost to rounding.
 *
 * If fewer units are left than asked for, the slices cover only those; the
 * caller compares the quantities.
 */
export function allocateRefund<L extends SoldLine>(
  lines: readonly L[],
  alreadyReturnedBase: number,
  returnBase: number,
): Array<RefundSlice<L>> {
  const slices: Array<RefundSlice<L>> = [];
  let toSkip = Math.max(0, alreadyReturnedBase);
  let toTake = Math.max(0, returnBase);

  for (const line of [...lines].sort((a, b) => (a.id ?? 0) - (b.id ?? 0))) {
    if (toTake <= 0) break;
    const sold = line.quantity_base;
    const from = Math.min(toSkip, sold);
    toSkip -= from;
    const quantityBase = Math.min(toTake, sold - from);
    if (quantityBase <= 0) continue;
    toTake -= quantityBase;

    const to = from + quantityBase;
    const lineDiscount = line.checkout_discount_allocation ?? 0;
    // The money paid and the discount are divided, and the line total is their
    // sum. Dividing the line total instead could make a single unit's refund −1.
    const refund = share(line.line_total - lineDiscount, from, to, sold);
    const discount = share(lineDiscount, from, to, sold);
    const cost = share(line.line_total - (line.gross_profit ?? 0), from, to, sold);
    slices.push({ line, quantityBase, lineTotal: refund + discount, discount, cost, refund });
  }
  return slices;
}

/** Total refund of a set of slices. */
export function refundTotal(slices: ReadonlyArray<{ refund: number }>): number {
  return slices.reduce((sum, s) => sum + s.refund, 0);
}

/** A sale as far as it says how it was paid, with what was given back earlier. */
export interface PaidSale {
  payment_method: string | null;
  total_amount: number;
  cash_tendered: number | null;
  returns?: ReadonlyArray<{ total_amount: number; cash_tendered: number | null }>;
}

/** How much of a refund leaves the drawer: the customer gets it back the way he paid. */
export function cashOfRefund(sale: PaidSale, refund: number): number {
  if (sale.payment_method === 'bank_transfer') return 0;
  if (sale.payment_method !== 'mixed') return refund;
  const earlier = sale.returns ?? [];
  return cashPartOfRefund(
    { total: sale.total_amount, cash: sale.cash_tendered ?? 0 },
    {
      total: earlier.reduce((s, r) => s + r.total_amount, 0),
      cash: earlier.reduce((s, r) => s + (r.cash_tendered ?? 0), 0),
    },
    refund,
  );
}

/**
 * How much of a refund leaves the drawer when the sale was paid partly in cash:
 * cash and bank go back in the proportion they were paid. Measured over all
 * refunds of the sale so far, so once everything is returned, each gave back
 * exactly its part.
 */
export function cashPartOfRefund(
  sale: { total: number; cash: number },
  earlier: { total: number; cash: number },
  refund: number,
): number {
  if (sale.total <= 0) return refund;
  const due = Math.round((sale.cash * (earlier.total + refund)) / sale.total) - earlier.cash;
  return Math.min(refund, Math.max(0, due));
}
