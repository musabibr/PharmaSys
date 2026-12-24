/** Passwords typed with the keyboard set to the other language. */
import { otherKeyboard } from '@core/common/keyboard';
import { hashPassword, verifyPassword, verifyTyped } from '@core/common/passwords';

it.each([
  ['سارة2026', 'shvm2026'],
  ['شيةهى', 'admin'],
  ['\u064e\u0651', 'Q~'],
  ['لإلأ', 'TG'],
  ['٢٠٢٦س', '2026s'],
])('reads %s as %s', (arabic, latin) => {
  expect(otherKeyboard(arabic)).toContain(latin);
});

it('writes in Arabic what was typed in Latin letters', () => {
  expect(otherKeyboard('shvm2026')).toEqual(['سارة2026']);
  expect(otherKeyboard('bob')).toEqual(['لاخلا']);
});

it('knows that one key writes the same as two others', () => {
  expect(otherKeyboard('لا')).toEqual(['b', 'gh']);
  expect(otherKeyboard('لا'.repeat(30)).length).toBeLessThanOrEqual(4); // each is checked against a slow hash
});

it('has nothing to say about digits', () => expect(otherKeyboard('123456')).toEqual([]));

it('lets both writings of a password in, and nothing else', () => {
  const latin = hashPassword('secret-123');
  const arabic = hashPassword('سارة2026');
  expect(verifyTyped('secret-123', latin)).toBe(true);
  expect(verifyTyped(otherKeyboard('secret-123')[0], latin)).toBe(true);
  expect(verifyTyped('shvm2026', arabic)).toBe(true);
  expect(verifyTyped('Secret-123', latin)).toBe(false);
  expect(verifyPassword('shvm2026', arabic)).toBe(false);
});
