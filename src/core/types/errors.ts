/**
 * Custom error hierarchy for PharmaSys.
 * Transport layers map these to HTTP status codes / IPC error responses.
 */

import { dayText } from '../common/dates';

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(message: string, statusCode: number, code: string) {
    super(message);
    this.name = this.constructor.name;
    this.statusCode = statusCode;
    this.code = code;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/** 400 — Input validation failed */
export class ValidationError extends AppError {
  public readonly field?: string;

  constructor(message: string, field?: string) {
    super(message, 400, 'VALIDATION_ERROR');
    this.field = field;
  }
}

/** 400 — Goods could be ones that expired or were put aside. Ask for the date printed on them. */
export class ExpiryNeededError extends AppError {
  constructor(message: string) {
    super(message, 400, 'EXPIRY_NEEDED');
  }
}

/** 409 — A bank transfer that was taken for something else already. Can be confirmed (transfer_confirmed). */
export class TransferUsedError extends AppError {
  constructor(message: string) {
    super(message, 409, 'TRANSFER_USED');
  }
}

/** 400 — An invoice's total is far from what its lines add up to. Can be confirmed (force_confirm_mismatch). */
export class TotalMismatchError extends AppError {
  constructor(message: string) {
    super(message, 400, 'TOTAL_MISMATCH');
  }
}

/** 401 — Nobody is logged in, or no longer. Clients go back to the login page. */
export class SessionExpiredError extends AppError {
  constructor() {
    super('Your session has ended. Please log in again.', 401, 'SESSION_EXPIRED');
  }
}

/** 401 — Wrong username or password */
export class AuthenticationError extends AppError {
  constructor(message = 'Authentication required') {
    super(message, 401, 'AUTHENTICATION_ERROR');
  }
}

/** 403 — Authenticated but lacks permission */
export class PermissionError extends AppError {
  constructor(message = 'Insufficient permissions') {
    super(message, 403, 'PERMISSION_ERROR');
  }
}

/** 404 — Entity not found */
export class NotFoundError extends AppError {
  public readonly entity: string;
  public readonly entityId?: number | string;

  constructor(entity: string, entityId?: number | string) {
    const msg = entityId
      ? `${entity} with ID ${entityId} not found`
      : `${entity} not found`;
    super(msg, 404, 'NOT_FOUND');
    this.entity = entity;
    this.entityId = entityId;
  }
}

/** 409 — Optimistic locking conflict or duplicate */
export class ConflictError extends AppError {
  constructor(message: string) {
    super(message, 409, 'CONFLICT');
  }
}

/** 409 — The date of the main computer is wrong, or that of the last sale */
export class WrongClockError extends AppError {
  constructor({ now, last_sale }: { now: string; last_sale: string }) {
    super(`The main computer says it is ${dayText(now)}, but the last sale was on ${dayText(last_sale)}. Correct the date in Windows first.`, 409, 'WRONG_CLOCK');
  }
}

/** 422 — Business rule violation */
export class BusinessRuleError extends AppError {
  constructor(message: string) {
    super(message, 422, 'BUSINESS_RULE_ERROR');
  }
}

/** 500 — Internal / unexpected error */
export class InternalError extends AppError {
  constructor(message = 'An internal error occurred') {
    super(message, 500, 'INTERNAL_ERROR');
  }
}
