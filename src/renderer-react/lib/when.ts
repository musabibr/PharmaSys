import { dayText, timeText, todayLocalISO } from '../../core/common/dates';

export { dayText, timeText };

/** As short as it can be: the time of today, or day and time without the year. */
export function whenText(iso: string | null | undefined): string {
  if (!iso) return '';
  return iso.startsWith(todayLocalISO()) ? timeText(iso) : `${dayText(iso).slice(0, 5)} ${timeText(iso)}`.trim();
}
