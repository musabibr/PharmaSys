/** Who is asking, and are they allowed to? */

import type { Request, Response, NextFunction, RequestHandler } from 'express';
import type { UserPublic } from '../../core/types/models';
import { PermissionError, SessionExpiredError } from '../../core/types/errors';
import { resolvePermissions, hasPermission, hasAnyPermission } from '../../core/common/permissions';
import type { PermissionKey } from '../../core/common/permissions';
import type { Sessions } from '../rest/sessions';

declare global {
  namespace Express {
    interface Request {
      /** The logged-in user, read again for every request. */
      user?: UserPublic;
      sessionToken?: string;
    }
  }
}

/** Works out who is asking. It turns nobody away, that is up to requireAuth. */
export function identify(sessions: Sessions): RequestHandler {
  return async (req, _res, next) => {
    req.sessionToken = req.get('authorization')?.match(/^Bearer (.+)$/)?.[1] ?? req.get('x-session-token');
    if (req.sessionToken) req.user = await sessions.user(req.sessionToken);
    next();
  };
}

/** Middleware: someone must be logged in. */
export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
  next(req.user ? undefined : new SessionExpiredError());
}

/** Middleware factory: requires auth + a specific micro-permission (admin bypasses). */
export function requireMicroPerm(permission: PermissionKey) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    requireAuth(req, _res, (err) => {
      if (err) { next(err); return; }
      const user = req.user!;
      const perms = resolvePermissions(user);
      if (!hasPermission(user.role, perms, permission)) {
        next(new PermissionError('You do not have permission for this action.'));
        return;
      }
      next();
    });
  };
}

/** Middleware factory: requires auth + any of the given micro-permissions (admin bypasses). */
export function requireAnyMicroPerm(permissions: PermissionKey[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    requireAuth(req, _res, (err) => {
      if (err) { next(err); return; }
      const user = req.user!;
      const perms = resolvePermissions(user);
      if (!hasAnyPermission(user.role, perms, permissions)) {
        next(new PermissionError('You do not have permission for this action.'));
        return;
      }
      next();
    });
  };
}

/** Middleware factory: requires auth + admin role. */
export function requireAdmin(req: Request, _res: Response, next: NextFunction): void {
  requireAuth(req, _res, (err) => {
    if (err) { next(err); return; }
    if (req.user!.role !== 'admin') {
      next(new PermissionError('Admin access required.'));
      return;
    }
    next();
  });
}
