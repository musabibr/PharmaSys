/**
 * Shared constants used across the application.
 */

export const PAGINATION = {
  DEFAULT_LIMIT: 20,
  MAX_LIMIT: 100,
  MIN_LIMIT: 1,
} as const;

/** Settings key: this database has been through the one-time correction of past records. */
export const CORRECTION_FLAG = 'past_records_corrected';
