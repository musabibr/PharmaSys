import i18n from '@/i18n';
import { serverMessageInArabic } from '@/i18n/server-messages';
import { withErrors } from './bridge';
import type { PharmaSysApi } from './types';
export type { PharmaSysApi };

// window.api is injected by Electron's preload script via contextBridge.
// If running outside Electron (e.g. browser dev), it won't exist.
if (!window.api) {
  console.warn('[PharmaSys] window.api is not available — preload script did not run. Running outside Electron?');
}

/** A message of the server in the language of the screen. Errors that are thrown have it already; those inside of an answer don't. */
export function localMessage(message: string): string {
  return i18n.language === 'ar' ? serverMessageInArabic(message) : message;
}

export const api = (window.api && withErrors(window.api, localMessage)) as PharmaSysApi;
