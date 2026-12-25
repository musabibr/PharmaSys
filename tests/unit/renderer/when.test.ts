/** Dates look the same everywhere, on every computer: 24/12/2026. */
import * as fs from 'fs';
import * as path from 'path';
import { dayText, momentText, monthText, periodText, timeText, weekdayText, whenText } from '@/lib/when';
import { localTimestamp, todayLocalISO } from '../../../src/core/common/dates';

it('writes the day first, with slashes, and the time with 24 hours', () => {
  expect(dayText('2026-12-24')).toBe('24/12/2026');
  expect(dayText('2026-12-24 20:04:11')).toBe('24/12/2026');
  expect(timeText('2026-12-24 20:04:11')).toBe('20:04');
  expect(momentText('2026-12-24 20:04:11')).toBe('24/12/2026 20:04');
  expect(momentText('2026-12-24')).toBe('24/12/2026');
  expect(monthText('2028-09-30')).toBe('09/2028');
});

it('has nothing to say about a date that is missing', () => {
  for (const text of [dayText, timeText, momentText, whenText]) expect(text(null)).toBe('');
});

it('writes a moment in UTC in the time of the shop', () => {
  const moment = new Date(2026, 11, 24, 23, 30);
  expect(momentText(moment.toISOString())).toBe('24/12/2026 23:30');
});

it('leaves out the day of today, and the year of other days', () => {
  expect(whenText(`${todayLocalISO()} 09:15:00`)).toBe('09:15');
  expect(whenText('2020-03-02 09:15:00')).toBe('02/03 09:15');
});

it('writes the second day only when it is another one', () => {
  expect(periodText('2026-12-23 15:02:11', '2026-12-23 21:56:00')).toBe('23/12/2026 15:02 – 21:56');
  expect(periodText('2026-12-31 20:00:00', '2027-01-01 02:10:00')).toBe('31/12/2026 20:00 – 01/01/2027 02:10');
  expect(periodText('2026-12-23 15:02:11', null)).toBe('23/12/2026 15:02');
});

it('names the day of the week in the language of the user, with the same date', () => {
  const day = new Date(2026, 11, 25, 6, 4);
  expect(weekdayText(day, 'en')).toBe('Friday 25/12/2026');
  expect(weekdayText(day, 'ar')).toBe('الجمعة 25/12/2026');
  expect(localTimestamp(day)).toBe('2026-12-25 06:04:00');
});

/** On an Arabic Windows these write Arabic digits and other separators, and a date box of the browser shows the month first. */
it('is the only way in which the screens write dates and amounts', () => {
  const root = path.resolve(__dirname, '../../../src/renderer-react');
  const allowed = [path.join('lib', 'when.ts'), path.join('components', 'ui', 'date-field.tsx')];
  const own = (fs.readdirSync(root, { recursive: true }) as string[]).filter((file) => /\.tsx?$/.test(file) && !allowed.includes(file)).flatMap((file) => (
    fs.readFileSync(path.join(root, file), 'utf8').split('\n')
      .map((line, i) => `${file}:${i + 1} ${line.trim()}`)
      // Also as it is stored: {item.last_generated_date}
      .filter((line) => /toLocale(Date|Time)String|toLocaleString\((\)|\[|undefined)|type="(date|time|month|datetime-local)"|(^|[>}( ])\$?\{[\w.?!]+_(date|at)( *(\?\?|\|\|)[^}]*)?\}/.test(line))));
  expect(own).toEqual([]);
});
