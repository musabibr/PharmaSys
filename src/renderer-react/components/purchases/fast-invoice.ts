/**
 * An invoice typed by hand: one line is open, the others are folded. What is
 * typed stays text; everything else is worked out from it here.
 */
import type { CreatePurchaseItemInput, NeededItem, NeededUnit, Product, PurchaseMatchContext } from '@/api/types';
import { nextBatchNumber } from '@/lib/batch-number';
import { formatExpiryMMYY, normalizeExpiry } from '@/lib/utils';
import { priceFromMarkup } from '../../../core/common/batch-prices';
import { toAsciiDigits } from '../../../core/common/dates';
import { isExpired } from '../../../core/common/expiry';
import { Money } from '../../../core/common/money';
import { roundPrice, type RoundingRule } from '../../../core/common/price-rounding';
import { markupPct, nameKey, usualPrices } from '../../../core/common/purchase-match';
import { newLine, toPurchaseItem, type ImportItem, type MatchedItem } from './lines';
import { newDetails, type PurchaseDetails } from './purchase-details';
import { clearDraft, readDraft } from './purchase-draft';

/** What the shop knows about a product: its last cost, and what the till charges now. Per pack. */
export interface Known {
  cost: number | null;
  price: number | null;
  small: number | null;
}

/** What the list says is needed of it. */
export interface Wanted {
  id: number;
  quantity: number | null;
  unit: NeededUnit;
}

export interface FastLine {
  key: string;
  /** Null: the shop doesn't have it yet. */
  productId: number | null;
  name: string;
  parentUnit: string;
  childUnit: string;
  /** Small units in a pack; '' while nobody said. */
  per: string;
  /** What the quantity and the price count. */
  unit: NeededUnit;
  /** "20", or "20+2" with two of them free. */
  quantity: string;
  /** Per `unit`. */
  price: string;
  priceTyped: boolean;
  /** Typed instead of the price. */
  amount: string;
  /** MM/YY */
  expiry: string;
  /** Selling prices typed by hand; '' while they follow from the cost. */
  sell: string;
  small: string;
  known: Known | null;
  wanted: Wanted | null;
  /** What didn't come stays on the list. */
  keep: boolean;
  /** Somebody has been through it. */
  seen: boolean;
  /** Similar products it was said not to be. */
  others: number[];
  genericName: string;
  barcode: string;
  categoryName: string;
  usageInstructions: string;
  batchNumber: string;
}

export interface FastInvoice {
  /** Whether it was said who brought the goods, which may be nobody we know. */
  hasSupplier: boolean;
  details: PurchaseDetails;
  lines: FastLine[];
  open: string | null;
  /** The open line as it was before, or null when it was just added. */
  before: FastLine | null;
  /** The total on the supplier's paper. */
  paper: string;
  /** So that it is saved once, however often it is sent. */
  id: string;
}

/** How selling prices are worked out from a cost. */
export interface Pricing {
  markup: number;
  packRule: RoundingRule | null;
  childRule: RoundingRule | null;
}

export const newInvoice = (): FastInvoice => ({
  hasSupplier: false, details: newDetails({ paymentType: 'full', deferInstallments: true }), lines: [], open: null, before: null, paper: '',
  id: crypto.randomUUID(),
});

const EMPTY: Omit<FastLine, 'key' | 'batchNumber'> = {
  productId: null, name: '', parentUnit: 'Box', childUnit: '', per: '', unit: 'parent', quantity: '', price: '', priceTyped: false, amount: '',
  expiry: '', sell: '', small: '', known: null, wanted: null, keep: false, seen: false, others: [],
  genericName: '', barcode: '', categoryName: '', usageInstructions: '',
};

export const blankLine = (values: Partial<FastLine> = {}): FastLine =>
  ({ ...EMPTY, key: crypto.randomUUID(), batchNumber: nextBatchNumber(), ...values });

const numberOf = (text: string): number => Number(toAsciiDigits(text)) || 0;
const text = (value: number | null | undefined): string => (value ? String(value) : '');

// ─── What a line says ──────────────────────────────────────────────────────

/** Small units in a pack; 1 for what isn't divided, or while nobody said. */
export const packSize = (l: FastLine): number => (l.childUnit ? Math.max(1, Math.floor(numberOf(l.per)) || 1) : 1);
export const isDivided = (l: FastLine): boolean => !!l.childUnit && packSize(l) > 1;
export const unitName = (l: FastLine, unit = l.unit): string => (unit === 'child' && l.childUnit ? l.childUnit : l.parentUnit);

/** Keeps the digits of a typed quantity, and one plus for what came free. */
export function typedQuantity(typed: string): string {
  const [paid, ...free] = toAsciiDigits(typed).replace(/[^\d+]/g, '').split('+');
  const digits = (part: string) => part.replace(/^0+(?=\d)/, '');
  return free.length ? `${digits(paid)}+${digits(free.join(''))}` : digits(paid);
}

export function counted(l: FastLine): { paid: number; free: number } {
  const [paid, free = ''] = l.quantity.split('+');
  return { paid: numberOf(paid), free: numberOf(free) };
}

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;
/** Everything that came, in packs. */
export function packs(l: FastLine): number {
  const { paid, free } = counted(l);
  return round6((paid + free) / (l.unit === 'child' ? packSize(l) : 1));
}

export const amountOf = (l: FastLine): number => numberOf(l.amount) || Math.round(counted(l).paid * numberOf(l.price));

/** What a pack costs, with the free ones shared over all. */
export function packCost(l: FastLine): number {
  const all = packs(l);
  return Money.roundCost(all && amountOf(l) ? amountOf(l) / all : numberOf(l.price) * (l.unit === 'child' ? packSize(l) : 1));
}

/** Less than this is rounding, not another cost. */
const SAME_COST = 1;
const costsAsLast = (l: FastLine): boolean => !!l.known?.cost && Math.abs(packCost(l) - l.known.cost) < SAME_COST;

/** What a pack sells for: as typed, as now while the cost is the same, or with the same margin on the new cost. */
export function sellPrice(l: FastLine, { markup, packRule }: Pricing): number {
  if (l.sell) return numberOf(l.sell);
  const cost = packCost(l);
  const now = l.known?.price ?? 0;
  if (!cost || (now && costsAsLast(l))) return now;
  const last = l.known?.cost ?? 0;
  if (now && last && now >= last) return roundPrice(Math.round((cost * now) / last), packRule, { floor: cost });
  const usual = usualPrices({ pack: now, unit: null }, cost, markup);
  return usual.pack === now ? now : roundPrice(priceFromMarkup(cost, markup), packRule, { floor: cost });
}

/** What a small unit sells for; 0 when the product isn't divided. */
export function smallPrice(l: FastLine, pricing: Pricing): number {
  if (!isDivided(l)) return 0;
  if (l.small) return numberOf(l.small);
  const pack = sellPrice(l, pricing);
  if (l.known?.small && pack === l.known.price) return l.known.small;
  return roundPrice(Math.floor(pack / packSize(l)), pricing.childRule);
}

/** The margin over the cost in whole percent, or null while there is no cost or price. */
export function marginOf(l: FastLine, pricing: Pricing): number | null {
  const price = sellPrice(l, pricing);
  const percent = price ? markupPct(price, packCost(l)) : null;
  return percent === null ? null : Math.round(percent);
}

/** The month as an ISO date; '' while none is typed or it can't be read. */
export const expiryOf = (l: FastLine): string => normalizeExpiry(l.expiry);

/** The list's product, or for one the shop doesn't have, the same name. */
const isSame = (l: Pick<FastLine, 'productId' | 'name'>, other: Pick<FastLine, 'productId' | 'name'>): boolean =>
  (l.productId || other.productId ? l.productId === other.productId : nameKey(l.name) === nameKey(other.name));

/** What is still missing of what the list wants, over all lines of the product. Null: nothing, or nobody said how much. */
export function missing(l: FastLine, lines: FastLine[]): { quantity: number; unit: NeededUnit } | null {
  if (!l.wanted?.quantity) return null;
  const size = packSize(l);
  const came = lines.filter((other) => isSame(other, l)).reduce((sum, other) => sum + Math.round(packs(other) * size), 0);
  if (!came) return null;
  const left = l.wanted.quantity * (l.wanted.unit === 'child' ? 1 : size) - came;
  if (left <= 0) return null;
  return l.wanted.unit === 'child' || left % size ? { quantity: left, unit: 'child' } : { quantity: left / size, unit: 'parent' };
}

export const linesTotalOf = (lines: FastLine[]): number => lines.reduce((sum, l) => sum + amountOf(l), 0);
export const paperTotal = (invoice: FastInvoice): number => Math.round(numberOf(invoice.paper));

/** Nothing is typed in it, so it can go without a question. */
export const isBlank = (l: FastLine): boolean => !l.productId && !l.name.trim() && !l.quantity && !l.price && !l.barcode;

export type Field = 'name' | 'per' | 'quantity' | 'price' | 'expiry' | 'amount' | 'sell' | 'small' | 'margin';

/** What has to be put right in a line, as a text for t(). */
export function problemOf(l: FastLine): { field: Field; text: string } | null {
  if (!l.name.trim()) return { field: 'name', text: 'What is it called?' };
  if (!l.productId && l.childUnit && !numberOf(l.per)) return { field: 'per', text: 'How many are in it? Type 1 if it is not divided.' };
  if (!counted(l).paid) return { field: 'quantity', text: 'How many came?' };
  if (!amountOf(l)) return { field: 'price', text: 'What does it cost?' };
  if (l.expiry && !expiryOf(l)) return { field: 'expiry', text: 'Type it as month/year, such as 06/28' };
  if (l.expiry && isExpired(expiryOf(l))) return { field: 'expiry', text: 'It has expired already' };
  return null;
}

// ─── Lines ─────────────────────────────────────────────────────────────────

type OwnProduct = Pick<Product, 'id' | 'name' | 'parent_unit' | 'child_unit' | 'conversion_factor'> & Partial<Product>;

/** What a line takes over from the product it is. */
function ofProduct(p: OwnProduct): Partial<FastLine> {
  const divided = !!p.child_unit && p.conversion_factor > 1;
  return {
    productId: p.id, name: p.name, parentUnit: p.parent_unit || 'Box', childUnit: divided ? p.child_unit! : '', per: divided ? String(p.conversion_factor) : '',
    genericName: p.generic_name ?? '', barcode: p.barcode ?? '', categoryName: p.category_name ?? '', usageInstructions: p.usage_instructions ?? '',
    known: { cost: null, price: p.selling_price || null, small: p.selling_price_child || null },
  };
}

export const neededFor = (l: Pick<FastLine, 'productId' | 'name'>, needed: NeededItem[]): NeededItem | undefined =>
  needed.find((n) => isSame({ productId: n.product_id, name: n.name }, l));

/** The quantity somebody wanted is where typing starts. */
function wants(n: NeededItem | undefined, l: FastLine): FastLine {
  if (!n) return l;
  const unit = n.unit === 'child' && l.childUnit ? 'child' : 'parent';
  return { ...l, wanted: { id: n.id, quantity: n.quantity, unit }, ...(l.quantity ? {} : { quantity: text(n.quantity), unit }) };
}

export function lineOfProduct(p: OwnProduct, needed: NeededItem[] = []): FastLine {
  const line = blankLine(ofProduct(p));
  return wants(neededFor(line, needed), line);
}

export function newProductLine(values: Partial<FastLine> = {}, needed: NeededItem[] = []): FastLine {
  const line = blankLine({ childUnit: 'Strip', ...values });
  return wants(line.name ? neededFor(line, needed) : undefined, line);
}

/** What the list needs, as a line. `products`: null while they aren't loaded. */
export function lineOfNeeded(n: NeededItem, products: Product[]): FastLine {
  if (!n.product_id) return newProductLine({ name: n.name, parentUnit: n.parent_unit, childUnit: n.parent_unit === 'Box' ? 'Strip' : '' }, [n]);
  return lineOfProduct(products.find((p) => p.id === n.product_id)
    ?? { id: n.product_id, name: n.name, parent_unit: n.parent_unit, child_unit: n.child_unit, conversion_factor: n.conversion_factor } as OwnProduct, [n]);
}

/** It turned out to be a product the shop has: that one's name and units, with what was typed about the goods. */
export function becomes(l: FastLine, p: OwnProduct, needed: NeededItem[]): FastLine {
  const next: FastLine = { ...l, ...ofProduct(p), barcode: p.barcode || l.barcode };
  if (!next.childUnit) next.unit = 'parent';
  return wants(neededFor(next, needed), next);
}

/** Last cost and today's prices. A price nobody typed is the last one paid. */
export function withKnown(l: FastLine, c: PurchaseMatchContext): FastLine {
  const next = { ...l, known: { cost: c.last_cost_parent || null, price: c.price, small: c.price_child } };
  if (l.priceTyped || l.amount) return next;
  return { ...next, price: text(inUnit(c.last_cost_parent ?? 0, next)) };
}

const inUnit = (pack: number, l: FastLine) => (l.unit === 'child' ? Money.roundCost(pack / packSize(l)) : pack);

/** A line with one box changed, and what follows from it. */
export function change(l: FastLine, field: Field | 'unit' | 'parentUnit' | 'childUnit' | 'keep', value: string | boolean): FastLine {
  const v = String(value);
  switch (field) {
    case 'keep': return { ...l, keep: !!value };
    case 'quantity': return { ...l, quantity: typedQuantity(v), ...(l.amount && { amount: '', price: l.price || text(perUnit(l)) }) };
    case 'price': return { ...l, price: v, priceTyped: true, amount: '' };
    case 'amount': {
      const next = { ...l, amount: v, priceTyped: true };
      return { ...next, price: text(perUnit(next)) };
    }
    case 'sell': return { ...l, sell: v, small: '' };
    case 'small': return { ...l, small: v };
    case 'margin': {
      const cost = packCost(l);
      return { ...l, small: '', sell: v === '' || !cost ? '' : String(priceFromMarkup(cost, numberOf(v))) };
    }
    case 'unit': {
      const pack = numberOf(l.price) * (l.unit === 'child' ? packSize(l) : 1);
      const next: FastLine = { ...l, unit: v as NeededUnit, amount: '' };
      return { ...next, price: text(inUnit(pack, next)) };
    }
    case 'parentUnit': return { ...l, parentUnit: v, childUnit: v === 'Box' ? 'Strip' : '', per: '', unit: 'parent' };
    default: return { ...l, [field]: v };
  }
}

const perUnit = (l: FastLine) => (counted(l).paid ? Money.roundCost(numberOf(l.amount) / counted(l).paid) : numberOf(l.price));

// ─── The long form, and saving ─────────────────────────────────────────────

/** The line as the long form and the server have it: in packs. */
export function toItem(l: FastLine, pricing: Pricing): MatchedItem {
  return {
    ...newLine({
      _key: l.key, name: l.name.trim(), genericName: l.genericName, barcode: l.barcode, categoryName: l.categoryName, usageInstructions: l.usageInstructions,
      parentUnit: l.parentUnit, childUnit: isDivided(l) ? l.childUnit : '', convFactor: packSize(l), batchNumber: l.batchNumber,
      quantity: packs(l), costPerParent: packCost(l), expiryDate: expiryOf(l) || l.expiry,
      sellPrice: sellPrice(l, pricing), sellPriceChild: smallPrice(l, pricing),
    }),
    matchType: l.productId ? 'existing' : 'new', matchedProductId: l.productId, matchedProductName: l.productId ? l.name : '',
  };
}

/** After the long form. What wasn't touched there stays as it was typed. `product`: which one it is now. */
export function fromItem(item: ImportItem, before: FastLine, product: OwnProduct | undefined, pricing: Pricing): FastLine {
  const was = toItem(before, pricing);
  const next: FastLine = {
    ...before, productId: product?.id ?? null, name: item.name, genericName: item.genericName, barcode: item.barcode, categoryName: item.categoryName,
    usageInstructions: item.usageInstructions, batchNumber: item.batchNumber, parentUnit: item.parentUnit, childUnit: item.childUnit,
    per: item.childUnit ? String(item.convFactor) : '', expiry: normalizeExpiry(item.expiryDate) ? formatExpiryMMYY(item.expiryDate) : item.expiryDate,
  };
  if (before.productId !== next.productId) Object.assign(next, { known: null, wanted: null });
  if (item.quantity !== was.quantity || item.costPerParent !== was.costPerParent || item.convFactor !== was.convFactor || item.childUnit !== was.childUnit) {
    const whole = Number.isInteger(item.quantity) || !item.childUnit;
    const size = item.convFactor || 1;
    Object.assign(next, {
      unit: whole ? 'parent' : 'child', quantity: text(whole ? item.quantity : Math.round(item.quantity * size)), amount: '', priceTyped: true,
      price: text(whole ? item.costPerParent : Money.roundCost(item.costPerParent / size)),
    });
  }
  if (item.sellPrice !== was.sellPrice) next.sell = text(item.sellPrice);
  if (item.sellPriceChild !== was.sellPriceChild) next.small = text(item.sellPriceChild);
  return next;
}

/** The lines as the server takes them. What stays on the list is said once, with the last line of its product. */
export function toItems(lines: FastLine[], pricing: Pricing): CreatePurchaseItemInput[] {
  return lines.map((l, i) => {
    const left = lines.some((other) => isSame(other, l) && other.keep) && !lines.slice(i + 1).some((other) => isSame(other, l))
      ? missing(lines.find((other) => isSame(other, l) && other.wanted) ?? l, lines) : null;
    return { ...toPurchaseItem(toItem(l, pricing)), needed_id: l.wanted?.id, keep_needed: left ?? undefined };
  });
}

// ─── Moving through the invoice ────────────────────────────────────────────

const without = (invoice: FastInvoice, key: string): FastLine[] => invoice.lines.filter((l) => l.key !== key);
export const openLine = (invoice: FastInvoice): FastLine | undefined => invoice.lines.find((l) => l.key === invoice.open);

/** Folds the open line; one in which nothing was typed goes. */
export function fold(invoice: FastInvoice): FastInvoice {
  const line = openLine(invoice);
  const lines = !line ? invoice.lines : isBlank(line) ? without(invoice, line.key) : invoice.lines.map((l) => (l === line ? { ...l, seen: true } : l));
  return { ...invoice, lines, open: null, before: null };
}

export function open(invoice: FastInvoice, key: string): FastInvoice {
  if (invoice.open === key) return invoice;
  const folded = fold(invoice);
  const line = folded.lines.find((l) => l.key === key);
  return line ? { ...folded, open: key, before: line.seen ? line : null } : folded;
}

export function addLines(invoice: FastInvoice, added: FastLine[]): FastInvoice {
  if (added.length === 0) return invoice;
  const folded = fold(invoice);
  return { ...folded, lines: [...folded.lines, ...added], open: added[0].key, before: null };
}

/** A line that was just added goes again; one that was opened to change it is as it was. */
export function cancel(invoice: FastInvoice): FastInvoice {
  const line = openLine(invoice);
  if (!line) return invoice;
  const { before } = invoice;
  return { ...invoice, open: null, before: null, lines: before ? invoice.lines.map((l) => (l === line ? before : l)) : without(invoice, line.key) };
}

/** Folds the line and opens the next one nobody has been through, such as after "All of it came". */
export function next(invoice: FastInvoice, wanted: (l: FastLine) => boolean = (l) => !l.seen): FastInvoice {
  const folded = fold(invoice);
  const line = folded.lines.find(wanted);
  return line ? open(folded, line.key) : folded;
}

// ─── Kept on this device until it is saved ─────────────────────────────────

const KEY = 'pharmasys_fast_invoice';

export const isStarted = (invoice: FastInvoice): boolean =>
  invoice.hasSupplier && (invoice.lines.length > 0 || !!invoice.paper || !!invoice.details.invoiceRef || !!invoice.details.notes);

export function keepInvoice(invoice: FastInvoice | null): void {
  try {
    if (invoice && isStarted(invoice)) localStorage.setItem(KEY, JSON.stringify(invoice));
    else localStorage.removeItem(KEY);
  } catch { /* nothing can be stored here */ }
}

/** Which new invoices were begun on this device and wait to be finished. */
export function begunInvoices(): { typed: boolean; file: boolean } {
  let isTyped = false;
  try { isTyped = localStorage.getItem(KEY) !== null; } catch { /* nothing is stored here */ }
  const file = readDraft(false);
  return { typed: isTyped || !!readDraft(true) || file?.importItems.length === 0, file: !!file?.importItems.length };
}

/** The invoice somebody was typing, also from the form that earlier versions had. */
export function keptInvoice(pricing: Pricing): FastInvoice | null {
  try {
    const stored = JSON.parse(localStorage.getItem(KEY) ?? 'null') as FastInvoice | null;
    if (stored?.id && Array.isArray(stored.lines)) {
      return { ...newInvoice(), ...stored, details: newDetails(stored.details), lines: stored.lines.map((l) => ({ ...blankLine(), ...l })) };
    }
  } catch { /* can't be read */ }
  // It could be typed there, or on the import screen without a file.
  const isManual = !!readDraft(true);
  const old = readDraft(isManual);
  if (!old || (!isManual && old.importItems.length > 0)) return null;
  clearDraft(isManual);
  const { manualItems, step: _step, pdfFileName: _file, manualMode: _mode, importItems: _i, matchedItems: _m, parkedKeys: _p, editedKeys: _e, matchMarkup: _k, savedAt: _s, ...details } = old;
  const invoice = {
    ...newInvoice(), hasSupplier: true, details: newDetails(details), paper: text(details.totalOverride ?? (manualItems.length ? 0 : details.totalAmount)),
    lines: manualItems.map((item) => ({
      ...fromItem(item, blankLine(), item.matchedProductId ? { id: item.matchedProductId } as OwnProduct : undefined, pricing), seen: true,
    })),
  };
  keepInvoice(invoice);
  return invoice;
}

