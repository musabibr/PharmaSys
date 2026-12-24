jest.mock('@/api', () => ({ api: {} }));

import { passOnWhileUsed } from '@/hooks/useLiveUpdates';
import type { LiveTopic } from '@/api/types';

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

function screen() {
  const source = new EventTarget();
  const passed: LiveTopic[][] = [];
  let here = true;
  const queue = passOnWhileUsed((topics) => passed.push(topics), () => here, source);
  return { ...queue, passed, touch: () => source.dispatchEvent(new Event('pointermove')), leave: () => { here = false; }, back: () => { here = true; } };
}

it('passes a change on at once, and those that follow together', () => {
  const s = screen();
  s.changed(['stock']);
  expect(s.passed).toEqual([['stock']]);
  s.changed(['stock']); s.changed(['shifts']); s.changed(['stock']);
  expect(s.passed).toHaveLength(1);
  jest.advanceTimersByTime(3_000);
  expect(s.passed).toEqual([['stock'], ['stock', 'shifts']]);
  jest.advanceTimersByTime(60_000);
  expect(s.passed).toHaveLength(2);
  s.stop();
});

it('waits for a user who has left, or for the password', () => {
  const s = screen();
  jest.advanceTimersByTime(6 * 60_000);
  s.changed(['stock']); s.changed(['users']);
  jest.advanceTimersByTime(60_000);
  expect(s.passed).toEqual([]);
  s.touch();
  expect(s.passed).toEqual([['stock', 'users']]);

  jest.advanceTimersByTime(10_000);
  s.leave();
  s.changed(['stock']);
  expect(s.passed).toHaveLength(1);
  s.back();
  s.touch();
  expect(s.passed).toHaveLength(2);
  s.stop();
});
