/**
 * A password is typed blind, so nobody sees that the keyboard is still set to
 * Arabic, or no longer is. These are the keys of the two layouts of Windows.
 */
const PLAIN = ["`1234567890-=qwertyuiop[]asdfghjkl;'zxcvbnm,./", 'ذ1234567890-=ضصثقفغعهخحجدشسيبلاتنمكطئءؤر\0ىةوزظ'];
const SHIFT = ['~!@#$%^&*()_+QWERTYUIOP{}ASDFGHJKL:"ZXCVBNM<>?', '\u0651!@#$%^&*)(_+\u064e\u064b\u064f\u064c\0إ‘÷×؛<>\u0650\u064d][\0أـ،/:"~\u0652}{\0آ’,.؟'];
/** Keys that write two letters at once. */
const PAIRS: Record<string, string> = { b: 'لا', T: 'لإ', G: 'لأ', B: 'لآ' };

const toArabic = new Map<string, string>(Object.entries(PAIRS));
const toLatin = new Map<string, string>(Object.entries(PAIRS).map(([latin, arabic]) => [arabic, latin]));
for (const [latin, arabic] of [PLAIN, SHIFT]) {
  [...arabic].forEach((letter, i) => {
    if (letter === '\0') return;
    toArabic.set(latin[i], letter);
    toLatin.set(letter, latin[i]);
  });
}
[...'٠١٢٣٤٥٦٧٨٩'].forEach((digit, i) => toLatin.set(digit, String(i)));

const ARABIC = /[\u0600-\u06ff]/;
/** Enough for any real password; each one is checked against the slow hash. */
const MOST = 4;

function latinReadings(text: string): string[] {
  let read = [''];
  for (let i = 0; i < text.length; i++) {
    const pair = toLatin.get(text.slice(i, i + 2));
    if (pair && text.length > i + 1) {
      // One key, or two: "b" writes the same as "gh".
      const two = toLatin.get(text[i])! + (toLatin.get(text[i + 1]) ?? text[i + 1]);
      read = [...read.map((r) => r + pair), ...read.map((r) => r + two)].slice(0, MOST);
      i++;
    } else {
      read = read.map((r) => r + (toLatin.get(text[i]) ?? text[i]));
    }
  }
  return read;
}

/** What the same keys write with the keyboard set to the other language. */
export function otherKeyboard(text: string): string[] {
  if (ARABIC.test(text)) return latinReadings(text);
  if (!/[a-z]/i.test(text)) return [];
  return [[...text].map((letter) => toArabic.get(letter) ?? letter).join('')];
}
