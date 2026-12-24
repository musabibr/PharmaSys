import { resolvePermissions, hasPermission } from './permissions';
import { PermissionError } from '../types/errors';

/** The user fields the check reads (UserPublic has them all). */
type CheckedUser = Parameters<typeof resolvePermissions>[0] & { role: string };

/**
 * Import rows that replace the details and price of an existing product edit
 * it, so they need the same permissions as doing that in Inventory. Rows that
 * only add products and stock need nothing more than the import's own.
 */
export function assertImportAllowed(user: CheckedUser, items: unknown): void {
  if (!Array.isArray(items) || !items.some((item) => !!item?.update)) return;
  const permissions = resolvePermissions(user);
  if (!hasPermission(user.role, permissions, 'inventory.products.manage') || !hasPermission(user.role, permissions, 'inventory.batches.manage')) {
    throw new PermissionError('Updating existing products needs permission to manage products and batches');
  }
}
