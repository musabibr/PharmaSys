import { brokenLimits, isNumberSetting, numberSetting } from '@core/common/number-settings';

it('reads what is saved', () => {
  expect(numberSetting('default_markup_percent', '35')).toBe(35);
  expect(numberSetting('default_markup_percent', '0')).toBe(0); // not the default
  expect(numberSetting('auto_backup_hours', '0')).toBe(0);
});

it('uses the default for what is missing or makes no sense', () => {
  for (const saved of [null, undefined, '', ' ', 'abc', '0', '-3', '101', 'Infinity']) {
    expect(numberSetting('account_lockout_attempts', saved)).toBe(5);
  }
  expect(numberSetting('auto_backup_hours', '1000')).toBe(2); // longer than a timer can wait
});

it('accepts whole numbers within the limits only', () => {
  for (const value of ['1', '5', '100', ' 7 ']) expect(brokenLimits('account_lockout_attempts', value)).toBeNull();
  for (const value of ['', 'abc', '0', '101', '2.5', '-1']) {
    expect(brokenLimits('account_lockout_attempts', value)).toEqual({ min: 1, max: 100 });
  }
});

it('knows which settings are numbers', () => {
  expect(isNumberSetting('void_window_hours')).toBe(true);
  expect(isNumberSetting('business_name')).toBe(false);
  expect(isNumberSetting('toString')).toBe(false);
});
