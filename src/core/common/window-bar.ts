/** The top edge of the window, which the screens draw themselves on Windows. */

/** Its height at normal size. */
export const WINDOW_BAR_HEIGHT = 32;

/** How large everything is shown, in percent. */
export const ZOOMS = [75, 80, 90, 100, 110, 125, 150] as const;

/** The next size up (1) or down (-1); the same one at the end. */
export function nextZoom(percent: number, direction: 1 | -1): number {
  const sizes = direction === 1 ? ZOOMS : [...ZOOMS].reverse();
  return sizes.find((size) => (size - Math.round(percent)) * direction > 0) ?? Math.min(150, Math.max(75, Math.round(percent)));
}

/** What a page may ask of its window. */
export type WindowAction = 'larger' | 'smaller' | 'normal' | 'fullscreen' | 'reload';

/** "rgb(1, 2, 3)" of a page as "#010203", or null for anything else. */
export function hexColor(css: unknown): string | null {
  const parts = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*(?:,\s*1(?:\.0+)?\s*)?\)$/.exec(String(css));
  if (!parts || parts.slice(1, 4).some((n) => Number(n) > 255)) return null;
  return `#${parts.slice(1, 4).map((n) => Number(n).toString(16).padStart(2, '0')).join('')}`;
}
