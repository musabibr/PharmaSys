/**
 * Finding products by what somebody types: words in any order, beginnings of
 * words, typing mistakes, names as they sound (also written in Arabic), and a
 * keyboard that is still set to the other language.
 *
 * Pure: shared by the server, the screens and the tests.
 */
import { otherKeyboard } from './keyboard';
import { formNamed, plain } from './product-names';

export interface SearchedProduct {
  name: string;
  generic_name?: string | null;
  other_names?: string | null;
  barcode?: string | null;
}

/**
 * How the products fit: every word is in the name ('all'), a word is only
 * close to it, so look twice ('similar'), or the medicine is there, but not in
 * that strength or form ('other').
 */
export type FoundHow = 'all' | 'similar' | 'other';

export interface Found<P> {
  how: FoundHow;
  /** The best first. */
  products: P[];
}

/** What a product is compared by. */
interface Prepared {
  barcode: string;
  words: string[];
  sounds: string[];
  vowels: boolean[][];
  forms: Array<string | undefined>;
}

interface TypedWord {
  word: string;
  isNumber: boolean;
  /** The same strength in the other unit: "1g" for "1000mg". */
  alsoWritten?: string;
  form?: string;
  sounds: string[];
  vowels: boolean[];
}

const isArabic = (text: string): boolean => /[\u0600-\u06ff]/.test(text);

/** "500 mg" is one word, as "500mg" is. */
const split = (text: string): string[] =>
  text.replace(/(\d)\s+(?=(?:mg|mcg|gm?|ml|iu|%)(?![a-z]))/g, '$1').match(/[\p{L}\p{N}.%]+/gu) ?? [];

/** The words of a name. "Co-trimoxazole" is also found as one word. */
const wordsOf = (text: string): string[] => [
  ...split(text),
  ...[...text.matchAll(/\p{L}+(?:-\p{L}+)+/gu)].map(([word]) => word.replace(/-/g, '')),
];

// ─── How a name sounds ────────────────────────────────────────────────────────

const ARABIC_SOUNDS: Record<string, string> = {
  ب: 'b', پ: 'b', ت: 't', ط: 't', ث: 't', ج: 'k', غ: 'k', خ: 'k', ق: 'k', ك: 'k', گ: 'k', د: 'd', ذ: 'd', ض: 'd', ر: 'r',
  ز: 's', ظ: 's', س: 's', ص: 's', ش: 's', چ: 's', ف: 'f', ڤ: 'f', ل: 'l', م: 'm', ن: 'n',
};

/** Letters that sound alike become one, and vowels only count at the start: "panadol" and "بنادول" are both "bndl". */
export function soundOf(word: string): string {
  const consonants = isArabic(word)
    ? [...word].map((letter) => ARABIC_SOUNDS[letter] ?? '').join('')
    : word.replace(/ph/g, 'f').replace(/th/g, 't').replace(/ch(?=[lr])/g, 'k').replace(/sch|sh|ch/g, 's').replace(/ck/g, 'k').replace(/x/g, 'ks')
      .replace(/c(?=[eiy])/g, 's').replace(/[cqgj]/g, 'k').replace(/z/g, 's').replace(/p/g, 'b').replace(/v/g, 'f').replace(/[aeiouywh]/g, '');
  return (/^[aeiouاع]/.test(word) ? "'" : '') + consonants.replace(/(.)\1+/g, '$1');
}

/** For each consonant, whether a vowel is written before it: "cipro" and "سيبرو" agree, "spironolactone" doesn't. */
function vowelsOf(word: string): boolean[] {
  const marks: boolean[] = [];
  let vowel = false;
  for (const letter of isArabic(word) ? word : word.replace(/ph/g, 'f').replace(/x/g, 'ks').replace(/([^aeiou])\1/g, '$1')) {
    if (/[aeiouyاوي]/.test(letter)) vowel = true;
    else {
      marks.push(vowel);
      vowel = false;
    }
  }
  return marks;
}

const vowelsAgree = (typed: boolean[], known: boolean[]): boolean => typed.every((has, i) => i === 0 || !has || known[i]);

/** Whether at most `most` letters were added, left out, changed or swapped. */
function isNear(a: string, b: string, most: number): boolean {
  if (Math.abs(a.length - b.length) > most) return false;
  let before: number[] = [];
  let last = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], before[j - 2] + 1);
    }
    if (Math.min(...row) > most) return false;
    [before, last] = [last, row];
  }
  return last[b.length] <= most;
}

// ─── Comparing ────────────────────────────────────────────────────────────────

const known = new WeakMap<SearchedProduct, Prepared>();

/** Worked out once for each product. A changed product has to be another object. */
function prepare(product: SearchedProduct): Prepared {
  let prepared = known.get(product);
  if (!prepared) {
    const words = wordsOf(plain([product.name, product.generic_name, product.other_names].filter(Boolean).join(' ')));
    prepared = {
      words,
      barcode: product.barcode?.trim() ?? '',
      sounds: words.map((word) => (/\d/.test(word) ? '' : soundOf(word))),
      vowels: words.map(vowelsOf),
      forms: words.map(formNamed),
    };
    known.set(product, prepared);
  }
  return prepared;
}

/** "1g" is "1000mg". */
function otherUnit(word: string): string | undefined {
  const [, value, unit] = /^(\d+(?:\.\d+)?)(mg|gm?)$/.exec(word) ?? [];
  if (!unit) return undefined;
  return unit === 'mg' ? `${Number(value) / 1000}g` : `${Math.round(Number(value) * 1000)}mg`;
}

/** Letters as they are called or written in Arabic: "فيتامين سي" and "فيتامين ج" are "Vitamin C". */
const LETTERS: Record<string, string> = { ايه: 'a', ا: 'a', بي: 'b', ب: 'b', سي: 'c', ج: 'c', دي: 'd', د: 'd', اي: 'e', ه: 'e', كي: 'k', ك: 'k' };

function inLatin(word: string): string {
  const [, letter, number] = /^([\u0600-\u06ff]{1,3})(\d*)$/.exec(word) ?? [];
  return letter && LETTERS[letter] ? LETTERS[letter] + number : word;
}

function typedWords(text: string): TypedWord[] {
  return split(plain(text)).map(inLatin).map((word) => {
    const isNumber = /\d/.test(word);
    const withoutArticle = isArabic(word) && word.startsWith('ال') && word.length > 4 ? [word.slice(2)] : [];
    return {
      word, isNumber, alsoWritten: otherUnit(word), form: formNamed(word), vowels: vowelsOf(word),
      sounds: isNumber ? [] : [word, ...withoutArticle].map(soundOf).filter((sound) => sound.length > 1),
    };
  });
}

/** From here on a word is the one that was typed, not only close to it. */
const SURE = 5;

/** How well a typed word fits a word of the name, from 0 to 10. */
function wordScore(typed: TypedWord, item: Prepared, i: number): number {
  const word = item.words[i];
  if (word === typed.word || word === typed.alsoWritten) return 10;
  // "500" is "500mg", but not "5000mg"
  if (typed.isNumber) return word.startsWith(typed.word) && !/^[\d.]/.test(word.slice(typed.word.length)) ? 9 : 0;
  if (word.startsWith(typed.word) || (typed.form && item.forms[i] === typed.form)) return 8;
  if (typed.word.length >= 3 && word.includes(typed.word)) return SURE;
  if (typed.word.length >= 4 && word.length >= 4 && word[0] === typed.word[0]) {
    if (isNear(typed.word, word, typed.word.length > 7 ? 2 : 1)) return 4.5;
    if (isNear(typed.word, word.slice(0, typed.word.length), 1)) return 4;
  }
  const sound = item.sounds[i];
  if (!sound) return 0;
  const agree = vowelsAgree(typed.vowels, item.vowels[i]) ? 0.5 : -0.8;
  if (typed.sounds.includes(sound)) return sound.length > 2 || agree > 0 ? 3.9 + agree : 0;
  const start = typed.sounds.find((heard) => heard.length >= 3 && sound.startsWith(heard));
  if (start) return 3.1 + agree - Math.min(1, (sound.length - start.length) / 10);
  return typed.sounds.some((heard) => heard.length >= 5 && heard[0] === sound[0] && isNear(heard, sound, 1)) ? 2 : 0;
}

interface Hit<P> {
  product: P;
  /** How well the name fits, and how well the strength and the form do. */
  name: number;
  rest: number;
  isSimilar: boolean;
}

const bestName = (hits: Array<Hit<unknown>>): number => hits.reduce((most, hit) => Math.max(most, hit.name), 0);

/** Names that only look alike are shown when nothing else fits, never between the right ones. */
function withoutGuesses<P>(hits: Array<Hit<P>>): Array<Hit<P>> {
  const sure = hits.filter((hit) => !hit.isSimilar);
  return sure.length > 0 ? sure : hits.filter((hit) => hit.name > bestName(hits) - 1);
}

function findByName<P extends SearchedProduct>(products: P[], text: string, weight: (product: P) => number): Found<P> {
  const typed = typedWords(text);
  const complete: Array<Hit<P>> = [];
  const byName: Array<Hit<P>> = [];
  if (typed.length > 0) for (const product of products) {
    const item = prepare(product);
    let name = 0;
    let rest = 0;
    let isComplete = true;
    let weakest = 10;
    for (const word of typed) {
      let best = 0;
      let isFirst = 0; // the medicine itself comes first in a name
      for (let i = 0; i < item.words.length; i++) {
        const score = wordScore(word, item, i);
        if (score > 0 && score + (i === 0 ? 1 : 0) > best + isFirst) {
          best = score;
          isFirst = i === 0 ? 1 : 0;
        }
      }
      if (word.isNumber || word.form) {
        rest += best;
        if (best === 0) isComplete = false;
      } else if (best === 0) {
        name = -1;
        break;
      } else {
        name += best + isFirst;
        weakest = Math.min(weakest, best);
      }
    }
    if (name < 0) continue;
    const hit = { product, name, rest, isSimilar: weakest < SURE };
    if (isComplete) complete.push(hit);
    if (name > 0) byName.push(hit);
  }
  // The right medicine in another strength comes before another medicine in the right one
  const isOther = byName.length > 0 && bestName(byName) > bestName(complete) + 1.4;
  const hits = withoutGuesses(isOther ? byName : complete)
    .sort((a, b) => b.name - a.name || b.rest - a.rest || weight(b.product) - weight(a.product) || a.product.name.localeCompare(b.product.name));
  return { how: isOther ? 'other' : hits[0]?.isSimilar ? 'similar' : 'all', products: hits.map((hit) => hit.product) };
}


/** Not "]d;sh": that is only an Arabic word read on the other keyboard. */
const isName = (text: string): boolean => /^[\p{L}\p{N}\s.%+/()-]+$/u.test(text);

/** `weight`: what comes first of two that fit equally well, for example how often it is sold. */
export function searchProducts<P extends SearchedProduct>(products: P[], text: string, weight: (product: P) => number = () => 0): Found<P> {
  const code = plain(text).replace(/\s+/g, '');
  const isCode = /^\d{3,}$/.test(code);
  const withCode = (fits: (barcode: string) => boolean) => products.filter((product) => fits(prepare(product).barcode));
  const scanned = isCode ? withCode((barcode) => barcode === code) : [];
  if (scanned.length > 0) return { how: 'all', products: scanned };

  const found = findByName(products, text, weight);
  if (found.products.length > 0 && found.how === 'all') return found;
  // A part of a barcode, typed from the box
  if (isCode) return { how: 'all', products: withCode((barcode) => barcode.includes(code)) };
  for (const reading of otherKeyboard(text.toLowerCase()).filter(isName)) {
    const other = findByName(products, reading, weight);
    if (other.how === 'all' && other.products.length > 0) return other;
  }
  return found;
}

/** "Salbutamol sulphate" is Salbutamol. */
const SALTS = new Set(`hidrochloride hcl hidrobromide hbr sulfate sodium potassium calcium chloride carbonate bicarbonate fosfate citrate acetate
  tartrate maleate mesilate besilate anhidrous monohidrate dihidrate trihidrate`.split(/\s+/));
const METALS = new Set('sodium potassium calcium magnesium ferrous iron zinc barium copper aluminium bismuth lithium'.split(' '));

/**
 * The active ingredients, whatever their order, strength and salt. Empty when
 * none is known. Only spellings are evened out: what merely sounds alike can be
 * another medicine.
 */
export function ingredientsOf({ generic_name }: Pick<SearchedProduct, 'generic_name'>): string {
  const words = split(plain(generic_name ?? '').replace(/ph/g, 'f').replace(/y/g, 'i'))
    .filter((word) => !/^\d/.test(word) && !['and', 'with', 'و'].includes(word));
  const base = words.filter((word) => !SALTS.has(word));
  return (base.some((word) => !METALS.has(word)) ? base : words).sort().join(' '); // "magnesium sulphate" isn't magnesium
}
