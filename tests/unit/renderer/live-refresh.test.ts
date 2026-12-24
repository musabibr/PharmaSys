jest.mock('@/api', () => ({ api: {} }));

import { refreshWhileUsed } from '@/hooks/useLiveRefresh';

it('reloads while somebody is there, and stops asking when they have left', () => {
  jest.useFakeTimers();
  const source = new EventTarget();
  const reload = jest.fn();
  const stop = refreshWhileUsed(reload, 15, source);
  jest.advanceTimersByTime(60_000);
  expect(reload).toHaveBeenCalledTimes(4);
  jest.advanceTimersByTime(10 * 60_000);
  const asked = reload.mock.calls.length;
  expect(asked).toBeLessThan(20); // 5 minutes' worth
  jest.advanceTimersByTime(10 * 60_000);
  expect(reload).toHaveBeenCalledTimes(asked);
  source.dispatchEvent(new Event('pointermove')); // back again
  jest.advanceTimersByTime(15_000);
  expect(reload).toHaveBeenCalledTimes(asked + 1);
  stop();
  jest.advanceTimersByTime(60_000);
  expect(reload).toHaveBeenCalledTimes(asked + 1);
  jest.useRealTimers();
});
