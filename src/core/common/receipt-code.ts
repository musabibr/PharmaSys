/**
 * The number of a sale, TXN-20261221-0014, as the barcode of its receipt:
 * 202612210014. Digits only, because they are typed the same whatever language
 * the keyboard is set to.
 */
import { isCanonicalISODate, toAsciiDigits } from './dates';

const isDay = (digits: string) => isCanonicalISODate(digits.replace(/^(\d{4})(\d\d)(\d\d)$/, '$1-$2-$3'));

/** What the barcode of a sale's receipt says. A return has none: its receipt shows the one of the sale. */
export function receiptCode(number: string): string | null {
  const [, day, count] = /^TXN-(\d{8})-(\d{4,6})$/.exec(number) ?? [];
  return day ? day + count.padStart(count.length + (count.length % 2), '0') : null;
}

/** The number in a scanned receipt, or in one that is typed, or null. */
export function receiptNumber(text: string): string | null {
  const typed = toAsciiDigits(text).trim().toUpperCase();
  const [, kind = 'TXN', day, count] = /^(?:(TXN|RTN)-)?(\d{8})-?(\d{4,6})$/.exec(typed) ?? [];
  if (!day || !isDay(day) || !Number(count)) return null;
  const number = `${kind}-${day}-${String(Number(count)).padStart(4, '0')}`;
  // Many products have a barcode of 13 digits.
  return /^\d+$/.test(typed) && receiptCode(number) !== typed ? null : number;
}

/** The day in the number: 2026-12-21. */
export const numberDay = (number: string): string => number.replace(/^\D*(\d{4})(\d\d)(\d\d)-\d+$/, '$1-$2-$3');

/** The end of the number, which is enough at the counter: 0014. */
export const shortNumber = (number: string): string => /-(\d+)$/.exec(number)?.[1] ?? number;
