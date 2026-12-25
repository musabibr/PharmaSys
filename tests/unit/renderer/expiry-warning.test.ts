/** "Expires soon" is what the settings say, everywhere. It used to be three months whatever was saved there. */
jest.mock('@/api', () => ({ api: {} }));
import { expiryTone, soonDays } from '@/lib/expiry-words';
import { useSettingsStore } from '@/stores/settings.store';

const save = (settings: Record<string, string>) => useSettingsStore.setState({ settings });
afterEach(() => save({}));

it('three months, unless something else is saved', () => {
  expect(soonDays()).toBe(90);
  expect(expiryTone('2027-03-25', '2026-12-25')).toBe('soon'); // 90 days
  expect(expiryTone('2027-03-26', '2026-12-25')).toBe('fine');
});

it.each([['30', '2027-01-24', '2027-01-25'], ['180', '2027-06-23', '2027-06-24']])('%s days', (days, last, next) => {
  save({ expiry_warning_days: days });
  expect(soonDays()).toBe(Number(days));
  expect([last, next].map((day) => expiryTone(day, '2026-12-25'))).toEqual(['soon', 'fine']);
  expect(expiryTone('2026-12-24', '2026-12-25')).toBe('expired');
  expect(expiryTone('2099-12-31', '2026-12-25')).toBe('never');
});
