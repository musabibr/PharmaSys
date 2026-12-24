import { create } from 'zustand';
import { lineAmounts } from '../../core/common/sale-math';

export interface CartItem {
  product_id: number;
  product_name: string;
  batch_id: number;
  batch_number: string | null;
  quantity: number;
  unit_type: 'parent' | 'child';
  unit_price: number;
  cost_price: number;
  discount_percent: number;
  conversion_factor: number;
  parent_unit: string;
  child_unit: string;
  availableStock?: number; // max units available when item was added
}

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

/** A cart left behind longer than a working day is no longer wanted. */
const KEEP_MS = 12 * 60 * 60 * 1000;
const placeOf = (userId: number) => `pharmasys-cart-${userId}`;

function keep({ id, items, owner }: CartState): void {
  if (owner === null) return;
  try {
    if (items.length === 0) localStorage.removeItem(placeOf(owner));
    else localStorage.setItem(placeOf(owner), JSON.stringify({ id, items, at: Date.now() }));
  } catch { /* the cart itself still works */ }
}

function kept(userId: number): Pick<CartState, 'id' | 'items'> | null {
  try {
    const { id, items, at } = JSON.parse(localStorage.getItem(placeOf(userId)) ?? 'null') ?? {};
    return typeof id === 'string' && Array.isArray(items) && items.length > 0 && Date.now() - at < KEEP_MS ? { id, items } : null;
  } catch {
    return null;
  }
}

export const useCartStore = create<CartState>((set, get) => ({
  id: crypto.randomUUID(),
  items: [],
  owner: null,

  openFor: (userId) => {
    const cart = kept(userId);
    set({ owner: userId, ...(cart ?? { id: crypto.randomUUID(), items: [] }) });
    return cart !== null;
  },

  addItem: (item) => {
    const items = get().items;
    const idx = items.findIndex((i) => sameLine(i, item));

    if (idx === -1) {
      set({ items: [...items, item] });
      return { quantity: item.quantity, clamped: false };
    }

    // Merge: clamp the COMBINED quantity against remaining stock, not each
    // line independently — two lines of 10 each with only 10 in stock used
    // to both pass client-side validation and only fail at the very end,
    // from the server, with the cashier unable to tell which line was wrong.
    const existing = items[idx];
    const maxQty = existing.availableStock ?? item.availableStock ?? Infinity;
    const requested = existing.quantity + item.quantity;
    const merged = Math.min(requested, maxQty);

    const next = [...items];
    next[idx] = { ...existing, quantity: merged, availableStock: maxQty === Infinity ? undefined : maxQty };
    set({ items: next });

    return {
      quantity: merged,
      clamped: merged < requested,
      maxAvailable: maxQty === Infinity ? undefined : maxQty,
    };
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

    const maxQty = item.availableStock ?? Infinity;
    const clampedQty = Math.min(qty, maxQty);
    const next = [...items];
    next[index] = { ...item, quantity: clampedQty };
    set({ items: next });

    return {
      quantity: clampedQty,
      clamped: clampedQty < qty,
      maxAvailable: maxQty === Infinity ? undefined : maxQty,
    };
  },

  updateDiscount: (index, discount) => {
    const clamped = Math.min(100, Math.max(0, discount));
    const items = [...get().items];
    if (items[index]) items[index] = { ...items[index], discount_percent: clamped };
    set({ items });
  },

  clear: () => set({ id: crypto.randomUUID(), items: [] }),

  getSubtotal: () => cartTotals(get().items).gross,

  getDiscountTotal: () => cartTotals(get().items).discount,

  getTotal: () => cartTotals(get().items).net,

  getItemCount: () => get().items.length,
}));

useCartStore.subscribe(keep);
