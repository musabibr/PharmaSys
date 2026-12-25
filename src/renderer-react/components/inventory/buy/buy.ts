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

/** "16 Box left, enough for 5 days · sells 3 Box a day" */
export function whyText(p: ProductToBuy, language: string, t: Translate, today = todayLocalISO()): string {
  const amount = (base: number) => isolated(formatQuantity(base, p.parent_unit, p.child_unit, p.conversion_factor));
  const minimum = amount(p.min_stock_level * p.conversion_factor);
  const pace = p.daily <= 0 ? '' : p.days < FEW_DAYS
    ? t('sold {{quantity}} in {{days}}', { quantity: amount(p.sold), days: daysInWords(p.days, language) })
    : paceText(p.daily, p, t);
  const left = p.last_day
    ? t('sold out {{when}}', { when: howFar(p.last_day, language, today) })
    : p.why === 'below_minimum' ? t('{{quantity}} left', { quantity: amount(p.stock_base) })
    : p.wasted > 0 ? t('{{quantity}} left, but {{part}} will expire before it is sold', { quantity: amount(p.stock_base), part: amount(p.wasted) })
    : p.lasts! < 1 ? t('{{quantity}} left, not enough for today', { quantity: amount(p.stock_base) })
    : t('{{quantity}} left, enough for {{days}}', { quantity: amount(p.stock_base), days: daysInWords(Math.floor(p.lasts!), language) });
  return [left, p.why === 'below_minimum' && t('you want at least {{quantity}}', { quantity: minimum }), pace].filter(Boolean).join(' · ');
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
