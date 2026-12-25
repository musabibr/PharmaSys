/** An update gives and takes nothing: everybody may do exactly what they could do before. */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { MigrationRepository } from '@core/repositories/sql/migration.repository';
import { ALL_PERMISSION_KEYS, hasPermission, resolvePermissions, type PermissionKey } from '@core/common/permissions';
import type { UserPublic } from '@core/types/models';
import { formOf, savedForm } from '../../src/renderer-react/components/admin/user-form';
import { createTestContext, type TestContext } from '../helpers/test-db';
import { ADMIN } from '../helpers/till';

// Written out, not taken from the program: these are the rights of shops that are running.
const EVERYBODY = `pos.sales pos.held_sales pos.discounts pos.bank_transfer finance.transactions.view_own finance.transactions.return_own
  finance.shifts.view_own finance.shifts.manage finance.shifts.close finance.cash_exchanges.view_own`.split(/\s+/);
const INVENTORY = `products.view products.manage products.delete products.bulk_import batches.view batches.manage batches.damage batches.adjust
  categories.view categories.manage valuation reorder dead_capital expiry_alerts low_stock view_costs stock_ledger`.split(/\s+/).map((key) => `inventory.${key}`);
const FINANCE = `finance.transactions.view finance.transactions.view_own finance.transactions.return finance.transactions.return_own finance.transactions.void
  finance.expenses.view finance.expenses.manage finance.expenses.delete finance.expense_categories finance.cash_drops.view finance.cash_drops.manage
  finance.cash_exchanges.view finance.cash_exchanges.view_own finance.cash_exchanges.manage finance.shifts.view finance.shifts.view_own finance.shifts.manage
  finance.shifts.close finance.view_totals purchases.view purchases.manage purchases.edit purchases.pay purchases.delete purchases.suppliers.manage`.split(/\s+/);
const REPORTS = ['reports.cash_flow', 'reports.profit_loss', 'reports.dashboard'];

const SAVED: string[][] = [[], ['pos.sales', 'pos.held_sales'], ['inventory.batches.view', 'pos.found', 'finance.transactions.return'], [...ALL_PERMISSION_KEYS].reverse()];
const ROLES = ['admin', 'pharmacist', 'cashier'] as const;

interface Case { name: string; role: (typeof ROLES)[number]; perm_finance: number; perm_inventory: number; perm_reports: number; permissions_json: string | null; may: string[] }

const cases: Case[] = ROLES.flatMap((role) => Array.from({ length: 8 }, (_, bits) => {
  const [perm_finance, perm_inventory, perm_reports] = [bits & 1, (bits >> 1) & 1, (bits >> 2) & 1];
  const columns = { role, perm_finance, perm_inventory, perm_reports };
  const old = [...EVERYBODY, ...(perm_inventory ? INVENTORY : []), ...(perm_finance ? FINANCE : []), ...(perm_reports ? REPORTS : [])];
  return [
    { ...columns, name: `${role}-${bits}-old`, permissions_json: null, may: old },
    { ...columns, name: `${role}-${bits}-damaged`, permissions_json: '["pos.sal', may: old },
    ...SAVED.map((keys, i) => ({ ...columns, name: `${role}-${bits}-saved-${i}`, permissions_json: JSON.stringify([...keys, 'a.key.from.elsewhere']), may: keys })),
  ];
}).flat());

let ctx: TestContext;
let folder: string;

beforeEach(async () => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'pharmasys-rights-'));
  ctx = await createTestContext(path.join(folder, 'pharmasys.db'));
  for (const { name, role, perm_finance, perm_inventory, perm_reports, permissions_json } of cases) {
    await ctx.repos.base.run(
      `INSERT INTO users (username, password_hash, full_name, role, perm_finance, perm_inventory, perm_reports, permissions_json)
       VALUES (?, 'x:y', ?, ?, ?, ?, ?, ?)`, [name, name, role, perm_finance, perm_inventory, perm_reports, permissions_json]);
  }
});
afterEach(async () => { await ctx.destroy(); fs.rmSync(folder, { recursive: true, force: true }); });

const allUsers = async () => (await ctx.services.user.getAll()).filter((user) => cases.some(({ name }) => name === user.username));
const may = (user: UserPublic) => ALL_PERMISSION_KEYS.filter((key) => hasPermission(user.role, resolvePermissions(user), key));

function expectTheSame(users: UserPublic[]) {
  expect(users).toHaveLength(cases.length);
  for (const user of users) {
    const { role, may: could } = cases.find(({ name }) => name === user.username)!;
    const expected = role === 'admin' ? ALL_PERMISSION_KEYS : ALL_PERMISSION_KEYS.filter((key) => could.includes(key));
    expect({ user: user.username, may: may(user) }).toEqual({ user: user.username, may: expected });
  }
}

it('leaves the rights of every user alone when the program is updated', async () => {
  const rows = await ctx.repos.base.getAll('SELECT * FROM users ORDER BY id');
  await new MigrationRepository(ctx.repos.base, folder).initialise();
  await new MigrationRepository(ctx.repos.base, folder).initialise();
  expect(await ctx.repos.base.getAll('SELECT * FROM users ORDER BY id')).toEqual(rows);
  expectTheSame(await allUsers());
});

it('and when an administrator opens each of them, corrects the name and saves', async () => {
  for (const user of await allUsers()) {
    const opened = { ...user, permissions_json: user.permissions_json, must_change_password: 0 } as any;
    expect(savedForm(opened, formOf(opened), false)).toBeNull();
    const changes = savedForm(opened, { ...formOf(opened), full_name: 'Another Name' }, false)!;
    const saved = await ctx.services.user.update(user.id, changes as any, ADMIN);
    expect(saved).toEqual({ ...user, full_name: 'Another Name', updated_at: saved.updated_at });
  }
  expectTheSame(await allUsers());
});

it('saves exactly the permissions that are ticked', async () => {
  const [user] = (await allUsers()).filter(({ role }) => role === 'cashier') as any[];
  const permissions = new Set<PermissionKey>(['pos.found', 'inventory.batches.view']);
  const saved = await ctx.services.user.update(user.id, savedForm(user, { ...formOf(user), permissions }, false) as any, ADMIN);
  expect(may(saved)).toEqual(['inventory.batches.view', 'pos.found']);
});
