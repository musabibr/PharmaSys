import { periodBefore, sameDaysLastMonth } from '@core/common/periods';

it.each([
  ['a day with the same weekday', '2026-12-24', '2026-12-24', '2026-12-17', '2026-12-17'],
  ['also the first of a month', '2026-12-01', '2026-12-01', '2026-11-24', '2026-11-24'],
  ['a week with the week before', '2026-12-18', '2026-12-24', '2026-12-11', '2026-12-17'],
  ['a month so far with the same days', '2026-12-01', '2026-12-24', '2026-11-01', '2026-11-24'],
  ['a whole month with the whole one before', '2026-11-01', '2026-11-30', '2026-10-01', '2026-10-31'],
  ['February with January', '2027-02-01', '2027-02-28', '2027-01-01', '2027-01-31'],
  ['30 days of March with all of February', '2027-03-01', '2027-03-30', '2027-02-01', '2027-02-28'],
  ['January with the December before', '2027-01-01', '2027-01-10', '2026-12-01', '2026-12-10'],
  ['any other days with as many right before', '2026-11-15', '2026-12-05', '2026-10-25', '2026-11-14'],
])('compares %s', (_what, from, to, before, until) => {
  expect(periodBefore({ from, to })).toEqual({ from: before, to: until });
});

it.each([
  ['2027-01-01', '2026-12-01', '2026-12-01'],
  ['2026-12-25', '2026-11-01', '2026-11-25'],
  ['2027-03-31', '2027-02-01', '2027-02-28'],
])('finds the same days of the month before %s', (day, from, to) => {
  expect(sameDaysLastMonth(day)).toEqual({ from, to });
});
