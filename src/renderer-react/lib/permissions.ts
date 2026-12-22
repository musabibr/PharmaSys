/**
 * Micro-permissions for the renderer. One list for both sides: this used to be
 * a hand-kept copy of the core module and had drifted from it (missing keys in
 * the type, and one default permission the server grants).
 */
export {
  ALL_PERMISSION_KEYS,
  PERMISSION_REGISTRY,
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
