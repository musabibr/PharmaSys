/**
 * Invoice lines on the screens: read from a file, typed by hand, parked for
 * later, and sent. One shape and one set of rules for all of them.
 */
import type { CreatePurchaseItemInput, Product, PythonPdfParsedRow } from '@/api/types';
import { nextBatchNumber } from '@/lib/batch-number';
import { normalizeExpiry } from '@/lib/utils';
import { lineTotal } from '../../../core/common/purchase-lines';
import { priceFromMarkup } from '../../../core/common/batch-prices';
import { keptUnits, type MatchPick, type PickResult } from '../../../core/common/purchase-match';

export interface ImportItem {
  _key: string;
  name: string;
  genericName: string;
  expiryDate: string;
  parentUnit: string;
  childUnit: string;
  convFactor: number;
  quantity: number;
  costPerParent: number;
  sellPrice: number;
  sellPriceChild: number;
  batchNumber: string;
  barcode: string;
  categoryName: string;
  usageInstructions: string;
}

/** A line and the product it is (Match step). */
export interface MatchedItem extends ImportItem {
  matchType: 'new' | 'existing';
  matchedProductId: number | null;
  matchedProductName: string;
  /** Units, reading of the invoice and prices decided in the Match step. */
  pick?: MatchPick;
  /** The category the invoice gave; an existing product without one takes it. */
  invoiceCategory?: string;
}

/** A line of a saved invoice that is not in stock yet. */
export interface ParkedLine extends MatchedItem {
  notes: string;
}

const BLANK: Omit<ImportItem, '_key'> = {
  name: '', genericName: '', expiryDate: '', parentUnit: 'Unit', childUnit: '', convFactor: 1, quantity: 0,
  costPerParent: 0, sellPrice: 0, sellPriceChild: 0, batchNumber: '', barcode: '', categoryName: '', usageInstructions: '',
};

export function newLine(values: Partial<ImportItem> = {}): ImportItem {
  const line = { ...BLANK, _key: crypto.randomUUID(), ...values };
  return { ...line, ...keptUnits(line.parentUnit, line.childUnit) };
}

/** The lines read from a PDF invoice, with prices at the usual markup. */
export function linesFromPdf(rows: PythonPdfParsedRow[], usualMarkup: number): ImportItem[] {
  return rows.map(row => {
    const line = newLine({
      name: row.name || '',
      genericName: row.generic_name || '',
      expiryDate: readExpiry(row.expiry_date || ''),
      parentUnit: row.parent_unit || 'Unit',
      childUnit: row.child_unit || '',
      convFactor: row.conversion_factor || 1,
      quantity: row.quantity || 0,
      costPerParent: row.cost_per_parent || 0,
      batchNumber: nextBatchNumber(),
      barcode: row.code || '',
      categoryName: row.category || '',
    });
    return changeLine(line, 'sellPrice', priceFromMarkup(line.costPerParent, usualMarkup));
  });
}

/** What a product brings to a line of its own: details, units and today's prices. */
export function productDetails(p: Partial<Product>): Partial<ImportItem> {
  return {
    name: p.name ?? '', genericName: p.generic_name ?? '', barcode: p.barcode ?? '',
    categoryName: p.category_name ?? '', usageInstructions: p.usage_instructions ?? '',
    parentUnit: p.parent_unit ?? 'Box', childUnit: p.child_unit ?? '', convFactor: p.conversion_factor ?? 1,
    sellPrice: p.selling_price ?? 0, sellPriceChild: p.selling_price_child ?? 0,
  };
}

/** The line as a batch of `product`, or as a new product. Decisions made for another product don't apply to it. */
export function matchLine(line: ImportItem, product: Pick<Product, 'id' | 'name' | 'category_name'> | undefined): MatchedItem {
  const invoiceCategory = (line as Partial<MatchedItem>).invoiceCategory ?? line.categoryName;
  return {
    ...line,
    matchType: product ? 'existing' : 'new',
    matchedProductId: product?.id ?? null,
    matchedProductName: product?.name ?? '',
    categoryName: product?.category_name || invoiceCategory,
    invoiceCategory,
    pick: undefined,
  };
}

/** A line typed by hand after its form was saved; its category is the one chosen there. */
export function typedLine(line: ImportItem, product: Pick<Product, 'id' | 'name'> | undefined): MatchedItem {
  return { ...matchLine({ ...line, invoiceCategory: line.categoryName } as ImportItem, product), categoryName: line.categoryName };
}

/** Hand-typed lines of a held invoice. Earlier versions kept fewer fields, under other names. */
export function readTypedLines(stored: Array<Partial<MatchedItem> & { productId?: number | null; productName?: string }>): MatchedItem[] {
  return stored.map(({ productId, productName, ...line }) => (line.matchType
    ? line as MatchedItem
    : typedLine(newLine({ ...line, name: productName ?? '' }), productId ? { id: productId, name: productName ?? '' } : undefined)));
}

/** An expiry as stored, or the text itself when it can't be read, so the line is flagged. */
export function readExpiry(text: string): string {
  return normalizeExpiry(text) || text.trim();
}

/** Whether a line has everything it needs. An expiry may be missing (price lists have none), but not be unreadable. */
export function isComplete(line: ImportItem): boolean {
  return line.name.trim() !== '' && line.quantity > 0 && line.costPerParent > 0 && !badExpiry(line);
}

export function badExpiry(line: ImportItem): boolean {
  return line.expiryDate !== '' && !normalizeExpiry(line.expiryDate);
}

export function linesTotal(lines: ImportItem[]): number {
  return lines.reduce((sum, line) => sum + lineTotal(line.quantity, line.costPerParent), 0);
}

// ─── Changing a line by hand ───────────────────────────────────────────────

/** A line with one field changed, and what follows from it: the small unit's price from the pack's. */
export function changeLine<T extends ImportItem, K extends keyof T>(line: T, field: K, value: T[K]): T {
  const next = { ...line, [field]: value };
  if (field === 'childUnit' || field === 'convFactor' || field === 'sellPrice') {
    if (!next.childUnit) {
      next.sellPriceChild = 0;
      next.convFactor = 1;
    } else if (next.convFactor >= 1 && next.sellPrice > 0) {
      next.sellPriceChild = Math.floor(next.sellPrice / next.convFactor);
    }
  }
  return next;
}

/**
 * A cost typed in a table. The price follows it while it is empty or still the
 * one worked out from the cost; a price of its own stays. Typing "1200" passes
 * through costs of 1, 12 and 120, so filling an empty price once isn't enough.
 */
export function changeCost<T extends ImportItem>(line: T, cost: number, usualMarkup: number): T {
  const follows = !line.sellPrice || line.sellPrice === priceFromMarkup(line.costPerParent, usualMarkup);
  const next = changeLine(line, 'costPerParent', cost);
  return follows ? changeLine(next, 'sellPrice', priceFromMarkup(cost, usualMarkup)) : next;
}

/** What is charged when the price of a pack or a small unit is left empty; the server works it out the same way. */
export function suggestedPrices(line: ImportItem, usualMarkup: number): { pack: number; small: number } {
  const pack = priceFromMarkup(line.costPerParent, usualMarkup);
  return { pack, small: line.childUnit ? Math.floor((line.sellPrice || pack) / (line.convFactor || 1)) : 0 };
}

/** A line and its markup in whole percent, as the line dialog edits them. */
export interface LineAndMarkup<T extends ImportItem> {
  line: T;
  markup: number;
}

export function withMarkup<T extends ImportItem>(line: T, usual: number): LineAndMarkup<T> {
  return line.costPerParent > 0 && line.sellPrice > 0
    ? { line, markup: Math.round(((line.sellPrice - line.costPerParent) / line.costPerParent) * 100) }
    : { line, markup: usual };
}

/** The same with one field changed: a new cost keeps the markup, a new price changes it. */
export function changeWithMarkup<T extends ImportItem, K extends keyof T>(
  { line, markup }: LineAndMarkup<T>, field: K, value: T[K], smallPriceSetsPack = false,
): LineAndMarkup<T> {
  let next = changeLine(line, field, value);
  if (field === 'costPerParent') return applyMarkup({ line: next, markup }, markup);
  if (field === 'sellPriceChild' && smallPriceSetsPack && next.childUnit && next.convFactor > 1 && next.sellPriceChild > 0) {
    next = { ...next, sellPrice: next.sellPriceChild * next.convFactor };
    return withMarkup(next, markup);
  }
  return field === 'sellPrice' ? withMarkup(next, markup) : { line: next, markup };
}

export function applyMarkup<T extends ImportItem>({ line }: LineAndMarkup<T>, markup: number): LineAndMarkup<T> {
  if (line.costPerParent <= 0) return { line, markup };
  return { line: changeLine(line, 'sellPrice', priceFromMarkup(line.costPerParent, markup)), markup };
}

/** Categories to choose from: the saved ones, and those that lines bring along and that are saved with them. */
export function categoryOptions(saved: { name: string }[], lines: { categoryName: string }[]): { value: string; label: string }[] {
  const names = new Set([...saved.map(c => c.name), ...lines.map(l => l.categoryName)]);
  names.delete('');
  return [...names].map(name => ({ value: name, label: name }));
}

/** A line as decided in the Match step: the units it is received in, and quantity, cost and prices in them. */
export function asDecided<T extends ImportItem>(item: T, result: PickResult): T {
  return {
    ...item,
    ...result.units,
    quantity: result.quantity,
    costPerParent: result.costPerParent,
    sellPrice: result.sellPrice || result.fromCost,
    sellPriceChild: result.sellPriceChild,
  };
}

/** A line as the server takes it. It says its own units; the server restates it when the product's differ. */
export function toPurchaseItem(line: MatchedItem): CreatePurchaseItemInput {
  const units = {
    parent_unit: line.parentUnit || 'Unit',
    child_unit: line.childUnit || undefined,
    conversion_factor: line.convFactor || 1,
  };
  const received = {
    quantity: line.quantity,
    cost_per_parent: line.costPerParent,
    selling_price_parent: line.sellPrice,
    selling_price_child: line.childUnit ? line.sellPriceChild || undefined : undefined,
    expiry_date: readExpiry(line.expiryDate),
    batch_number: line.batchNumber || undefined,
  };
  if (line.matchType === 'existing' && line.matchedProductId) {
    return {
      product_id: line.matchedProductId,
      barcode: line.barcode || undefined,
      generic_name: line.genericName || undefined,
      category_name: line.invoiceCategory || undefined,
      line_units: units,
      ...received,
    };
  }
  return {
    new_product: {
      name: line.name,
      generic_name: line.genericName || undefined,
      usage_instructions: line.usageInstructions || undefined,
      category_name: line.categoryName || undefined,
      barcode: line.barcode || undefined,
      ...units,
    },
    ...received,
  };
}

// ─── Parked lines ──────────────────────────────────────────────────────────

/** A parked line as it was stored. Older versions stored fewer fields. */
export function readParkedLine(rawData: string, notes: string | null): ParkedLine {
  let p: Partial<Record<keyof MatchedItem, unknown>> = {};
  try { p = JSON.parse(rawData) ?? {}; } catch { /* shown empty, to be filled in */ }
  const text = (value: unknown, otherwise = '') => String(value ?? otherwise);
  const productId = p.matchType === 'existing' ? Number(p.matchedProductId) || null : null;
  return {
    _key: text(p._key),
    name: text(p.name),
    genericName: text(p.genericName),
    expiryDate: text(p.expiryDate),
    ...keptUnits(text(p.parentUnit, 'Unit'), text(p.childUnit)),
    convFactor: Math.max(1, Number(p.convFactor ?? 1)),
    quantity: Number(p.quantity ?? 1),
    costPerParent: Number(p.costPerParent ?? 0),
    sellPrice: Number(p.sellPrice ?? 0),
    sellPriceChild: Number(p.sellPriceChild ?? 0),
    batchNumber: text(p.batchNumber),
    barcode: text(p.barcode),
    categoryName: text(p.categoryName),
    usageInstructions: text(p.usageInstructions),
    matchType: productId ? 'existing' : 'new',
    matchedProductId: productId,
    matchedProductName: productId ? text(p.matchedProductName) : '',
    invoiceCategory: text(p.invoiceCategory),
    notes: notes ?? '',
  };
}

export function parkedLineToRaw(line: MatchedItem): string {
  const { notes: _notes, pick: _pick, ...stored } = line as ParkedLine;
  return JSON.stringify(stored);
}

/** A parked line after it was edited. Another name means another product, so the match goes. */
export function editedParkedLine(before: ParkedLine, after: ParkedLine): ParkedLine {
  const line = before.categoryName === after.categoryName ? after : { ...after, invoiceCategory: after.categoryName };
  if (before.name.trim() === after.name.trim()) return line;
  return { ...line, matchType: 'new', matchedProductId: null, matchedProductName: '' };
}
