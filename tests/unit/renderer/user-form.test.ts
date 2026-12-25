/** The form for a user: what it opens with, and what of it is saved. */
import { emptyForm, formOf, savedForm, withRole } from '../../../src/renderer-react/components/admin/user-form';
import { seenBy } from '../../../src/renderer-react/lib/menu';
import { ALL_PERMISSION_KEYS, resolvePermissions, type PermissionKey } from '../../../src/core/common/permissions';
import { PRESETS, RIGHTS, give, presetOf, take } from '../../../src/core/common/rights';
import type { User } from '../../../src/renderer-react/api/types';

const user = (over: Partial<User> = {}): User => ({
  id: 2, username: 'sara', full_name: 'Sara', role: 'cashier', perm_finance: 0, perm_inventory: 0, perm_reports: 0,
  permissions_json: null, is_active: 1, must_change_password: 0, created_at: '', updated_at: '', ...over,
});
const preset = (id: string) => PRESETS.find((one) => one.id === id)!.permissions;

it('starts a new user as a cashier', () => {
  expect(emptyForm()).toMatchObject({ role: 'cashier' });
  expect(presetOf(emptyForm().permissions)?.id).toBe('cashier');
});

describe('saving without having touched anything', () => {
  const lists: PermissionKey[][] = [[], ['pos.sales'], ['pos.found', 'inventory.batches.view', 'finance.shifts.view_own'], [...ALL_PERMISSION_KEYS].reverse()];
  const saved = lists.map((list) => ({ permissions_json: JSON.stringify(list) }));
  const old = Array.from({ length: 8 }, (_, i) => ({ perm_finance: i & 1, perm_inventory: (i >> 1) & 1, perm_reports: (i >> 2) & 1 }));

  it.each((['admin', 'pharmacist', 'cashier'] as const).flatMap((role) => [...saved, ...old].map((rights) => [role, JSON.stringify(rights), rights] as const)))(
    'changes nothing for a %s with %s', (role, _text, rights) => {
      const opened = user({ role, ...rights });
      expect(savedForm(opened, formOf(opened), false)).toBeNull();
      expect(savedForm(opened, formOf(opened), true)).toBeNull();
    });

  it('changes nothing either when a sentence is ticked and unticked again', () => {
    const needed = RIGHTS.filter(({ id }) => ['sell', 'stock', 'see-invoices'].includes(id)).flatMap(({ keys }) => keys);
    const opened = user({ permissions_json: JSON.stringify(needed) });
    let form = formOf(opened);
    for (const { id, keys } of RIGHTS) {
      if (keys.some((key) => form.permissions.has(key))) continue;
      form = { ...form, permissions: take(give(form.permissions, id), id) };
    }
    expect(savedForm(opened, form, false)).toBeNull();
  });
});

it('sends only what was changed, so that old users stay as they are when they get another name', () => {
  const opened = user({ perm_inventory: 1 });
  expect(savedForm(opened, { ...formOf(opened), full_name: 'Sara Ali ' }, false)).toEqual({ full_name: 'Sara Ali', before: { full_name: 'Sara' } });
});

it('never changes the own role, nor switches oneself off', () => {
  const opened = user({ role: 'admin' });
  expect(savedForm(opened, { ...formOf(opened), role: 'cashier', is_active: false }, true)).toBeNull();
});

describe('another role', () => {
  it('comes with what is usual for it, as long as nothing special was ticked', () => {
    const form = withRole(emptyForm(), 'pharmacist');
    expect(form.permissions).toEqual(preset('pharmacist'));
    const special = { ...form, permissions: take(form.permissions, 'count') };
    expect(withRole(special, 'cashier').permissions).toEqual(special.permissions);
  });

  it('gives somebody who was administrator no more than a cashier has', () => {
    const boss = user({ role: 'admin', perm_finance: 1, perm_inventory: 1, perm_reports: 1 });
    const changes = savedForm(boss, withRole(formOf(boss), 'cashier'), false)!;
    expect(changes.role).toBe('cashier');
    expect(new Set(changes.permissions)).toEqual(preset('cashier'));
    expect(new Set(savedForm(boss, withRole(formOf(boss), 'pharmacist'), false)!.permissions)).toEqual(preset('pharmacist'));
  });

  it('keeps the ticks while one looks at what an administrator is', () => {
    const special = { ...emptyForm(), permissions: new Set<PermissionKey>(['pos.sales']) };
    expect(withRole(withRole(special, 'admin'), 'cashier').permissions).toEqual(special.permissions);
  });

  it('says nothing about permissions for an administrator, who may do everything', () => {
    expect(savedForm(user(), withRole(formOf(user()), 'admin'), false)).toEqual({ role: 'admin', before: { role: 'cashier' } });
  });
});

describe('what somebody sees', () => {
  it('is the menu, and whether only the own records are in it', () => {
    expect(seenBy('cashier', new Set(preset('cashier')))).toEqual(['Till', 'own sales', 'own shifts']);
    expect(seenBy('cashier', give(preset('cashier'), 'everybody'))).toEqual(['Home', 'Till', 'Sales', 'Exchanges', 'Shifts']);
    expect(seenBy('admin', new Set())).toHaveLength(10);
    expect(seenBy('cashier', resolvePermissions(user()))).toEqual(['Till', 'own sales', 'own exchanges', 'own shifts']);
  });
});
