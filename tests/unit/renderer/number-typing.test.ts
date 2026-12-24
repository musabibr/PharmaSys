/**
 * How a number is typed into a box. The boxes used to fight back: a 0 stayed in
 * front of the first digit, and an emptied box filled itself again.
 */
import * as fs from 'fs';
import * as path from 'path';
import { countsAs, numberProblem, numberValue, overMax, shownOnEntering, typedNumber } from '@/components/ui/number-typing';

const cost = { min: 0, step: 0.001 };
const money = { min: 0, step: 1 };
const percent = { step: 0.1 };

/** The text after each key, as in the box. */
const type = (keys: string, rules = {}, start = '') => [...keys].reduce((text, key) => typedNumber(text + key, rules), start);

describe('going into a box', () => {
  it('hides a 0, so that the first digit is not typed next to it', () => {
    expect(['0', '0.00', '-0'].map(shownOnEntering)).toEqual(['', '', '']);
    expect(type('25', money, shownOnEntering('0'))).toBe('25');
  });

  it('shows every other number, and an empty box stays empty', () => {
    expect(['1', '10', '0.5', '-3', ''].map(shownOnEntering)).toEqual(['1', '10', '0.5', '-3', '']);
  });
});

describe('typing', () => {
  it.each([
    ['25', '25'], ['0', '0'], ['05', '5'], ['000', '0'], ['12500', '12500'],
    ['12,500', '12500'], ['1 250', '1250'], ['5e3', '53'], ['+7', '7'], ['abc', ''], ['-5', '5'],
    ['٢٥', '25'], ['۱۲۳', '123'], ['١٬٢٥٠', '1250'],
  ])('money: %s gives %s', (keys, text) => expect(type(keys, money)).toBe(text));

  it.each([
    ['0.5', '0.5'], ['.5', '0.5'], ['0.05', '0.05'], ['1200.5', '1200.5'], ['١٢٫٥', '12.5'],
    ['1.2.3', '1.23'], ['0.12345', '0.123'], ['1,250.5', '1250.5'],
  ])('a unit cost: %s gives %s', (keys, text) => expect(type(keys, cost)).toBe(text));

  it('never turns 12.5 into 125 where only whole numbers count', () => {
    expect(type('12.5', money)).toBe('12.');
    expect(numberValue(type('12.5', money))).toBe('12');
    expect(numberValue(typedNumber('12.50 SDG', money))).toBe('12');
  });

  it('takes a minus only where less than nothing makes sense', () => {
    expect(type('-12.5', percent)).toBe('-12.5');
    expect(type('-3', { min: -90 })).toBe('-3');
    expect(type('-3', { min: 1 })).toBe('3');
    expect(type('5-', percent)).toBe('5');
  });

  it('knows the keys that mean nothing, which must not clear a selected number', () => {
    expect(['a', 'e', ',', ' ', '+', '-'].map((key) => typedNumber(key, money))).toEqual(['', '', '', '', '', '']);
    expect([['5', money], ['٥', money], ['.', cost], ['٫', cost], ['-', percent]].map(([key, rules]) => typedNumber(key as string, rules as object) !== '')).toEqual([true, true, true, true, true]);
  });

  it('takes a copied amount', () => {
    expect(typedNumber(' 12,500 SDG ', money)).toBe('12500');
    expect(typedNumber('1,250.750', cost)).toBe('1250.750');
  });
});

describe('what the screen is told', () => {
  it.each([['12.', '12'], ['0.', '0'], ['-', ''], ['', ''], ['-0.5', '-0.5'], ['0.0', '0.0'], ['7', '7']])('%s means "%s"', (text, value) => {
    expect(numberValue(text)).toBe(value);
  });

  it('counts the saved number while the box is empty', () => {
    expect(countsAs('', '1')).toBe('1');
    expect(countsAs('-', '4')).toBe('4');
    expect(countsAs('25', '1')).toBe('25');
    expect(countsAs('', '')).toBe('');
  });

  it('knows a number above the largest possible one', () => {
    expect(overMax('150', 100)).toBe(true);
    expect(overMax('100', '100')).toBe(false);
    expect(overMax('150', undefined)).toBe(false);
    expect(overMax('', 0)).toBe(false);
  });
});

describe('a form can not be sent with', () => {
  const t = (text: string, values?: Record<string, unknown>) => text.replace(/\{\{(\w+)\}\}/g, (_, key) => String(values?.[key]));
  const problem = (value: string, rules = {}) => numberProblem(value, rules, t);

  it('too little, too much or half a pound', () => {
    expect(problem('0', { min: 1 })).toBe('Enter 1 or more');
    expect(problem('29', { min: 1, max: '28' })).toBe('Enter 28 or less');
    expect(problem('12.5', money)).toBe('Enter a whole number');
  });

  it('but anything else is fine, also nothing', () => {
    expect(problem('', { min: 1 })).toBe('');
    expect(problem('28', { min: 1, max: 28 })).toBe('');
    expect(problem('12.5', cost)).toBe('');
    expect(problem('-5', percent)).toBe('');
  });
});

it('every number box of the screens is the shared one', () => {
  const dir = path.resolve(__dirname, '../../../src/renderer-react/components');
  const files = (at: string): string[] => fs.readdirSync(at, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(at, e.name)) : [path.join(at, e.name)]));
  const own = files(dir).filter((file) => /\.tsx$/.test(file) && !file.endsWith(path.join('ui', 'input.tsx')))
    .filter((file) => /<input\b[^>]*type="number"/.test(fs.readFileSync(file, 'utf8')));
  expect(own).toEqual([]);
});
