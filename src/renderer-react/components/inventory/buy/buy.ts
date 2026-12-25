/** What to buy: why, in words, and how many packs somebody has chosen. */
import type { ProductToBuy } from '@/api/types';
import { daysInWords } from '@/components/purchases/due';
import { howFar } from '@/lib/expiry-words';
import { paceText } from '@/lib/pace';
import { formatQuantity, isolated } from '@/lib/utils';
import { todayLocalISO } from '../../../../core/common/dates';
import { FEW_DAYS } from '../../../../core/common/to-buy';

type Translate = (text: string, values?: Record<string, unknown>) => string;

export type Group = 'all' | 'sold_out' | 'runs_out' | 'below_minimum' | 'listed';

/** What is on the order list isn't proposed again: it is a group of its own. */
export function groupsOf(products: ProductToBuy[]): Record<Group, ProductToBuy[]> {
  const open = products.filter((p) => p.needed_id === null);
  const why = (reason: ProductToBuy['why']) => open.filter((p) => p.why === reason);
  return { all: open, sold_out: why('sold_out'), runs_out: why('runs_out'), below_minimum: why('below_minimum'), listed: products.filter((p) => p.needed_id !== null) };
}

/** Why something has to be bought. What is left, the minimum and how long it lasts have columns of their own: "sells 3 Box a day" */
export function reasonText(p: ProductToBuy, language: string, t: Translate, today = todayLocalISO()): string {
  const amount = (base: number) => isolated(formatQuantity(base, p.parent_unit, p.child_unit, p.conversion_factor));
  const pace = p.daily <= 0 ? '' : p.days < FEW_DAYS
    ? t('sold {{quantity}} in {{days}}', { quantity: amount(p.sold), days: daysInWords(p.days, language) })
    : paceText(p.daily, p, t);
  const more = p.last_day ? t('sold out {{when}}', { when: howFar(p.last_day, language, today) })
    : p.wasted > 0 && t('{{part}} will expire before it is sold', { part: amount(p.wasted) });
  return [more, pace].filter(Boolean).join(' · ') || t('Below your minimum');
}

/** How long the stock lasts, in words. A dash where nothing is sold, or nothing is left. */
export const enoughOf = ({ lasts, last_day, daily }: ProductToBuy, language: string): string =>
  (lasts === null || last_day || daily <= 0 ? '–' : daysInWords(Math.floor(lasts), language));

/** The products with this text in their name. */
export function namedLike<P extends { name: string }>(products: P[], search: string): P[] {
  const words = search.trim().toLowerCase().split(/\s+/);
  return products.filter(({ name }) => words.every((word) => name.toLowerCase().includes(word)));
}

/** What somebody has changed on the list before it goes to the order list. It counts for the day on which it was done. */
export interface Draft {
  day: string;
  /** Without their tick. */
  off: number[];
  packs: Record<number, number>;
}

export const emptyDraft = (day: string): Draft => ({ day, off: [], packs: {} });

export const packsOf = (p: ProductToBuy, draft: Draft): number => draft.packs[p.product_id] ?? p.packs;

/** The products of a group that have a tick, with their number of packs. */
export function chosenOf(products: ProductToBuy[], draft: Draft): Array<{ product_id: number; quantity: number }> {
  const off = new Set(draft.off);
  return products.filter((p) => p.needed_id === null && !off.has(p.product_id)).map((p) => ({ product_id: p.product_id, quantity: packsOf(p, draft) }));
}
