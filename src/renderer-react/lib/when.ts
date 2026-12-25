import { dayText, localTimestamp, timeText, todayLocalISO } from '../../core/common/dates';

export { dayText, timeText };

/** Day and time: 24/12/2026 20:04. Also of a moment in UTC, as JavaScript writes it ("…T18:04:00.000Z"). */
export function momentText(at: string | null | undefined): string {
  if (!at) return '';
  const local = at.endsWith('Z') ? localTimestamp(new Date(at)) : at;
  return `${dayText(local)} ${timeText(local)}`.trim();
}

/** When something is printed. */
export const nowText = (): string => momentText(localTimestamp(new Date()));

/** As short as it can be: the time of today, or day and time without the year. */
export function whenText(iso: string | null | undefined): string {
  if (!iso) return '';
  return iso.startsWith(todayLocalISO()) ? timeText(iso) : `${dayText(iso).slice(0, 5)} ${timeText(iso)}`.trim();
}

/** From when to when. The second day is written only if it is another one; without an end it is the beginning alone. */
export function periodText(from: string, to?: string | null): string {
  if (!to) return momentText(from);
  return `${momentText(from)} – ${to.slice(0, 10) === from.slice(0, 10) ? timeText(to) : momentText(to)}`;
}

/** The month of a day: 09/2028. */
export const monthText = (iso: string): string => dayText(iso).slice(3);

/** With the day of the week in the user's language: Friday 25/12/2026. */
export function weekdayText(day: Date, language: string): string {
  return `${day.toLocaleDateString(language === 'ar' ? 'ar' : 'en', { weekday: 'long' })} ${dayText(localTimestamp(day))}`;
}
