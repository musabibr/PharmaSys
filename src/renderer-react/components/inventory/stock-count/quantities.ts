import type { CycleCountItem } from '@/api/types';
import { formatQuantity, unitLabel } from '@/lib/utils';
import { toAsciiDigits } from '../../../../core/common/dates';

type Units = Pick<CycleCountItem, 'parent_unit' | 'child_unit' | 'conversion_factor'>;

export const packSize = (item: Units): number => Math.max(1, item.conversion_factor ?? 1);
export const packName = (item: Units): string => unitLabel(item.parent_unit, 'box');
export const unitName = (item: Units): string => unitLabel(item.child_unit, 'unit');

export const quantityText = (quantity: number, item: Units): string =>
  formatQuantity(quantity, item.parent_unit || 'box', item.child_unit, packSize(item));

/** The two fields of a quantity, as text: packs and, when a pack is sold in parts, small units. */
export interface Typed {
  packs: string;
  units: string;
}

/** What went into a quantity field, with plain digits. */
export const plain = (typed: string): string => toAsciiDigits(typed).replace(/\s/g, '');

/** Whether this can be a quantity (or nothing yet). Longer numbers are barcodes, and "2.5" is no number of boxes. */
export const isQuantity = (typed: string): boolean => /^\d{0,6}$/.test(typed);

/** What was typed, in base units: null when nothing was, NaN when it is no quantity. */
export function typedQuantity({ packs, units }: Typed, size: number): number | null {
  if (packs === '' && units === '') return null;
  if (!isQuantity(packs) || !isQuantity(units)) return NaN;
  return Number(packs) * size + Number(units);
}

/** What was typed in a row and isn't saved yet. */
export interface Draft extends Typed {
  /** Typed before a "+", in base units. */
  before: number | null;
  /** Comes on top of the entry instead of replacing it. */
  add: boolean;
}

export const BLANK: Typed = { packs: '', units: '' };

/** The quantity that is saved for a draft: null when nothing was typed, NaN when it is no quantity. */
export function draftQuantity(draft: Draft, size: number): number | null {
  const last = typedQuantity(draft, size);
  return last === null ? draft.before : (draft.before ?? 0) + last;
}

/** After "+": what was typed so far, or else the entry, stays, and the fields take what was found in the next place. */
export function addMore(draft: Draft | null, counted: boolean, size: number): Draft | null {
  const soFar = draft && draftQuantity(draft, size);
  if (Number.isNaN(soFar) || (soFar === null && !counted)) return draft;
  return { ...BLANK, before: soFar, add: soFar === null || draft!.add };
}

/** A counted quantity as it stands in its fields. Without small units it is a number of packs. */
export function asTyped(quantity: number | null, size: number): Typed {
  if (quantity === null) return BLANK;
  return size > 1
    ? { packs: String(Math.floor(quantity / size)), units: String(quantity % size) }
    : { packs: String(quantity), units: '' };
}

/**
 * A product scanned while a quantity field had the focus: its barcode went
 * behind what had been typed there. Takes the two apart again.
 */
export function scannedInto(text: string, isBarcode: (code: string) => boolean): { typed: string; barcode: string } {
  for (let at = 0; at < text.length && isQuantity(text.slice(0, at)); at++) {
    if (isBarcode(text.slice(at))) return { typed: text.slice(0, at), barcode: text.slice(at) };
  }
  return { typed: '', barcode: text };
}
