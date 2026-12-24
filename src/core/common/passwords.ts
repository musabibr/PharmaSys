/** Passwords and security answers are stored as `salt:hash`, both in hex. */
import * as crypto from 'crypto';
import { otherKeyboard } from './keyboard';

const hashWith = (password: string, salt: string): Buffer => crypto.scryptSync(password, salt, 64);

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  return `${salt}:${hashWith(password, salt).toString('hex')}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(':');
  if (!salt || !hash) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), hashWith(password, salt));
  } catch {
    return false;
  }
}

/** For what a person types: also right if only the keyboard was set to the other language. */
export function verifyTyped(text: string, stored: string): boolean {
  if (typeof text !== 'string') return false;
  return [text, ...otherKeyboard(text)].some((reading) => verifyPassword(reading, stored));
}
