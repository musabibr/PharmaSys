/**
 * Is the stock right? What stock counts found missing or too many is a
 * difference until it turns up again: in a later count, at the till, or
 * corrected by hand. Everything else that moves stock says why it does.
 */

/** Days back that can be asked for. */
export const STOCK_CHECK_DAYS = [30, 90, 365] as const;

/** Reasons that the program itself gives to corrections. They tell what they are, so they never change. */
export const REASONS = {
  found: 'Found at the till',
  separated: 'Products separated again',
  givenBack: (supplier: string) => `Given back to ${supplier}`,
  packSize: (from: number | string, to: number | string) => `Pack size changed from ${from} to ${to}`,
  reopened: (count: string) => `Stock count opened again (${count})`,
  forced: (returnId: number | string, units: number | string) => `Force-void of return #${returnId}: ${units} units could not be re-deducted`,
};

/** A correction of the stock of one product: more than 0 units were missing, less than 0 too many. */
export interface StockFinding {
  /** By a stock count, at the till, by hand, or in the records of an earlier version, which don't say why. */
  kind: 'count' | 'found' | 'hand' | 'unknown';
  at: string;
  units: number;
  /** For units found at the till: when an invoice for the product was entered after that. */
  invoiced_at?: string | null;
  /** For what nobody can explain: when a stock count last set the stock. */
  counted_at?: string | null;
}

interface Piece<F> {
  finding: F;
  units: number;
}

/** Takes units off the pieces of the other sign, in the given order. Returns those that are left. */
function takeOff<F>(pieces: Piece<F>[], units: number): number {
  let rest = units;
  for (const piece of pieces) {
    if (piece.units * rest >= 0) continue;
    const taken = Math.sign(rest) * Math.min(Math.abs(rest), Math.abs(piece.units));
    piece.units += taken;
    rest -= taken;
  }
  return rest;
}

/**
 * What is still missing or too many of all that was found in the stock of one
 * product, oldest first.
 *
 * Counts say what is on the shelf, so they are weighed against each other
 * first: a wrong count and the right one after it cancel out, whatever was
 * corrected in between. Then comes what was sold before its invoice was
 * entered: found at the till, it is missing in a later count, but not lost.
 * Last is what turned up while something was missing, at the till or added by
 * hand. What nobody can explain is over with a count.
 */
export function openFindings<F extends StockFinding>(findings: F[]): F[] {
  const isCounted = ({ kind }: F) => kind === 'count' || kind === 'unknown';
  const even = new Set<F>();
  findings.filter(isCounted).forEach((finding, i, counted) => {
    const opposite = counted.slice(0, i).reverse().find((other) => !even.has(other) && other.units === -finding.units);
    if (opposite) even.add(opposite).add(finding);
  });

  const pieces: Piece<F>[] = [];
  const turnedUp: Piece<F>[] = [];
  const early: Piece<F>[] = [];
  // What was open at that time: as it looked then, as one knows today which counts were wrong, and of the last count alone.
  let [then, today, last] = [0, 0, 0];
  for (const finding of findings) {
    if (isCounted(finding)) {
      then += finding.units;
      last = finding.units;
      if (even.has(finding)) continue;
      today += finding.units;
      pieces.push({ finding, units: takeOff([...pieces].reverse(), finding.units) });
      continue;
    }
    const sign = Math.sign(finding.units);
    const fitting = sign * Math.min(Math.max(-sign * then, -sign * today, -sign * last, 0), Math.abs(finding.units));
    // What is typed by hand is about the difference only if all of it can be.
    if (finding.kind === 'found' || fitting === finding.units) {
      turnedUp.push({ finding, units: fitting });
      then += fitting;
      today += fitting;
      last += fitting;
    }
    if (finding.kind === 'found' && finding.invoiced_at) early.push({ finding, units: finding.units - fitting });
    if (finding.kind === 'hand') {
      const known = early.find((e) => e.finding.units === -finding.units && e.finding.invoiced_at! <= finding.at);
      if (known) known.units = 0;
    }
  }

  const missingIn = findings.filter((f) => isCounted(f) && f.units > 0).map((finding) => ({ finding, units: finding.units }));
  early.sort((a, b) => (a.finding.invoiced_at! < b.finding.invoiced_at! ? 1 : -1));
  for (const { finding, units } of early) {
    const isLater = (p: Piece<F>) => p.finding.at >= finding.invoiced_at!;
    // No more than the counts after the invoice have found missing. A part of that may be weighed off already.
    const seen = units - takeOff(missingIn.filter(isLater), units);
    takeOff([...pieces.filter(isLater), ...pieces.filter((p) => !isLater(p)).reverse()], seen);
  }
  for (const { finding: { at }, units } of turnedUp) {
    takeOff([...pieces.filter((p) => p.finding.at <= at).reverse(), ...pieces.filter((p) => p.finding.at > at)], units);
  }

  return pieces
    .filter(({ finding: { kind, at, counted_at }, units }) => units !== 0 && !(kind === 'unknown' && counted_at && counted_at >= at))
    .map(({ finding, units }) => ({ ...finding, units }));
}
