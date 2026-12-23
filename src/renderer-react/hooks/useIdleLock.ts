import { useEffect } from 'react';
import { useAuthStore } from '@/stores/auth.store';
import { useCartStore } from '@/stores/cart.store';
import { useNumberSetting } from '@/stores/settings.store';

const INPUT = ['pointerdown', 'pointermove', 'wheel', 'keydown'];

/** Calls `onIdle` after this many minutes without input, unless `busy()`. Returns how to stop. */
export function watchIdle(minutes: number, busy: () => boolean, onIdle: () => void, source: EventTarget): () => void {
  let last = Date.now();
  const active = () => { last = Date.now(); };
  INPUT.forEach((event) => source.addEventListener(event, active, { capture: true, passive: true }));
  // Compares times instead of waiting once, so time the computer slept counts too.
  const timer = setInterval(() => {
    if (Date.now() - last >= minutes * 60_000 && !busy()) onIdle();
  }, 5_000);
  return () => {
    clearInterval(timer);
    INPUT.forEach((event) => source.removeEventListener(event, active, { capture: true }));
  };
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
