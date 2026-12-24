import { useEffect } from 'react';
import { useAuthStore } from '@/stores/auth.store';
import { useCartStore } from '@/stores/cart.store';
import { useNumberSetting } from '@/stores/settings.store';

const INPUT = ['pointerdown', 'pointermove', 'wheel', 'keydown'];

/** Without input for this long, nobody is looking at the screen. */
export const UNATTENDED_MS = 5 * 60_000;

/** Is the window visible and not waiting for a password? */
export function isUserHere(): boolean {
  return !document.hidden && useAuthStore.getState().locked === null;
}

/** Notes when the user last did something, until `stop`. */
export function watchInput(source: EventTarget, onInput?: () => void): { last: () => number; stop: () => void } {
  let last = Date.now();
  const active = () => { last = Date.now(); onInput?.(); };
  INPUT.forEach((event) => source.addEventListener(event, active, { capture: true, passive: true }));
  return {
    last: () => last,
    stop: () => INPUT.forEach((event) => source.removeEventListener(event, active, { capture: true })),
  };
}

/** Calls `onIdle` after this many minutes without input, unless `busy()`. Returns how to stop. */
export function watchIdle(minutes: number, busy: () => boolean, onIdle: () => void, source: EventTarget): () => void {
  const input = watchInput(source);
  // Compares times instead of waiting once, so time the computer slept counts too.
  const timer = setInterval(() => {
    if (Date.now() - input.last() >= minutes * 60_000 && !busy()) onIdle();
  }, 5_000);
  return () => { clearInterval(timer); input.stop(); };
}

/** Asks for the password after the minutes set in Settings, but never while a sale is in the cart. */
export function useIdleLock(): void {
  const minutes = useNumberSetting('session_timeout_minutes');
  const locked = useAuthStore((s) => s.locked !== null);
  useEffect(() => {
    if (minutes === 0 || locked) return;
    return watchIdle(
      minutes,
      () => useCartStore.getState().items.length > 0,
      () => useAuthStore.getState().endSession('idle'),
      window
    );
  }, [minutes, locked]);
}
