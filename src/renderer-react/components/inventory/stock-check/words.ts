/** What the stock ledger and an opened product in it say. */
import type { TFunction } from 'i18next';
import { localMessage } from '@/api';
import type { StockCheckDetails, StockCheckRow, StockRecord } from '@/api/types';
import { formatAmount, formatQuantity, isolated } from '@/lib/utils';
import { dayText } from '@/lib/when';

type Movement = StockCheckDetails['movements'][number];
type Tone = 'right' | 'missing' | 'extra' | 'unclear';

export const TONE_CLASS: Record<Tone, string> = {
  right: 'text-success', missing: 'text-destructive', extra: 'text-amber-700 dark:text-amber-400', unclear: 'text-amber-700 dark:text-amber-400',
};

export const quantity = (units: number, p: StockCheckRow): string => formatQuantity(Math.abs(units), p.parent_unit, p.child_unit, p.conversion_factor);

/** With a minus where something went, or where more went than ever came in. */
export const signedQuantity = (units: number, p: StockCheckRow): string => (units === 0 ? '0' : units < 0 ? `\u2066−\u2069${quantity(units, p)}` : quantity(units, p));

/** What everything that came in and went adds up to. */
export const shouldBe = ({ came_in, sold, came_back, adjusted }: StockCheckRow): number => came_in - sold + came_back + adjusted;

const toneOf = (row: StockCheckRow): Tone => (row.difference < 0 ? 'missing' : row.difference > 0 ? 'extra' : row.unexplained !== 0 ? 'unclear' : 'right');

export function verdict(row: StockCheckRow, t: TFunction): { tone: Tone; text: string } {
  const tone = toneOf(row);
  const units = quantity(row.difference, row);
  const text = { right: () => t('right'), unclear: () => t('not known'), missing: () => t('{{units}} missing', { units }), extra: () => t('{{units}} too many', { units }) };
  return { tone, text: text[tone]() };
}

/** What is missing comes first, the most valuable at the top. What is right stays as it was. */
export function inOrder(rows: StockCheckRow[]): StockCheckRow[] {
  const rank = { missing: 0, extra: 1, unclear: 2, right: 3 };
  const packs = (row: StockCheckRow) => Math.abs(row.difference) / row.conversion_factor;
  return [...rows].sort((a, b) => rank[toneOf(a)] - rank[toneOf(b)] || (b.worth ?? 0) - (a.worth ?? 0) || packs(b) - packs(a));
}

/** With a sign, as it came or went. Written from left to right in Arabic too, or the sign would stand behind the number. */
export const signed = (units: number): string => (units === 0 ? '0' : `\u2066${units > 0 ? '+' : '−'}${formatAmount(Math.abs(units))}\u2069`);

export function movementText(movement: Movement, all: Movement[], t: TFunction): string {
  const { kind, records, first_at } = movement;
  const day = isolated(dayText(first_at));
  switch (kind) {
    case 'entered': {
      if (records > 1) return t('Entered without an invoice ({{n}})', { n: records });
      const isFirst = all.every((m) => !m.first_at || !first_at || m.first_at.slice(0, 10) >= first_at.slice(0, 10));
      return isFirst ? t('First stock, entered without an invoice on {{day}}', { day }) : t('Entered without an invoice on {{day}}', { day });
    }
    case 'bought': return records > 1 ? t('Bought (invoices: {{n}})', { n: records }) : t('Bought on {{day}}', { day });
    case 'sold': return t('Sold');
    case 'returned': return t('Given back by customers');
    case 'damaged': return t('Damaged');
    case 'expired': return t('Expired, taken out');
    case 'found': return t('Found at the till');
    case 'corrected': return t('Corrected');
    case 'counted': return t('Put right by earlier stock counts');
    case 'unknown': return t('Changed, and nobody wrote down why');
  }
}

/** What there is to say about one record, besides its day, number and user. */
export function recordText({ kind, note }: StockRecord, t: TFunction): string {
  if (kind === 'entered') return note === 'earlier' ? t('Was there before the program wrote this down') : t('Entered without an invoice');
  if (kind === 'found') return t('Found at the till');
  if (kind === 'unknown') return t('Nobody wrote down why');
  if (kind === 'corrected' && note === 'changed') return t('Changed by hand, without a reason');
  return note ? localMessage(note) : '';
}
