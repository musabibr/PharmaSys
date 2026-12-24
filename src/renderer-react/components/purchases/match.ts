/**
 * The Match step: which product each invoice line is, and what is decided
 * about its units, quantity and prices. The rules themselves are in
 * core/common/purchase-match; here they meet the lines on the screen.
 */
import type { CreatePurchaseItemInput, Product, PurchaseMatchContext } from '@/api/types';
import {
  evaluatePick, guessCountsIn, invoiceHasUnits, lineBasis, nameKey, normalizeUnits, pickForExisting, pickForNew, productFinder,
  suggestRescale, suggestSellChoice,
  type InvoiceLine, type MatchPick, type PickResult, type PriceRules, type ProductNow, type Units,
} from '../../../core/common/purchase-match';
import { otherNames } from '../../../core/common/product-names';
import { asDecided, matchLine, type ImportItem, type MatchedItem } from './lines';

/** Matched products as they are today (units, stock, price, last cost), by id. */
export type KnownProducts = Record<number, PurchaseMatchContext>;

export interface MatchRules extends PriceRules {
  /** The markup imported prices were worked out with. A price that differs was typed, and stays. */
  importMarkupPct: number;
}

// ─── Which product a line is ───────────────────────────────────────────────

/**
 * The reviewed lines, each with the product it is. A match made before stays,
 * with what was decided, while the line keeps its name and the product exists.
 */
export function matchLines(lines: ImportItem[], before: MatchedItem[], products: Product[]): MatchedItem[] {
  const previous = new Map(before.map(m => [m._key, m]));
  const byId = new Map(products.map(p => [p.id, p]));
  const finder = productFinder(products);
  return lines.map(line => {
    const was = previous.get(line._key);
    const product = was?.matchedProductId ? byId.get(was.matchedProductId) : undefined;
    if (!was || was.name !== line.name || (was.matchType === 'existing' && !product)) return matchLine(line, finder.closest(line));
    const again = matchLine(line, product);
    // A category chosen here for a new product stays, unless the review gave the line another one since.
    const chosen = !product && line.categoryName === (was.invoiceCategory ?? line.categoryName);
    return { ...again, categoryName: chosen ? was.categoryName : again.categoryName, pick: was.pick };
  });
}

/** After a product was added: lines counted as new that it now matches. */
export function matchNewLines(lines: MatchedItem[], products: Product[]): MatchedItem[] {
  const finder = productFinder(products);
  return lines.map(line => {
    const found = line.matchType === 'new' ? finder.closest(line) : undefined;
    return found ? matchLine(line, found) : line;
  });
}

/** Products whose name, generic name or barcode contains the text; the first ones without a text. */
export function searchProducts(products: Product[], text: string, limit: number): Product[] {
  const wanted = nameKey(text);
  const found: Product[] = [];
  for (const p of products) {
    if (found.length === limit) break;
    if ([p.name, p.generic_name, p.barcode, ...otherNames(p)].some(value => nameKey(value).includes(wanted))) found.push(p);
  }
  return found;
}

// ─── What is decided about a line ──────────────────────────────────────────

export function nowFromContext(c: PurchaseMatchContext): ProductNow {
  return {
    units: { parentUnit: c.parent_unit, childUnit: c.child_unit ?? '', convFactor: c.conversion_factor || 1 },
    stockBase: c.stock_base,
    price: c.price,
    priceChild: c.price_child,
    lastCostParent: c.last_cost_parent,
  };
}

/** What the product list knows, when the Match step's own lookup is unavailable (no last cost). */
export function contextFromProduct(p: Product): PurchaseMatchContext {
  return {
    product_id: p.id,
    parent_unit: p.parent_unit,
    child_unit: p.child_unit ?? '',
    conversion_factor: p.conversion_factor || 1,
    stock_base: p.total_stock_base ?? 0,
    price: p.selling_price && p.selling_price > 0 ? p.selling_price : null,
    price_child: p.selling_price_child && p.selling_price_child > 0 ? p.selling_price_child : null,
    price_source: p.selling_price && p.selling_price > 0 ? 'current' : null,
    last_cost_parent: null,
    last_cost_date: null,
    last_cost_supplier: null,
  };
}

export function matchedProduct(line: MatchedItem, known: KnownProducts): PurchaseMatchContext | undefined {
  return line.matchType === 'existing' && line.matchedProductId ? known[line.matchedProductId] : undefined;
}

/** Matched products that are still to be looked up. */
export function unknownProducts(lines: MatchedItem[], known: KnownProducts): number[] {
  const ids = lines.flatMap(l => (l.matchType === 'existing' && l.matchedProductId && !known[l.matchedProductId] ? [l.matchedProductId] : []));
  return [...new Set(ids)];
}

export function unitsOf(line: ImportItem): Units {
  return { parentUnit: line.parentUnit, childUnit: line.childUnit, convFactor: line.convFactor };
}

export interface Decision {
  pick: MatchPick;
  /** The matched product today; null for a new one. */
  now: ProductNow | null;
  result: PickResult;
}

/**
 * What was decided for a line, and what that comes to. A line without a
 * decision, or with one made for another product or before its invoice values
 * changed, gets the starting one. Null while the matched product isn't looked
 * up yet.
 */
export function decide(line: MatchedItem, product: PurchaseMatchContext | undefined, rules: MatchRules): Decision | null {
  const existing = line.matchType === 'existing';
  if (existing && !product) return null;
  const written: InvoiceLine = { ...unitsOf(line), quantity: line.quantity, cost: line.costPerParent };
  const productId = existing ? line.matchedProductId! : null;
  const now = existing ? nowFromContext(product!) : null;
  const fits = line.pick && line.pick.productId === productId && line.pick.basis === lineBasis(written);
  const pick = fits ? line.pick!
    : now ? pickForExisting(productId!, written, now, rules)
      : pickForNew(written, { sellPrice: line.sellPrice, sellPriceChild: line.sellPriceChild, importMarkupPct: rules.importMarkupPct });
  return { pick, now, result: evaluatePick(written, pick, now, rules) };
}

/** The lines with their starting decisions filled in; the same list when there are none to fill in. */
export function withDecisions(lines: MatchedItem[], known: KnownProducts, rules: MatchRules): MatchedItem[] {
  let changed = false;
  const next = lines.map(line => {
    const d = decide(line, matchedProduct(line, known), rules);
    if (!d || d.pick === line.pick) return line;
    changed = true;
    return { ...line, pick: d.pick };
  });
  return changed ? next : lines;
}

/** New units for a line: what stock keeps and how the invoice is read follow, unless set by hand. */
export function pickWithUnits(pick: MatchPick, patch: Partial<Units>, line: MatchedItem, product: PurchaseMatchContext | undefined): MatchPick {
  const next = { ...pick, ...patch };
  const units: Units = { parentUnit: next.parentUnit, childUnit: next.childUnit, convFactor: next.convFactor };
  if (product && !pick.rescaleByUser) next.rescale = suggestRescale(nowFromContext(product).units, units);
  if (pick.countsInReason !== 'user') {
    const guess = guessCountsIn(
      { unit: line.parentUnit, cost: line.costPerParent, childUnit: line.childUnit, convFactor: line.convFactor },
      units, product?.last_cost_parent ?? null,
    );
    next.countsIn = guess.countsIn;
    next.countsInReason = guess.reason;
  }
  return next;
}

// ─── All lines at once ─────────────────────────────────────────────────────

/** Matched products in their own units, or in the invoice's. `skipped`: lines whose invoice gives no units. */
export function applyUnits(which: 'product' | 'invoice', lines: MatchedItem[], known: KnownProducts, rules: MatchRules): { lines: MatchedItem[]; skipped: number } {
  let skipped = 0;
  const next = lines.map(line => {
    const product = matchedProduct(line, known);
    const d = decide(line, product, rules);
    if (!product || !d) return line;
    if (which === 'invoice' && !invoiceHasUnits(line)) {
      skipped++;
      return line;
    }
    const units = normalizeUnits(which === 'product' ? nowFromContext(product).units : unitsOf(line));
    return { ...line, pick: pickWithUnits(d.pick, units, line, product) };
  });
  return { lines: next, skipped };
}

/** Selling prices from the cost, as charged today, or whichever fits ('smart'). New products only have the first. */
export function applyPrices(which: 'smart' | 'product' | 'invoice', lines: MatchedItem[], known: KnownProducts, rules: MatchRules): MatchedItem[] {
  return lines.map(line => {
    const d = decide(line, matchedProduct(line, known), rules);
    if (!d || (which !== 'invoice' && line.matchType !== 'existing')) return line;
    const { today, costPerParent } = d.result;
    let priceSource: MatchPick['priceSource'];
    if (which === 'invoice') priceSource = 'invoice';
    else if (which === 'product') priceSource = today?.base ? 'product' : d.pick.priceSource;
    else priceSource = suggestSellChoice({ currentPrice: today?.base ?? null, cost: costPerParent, defaultMarkupPct: rules.markupPct }).choice;
    const childSource = priceSource === 'product' && today?.child ? 'product' : 'auto';
    return { ...line, pick: { ...d.pick, priceSource, lineMarkup: null, childSource } };
  });
}

export interface MatchSummary {
  existing: number;
  created: number;
  unitsChange: number;
  raised: number;
  kept: number;
  lowered: number;
  underCost: number;
  /** Lines whose quantity is converted into the product's packs. */
  converted: number;
}

/** What the invoice changes. Parked lines change nothing yet. */
export function summarize(lines: MatchedItem[], known: KnownProducts, rules: MatchRules, parked: ReadonlySet<string>): MatchSummary {
  const s: MatchSummary = { existing: 0, created: 0, unitsChange: 0, raised: 0, kept: 0, lowered: 0, underCost: 0, converted: 0 };
  for (const line of lines) {
    if (line.matchType === 'existing') s.existing++;
    else s.created++;
    const d = parked.has(line._key) ? null : decide(line, matchedProduct(line, known), rules);
    if (!d) continue;
    const r = d.result;
    if (r.unitsChange) s.unitsChange++;
    if (r.belowCost) s.underCost++;
    if (r.reading.num !== r.reading.den) s.converted++;
    if (r.today?.base) {
      if (r.sellPrice > r.today.base) s.raised++;
      else if (r.sellPrice < r.today.base) s.lowered++;
      else s.kept++;
    }
  }
  return s;
}

/** A line as it is saved: in the units decided for it, and with the units its product takes on. */
export function decidedLine(line: MatchedItem, known: KnownProducts, rules: MatchRules): { line: MatchedItem; product_units?: CreatePurchaseItemInput['product_units'] } {
  const d = decide(line, matchedProduct(line, known), rules);
  if (!d) return { line };
  const { units, unitsChange } = d.result;
  return {
    line: asDecided(line, d.result),
    product_units: unitsChange
      ? { parent_unit: units.parentUnit, child_unit: units.childUnit || null, conversion_factor: units.convFactor, rescale_stock: d.pick.rescale }
      : undefined,
  };
}
