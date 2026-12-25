/** The time at which a paper list was counted, as people type it. */
import { readTypedTime } from '@core/common/dates';

it.each([
  ['9', '09:00', '21:00'], ['930', '09:30', '21:30'], ['0930', '09:30', '21:30'], ['9.30', '09:30', '21:30'], ['14:30', '14:30', null],
  ['1430', '14:30', null], ['٢:١٥', '02:15', '14:15'], ['2 pm', '14:00', null], ['2:15 م', '14:15', null], ['12 ص', '00:00', null],
  ['12 pm', '12:00', null], ['12', '12:00', null], ['0:05', '00:05', null], [' 23:59 ', '23:59', null],
])('reads %s', (text, time, orLater) => {
  expect(readTypedTime(text)).toEqual({ time, orLater });
});

it.each(['', '24', '9:7', '9:75', '14 pm', '0 am', 'noon', '12345', '-3'])('does not take "%s" for one', (text) => {
  expect(readTypedTime(text)).toBeNull();
});
