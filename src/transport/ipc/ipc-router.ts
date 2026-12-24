/**
 * IPC Router — TypeScript equivalent of secureHandler() in main.js.
 *
 * Provides type-safe handler registration with auth/role/permission guards.
 * Used by platform/electron/main.ts to wire up the new service layer.
 */

import type { IpcMain } from 'electron';
import type { UserPublic } from '../../core/types/models';
import { safeIpc, toIpcError } from '../middleware/error-handler';
import { MAX_REQUEST_BYTES } from '../limits';
import { PermissionError, SessionExpiredError } from '../../core/types/errors';
import { resolvePermissions, hasPermission, hasAnyPermission } from '../../core/common/permissions';
import type { PermissionKey } from '../../core/common/permissions';

export interface IpcHandlerOptions {
  /** If false, the handler runs without an authenticated user. Default: true */
  requireAuth?: boolean;
  /** Admin-only. If set, user role must be 'admin'. */
  adminOnly?: boolean;
  /** Micro-permission key that the user must have (admin bypasses). */
  permission?: PermissionKey;
  /** Any of these micro-permission keys — user needs at least one (admin bypasses). */
  anyPermission?: PermissionKey[];
}

type GetCurrentUser = () => Promise<UserPublic | null>;

export class IpcRouter {
  constructor(
    private readonly ipcMain: IpcMain,
    private readonly getCurrentUser: GetCurrentUser
  ) {}

  /**
   * Register an IPC handler with auth guards.
   *
   * @param channel  IPC channel name (e.g., 'products:getAll')
   * @param handler  Function that receives the current user + payload args
   * @param options  Auth options
   */
  handle<TArgs extends unknown[], TResult>(
    channel: string,
    handler: (user: UserPublic | null, ...args: TArgs) => TResult | Promise<TResult>,
    options: IpcHandlerOptions = {}
  ): void {
    const {
      requireAuth = true,
      adminOnly = false,
      permission,
      anyPermission,
    } = options;

    this.ipcMain.handle(channel, async (_event, ...args: TArgs) => {
      // Payload size guard. Measure per-arg and short-circuit once over the limit,
      // so we don't fully serialize large payloads on every call. Binary args (ArrayBuffer /
      // TypedArray / Buffer) are measured by byteLength — JSON.stringify turns them into "{}"
      // and would let multi-MB binary payloads slip past the guard.
      try {
        let payloadSize = 0;
        for (const a of args) {
          if (a instanceof ArrayBuffer) payloadSize += a.byteLength;
          else if (ArrayBuffer.isView(a)) payloadSize += (a as ArrayBufferView).byteLength;
          else if (typeof a === 'string') payloadSize += a.length;
          else if (a != null) payloadSize += JSON.stringify(a).length;
          if (payloadSize > MAX_REQUEST_BYTES) break;
        }
        if (payloadSize > MAX_REQUEST_BYTES) {
          return { success: false, error: 'Request payload too large', code: 'PAYLOAD_TOO_LARGE', statusCode: 413 };
        }

        const user = await this.getCurrentUser();

        if (requireAuth && !user) {
          return toIpcError(new SessionExpiredError());
        }

        if (adminOnly && user && user.role !== 'admin') {
          return toIpcError(new PermissionError('Admin access required.'));
        }

        // Micro-permission check (single)
        if (permission && user) {
          const perms = resolvePermissions(user);
          if (!hasPermission(user.role, perms, permission)) {
            return toIpcError(new PermissionError('You do not have permission for this action.'));
          }
        }

        // Micro-permission check (any of)
        if (anyPermission && anyPermission.length > 0 && user) {
          const perms = resolvePermissions(user);
          if (!hasAnyPermission(user.role, perms, anyPermission)) {
            return toIpcError(new PermissionError('You do not have permission for this action.'));
          }
        }

        return await safeIpc(() => handler(user, ...args));
      } catch (err) {
        return toIpcError(err);
      }
    });
  }
}
