import { useEffect } from 'react';
import { useAuthStore } from '@/stores/auth.store';
import { useStable } from './useStable';

const key = (name: string) => `pharmasys-${name}-${useAuthStore.getState().currentUser?.id ?? 0}`;

/** What this user has typed here before, or null. */
export function readKept<T>(name: string): T | null {
  try { return JSON.parse(localStorage.getItem(key(name)) ?? 'null') as T | null; } catch { return null; }
}

function keep(where: string, value: unknown): void {
  try {
    if (value === null) localStorage.removeItem(where);
    else localStorage.setItem(where, JSON.stringify(value));
  } catch { /* nothing can be stored here */ }
}

/** For what has to be kept at once, not after a while. */
export const writeKept = (name: string, value: unknown): void => keep(key(name), value);

/**
 * Keeps what is typed in a long form, so that a power cut, a crash or a click
 * on another page costs nothing. Null means that there is nothing to keep.
 */
export function useKept(name: string, value: unknown): void {
  const where = key(name);
  const write = useStable(() => keep(where, value));
  useEffect(() => {
    const later = setTimeout(write, 300); // not for every letter
    return () => clearTimeout(later);
  }, [value, write]);
  useEffect(() => {
    window.addEventListener('pagehide', write);
    return () => { window.removeEventListener('pagehide', write); write(); };
  }, [write]);
}
