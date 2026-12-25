/**
 * What somebody may do, in sentences an owner understands. Each stands for
 * some of the permissions, and every permission belongs to exactly one.
 */
import type { PermissionKey } from './permissions';

export type RightId =
  | 'sell' | 'transfers' | 'discounts' | 'goods-back' | 'exchange' | 'found'
  | 'stock' | 'count' | 'broken' | 'products'
  | 'see-invoices' | 'invoices' | 'pay'
  | 'expenses' | 'everybody' | 'profit' | 'delete';

export type RightGroup = 'till' | 'stock' | 'purchases' | 'shop';

export interface Right {
  id: RightId;
  group: RightGroup;
  label: string;
  /** What it includes, where the sentence alone doesn't say it. */
  about?: string;
  keys: PermissionKey[];
  /** Permissions of other sentences without which this one is of no use. */
  needs?: PermissionKey[];
}

export const RIGHT_GROUPS: Record<RightGroup, string> = {
  till: 'At the till', stock: 'The stock', purchases: 'Buying', shop: 'Money and the whole shop',
};

export const RIGHTS: Right[] = [
  {
    id: 'sell', group: 'till', label: 'Sell at the till', about: 'With own shifts and own sales',
    keys: ['pos.sales', 'pos.held_sales', 'finance.transactions.view_own', 'finance.shifts.view_own', 'finance.shifts.manage', 'finance.shifts.close'],
  },
  { id: 'transfers', group: 'till', label: 'Take bank transfers', keys: ['pos.bank_transfer'], needs: ['pos.sales'] },
  { id: 'discounts', group: 'till', label: 'Give discounts', keys: ['pos.discounts'], needs: ['pos.sales'] },
  {
    id: 'goods-back', group: 'till', label: 'Take goods back', about: 'Of the own sales',
    keys: ['finance.transactions.return_own'], needs: ['finance.transactions.view_own'],
  },
  {
    id: 'exchange', group: 'till', label: 'Give cash for a transfer',
    keys: ['finance.cash_exchanges.manage', 'finance.cash_exchanges.view_own'], needs: ['finance.shifts.manage'],
  },
  { id: 'found', group: 'till', label: 'Sell what is in the hand although the stock says 0', keys: ['pos.found'], needs: ['pos.sales'] },

  {
    id: 'stock', group: 'stock', label: 'See the stock', about: 'Products, prices, expiry, what to buy',
    keys: ['inventory.products.view', 'inventory.batches.view', 'inventory.categories.view', 'inventory.expiry_alerts',
      'inventory.reorder', 'inventory.low_stock', 'inventory.dead_capital'],
  },
  {
    id: 'count', group: 'stock', label: 'Count the stock', about: 'And correct what is not right',
    keys: ['inventory.batches.adjust', 'inventory.stock_ledger'], needs: ['inventory.batches.view'],
  },
  { id: 'broken', group: 'stock', label: 'Report broken goods', keys: ['inventory.batches.damage'], needs: ['inventory.batches.view'] },
  {
    id: 'products', group: 'stock', label: 'Change products and prices', about: 'Also new products, and lists from a file',
    keys: ['inventory.products.manage', 'inventory.products.bulk_import', 'inventory.batches.manage', 'inventory.categories.manage'],
    needs: ['inventory.products.view', 'inventory.batches.view'],
  },

  { id: 'see-invoices', group: 'purchases', label: 'See invoices and debts', about: 'What was bought, what is not paid', keys: ['purchases.view'] },
  {
    id: 'invoices', group: 'purchases', label: 'Enter invoices', about: 'Also correct them, and add suppliers',
    keys: ['purchases.manage', 'purchases.edit', 'purchases.suppliers.manage'], needs: ['purchases.view'],
  },
  { id: 'pay', group: 'purchases', label: 'Pay suppliers', keys: ['purchases.pay'], needs: ['purchases.view'] },

  {
    id: 'expenses', group: 'shop', label: 'Write down expenses', about: 'Also money that is taken out of the drawer',
    keys: ['finance.expenses.view', 'finance.expenses.manage', 'finance.expense_categories', 'finance.cash_drops.view', 'finance.cash_drops.manage'],
  },
  {
    id: 'everybody', group: 'shop', label: 'See what everybody sells', about: 'The first page with the day, all sales and shifts; also take back what a colleague sold',
    keys: ['reports.dashboard', 'finance.view_totals', 'finance.transactions.view', 'finance.transactions.return', 'finance.shifts.view', 'finance.cash_exchanges.view'],
  },
  {
    id: 'profit', group: 'shop', label: 'See the cost and the profit',
    keys: ['inventory.view_costs', 'inventory.valuation', 'reports.profit_loss', 'reports.cash_flow'],
  },
  {
    id: 'delete', group: 'shop', label: 'Delete and cancel', about: 'Sales, invoices, expenses and products',
    keys: ['finance.transactions.void', 'finance.expenses.delete', 'purchases.delete', 'inventory.products.delete'],
  },
];

export function givenOf({ keys }: Right, permissions: ReadonlySet<PermissionKey>): 'all' | 'some' | 'none' {
  const given = keys.filter((key) => permissions.has(key)).length;
  return given === keys.length ? 'all' : given > 0 ? 'some' : 'none';
}

const rightWith = (key: PermissionKey) => RIGHTS.find((right) => right.keys.includes(key))!;

/** All of a sentence, and the sentences it needs as far as the needed part of them isn't there. */
export function give(permissions: ReadonlySet<PermissionKey>, id: RightId): Set<PermissionKey> {
  const right = RIGHTS.find((one) => one.id === id)!;
  const missing = (right.needs ?? []).filter((key) => !permissions.has(key));
  return new Set([...permissions, ...right.keys, ...missing.flatMap((key) => rightWith(key).keys)]);
}

export function take(permissions: ReadonlySet<PermissionKey>, id: RightId): Set<PermissionKey> {
  const { keys } = RIGHTS.find((one) => one.id === id)!;
  return new Set([...permissions].filter((key) => !keys.includes(key)));
}

// ─── The usual people ───────────────────────────────────────────────────────

export interface Preset {
  id: 'cashier' | 'pharmacist' | 'deputy';
  label: string;
  permissions: ReadonlySet<PermissionKey>;
}

const preset = (id: Preset['id'], label: string, may: (id: RightId) => boolean): Preset =>
  ({ id, label, permissions: new Set(RIGHTS.filter((right) => may(right.id)).flatMap((right) => right.keys)) });

const CASHIER: RightId[] = ['sell', 'transfers', 'goods-back'];
const PHARMACIST: RightId[] = [...CASHIER, 'discounts', 'stock', 'count', 'broken', 'products', 'see-invoices', 'invoices'];
const ONLY_IF_ASKED: RightId[] = ['found', 'delete'];

export const PRESETS: Preset[] = [
  preset('cashier', 'a cashier', (id) => CASHIER.includes(id)),
  preset('pharmacist', 'a pharmacist', (id) => PHARMACIST.includes(id)),
  preset('deputy', 'the owner\'s deputy', (id) => !ONLY_IF_ASKED.includes(id)),
];

export const samePermissions = (a: ReadonlySet<PermissionKey>, b: ReadonlySet<PermissionKey>): boolean =>
  a.size === b.size && [...a].every((key) => b.has(key));

export const presetOf = (permissions: ReadonlySet<PermissionKey>): Preset | undefined =>
  PRESETS.find((one) => samePermissions(one.permissions, permissions));
