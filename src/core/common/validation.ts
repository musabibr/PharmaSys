/**
 * Validation helpers — shared between services and transport layers.
 * All functions throw ValidationError on failure.
 */

import { ValidationError } from '../types/errors';

export const Validate = {
  requiredString(val: unknown, fieldName: string, maxLen = 255): string {
    if (!val || typeof val !== 'string' || !val.trim()) {
      throw new ValidationError(`${fieldName} is required`, fieldName);
    }
    if (val.trim().length > maxLen) {
      throw new ValidationError(`${fieldName} must be ${maxLen} characters or less`, fieldName);
    }
    return val.trim();
  },

  optionalString(val: unknown, fieldName: string, maxLen = 255): string | null {
    if (val == null || val === '') return null;
    if (typeof val !== 'string') throw new ValidationError(`${fieldName} must be a string`, fieldName);
    if (val.trim().length > maxLen) {
      throw new ValidationError(`${fieldName} must be ${maxLen} characters or less`, fieldName);
    }
    return val.trim();
  },

  positiveNumber(val: unknown, fieldName: string): number {
    const n = Number(val);
    if (!Number.isFinite(n) || n <= 0) {
      throw new ValidationError(`${fieldName} must be a positive number`, fieldName);
    }
    return n;
  },

  nonNegativeNumber(val: unknown, fieldName: string): number {
    const n = Number(val);
    if (!Number.isFinite(n) || n < 0) {
      throw new ValidationError(`${fieldName} must be a non-negative number`, fieldName);
    }
    return n;
  },

  positiveInteger(val: unknown, fieldName: string): number {
    const n = Number(val);
    if (!Number.isInteger(n) || n <= 0) {
      throw new ValidationError(`${fieldName} must be a positive integer`, fieldName);
    }
    return n;
  },

  /** Selling prices, totals and cash: SDG has no minor units, so never a fraction. */
  wholeAmount(val: unknown, fieldName: string): number {
    const n = val === '' || val == null ? NaN : Number(val);
    if (!Number.isInteger(n) || n < 0) {
      throw new ValidationError(`${fieldName} must be a whole amount of 0 or more`, fieldName);
    }
    return n;
  },

  percent(val: unknown, fieldName: string): number {
    const n = Number(val);
    if (!Number.isFinite(n) || n < 0 || n > 100) {
      throw new ValidationError(`${fieldName} must be between 0 and 100`, fieldName);
    }
    return n;
  },

  id(val: unknown, fieldName = 'ID'): number {
    // Accept numeric strings ("42") too — IDs arrive as strings from REST URL params,
    // query strings and form inputs. Still reject non-integers, <= 0, and non-numerics.
    const n = typeof val === 'string' ? Number(val.trim()) : val;
    if (typeof n !== 'number' || !Number.isInteger(n) || n <= 0) {
      throw new ValidationError(`Invalid ${fieldName}`, fieldName);
    }
    return n;
  },

  dateString(val: unknown, fieldName: string): string {
    if (!val || !/^\d{4}-\d{2}-\d{2}$/.test(String(val))) {
      throw new ValidationError(`${fieldName} must be a valid date (YYYY-MM-DD)`, fieldName);
    }
    const str = String(val);
    const d = new Date(str + 'T00:00:00Z');
    if (isNaN(d.getTime())) throw new ValidationError(`${fieldName} is not a valid date`, fieldName);
    // B7: the regex + isNaN check alone accepts calendar-invalid dates like
    // 2026-02-31 — JS's Date silently rolls it forward to 2026-03-03 instead
    // of returning Invalid Date. Round-tripping through toISOString() and
    // comparing catches the rollover.
    if (d.toISOString().slice(0, 10) !== str) {
      throw new ValidationError(`${fieldName} is not a valid calendar date`, fieldName);
    }
    return str;
  },

  futureDate(val: unknown, fieldName: string): string {
    const str = Validate.dateString(val, fieldName);
    const d = new Date(str + 'T00:00:00Z');
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    if (d < today) {
      throw new ValidationError(`${fieldName} must be a date in the future`, fieldName);
    }
    return str;
  },

  enum<T extends string>(val: unknown, allowed: readonly T[], fieldName: string): T {
    if (!allowed.includes(val as T)) {
      throw new ValidationError(`${fieldName} must be one of: ${allowed.join(', ')}`, fieldName);
    }
    return val as T;
  },

  passwordString(val: unknown, fieldName = 'Password'): string {
    if (!val || typeof val !== 'string' || val.trim().length < 8) {
      throw new ValidationError(`${fieldName} must be at least 8 characters`, fieldName);
    }
    return val;
  },

  escapeLike(str: string): string {
    return str.replace(/[%_\\]/g, '\\$&');
  },
} as const;
