/** Expiry dates in words, so that nobody has to work out how long goods will last. */
import { EXPIRY_NOTES } from './labels';
import { daysBetweenISO, todayLocalISO } from '../../core/common/dates';
import { isExpired, isNoExpiry, normalizeExpiry } from '../../core/common/expiry';

/** Sell these first. */
export const SOON_DAYS = 90;
const IN_DAYS = 60;
const IN_MONTHS = 24;

const locale = (language: string) => (language === 'ar' ? 'ar-u-nu-latn' : 'en-GB');
const monthsOf = (iso: string) => Number(iso.slice(0, 4)) * 12 + Number(iso.slice(5, 7));

export type ExpiryTone = 'expired' | 'soon' | 'fine' | 'never';

export function expiryTone(iso: string, today = todayLocalISO()): ExpiryTone {
  if (isNoExpiry(iso)) return 'never';
  if (iso < today) return 'expired';
  return daysBetweenISO(today, iso) <= SOON_DAYS ? 'soon' : 'fine';
}

export const TONE_CLASS: Record<ExpiryTone, string> = {
  expired: 'text-destructive', soon: 'text-amber-700 dark:text-amber-400', fine: 'text-success', never: 'text-muted-foreground',
};

/** How far away a day is: "in 7 days", "in 15 months", "24 days ago". */
export function howFar(iso: string, language: string, today = todayLocalISO()): string {
  const words = new Intl.RelativeTimeFormat(locale(language), { numeric: 'auto' });
  const days = daysBetweenISO(today, iso);
  if (Math.abs(days) < IN_DAYS) return words.format(days, 'day');
  const months = monthsOf(iso) - monthsOf(today);
  return Math.abs(months) < IN_MONTHS ? words.format(months, 'month') : words.format(Math.trunc(months / 12), 'year');
}

/** The same as a text for t(), which says that goods have expired. */
export function lasts(iso: string, language: string): { text: string; values: { when: string } } {
  return { text: isExpired(iso) ? EXPIRY_NOTES.expired : EXPIRY_NOTES.lasts, values: { when: howFar(iso, language) } };
}

/** "September 2028" */
export function monthName(iso: string, language: string): string {
  return new Date(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, 1)
    .toLocaleDateString(locale(language), { month: 'long', year: 'numeric' });
}

/** What to say below the box while an expiry is typed, as a text for t(). `wrong` is shown in red. */
export function expiryNote(typed: string, language: string, busy: boolean): { text: string; values?: Record<string, string>; wrong?: boolean } {
  const iso = normalizeExpiry(typed);
  // "09/20" may be on its way to "09/2028".
  if (iso && !(busy && /^\d+\/20$/.test(typed))) {
    const values = { month: monthName(iso, language), when: howFar(iso, language) };
    return isExpired(iso)
      ? { text: EXPIRY_NOTES.passed, values, wrong: true }
      : { text: EXPIRY_NOTES.until, values };
  }
  const month = typed.slice(0, 2);
  if (/^(00|1[3-9]|[2-9]\d)/.test(typed)) return { text: EXPIRY_NOTES.noMonth, values: { month }, wrong: true };
  return { text: EXPIRY_NOTES.example, wrong: !busy && typed !== '' };
}
