/**
 * Shared constants used across the application.
 */

export const PAGINATION = {
  DEFAULT_LIMIT: 20,
  MAX_LIMIT: 100,
  MIN_LIMIT: 1,
} as const;

/** What nobody has bought for so many days is hardly sold. */
export const HARDLY_SOLD_DAYS = 90;

/** Settings key: this database has been through the one-time correction of past records. */
export const CORRECTION_FLAG = 'past_records_corrected';

/** Settings key: the day since which everything that comes in without an invoice is written down. */
export const STOCK_RECORDED_FLAG = 'stock_recorded_since';
