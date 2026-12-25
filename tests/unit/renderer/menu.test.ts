/** The menu: who sees which page, and that every entry and every tour leads somewhere. */
import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';
import { MENU, pageOf, pagesFor } from '../../../src/renderer-react/lib/menu';
import { TOURS } from '../../../src/renderer-react/tours/tour-definitions';
import { ALL_PERMISSION_KEYS, resolvePermissions, type PermissionKey } from '../../../src/core/common/permissions';

const RENDERER = join(__dirname, '../../../src/renderer-react');
const app = readFileSync(join(RENDERER, 'App.tsx'), 'utf8');
const screens = readdirSync(join(RENDERER, 'components'), { recursive: true, encoding: 'utf8' })
  .filter((file) => file.endsWith('.tsx')).map((file) => readFileSync(join(RENDERER, 'components', file), 'utf8')).join('\n');

const names = (role: string, ...permissions: PermissionKey[]) => pagesFor(role, new Set(permissions)).map((page) => page.name);

describe('the menu', () => {
  it('has an entry for every page, the reports and the pages of the administrator too', () => {
    expect(names('admin')).toEqual(['Home', 'Till', 'Stock', 'Purchases', 'Sales', 'Expenses', 'Exchanges', 'Shifts', 'Profit & Loss', 'Cash Flow', 'Stock Ledger', 'Users', 'Audit Log', 'Computers', 'Settings']);
  });

  it('keeps the pages under one heading together', () => {
    const parts = MENU.map(({ part }) => part);
    expect(parts.filter((part, i) => part !== parts[i - 1])).toEqual(['Every day', 'Money', 'Reports', 'Administration']);
  });

  it('shows only what somebody may open', () => {
    expect(names('cashier', 'pos.sales', 'finance.transactions.view_own', 'finance.shifts.view_own')).toEqual(['Till', 'Sales', 'Shifts']);
    expect(names('pharmacist', 'inventory.low_stock')).toEqual(['Stock']);
    expect(names('pharmacist', 'reports.cash_flow')).toEqual(['Cash Flow']);
    expect(names('pharmacist', 'reports.profit_loss', 'inventory.stock_ledger')).toEqual(['Profit & Loss', 'Stock Ledger']);
    expect(names('cashier')).toEqual([]);
  });

  it('keeps its last part for administrators, whatever else somebody may do', () => {
    expect(names('pharmacist', ...ALL_PERMISSION_KEYS)).toEqual(names('admin').filter((name) => !['Users', 'Audit Log', 'Computers', 'Settings'].includes(name)));
  });

  it('gives a new cashier the till first', () => {
    const cashier = { role: 'cashier' as const, permissions_json: null, perm_finance: 0, perm_inventory: 0, perm_reports: 0 };
    expect(pagesFor('cashier', resolvePermissions(cashier))[0].name).toBe('Till');
  });

  it('knows which entry a page belongs to', () => {
    expect(pageOf('/')?.name).toBe('Home');
    expect(pageOf('/inventory/quick-entry')?.name).toBe('Stock');
    expect(pageOf('/inventoryx')).toBeUndefined();
  });

  it('leads to pages that exist', () => {
    const guarded = [...app.matchAll(/path="([^"]+)" element=\{<ProtectedRoute page="([^"]+)"/g)];
    for (const [, path, page] of guarded) expect(page).toBe(path);
    expect(['/', ...guarded.map(([, path]) => path)].sort()).toEqual(MENU.map(({ path }) => path).sort());
  });
});

describe('the tours', () => {
  it.each(TOURS.map((tour) => [tour.id, tour] as const))('%s points only to what is on a screen', (_id, tour) => {
    expect(app).toContain(`path="${tour.route}"`);
    if (tour.tab) expect(screens).toContain(`<TabsContent value="${tour.tab}"`);
    for (const { target } of tour.steps) if (target) expect(screens).toContain(target.slice(1, -1));
  });
});
