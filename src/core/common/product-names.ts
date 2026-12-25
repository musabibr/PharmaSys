/**
 * Products that were entered twice: "Amoxicilin 500 mg caps" is "Amoxicillin
 * 500mg Capsules". Numbers, form and company must agree. Spaces, short words
 * and one wrong letter may differ. Whether it is the same product is for people
 * to say; here it is only noticed.
 *
 * Pure: shared by the server, the screens and the tests.
 */

/** Words for the form of a medicine, short and long. */
const FORMS = new Map(Object.entries({
  tablet: 'tab tabs tablet tablets قرص اقراص حبوب',
  capsule: 'cap caps capsule capsules كبسول كبسوله كبسولات',
  syrup: 'syr syrup syrop syrub sirup شراب',
  suspension: 'susp suspension معلق',
  injection: 'inj injection injections حقن حقنه',
  ampoule: 'amp amps ampoule ampoules ampule ampules امبول امبوله امبولات',
  vial: 'vial vials فيال',
  cream: 'cream creme كريم',
  ointment: 'oint ointment مرهم',
  gel: 'gel جل',
  drops: 'drop drops قطره قطرات نقط',
  inhaler: 'inh inhaler',
  spray: 'spray بخاخ',
  suppository: 'supp supps suppository suppositories تحميله تحاميل لبوس',
  solution: 'sol soln solution محلول',
  lotion: 'lotion لوشن',
  sachet: 'sachet sachets كيس اكياس',
}).flatMap(([form, words]) => words.split(' ').map((word): [string, string] => [word, form])));

const STRENGTH_UNIT = 'mg|mcg|g|ml|iu';

interface NameParts {
  /** Every number in it with its unit, in order. */
  numbers: Array<{ value: string; unit: string }>;
  form: string;
  /** What is left: the medicine and its company. */
  words: string[];
}

/** One way of writing: small letters, 0–9, and Arabic letters without their variants. */
export const plain = (name: string): string => name.normalize('NFKC').toLowerCase()
  .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
  .replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/[\u064b-\u0652\u0640]/g, '');

function partsOf(name: string): NameParts {
  const tokens = (plain(name)
    .replace(/[μu]g(?![a-z])/g, 'mcg').replace(/(\d)\s*(?:gm|gr|grams?)(?![a-z])/g, '$1g')
    .replace(/(\d),(?=\d{3}(?!\d))/g, '$1').replace(/(\d),(?=\d)/g, '$1.')
    .replace(new RegExp(`(\\d)\\s+(?=%|(?:${STRENGTH_UNIT})(?![a-z]))`, 'g'), '$1')
    .replace(new RegExp(`(\\d)(?=[\\p{L}])(?!(?:${STRENGTH_UNIT})(?![a-z]))`, 'gu'), '$1 ') // "30tabs"
    .match(/[\p{L}\p{N}.%]+/gu) ?? [])
    .map((token) => token.replace(/^\.+|\.+$/g, '')).filter(Boolean);
  const parts: NameParts = { numbers: [], form: '', words: [] };
  for (const token of tokens) {
    const number = /^(\d+(?:\.\d+)?)(\D*)$/.exec(token);
    if (number) parts.numbers.push({ value: String(Number(number[1])), unit: number[2] });
    else if (/\d/.test(token)) parts.numbers.push({ value: token, unit: '' });
    else if (FORMS.has(token)) parts.form ||= FORMS.get(token)!;
    else parts.words.push(token);
  }
  // "Tablts": a form with a typing mistake. The first word is the medicine, whatever it looks like.
  if (!parts.form) {
    const place = parts.words.findIndex((word, i) => i > 0 && nearForm(word));
    if (place > 0) parts.form = nearForm(parts.words.splice(place, 1)[0])!;
  }
  parts.numbers.sort((a, b) => a.value.localeCompare(b.value) || a.unit.localeCompare(b.unit));
  return parts;
}

/** The form of the medicine that a name is for, or ''. */
export const formOf = (name: string): string => partsOf(name).form;

/** How much alike two medicines with the same active ingredient are: 3 in form and strength, 2 in form, 1 in strength. */
export function closeness(a: string, b: string): number {
  const [one, other] = [partsOf(a), partsOf(b)];
  const strength = (parts: NameParts) => parts.numbers.map(({ value, unit }) => value + unit).join();
  return (one.form === other.form ? 2 : 0) + (strength(one) === strength(other) ? 1 : 0);
}

/** What people call by the name of the other: "spray" and "inhaler" lie on the same shelf. */
const SAME_SHELF: Record<string, string> = { spray: 'inhaler', ampoule: 'injection', vial: 'injection' };
/** The form a single word names, for searching. */
export function formNamed(word: string): string | undefined {
  const form = FORMS.get(word);
  return form && (SAME_SHELF[form] ?? form);
}

const LONG_FORMS = [...FORMS.keys()].filter((word) => word.length >= 6);
const nearForm = (word: string): string | undefined => FORMS.get(LONG_FORMS.find((form) => isOneLetterOff(word, form)) ?? '');

/** "500" is "500mg", but not "500" of another unit. */
const sameNumbers = (a: NameParts, b: NameParts): boolean => a.numbers.length === b.numbers.length
  && a.numbers.every(({ value, unit }, i) => value === b.numbers[i].value && (unit === b.numbers[i].unit || !unit || !b.numbers[i].unit));

/** Whether one wrong, missing or extra letter, or two that changed places, make one word of the other. Not for short words. */
function isOneLetterOff(a: string, b: string): boolean {
  if (a === b || Math.abs(a.length - b.length) > 1 || Math.min(a.length, b.length) < 5) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const [restA, restB] = [a.slice(i), b.slice(i)];
  return restA.slice(1) === restB || restA === restB.slice(1) || restA.slice(1) === restB.slice(1)
    || (restA[0] === restB[1] && restA[1] === restB[0] && restA.slice(2) === restB.slice(2));
}

/** What is different between two names of what looks like one product: spaces or capitals, a shortened word, or one letter. */
export type Likeness = 'space' | 'short' | 'letter';

const lettersOf = (name: string): string => plain(name).replace(/[^\p{L}\p{N}]/gu, '');

function compare(a: string, b: string, one: NameParts, other: NameParts): Likeness | null {
  if (one.words.length === 0 || one.form !== other.form || !sameNumbers(one, other)) return null;
  if (one.words.join('') === other.words.join('') || [...one.words].sort().join() === [...other.words].sort().join()) {
    return lettersOf(a) === lettersOf(b) ? 'space' : 'short';
  }
  const different = one.words.flatMap((word, i) => (word === other.words[i] ? [] : [[word, other.words[i] ?? '']]));
  return one.words.length === other.words.length && different.length === 1 && isOneLetterOff(different[0][0], different[0][1]) ? 'letter' : null;
}

/** Whether two names look like the same product, and how they differ. */
export const likeness = (a: string, b: string): Likeness | null => compare(a, b, partsOf(a), partsOf(b));

/** Why a product with nearly the same name is another one. Null when the names have nothing to do with each other. */
export function difference(a: string, b: string): 'strength' | 'form' | 'company' | null {
  const [one, other] = [partsOf(a), partsOf(b)];
  if (one.words.length === 0 || one.words[0] !== other.words[0]) return null;
  const [sameWords, sameStrength, sameForm] = [one.words.join(' ') === other.words.join(' '), sameNumbers(one, other), one.form === other.form];
  if (sameWords) return !sameStrength ? 'strength' : !sameForm ? 'form' : null;
  return sameStrength && sameForm && one.words.length === other.words.length ? 'company' : null;
}

/** Everything a name could share with one that looks like it, so that only few need to be compared. */
function keysOf({ numbers, form, words }: NameParts): string[] {
  if (words.length === 0) return [];
  const same = `${numbers.map((n) => n.value).join(' ')}|${form}|`;
  const keys = new Set([`${same}=${words.join('')}`, `${same}~${[...words].sort().join(' ')}`, `${same}${words.join(' ')}`]);
  words.forEach((word, i) => {
    if (word.length < 5) return;
    for (let j = 0; j < word.length; j++) {
      keys.add(same + words.map((w, k) => (k === i ? word.slice(0, j) + word.slice(j + 1) : w)).join(' '));
    }
  });
  return [...keys];
}

/** Finds the products whose names look like a given one, the most alike first. `names`: how many will be looked up. */
export function lookAlikeFinder<P extends { name: string }>(products: P[], names = Infinity): (name: string) => Array<{ product: P; reason: Likeness }> {
  const known = products.map((product) => ({ product, parts: partsOf(product.name) }));
  const byKey = new Map<string, number[]>();
  const isIndexed = names > 50; // for a few names it is quicker to go through all products
  if (isIndexed) known.forEach(({ parts }, i) => {
    for (const key of keysOf(parts)) {
      const same = byKey.get(key);
      if (same) same.push(i);
      else byKey.set(key, [i]);
    }
  });
  const order: Likeness[] = ['space', 'short', 'letter'];
  return (name) => {
    const parts = partsOf(name);
    const near = isIndexed ? new Set(keysOf(parts).flatMap((key) => byKey.get(key) ?? [])) : known.keys();
    return [...near].flatMap((i) => {
      const reason = compare(name, known[i].product.name, parts, known[i].parts);
      return reason ? [{ product: known[i].product, reason }] : [];
    }).sort((a, b) => order.indexOf(a.reason) - order.indexOf(b.reason));
  };
}

/** Two products that look like one. `barcode`: they have the same one, whatever their names. */
export interface LookAlikes<P> {
  first: P;
  second: P;
  reason: Likeness | 'barcode';
}

/**
 * Every pair of products that look like one, in the order of the list. With
 * what was found for an earlier list, only what has changed since is compared.
 */
export function findLookAlikes<P extends { id: number; name: string; barcode?: string | null }>(
  products: P[], earlier: { products: P[]; pairs: Array<LookAlikes<P>> } = { products: [], pairs: [] }
): Array<LookAlikes<P>> {
  const before = new Map(earlier.products.map((p) => [p.id, p]));
  const changed = new Set(products.filter((p) => before.get(p.id)?.name !== p.name || before.get(p.id)?.barcode !== p.barcode));
  if (changed.size === 0 && products.length === earlier.products.length) return earlier.pairs;

  const place = new Map(products.map((p, i) => [p.id, i]));
  const byBarcode = new Map<string, P[]>();
  for (const p of products) {
    const barcode = p.barcode?.trim();
    if (barcode) byBarcode.set(barcode, [...(byBarcode.get(barcode) ?? []), p]);
  }
  const alike = changed.size > 0 ? lookAlikeFinder(products, changed.size) : () => [];
  const isAsBefore = ({ id }: P) => place.has(id) && !changed.has(products[place.get(id)!]);
  const pairs = earlier.pairs.filter(({ first, second }) => isAsBefore(first) && isAsBefore(second));
  for (const one of changed) {
    const isOpen = (p: P) => p !== one && !(changed.has(p) && place.get(p.id)! < place.get(one.id)!); // each pair once
    const add = (p: P, reason: LookAlikes<P>['reason']) => pairs.push(place.get(p.id)! < place.get(one.id)! ? { first: p, second: one, reason } : { first: one, second: p, reason });
    const byName = alike(one.name).filter(({ product }) => isOpen(product));
    for (const { product, reason } of byName) add(product, reason);
    for (const p of byBarcode.get(one.barcode?.trim() ?? '') ?? []) if (isOpen(p) && !byName.some(({ product }) => product === p)) add(p, 'barcode');
  }
  return pairs.sort((a, b) => place.get(a.first.id)! - place.get(b.first.id)! || place.get(a.second.id)! - place.get(b.second.id)!);
}

/** A name cut around what another one has differently: before it, the different part, after it. */
export function markDifference(name: string, other: string): [string, string, string] {
  let start = 0;
  while (start < name.length && name[start] === other[start]) start++;
  let end = 0;
  while (end < Math.min(name.length, other.length) - start && name[name.length - 1 - end] === other[other.length - 1 - end]) end++;
  return [name.slice(0, start), name.slice(start, name.length - end), name.slice(name.length - end)];
}

/** Names and barcodes of the products that were merged into this one. It is found by them, too. */
export const otherNames = (product: { other_names?: string | null }): string[] => (product.other_names ?? '').split('\n').filter(Boolean);

/** What a product is searched by: its names and barcodes, also those from before a merge, in small letters. */
export const searchText = (product: { name: string; generic_name?: string | null; barcode?: string | null; other_names?: string | null }): string =>
  [product.name, product.generic_name, product.barcode, product.other_names].filter(Boolean).join(' ').toLowerCase();

export const hasBarcode = (product: { barcode?: string | null; other_names?: string | null }, barcode: string): boolean =>
  !!barcode && (product.barcode?.trim() === barcode || otherNames(product).includes(barcode));
