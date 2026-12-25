import { create } from 'zustand';
import { lineAmounts } from '../../core/common/sale-math';

type Unit = 'parent' | 'child';

export interface CartItem {
  product_id: number;
  product_name: string;
  batch_id: number;
  batch_number: string | null;
  quantity: number;
  unit_type: Unit;
  unit_price: number;
  cost_price: number;
  discount_percent: number;
  conversion_factor: number;
  parent_unit: string;
  child_unit: string;
  availableStock?: number; // max units available when item was added
  /** Prices and costs of both units, so that the unit can be changed in the cart. */
  prices?: Record<Unit, number>;
  costs?: Record<Unit, number>;
  /** What could be sold when it was added, in small units. */
  stock_base?: number;
  /** The expiry date to take, when there are several on the shelf. */
  expiry?: string;
}

/** What is typed for the whole sale. */
export interface CartExtras {
  discount: number;
  customer: string;
  phone: string;
  notes: string;
}

const NO_EXTRAS: CartExtras = { discount: 0, customer: '', phone: '', notes: '' };

/**
 * Result of a quantity-affecting cart operation — lets the caller show real
 * feedback ("only N available") instead of a silent no-op or clamp (H2).
 */
export interface QuantityResult {
  /** The quantity actually applied (post-clamp). */
  quantity: number;
  /** True when the requested quantity was reduced to fit available stock. */
  clamped: boolean;
  /** True when the input itself was rejected (not a positive integer) — the
   *  cart is unchanged; the caller should show a validation message rather
   *  than silently doing nothing. */
  rejected?: boolean;
  /** The stock ceiling that caused clamping, when known. */
  maxAvailable?: number;
}

interface CartState {
  /** Goes with the sale. The server sells a cart once. */
  id: string;
  items: CartItem[];
  /** The line that something was added to last. */
  touched: number;
  extras: CartExtras;
  /** Whose cart is kept on this computer until it is sold. */
  owner: number | null;
  /** Take up the cart of this user, as it was. Returns whether there was one. */
  openFor: (userId: number) => boolean;
  /** Add an item, merging into an existing matching line instead of always
   *  creating a new one (H1). */
  addItem: (item: CartItem) => QuantityResult;
  removeItem: (index: number) => void;
  updateQuantity: (index: number, qty: number) => QuantityResult;
  updateDiscount: (index: number, discount: number) => void;
  /** Sell a line by the box instead of the strip, or the other way round. Refused where not one is left. */
  setUnit: (index: number, unit: Unit) => QuantityResult;
  setExtras: (extras: Partial<CartExtras>) => void;
  /** Put another cart on the screen. Without its id it counts as a new sale. */
  load: (cart: { id?: string; items: CartItem[]; extras?: Partial<CartExtras> }) => void;
  clear: () => void;
  getSubtotal: () => number;
  getDiscountTotal: () => number;
  getTotal: () => number;
  getItemCount: () => number;
}

/** What the cart adds up to: before discounts, the line discounts, and after them. */
export function cartTotals(items: CartItem[]): { gross: number; discount: number; net: number } {
  const totals = { gross: 0, discount: 0, net: 0 };
  for (const item of items) {
    const line = lineAmounts(item.unit_price, item.quantity, item.discount_percent);
    totals.gross += line.gross;
    totals.discount += line.discount;
    totals.net += line.net;
  }
  return totals;
}

/**
 * Two cart lines are "the same line" when they'd sell identically — same
 * product, same batch (so FIFO/price/expiry stay attached to the batch that
 * was actually resolved), same unit, same price, same discount. Scanning
 * the same barcode twice should grow one line, not create a second one that
 * client-side stock validation checks independently of the first (H1) — the
 * combination this mismatches on (e.g. a different discount) is kept as its
 * own line deliberately, since merging it would silently change what was
 * agreed for the earlier units.
 */
function sameLine(a: CartItem, b: CartItem): boolean {
  return a.product_id === b.product_id
    && a.batch_id === b.batch_id
    && a.unit_type === b.unit_type
    && a.unit_price === b.unit_price
    && a.discount_percent === b.discount_percent;
}

const perUnit = (item: CartItem): number => (item.unit_type === 'parent' ? item.conversion_factor || 1 : 1);

/** What the cart takes of a product, in small units. */
export const takenBase = (items: CartItem[], productId: number): number =>
  items.reduce((sum, item) => sum + (item.product_id === productId ? item.quantity * perUnit(item) : 0), 0);

/** How many of `item` fit into its line (`index`), next to the other lines of the same product. */
function roomFor(items: CartItem[], item: CartItem, index = -1): number {
  if (item.stock_base === undefined) return item.availableStock ?? Infinity;
  const others = items.filter((_, i) => i !== index);
  return Math.max(0, Math.floor((item.stock_base - takenBase(others, item.product_id)) / perUnit(item)));
}

const fitting = (wanted: number, room: number): QuantityResult =>
  ({ quantity: Math.min(wanted, room), clamped: room < wanted, maxAvailable: room === Infinity ? undefined : room });

/** A cart left behind longer than a working day is no longer wanted. */
const KEEP_MS = 12 * 60 * 60 * 1000;
const placeOf = (userId: number) => `pharmasys-cart-${userId}`;

function keep({ id, items, extras, owner }: CartState): void {
  if (owner === null) return;
  try {
    if (items.length === 0) localStorage.removeItem(placeOf(owner));
    else localStorage.setItem(placeOf(owner), JSON.stringify({ id, items, extras, at: Date.now() }));
  } catch { /* the cart itself still works */ }
}

function kept(userId: number): Pick<CartState, 'id' | 'items' | 'extras'> | null {
  try {
    const { id, items, extras, at } = JSON.parse(localStorage.getItem(placeOf(userId)) ?? 'null') ?? {};
    return typeof id === 'string' && Array.isArray(items) && items.length > 0 && Date.now() - at < KEEP_MS
      ? { id, items, extras: { ...NO_EXTRAS, ...extras } } : null;
  } catch {
    return null;
  }
}

export const useCartStore = create<CartState>((set, get) => ({
  id: crypto.randomUUID(),
  items: [],
  touched: 0,
  extras: NO_EXTRAS,
  owner: null,

  openFor: (userId) => {
    const cart = kept(userId);
    set({ owner: userId, ...(cart ?? { id: crypto.randomUUID(), items: [], extras: NO_EXTRAS }) });
    return cart !== null;
  },

  addItem: (item) => {
    const items = get().items;
    const idx = items.findIndex((i) => sameLine(i, item));
    // The combined quantity has to fit, not each line for itself, or the server
    // refuses the sale at the very end and nobody can tell which line is wrong.
    const line = idx === -1 ? item : {
      ...items[idx], stock_base: item.stock_base ?? items[idx].stock_base, availableStock: items[idx].availableStock ?? item.availableStock,
    };
    const result = fitting((idx === -1 ? 0 : line.quantity) + item.quantity, roomFor(items, line, idx));
    if (result.quantity < 1) return result;

    const next = [...items];
    const touched = idx === -1 ? items.length : idx;
    next[touched] = { ...line, quantity: result.quantity };
    set({ items: next, touched });
    return result;
  },

  removeItem: (index) => {
    const items = [...get().items];
    items.splice(index, 1);
    set({ items });
  },

  updateQuantity: (index, qty) => {
    const items = get().items;
    const item = items[index];
    if (!item) return { quantity: 0, clamped: false, rejected: true };

    // H2: previously returned silently on invalid input, so the field
    // appeared frozen with no explanation. Reject explicitly instead —
    // the cart is left unchanged, and the caller can show why.
    if (!Number.isInteger(qty) || qty < 1) {
      return { quantity: item.quantity, clamped: false, rejected: true };
    }

    const result = fitting(qty, roomFor(items, item, index));
    if (result.quantity < 1) return { ...result, quantity: item.quantity };
    const next = [...items];
    next[index] = { ...item, quantity: result.quantity };
    set({ items: next });
    return result;
  },

  updateDiscount: (index, discount) => {
    const clamped = Math.min(100, Math.max(0, discount));
    const items = [...get().items];
    if (items[index]) items[index] = { ...items[index], discount_percent: clamped };
    set({ items });
  },

  setUnit: (index, unit) => {
    const { items } = get();
    const item = items[index];
    if (!item?.prices || item.unit_type === unit) return { quantity: item?.quantity ?? 0, clamped: false };
    const changed: CartItem = {
      ...item, unit_type: unit, unit_price: item.prices[unit], cost_price: item.costs?.[unit] ?? item.cost_price, availableStock: undefined,
    };
    // There may be a line in this unit already. Then it is one line.
    const twin = items.findIndex((other, i) => i !== index && sameLine(other, changed));
    const without = items.filter((_, i) => i !== index && i !== twin);
    const wanted = item.quantity + (twin === -1 ? 0 : items[twin].quantity);
    const result = fitting(wanted, roomFor(without, changed));
    if (result.quantity < 1) return result;
    set({ items: items.map((other, i) => (i === index ? { ...changed, quantity: result.quantity } : other)).filter((_, i) => i !== twin) });
    return result;
  },

  setExtras: (extras) => set({ extras: { ...get().extras, ...extras } }),

  load: ({ id, items, extras }) => set({ id: id ?? crypto.randomUUID(), items, extras: { ...NO_EXTRAS, ...extras } }),

  clear: () => set({ id: crypto.randomUUID(), items: [], extras: NO_EXTRAS }),

  getSubtotal: () => cartTotals(get().items).gross,

  getDiscountTotal: () => cartTotals(get().items).discount,

  getTotal: () => cartTotals(get().items).net,

  getItemCount: () => get().items.length,
}));

useCartStore.subscribe(keep);
