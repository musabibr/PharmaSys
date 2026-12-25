import { lazy, useState, type ComponentType } from 'react';

const loaders: Array<() => Promise<unknown>> = [];

/** A page in a file of its own, which is loaded when the page is first opened. */
function page<Name extends string>(load: () => Promise<Record<NoInfer<Name>, ComponentType>>, name: Name): ComponentType {
  let Loaded: ComponentType | undefined;
  const loadPage = async () => ({ default: (Loaded = (await load())[name]) });
  // lazy() remembers a failure for good; the next visit gets a new one
  const later = (): ComponentType => lazy(() => loadPage().catch((err) => { Later = later(); throw err; }));
  let Later = later();
  loaders.push(loadPage);
  return function Page() {
    // lazy() flickers even if the file is there. The choice stays while the page is open.
    const [Current] = useState<ComponentType>(() => Loaded ?? Later);
    return <Current />;
  };
}

export const DashboardPage       = page(() => import('@/components/dashboard/DashboardPage'), 'DashboardPage');
export const POSPage             = page(() => import('@/components/pos/POSPage'), 'POSPage');
export const InventoryPage       = page(() => import('@/components/inventory/InventoryPage'), 'InventoryPage');
export const QuickStockEntryPage = page(() => import('@/components/inventory/QuickStockEntryPage'), 'QuickStockEntryPage');
export const BulkPriceUpdatePage = page(() => import('@/components/inventory/BulkPriceUpdatePage'), 'BulkPriceUpdatePage');
export const ProductProfilePage  = page(() => import('@/components/inventory/ProductProfilePage'), 'ProductProfilePage');
export const PurchasesPage       = page(() => import('@/components/purchases/PurchasesPage'), 'default');
export const TransactionsPage    = page(() => import('@/components/finance/TransactionsPage'), 'TransactionsPage');
export const ExpensesPage        = page(() => import('@/components/finance/ExpensesPage'), 'ExpensesPage');
export const CashExchangesPage   = page(() => import('@/components/finance/CashExchangesPage'), 'CashExchangesPage');
export const ShiftsPage          = page(() => import('@/components/finance/ShiftsPage'), 'ShiftsPage');
export const ProfitPage          = page(() => import('@/components/reports/ProfitPage'), 'ProfitPage');
export const CashFlowPage        = page(() => import('@/components/reports/CashFlowPage'), 'CashFlowPage');
export const StockLedgerPage     = page(() => import('@/components/inventory/stock-check/StockLedgerPage'), 'StockLedgerPage');
export const UsersPage           = page(() => import('@/components/admin/UsersPage'), 'UsersPage');
export const AuditPage           = page(() => import('@/components/admin/AuditPage'), 'AuditPage');
export const ComputersPage       = page(() => import('@/components/admin/ComputersPage'), 'ComputersPage');
export const SettingsPage        = page(() => import('@/components/admin/SettingsPage'), 'SettingsPage');

/** Load the pages one by one while the app is idle, so that nobody has to wait for them later. */
export async function loadAllPages(): Promise<void> {
  for (const load of loaders) {
    await new Promise<void>((resolve) => { requestIdleCallback(() => resolve()); });
    await load().catch(() => undefined); // reported when the page is opened
  }
}
