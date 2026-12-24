import type { CycleCountItem } from '@/api/types';
import { packName, packSize, quantityText, unitName } from './quantities';

/** Smaller differences than this many packs are never too far off. */
const FAR_PACKS = 5;

/**
 * Something about an entry that only a person can answer. The first four are
 * about units that moved around the time of counting, and may be part of the
 * number or not.
 */
export interface Doubt {
  kind: 'between' | 'received' | 'damaged' | 'corrected' | 'changed' | 'unit' | 'far' | 'no-batch' | 'pack-size';
  /** Units that came in or, negative, went out. */
  moved: number;
  /** What was counted if the entry isn't meant as it stands. */
  instead: number;
}

/**
 * What to ask about an entry before it changes the stock, if anything. An
 * entry that agrees with the system isn't questioned, nor one that somebody has
 * confirmed. Units that moved are only asked about when they would explain the
 * difference.
 */
export function doubtOf(item: CycleCountItem): Doubt | null {
  const { counted_quantity: counted, system_quantity: system, variance, status } = item;
  if (status === 'pending') return item.counted_at ? { kind: 'pack-size', moved: 0, instead: 0 } : null;
  if (status !== 'counted' || counted === null || system === null || !variance) return null;
  if (item.later_count || variance === item.confirmed_variance) return null;
  if (variance > 0 && !item.has_batch) return { kind: 'no-batch', moved: 0, instead: counted };

  // Units that went out and came in: what the entry would have to be without, or with them.
  const [between, received, damaged, corrected] = [item.moved_between, item.received_since, item.damaged_since, item.corrected_since].map((n) => n ?? 0);
  const explanations: Array<[Doubt['kind'], number, number]> = [
    ['between', between, counted + between],
    ['received', received, counted - received],
    ['damaged', -damaged, counted + damaged],
    ['corrected', -corrected, counted - corrected],
  ];
  for (const [kind, moved, instead] of explanations) {
    if (moved === 0 || Math.abs(instead - system) >= Math.abs(variance)) continue;
    return { kind: instead < 0 ? 'changed' : kind, moved, instead };
  }

  // Only packs, or only small units: the other one may be meant if that comes much closer.
  const size = packSize(item);
  const instead = counted % size === 0 ? counted / size : counted * size;
  if (size > 1 && system > 0 && (counted < size || counted % size === 0) && 3 * Math.abs(instead - system) <= Math.abs(variance)) {
    return { kind: 'unit', moved: 0, instead };
  }

  const far = Math.abs(variance) >= FAR_PACKS * size && Math.abs(variance) > Math.max(counted, system) / 2;
  return far ? { kind: 'far', moved: 0, instead: counted } : null;
}

export interface Question {
  text: string;
  /** What to click, and the quantity that means. */
  answers: Array<{ label: string; quantity: number }>;
}

/** The question in words. `blind` keeps to itself what the system expects. */
export function questionOf({ kind, moved, instead }: Doubt, item: CycleCountItem, blind: boolean, t: (text: string, values?: Record<string, unknown>) => string): Question {
  const counted = item.counted_quantity ?? 0;
  const [less, more] = [Math.min(counted, instead), Math.max(counted, instead)];
  const quantity = quantityText(Math.abs(moved), item);
  const included = [{ label: t('Yes'), quantity: less }, { label: t('No'), quantity: more }];
  const right = [{ label: t('This number is right'), quantity: counted }];
  switch (kind) {
    case 'between': return {
      text: moved < 0
        ? t('Between the entries for this product, {{quantity}} went out. Are they included in this number?', { quantity })
        : t('Between the entries for this product, {{quantity}} came in. Are they included in this number?', { quantity }),
      answers: included,
    };
    case 'received': return { text: t('After this was counted, {{quantity}} came in. Are they included in this number?', { quantity }), answers: included };
    case 'damaged': return {
      text: t('After this was counted, {{quantity}} were reported as damaged or expired. Are they included in this number?', { quantity }),
      answers: included,
    };
    case 'corrected': return {
      text: moved < 0
        ? t('After this was counted, somebody took {{quantity}} out of stock by hand. Are they included in this number?', { quantity })
        : t('After this was counted, somebody added {{quantity}} to the stock by hand. Are they included in this number?', { quantity }),
      answers: included,
    };
    case 'changed': return { text: t('The stock has changed since this was counted. Count it again, or confirm this number.'), answers: right };
    case 'unit': return {
      text: t('Which unit did you mean? If the number is wrong, type the right one above.'),
      answers: [{ label: `${less} ${packName(item)}`, quantity: more }, { label: `${less} ${unitName(item)}`, quantity: less }],
    };
    case 'far': return {
      text: blind
        ? t('Look once more, please. If this number is wrong, type the right one above.')
        : t('The system expects {{quantity}}. If this number is wrong, type the right one above.', { quantity: quantityText(item.system_quantity ?? 0, item) }),
      answers: right,
    };
    case 'no-batch': return {
      text: t('The system has never had this product in stock. Add a batch with its expiry date and price, so that it can be sold.'), answers: [],
    };
    case 'pack-size': return { text: t('The pack size was changed after this was counted. Count it again, please.'), answers: [] };
  }
}
