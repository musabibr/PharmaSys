/** When money is due, in words, so that nobody has to work it out from a date. */
import { howFar } from '@/lib/expiry-words';
import { DUE_NOTES } from '@/lib/labels';
import { daysBetweenISO, todayLocalISO } from '../../../core/common/dates';

export type DueTone = 'late' | 'soon' | 'later';

export const DUE_CLASS: Record<DueTone, string> = {
  late: 'text-destructive', soon: 'text-amber-700 dark:text-amber-400', later: 'text-muted-foreground',
};

/** An invoice is announced as many days ahead as it says. */
export function dueTone(due: string, alertDays: number, today = todayLocalISO()): DueTone {
  if (due < today) return 'late';
  return daysBetweenISO(today, due) <= alertDays ? 'soon' : 'later';
}

/** "9 days" */
export const daysInWords = (days: number, language: string): string =>
  new Intl.NumberFormat(language === 'ar' ? 'ar-u-nu-latn' : 'en-GB', { style: 'unit', unit: 'day', unitDisplay: 'long' }).format(days);

/** "9 days late" or "Due tomorrow", as a text for t(). */
export function dueWords(due: string, language: string, today = todayLocalISO()): { text: string; values: Record<string, string> } {
  return due < today
    ? { text: DUE_NOTES.late, values: { days: daysInWords(daysBetweenISO(due, today), language) } }
    : { text: DUE_NOTES.due, values: { when: howFar(due, language, today) } };
}
