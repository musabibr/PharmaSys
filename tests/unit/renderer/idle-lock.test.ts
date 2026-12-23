jest.mock('@/api', () => ({ api: {} }));

import { watchIdle } from '@/hooks/useIdleLock';

const MINUTE = 60_000;
let source: EventTarget, onIdle: jest.Mock, busy: jest.Mock, stop: () => void;

beforeEach(() => {
  jest.useFakeTimers();
  source = new EventTarget();
  onIdle = jest.fn();
  busy = jest.fn(() => false);
  stop = watchIdle(10, busy, onIdle, source);
});
afterEach(() => { stop(); jest.useRealTimers(); });

it('waits for the full time without input', () => {
  jest.advanceTimersByTime(9.9 * MINUTE);
  expect(onIdle).not.toHaveBeenCalled();
  jest.advanceTimersByTime(0.2 * MINUTE);
  expect(onIdle).toHaveBeenCalled();
});

it.each(['pointerdown', 'pointermove', 'wheel', 'keydown'])('starts again after %s', (event) => {
  jest.advanceTimersByTime(9 * MINUTE);
  source.dispatchEvent(new Event(event));
  jest.advanceTimersByTime(9 * MINUTE);
  expect(onIdle).not.toHaveBeenCalled();
});

it('leaves an open sale alone, however long it takes', () => {
  busy.mockReturnValue(true);
  jest.advanceTimersByTime(120 * MINUTE);
  expect(onIdle).not.toHaveBeenCalled();
});

it('counts the time the computer slept', () => {
  jest.setSystemTime(Date.now() + 60 * MINUTE); // no timer ran
  jest.advanceTimersByTime(5_000);
  expect(onIdle).toHaveBeenCalled();
});

it('stops when told to', () => {
  stop();
  jest.advanceTimersByTime(20 * MINUTE);
  expect(onIdle).not.toHaveBeenCalled();
});
