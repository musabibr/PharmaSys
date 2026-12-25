/** The four tabs of the purchases page, also under the names they had in earlier versions. */
import type { Show } from './invoice-list';

export type PurchasesTab = 'invoices' | 'new' | 'orders' | 'suppliers';
/** How a new invoice gets into the program. */
export type InvoiceWay = 'typed' | 'file';
/** What the first tab shows: the invoices, those with one product, or the lines that were set aside. */
export type InvoicesView = 'list' | 'product' | 'parked';

export interface Place {
  tab: PurchasesTab;
  show?: Show;
  view?: InvoicesView;
  way?: InvoiceWay;
  /** The last tab shows every single payment, instead of the suppliers. */
  byPayment?: boolean;
}

/** What another screen can ask this page for, in `navigate('/purchases', { state })`. */
export interface PurchasesState {
  tab?: string;
  /** The lines of invoices that were set aside. */
  show?: 'parked';
  /** Opens this invoice. */
  purchaseId?: number;
  /** Opens paying this supplier. Null: the invoices that name none. */
  paySupplierId?: number | null;
  /** Shows when and from whom this product was bought. */
  productId?: number;
  /** Begins an invoice of this supplier with this product. */
  initialSupplierId?: number;
  initialProductId?: number;
}

const PLACES = new Map<string | undefined, Place>([
  ['invoices', { tab: 'invoices' }],
  ['new', { tab: 'new' }],
  ['orders', { tab: 'orders' }],
  ['suppliers', { tab: 'suppliers' }],
  ['list', { tab: 'invoices' }],
  ['manage', { tab: 'invoices' }],
  ['archive', { tab: 'invoices', show: 'paid' }],
  ['by-product', { tab: 'invoices', view: 'product' }],
  ['create', { tab: 'new', way: 'file' }],
  ['manual', { tab: 'new', way: 'typed' }],
  ['aging', { tab: 'suppliers', byPayment: true }],
  ['manage-suppliers', { tab: 'suppliers' }],
]);

export function placeOf(asked: PurchasesState | null): Place {
  return asked?.show === 'parked' ? { tab: 'invoices', view: 'parked' } : PLACES.get(asked?.tab) ?? { tab: 'invoices' };
}
