import { useEffect } from 'react';
import { api } from '@/api';
import type { LiveTopic } from '@/api/types';
import { useAuthStore } from '@/stores/auth.store';
import { invalidateProducts, invalidateStock } from '@/stores/products.store';
import { useSettingsStore } from '@/stores/settings.store';
import { useShiftStore } from '@/stores/shift.store';
import { UNATTENDED_MS, isUserHere, watchInput } from './useIdleLock';

/** Sent to the window with the topics, after the stores have been told. */
export const OTHERS_CHANGED = 'pharmasys:others-changed';
export const ALL_TOPICS: LiveTopic[] = ['products', 'stock', 'counts', 'shifts', 'users', 'settings', 'orders'];

/** A busy shop has several sales a second. */
const AT_MOST_EVERY_MS = 3_000;

/**
 * Collects changes and passes them on: at once, but not in quick succession,
 * and only while somebody is there to see them. Every request counts as
 * activity for the server, so a screen nobody looks at waits for its user.
 * `source` is where input comes from. Returns how to report a change and how to stop.
 */
export function passOnWhileUsed(pass: (topics: LiveTopic[]) => void, canPass: () => boolean, source: EventTarget) {
  const waiting = new Set<LiveTopic>();
  const input = watchInput(source, () => { if (waiting.size > 0) tryNow(); });
  let last = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function tryNow(): void {
    if (timer || waiting.size === 0) return;
    const wait = last + AT_MOST_EVERY_MS - Date.now();
    if (wait > 0) {
      timer = setTimeout(() => { timer = undefined; tryNow(); }, wait);
      return;
    }
    if (Date.now() - input.last() >= UNATTENDED_MS || !canPass()) return;
    last = Date.now();
    const topics = [...waiting];
    waiting.clear();
    pass(topics);
  }
  return {
    changed: (topics: LiveTopic[]) => { topics.forEach((topic) => waiting.add(topic)); tryNow(); },
    stop: () => { clearTimeout(timer); input.stop(); },
  };
}

function readAgain(topics: LiveTopic[]): void {
  if (topics.includes('products')) invalidateProducts();
  else if (topics.includes('stock')) invalidateStock();
  if (topics.includes('settings')) void useSettingsStore.getState().loadSettings();
  if (topics.includes('shifts')) void useShiftStore.getState().loadCurrentShift();
  if (topics.includes('users')) void useAuthStore.getState().refreshUser();
  window.dispatchEvent(new CustomEvent(OTHERS_CHANGED, { detail: topics }));
}

/** Prices, stock, counts, rights and settings on this computer follow what is changed on the others. */
export function useLiveUpdates(): void {
  useEffect(() => {
    if (!api.connection?.onChanges) return;
    const queue = passOnWhileUsed(readAgain, isUserHere, window);
    // null: the connection was lost, so nobody knows what was missed
    const stop = api.connection.onChanges((topics) => queue.changed(topics ?? ALL_TOPICS));
    return () => { stop(); queue.stop(); };
  }, []);
}
