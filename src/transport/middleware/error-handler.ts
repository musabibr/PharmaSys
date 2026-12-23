/**
 * Unified error handler — maps AppError subclasses to:
 *   - IPC: { success: false, error, code, statusCode }
 *   - REST: HTTP response with matching status code + JSON body
 */

import type { Request, Response, NextFunction } from 'express';
import {
  AppError, ValidationError, NotFoundError,
  AuthenticationError, PermissionError, ConflictError,
} from '../../core/types/errors';
import { translateSqlError } from '../../core/common/sql-errors';

export interface IpcErrorResponse {
  success: false;
  error: string;
  code: string;
  statusCode: number;
  field?: string;
}

export interface IpcSuccessResponse<T = unknown> {
  success: true;
  data: T;
}

export type IpcResponse<T = unknown> = IpcSuccessResponse<T> | IpcErrorResponse;

/** Converts any thrown value into a typed IPC error response. */
export function toIpcError(err: unknown): IpcErrorResponse {
  // Last-chance translation: a UNIQUE-constraint violation that no service
  // caught is a user error, not a server fault — without this it reaches the
  // generic branch below and becomes an unactionable "unexpected error" in a
  // packaged build (audit H7). Services translate it closer to the cause
  // where they can; this is the safety net for the ones that don't.
  const e = translateSqlError(err);

  if (e instanceof ValidationError) {
    return { success: false, error: e.message, code: e.code, statusCode: 400, field: e.field };
  }
  if (e instanceof AppError) {
    return { success: false, error: e.message, code: e.code, statusCode: e.statusCode };
  }
  console.error('[IPC Error]', e);
  if (process.env.NODE_ENV !== 'production') {
    const msg = e instanceof Error ? e.message : 'An unexpected error occurred';
    return { success: false, error: msg, code: 'INTERNAL_ERROR', statusCode: 500 };
  }
  return { success: false, error: 'An unexpected error occurred', code: 'INTERNAL_ERROR', statusCode: 500 };
}

/**
 * Wraps a service call for safe IPC handler use.
 * Returns the handler's raw result on success (matching legacy secureHandler behaviour).
 * On error, returns { success: false, error, code, statusCode }.
 */
export async function safeIpc<T>(
  fn: () => T | Promise<T>
): Promise<T | IpcErrorResponse> {
  try {
    return await fn();
  } catch (err) {
    return toIpcError(err);
  }
}

/** Express error-handling middleware — must be registered LAST. */
export function expressErrorHandler(
  rawErr: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
): void {
  // Same last-chance constraint translation as toIpcError — both transports
  // must agree, or the same failure reads differently over REST than IPC.
  const err = translateSqlError(rawErr);

  if (err instanceof ValidationError) {
    res.status(400).json({ error: err.message, code: err.code, field: err.field });
    return;
  }
  if (err instanceof NotFoundError) {
    res.status(404).json({ error: err.message, code: err.code });
    return;
  }
  if (err instanceof AuthenticationError) {
    res.status(401).json({ error: err.message, code: err.code });
    return;
  }
  if (err instanceof PermissionError) {
    res.status(403).json({ error: err.message, code: err.code });
    return;
  }
  if (err instanceof ConflictError) {
    res.status(409).json({ error: err.message, code: err.code });
    return;
  }
  if (err instanceof AppError) {
    res.status(err.statusCode).json({ error: err.message, code: err.code });
    return;
  }
  const status = (err as { status?: unknown } | null)?.status;
  if (status === 413) {
    res.status(413).json({ error: 'Request payload too large', code: 'PAYLOAD_TOO_LARGE' });
    return;
  }
  if (typeof status === 'number' && status >= 400 && status < 500) {
    res.status(status).json({ error: 'The request could not be read', code: 'INVALID_REQUEST' });
    return;
  }
  console.error('[REST Error]', err);
  const msg = process.env.NODE_ENV !== 'production' && err instanceof Error
    ? err.message
    : 'An unexpected error occurred';
  res.status(500).json({ error: msg, code: 'INTERNAL_ERROR' });
}
