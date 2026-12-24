import { useEffect } from 'react';

/** Puts the cursor in a box when a screen opens. `autoFocus` is too early on a tab: the click that opens it takes the focus afterwards. */
export function useStartIn(find: () => HTMLElement | null | undefined): void {
  useEffect(() => {
    const timer = setTimeout(() => find()?.focus());
    return () => clearTimeout(timer);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when it opens
  }, []);
}
