import { toAsciiDigits } from '../../../core/common/dates';

/** The limits of a number box. A step of 0.001 takes three decimals, a whole one or none takes no decimals. */
export interface NumberRules {
  min?: number | string;
  max?: number | string;
  step?: number | string;
}

const isSet = (limit: number | string | undefined): limit is number | string => limit !== undefined && limit !== '';
const decimals = (value: number | string | undefined): number => (String(value ?? '').split('.')[1] ?? '').length;

/** What a box shows when somebody goes into it: nothing instead of 0, or the first digit would be typed next to it. */
export const shownOnEntering = (value: string): string => (value !== '' && Number(value) === 0 ? '' : value);

/**
 * What is kept of the typed text: the digits (Arabic ones too), a minus where the
 * number may be negative, and a point. Commas only group digits, so they go.
 */
export function typedNumber(input: string, { min, step }: NumberRules = {}): string {
  const text = toAsciiDigits(input).replace(/٫/g, '.').replace(/[^\d.-]/g, '');
  const minus = text.startsWith('-') && !(isSet(min) && Number(min) >= 0) ? '-' : '';
  const [whole, ...fraction] = text.replace(/-/g, '').split('.');
  const digits = whole.replace(/^0+(?=\d)/, '');
  if (!fraction.length) return minus + digits;
  // Without decimals the point stays where it was typed: 12.5 has to become 12, not 125.
  return `${minus}${digits || '0'}.${fraction.join('').slice(0, decimals(step))}`;
}

/** The number in a typed text, or nothing: "12" for "12.", "" for a lone minus. */
export const numberValue = (text: string): string => (/\d/.test(text) ? text.replace(/\.$/, '') : '');

/** The number that counts right now. While a box is empty that is still the saved one. */
export const countsAs = (text: string, saved: string): string => numberValue(text) || saved;

export const overMax = (text: string, max: NumberRules['max']): boolean => isSet(max) && Number(numberValue(text)) > Number(max);

/** Why a form can't be sent with this number, or an empty text. */
export function numberProblem(
  value: string,
  { min, max, step }: NumberRules,
  t: (text: string, values?: Record<string, unknown>) => string
): string {
  if (value === '') return '';
  if (isSet(min) && Number(value) < Number(min)) return t('Enter {{min}} or more', { min });
  if (isSet(max) && Number(value) > Number(max)) return t('Enter {{max}} or less', { max });
  if (!decimals(step) && !Number.isInteger(Number(value))) return t('Enter a whole number');
  return '';
}
