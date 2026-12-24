import { useEffect } from 'react';
import { UNATTENDED_MS, isUserHere, watchInput } from './useIdleLock';
import { OTHERS_CHANGED } from './useLiveUpdates';
import { useStable } from './useStable';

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

/** Keeps a screen up to date with what others enter: when they do, and every few seconds in case that got lost. */
export function useLiveRefresh(reload: () => void, seconds: number, on: boolean): void {
  const refresh = useStable(reload);
  useEffect(() => {
    if (!on) return;
    window.addEventListener(OTHERS_CHANGED, refresh);
    const stop = refreshWhileUsed(() => { if (isUserHere()) refresh(); }, seconds, window);
    return () => { window.removeEventListener(OTHERS_CHANGED, refresh); stop(); };
  }, [refresh, seconds, on]);
}
