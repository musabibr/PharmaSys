/**
 * Micro-permissions for the renderer. One list for both sides: this used to be
 * a hand-kept copy of the core module and had drifted from it (missing keys in
 * the type, and one default permission the server grants).
 */
import type { PermissionKey } from '../../core/common/permissions';

export {
  ALL_PERMISSION_KEYS,
  PERMISSION_REGISTRY,
  STOCK_COUNT_PERMISSIONS,
  hasAnyPermission,
  hasPermission,
  resolvePermissions,
} from '../../core/common/permissions';
export type {
  PermissionEntry,
  PermissionGroup,
  PermissionKey,
  PermissionModule,
} from '../../core/common/permissions';

/** Each opens at least one tab of the Inventory page. */
export const INVENTORY_PAGE: PermissionKey[] = [
  'inventory.products.view', 'inventory.batches.view', 'inventory.expiry_alerts',
  'inventory.reorder', 'inventory.low_stock', 'inventory.dead_capital', 'inventory.stock_ledger',
];
