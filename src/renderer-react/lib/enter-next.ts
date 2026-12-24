import type { KeyboardEvent } from 'react';

/** Enter goes on to the next box of a form, and saves from the last one, as the browser does by itself. */
export function enterGoesOn(e: KeyboardEvent<HTMLFormElement>): void {
  if (e.key !== 'Enter' || e.defaultPrevented || !(e.target instanceof HTMLInputElement)) return;
  const boxes = [...e.currentTarget.querySelectorAll<HTMLInputElement>('input:not([type=checkbox]):not(:disabled)')];
  const next = boxes[boxes.indexOf(e.target) + 1];
  if (!next) return;
  e.preventDefault();
  next.focus();
}
