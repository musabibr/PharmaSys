import { useCallback, useEffect, useRef } from 'react';

/**
 * A function that stays the same while it always does what the latest `action`
 * does. For memoized rows: a new function on every render would draw them again.
 */
export function useStable<Args extends unknown[], Result>(action: (...args: Args) => Result): (...args: Args) => Result {
  const latest = useRef(action);
  useEffect(() => { latest.current = action; });
  return useCallback((...args: Args) => latest.current(...args), []);
}
