import { ArrowLeftRight, Clock, FileText, House, Package, Settings, ShoppingBag, ShoppingCart, TrendingUp, Wallet, type LucideIcon } from 'lucide-react';
import { INVENTORY_PAGE, hasAnyPermission, type PermissionKey } from './permissions';

export interface MenuPage {
  path: string;
  name: string;
  icon: LucideIcon;
  /** Any of these opens the page. Without one it is only for administrators. */
  may: PermissionKey[];
  /** What it is called for those who find only their own records in it. */
  own?: { name: string; unless: PermissionKey };
}

/** The pages in the order of the menu, and who may open them. */
export const MENU: MenuPage[] = [
  { path: '/', name: 'Home', icon: House, may: ['reports.dashboard'] },
  { path: '/pos', name: 'Till', icon: ShoppingCart, may: ['pos.sales'] },
  { path: '/inventory', name: 'Stock', icon: Package, may: INVENTORY_PAGE },
  { path: '/transactions', name: 'Sales', icon: FileText, may: ['finance.transactions.view', 'finance.transactions.view_own'], own: { name: 'own sales', unless: 'finance.transactions.view' } },
  { path: '/expenses', name: 'Expenses', icon: Wallet, may: ['finance.expenses.view'] },
  { path: '/cash-exchanges', name: 'Exchanges', icon: ArrowLeftRight, may: ['finance.cash_exchanges.view', 'finance.cash_exchanges.view_own', 'finance.cash_exchanges.manage'], own: { name: 'own exchanges', unless: 'finance.cash_exchanges.view' } },
  { path: '/purchases', name: 'Purchases', icon: ShoppingBag, may: ['purchases.view', 'purchases.manage'] },
  { path: '/shifts', name: 'Shifts', icon: Clock, may: ['finance.shifts.view', 'finance.shifts.view_own'], own: { name: 'own shifts', unless: 'finance.shifts.view' } },
  { path: '/profit', name: 'Profit', icon: TrendingUp, may: ['reports.profit_loss', 'reports.cash_flow'] },
  { path: '/settings', name: 'Settings', icon: Settings, may: [] },
];

/** What somebody with these permissions finds in the menu. */
export function pagesFor(role: string, permissions: Set<PermissionKey>): MenuPage[] {
  return MENU.filter((page) => hasAnyPermission(role, permissions, page.may));
}

/** The names of these pages, in a sentence: "Till, own sales". */
export function seenBy(role: string, permissions: Set<PermissionKey>): string[] {
  return pagesFor(role, permissions).map(({ name, own }) => (own && !hasAnyPermission(role, permissions, [own.unless]) ? own.name : name));
}

/** The page of the menu that this path belongs to. */
export function pageOf(path: string): MenuPage | undefined {
  return MENU.find((page) => path === page.path || (page.path !== '/' && path.startsWith(`${page.path}/`)));
}
