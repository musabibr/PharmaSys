import { addDaysISO, daysBetweenISO } from './dates';

/** From a day to a day, both included. */
export interface Period { from: string; to: string }

/** From the first of the month before to the same day of it, or its last one if it is shorter. */
export function sameDaysLastMonth(day: string): Period {
  const last = addDaysISO(`${day.slice(0, 8)}01`, -1);
  return { from: `${last.slice(0, 8)}01`, to: day.slice(8) > last.slice(8) ? last : `${last.slice(0, 8)}${day.slice(8)}` };
}

/**
 * The days that a report is compared with: the same days of the month before
 * (all of it for a whole month), the same weekdays for up to a week, or else
 * as many days right before.
 */
export function periodBefore({ from, to }: Period): Period {
  const days = daysBetweenISO(from, to) + 1;
  if (days > 1 && from.endsWith('-01') && from.slice(0, 7) === to.slice(0, 7)) {
    const before = sameDaysLastMonth(to);
    return addDaysISO(to, 1).endsWith('-01') ? { ...before, to: addDaysISO(from, -1) } : before;
  }
  const back = days <= 7 ? -7 : -days;
  return { from: addDaysISO(from, back), to: addDaysISO(to, back) };
}
