/**
 * The settings that are numbers: what counts while nothing is saved, and what
 * may be saved. The Settings page, the server and the screens all use this list.
 */
const limits = {
  default_markup_percent:           { fallback: 20, min: 0, max: 1000 },
  expiry_warning_days:              { fallback: 90, min: 0, max: 3650 },
  return_window_shifts:             { fallback: 2,  min: 1, max: 1000 },
  return_window_days:               { fallback: 7,  min: 1, max: 3650 },
  void_window_hours:                { fallback: 24, min: 1, max: 87600 },
  account_lockout_attempts:         { fallback: 5,  min: 1, max: 100 },
  account_lockout_duration_minutes: { fallback: 15, min: 1, max: 1440 },
  session_timeout_minutes:          { fallback: 0,  min: 0, max: 1440 }, // 0: never
  auto_backup_hours:                { fallback: 2,  min: 0, max: 168 },  // 0: off
  recurring_generation_hour:        { fallback: 0,  min: 0, max: 23 },
  buy_for_days:                     { fallback: 30, min: 1, max: 365 },
  daily_count_products:             { fallback: 0,  min: 0, max: 500 },  // 0: off
  cash_exchange_min_threshold:      { fallback: 0,  min: 0, max: 1e12 },
  cash_reserve_amount:              { fallback: 0,  min: 0, max: 1e12 },
} as const;

export type NumberSetting = keyof typeof limits;

export function isNumberSetting(key: string): key is NumberSetting {
  return Object.prototype.hasOwnProperty.call(limits, key);
}

/** The number a saved text stands for, or the default if there is none or it makes no sense. */
export function numberSetting(key: NumberSetting, saved: string | null | undefined): number {
  const { fallback, min, max } = limits[key];
  const n = saved?.trim() ? Number(saved) : NaN;
  return n >= min && n <= max ? n : fallback;
}

/** The limits a new value breaks, or null if it can be saved. */
export function brokenLimits(key: NumberSetting, value: string): { min: number; max: number } | null {
  const { min, max } = limits[key];
  const n = value.trim() ? Number(value) : NaN;
  return Number.isInteger(n) && n >= min && n <= max ? null : { min, max };
}
