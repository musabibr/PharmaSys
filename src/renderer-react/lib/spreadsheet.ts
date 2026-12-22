import { endOfMonthISO, normalizeExpiry } from '../../core/common/expiry';

/**
 * An expiry cell as it is stored (last day of the month), '' when blank, or the
 * text itself when it can't be read, so the row gets flagged.
 */
export function expiryFromCell(value: unknown): string {
  if (value instanceof Date) {
    // xlsx reads dates a few seconds early in time zones whose offset had
    // seconds in it in 1900 (Khartoum: 8 s), which turned 1 June into 31 May.
    return normalizeExpiry(new Date(Math.round(value.getTime() / 60_000) * 60_000));
  }
  const text = String(value ?? '').trim();
  if (/^\d{5}$/.test(text)) {
    const day = new Date((Number(text) - 25_569) * 86_400_000); // Excel's day number
    return endOfMonthISO(day.getUTCFullYear(), day.getUTCMonth() + 1);
  }
  return normalizeExpiry(text) || text;
}
