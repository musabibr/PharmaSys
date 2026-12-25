/** The tabs of the Stock page, also under the names they had in earlier versions, and who may open them. */
import type { PermissionKey } from '@/lib/permissions';

export type StockTab = 'products' | 'batches' | 'buy' | 'cycle-counts' | 'adjustments' | 'dead-capital' | 'sales-history' | 'by-supplier';

/** What another screen can ask this page for, in `navigate('/inventory', { state })`. */
export interface StockState {
  tab?: string;
  /** What the tab begins with: a filter of the products, or batches that have expired or soon will. */
  show?: string;
}

export interface StockPlace {
  tab: StockTab;
  show?: string;
}

interface TabInfo {
  tab: StockTab;
  name: string;
  /** Any of these opens it. */
  may: PermissionKey[];
}

/** In the order they are shown. */
export const STOCK_TABS: TabInfo[] = [
  { tab: 'products', name: 'Products', may: ['inventory.products.view'] },
  { tab: 'batches', name: 'Batches & expiry', may: ['inventory.batches.view', 'inventory.expiry_alerts'] },
  { tab: 'buy', name: 'What to buy', may: ['inventory.reorder', 'inventory.low_stock'] },
  { tab: 'cycle-counts', name: 'Stock count', may: ['inventory.batches.view'] },
  { tab: 'adjustments', name: 'Taken out and corrected', may: ['inventory.batches.view'] },
  { tab: 'dead-capital', name: 'Hardly sold', may: ['inventory.dead_capital'] },
  { tab: 'sales-history', name: 'Sales history', may: ['inventory.batches.view'] },
  { tab: 'by-supplier', name: 'By supplier', may: ['inventory.products.view'] },
];

const EARLIER = new Map<string | undefined, StockPlace>([
  ['reorder', { tab: 'buy' }],
  ['expiry', { tab: 'batches', show: 'expired' }],
]);

/** The place that was asked for, or null if nothing was, or nothing that exists. */
export function placeOf(asked: StockState | null): StockPlace | null {
  const known = STOCK_TABS.find(({ tab }) => tab === asked?.tab);
  return known ? { tab: known.tab, show: asked?.show } : EARLIER.get(asked?.tab) ?? null;
}
