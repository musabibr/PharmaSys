import { addDaysISO, daysBetweenISO } from './dates';

/** From a day to a day, both included. */
export interface Period { from: string; to: string }

/**
 * The days that a report is compared with: the same days of the month before
 * (all of it for a whole month), the same weekdays for up to a week, or else
 * as many days right before.
 */
export function periodBefore({ from, to }: Period): Period {
  const days = daysBetweenISO(from, to) + 1;
  if (days > 1 && from.endsWith('-01') && from.slice(0, 7) === to.slice(0, 7)) {
    const last = addDaysISO(from, -1);
    const isWhole = addDaysISO(to, 1).endsWith('-01');
    const day = isWhole || to.slice(8) > last.slice(8) ? last.slice(8) : to.slice(8);
    return { from: `${last.slice(0, 8)}01`, to: `${last.slice(0, 8)}${day}` };
  }
  const back = days <= 7 ? -7 : -days;
  return { from: addDaysISO(from, back), to: addDaysISO(to, back) };
}
