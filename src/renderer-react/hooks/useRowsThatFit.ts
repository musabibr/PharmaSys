import { useCallback, useRef, useState } from 'react';

/** How many rows of `height` pixels fit in a box, so that a list is turned page by page and never scrolled. Give the box the returned ref. */
export function useRowsThatFit(height: number, least = 3): [(box: HTMLElement | null) => void, number] {
  const [rows, setRows] = useState(least);
  const observer = useRef<ResizeObserver>();
  // The box may show up later than the screen, so it is measured when it does.
  const box = useCallback((element: HTMLElement | null) => {
    observer.current?.disconnect();
    if (!element) return;
    const measure = () => setRows(Math.max(least, Math.floor(element.clientHeight / height)));
    measure();
    observer.current = new ResizeObserver(measure);
    observer.current.observe(element);
  }, [height, least]);
  return [box, rows];
}
