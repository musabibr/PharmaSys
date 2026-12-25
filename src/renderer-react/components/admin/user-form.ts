import { changesOf, type Edited } from '../../../core/common/edits';
import { ALL_PERMISSION_KEYS, resolvePermissions, type PermissionKey } from '../../../core/common/permissions';
import { PRESETS, presetOf } from '../../../core/common/rights';
import type { User, UserRole } from '../../api/types';

export interface UserFormState {
  username: string;
  full_name: string;
  password: string;
  role: UserRole;
  /** Of an administrator they are not shown, and count for nothing. */
  permissions: ReadonlySet<PermissionKey>;
  is_active: boolean;
}

const usualFor = (role: 'cashier' | 'pharmacist') => PRESETS.find((one) => one.id === role)!.permissions;

export const emptyForm = (): UserFormState =>
  ({ username: '', full_name: '', password: '', role: 'cashier', permissions: usualFor('cashier'), is_active: true });

export const formOf = (user: User): UserFormState => ({
  username: user.username, full_name: user.full_name, password: '', role: user.role, is_active: user.is_active === 1,
  // Whoever stops being an administrator starts with little.
  permissions: user.role === 'admin' ? usualFor('cashier') : resolvePermissions(user),
});

/** Another role brings what is usual for it, unless somebody has ticked something special. */
export function withRole(form: UserFormState, role: UserRole): UserFormState {
  const usual = ['cashier', 'pharmacist'].includes(presetOf(form.permissions)?.id ?? '');
  return { ...form, role, ...(role !== 'admin' && usual && { permissions: usualFor(role) }) };
}

/** In the order of the list, so that the same permissions are always saved in the same way. */
export const permissionList = (form: UserFormState): PermissionKey[] => ALL_PERMISSION_KEYS.filter((key) => form.permissions.has(key));

/** What has to be sent for a user who was edited, or null if nothing was changed. */
export function savedForm(user: User, form: UserFormState, isSelf: boolean): (Partial<User> & { permissions?: PermissionKey[] } & Edited) | null {
  const opened = { ...user, permissions: [...resolvePermissions(user)] };
  const changes = changesOf(opened, {
    full_name: form.full_name.trim(),
    ...(form.role !== 'admin' && !(isSelf && user.role === 'admin') && { permissions: permissionList(form) }),
    ...(!isSelf && { role: form.role, is_active: form.is_active ? 1 : 0 }),
  });
  // Another role is saved together with the permissions that are ticked, also if they are the ones from before.
  if (changes?.role && changes.role !== 'admin') changes.permissions = permissionList(form);
  return changes;
}
