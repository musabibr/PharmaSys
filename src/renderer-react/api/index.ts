import i18n from '@/i18n';
import { serverMessageInArabic } from '@/i18n/server-messages';
import type { PharmaSysApi } from './types';
export type { PharmaSysApi };

// window.api is injected by Electron's preload script via contextBridge.
// If running outside Electron (e.g. browser dev), it won't exist.
if (!window.api) {
  console.warn('[PharmaSys] window.api is not available — preload script did not run. Running outside Electron?');
}

/** The bridge, with its error messages in the language of the screen. */
function withLocalErrors<Part extends object>(part: Part): Part {
  return Object.fromEntries(Object.entries(part).map(([name, member]) => [
    name,
    typeof member !== 'function'
      ? withLocalErrors(member)
      : (...args: unknown[]) => {
          const answer = member(...args);
          return typeof answer?.catch !== 'function' ? answer : answer.catch((err: unknown) => {
            if (i18n.language === 'ar' && err instanceof Error) err.message = serverMessageInArabic(err.message);
            throw err;
          });
        },
  ])) as Part;
}

export const api = (window.api && withLocalErrors(window.api)) as PharmaSysApi;

/**
 * DEPRECATED — now a no-op. Prefer plain `await api.x.y()` in new code.
 *
 * Both preload bridges are the single error boundary and *throw* on failure:
 * `preload.js` (Electron/IPC) always did, and `preload-rest.js` (LAN client
 * mode) was fixed to match — it used to return `{ success: false, error }`
 * instead, which meant any call site that forgot this wrapper silently
 * treated a failed request as a success in LAN mode (audit H7).
 *
 * Kept because ~30 call sites still use it and it is harmless: an error can
 * no longer reach it. Remove call sites opportunistically; do not add new ones.
 */
export function throwIfError<T>(result: T): T {
  if (
    result &&
    typeof result === 'object' &&
    'success' in result &&
    (result as Record<string, unknown>).success === false &&
    'error' in result
  ) {
    throw new Error((result as Record<string, unknown>).error as string);
  }
  return result;
}
