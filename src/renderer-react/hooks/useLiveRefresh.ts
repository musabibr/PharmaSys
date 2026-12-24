import { useEffect } from 'react';
import { useAuthStore } from '@/stores/auth.store';
import { watchInput } from './useIdleLock';
import { useStable } from './useStable';

/** Without input for this long, nobody is looking at the screen. */
const UNATTENDED_MS = 5 * 60_000;

/**
 * Calls `reload` every few seconds while the user is there. Every request counts
 * as activity for the server, so a screen nobody looks at has to stop asking, or
 * its user would stay logged in for good. Returns how to stop.
 */
export function refreshWhileUsed(reload: () => void, seconds: number, source: EventTarget): () => void {
  const input = watchInput(source);
  const timer = setInterval(() => {
    if (Date.now() - input.last() < UNATTENDED_MS) reload();
  }, seconds * 1000);
  return () => { clearInterval(timer); input.stop(); };
}

/** Keeps a screen up to date with what others enter. */
export function useLiveRefresh(reload: () => void, seconds: number, on: boolean): void {
  const refresh = useStable(reload);
  useEffect(() => {
    if (!on) return;
    return refreshWhileUsed(() => {
      if (!document.hidden && useAuthStore.getState().locked === null) refresh();
    }, seconds, window);
  }, [refresh, seconds, on]);
}
