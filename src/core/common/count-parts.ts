/**
 * Counting everything in stock takes days, so a full count is cut into parts
 * that one person can count in one go. The start screen shows with these rules
 * what the server will do.
 */
import { addDaysISO, daysBetweenISO } from './dates';

/** By category or name, the most valuable goods first, without lists, or in the order of the last count. */
export const PART_ORDERS = ['category', 'name', 'value', 'walk', 'last'] as const;
export type PartOrder = (typeof PART_ORDERS)[number];

/** How many products a part has at most. */
export const PART_SIZES = [25, 50, 100];

export interface CutPart {
  /** The category, when the parts follow the categories. */
  title: string | null;
  product_ids: number[];
}

/**
 * Cut products into parts of at most `size`, in the order they come in. A
 * category that is too big is split evenly: 101 products make three parts of
 * 34, not two of 50 and one of 1. For people who scan along the shelves the
 * parts only show how far they got, so those follow the categories too.
 */
export function cutIntoParts(products: Array<{ id: number; category_name: string | null }>, order: PartOrder, size: number): CutPart[] {
  const groups = new Map<string | null, number[]>();
  for (const { id, category_name } of products) {
    const title = order === 'category' || order === 'walk' ? category_name : null;
    const group = groups.get(title);
    if (group) group.push(id);
    else groups.set(title, [id]);
  }
  return [...groups]
    .sort(([a], [b]) => Number(a === null) - Number(b === null) || (a ?? '').localeCompare(b ?? ''))
    .flatMap(([title, ids]) => {
      const parts = Math.ceil(ids.length / size);
      return Array.from({ length: parts }, (_, i) => ({
        title, product_ids: ids.slice(Math.round((i * ids.length) / parts), Math.round(((i + 1) * ids.length) / parts)),
      }));
    });
}

/** What the rules below look at: how much is left, who is at it, and since when. */
interface PartState {
  to_count: number;
  counter_id: number | null;
  /** When it was opened, or something was entered in it last. */
  active_at: string | null;
}

/** Whether somebody is counting a part today. One that was left unfinished on another day is free for everybody. */
export function isBusy(part: Pick<PartState, 'counter_id' | 'active_at'>, today: string): boolean {
  return part.counter_id !== null && (part.active_at ?? '').slice(0, 10) >= today;
}

/** The parts a user can go on with: first the one they have begun, then those that nobody is at. */
export function partsInTurn<T extends PartState>(parts: T[], userId: number, today: string): T[] {
  const open = parts.filter((part) => part.to_count > 0);
  return [...open.filter((part) => part.counter_id === userId), ...open.filter((part) => part.counter_id !== userId && !isBusy(part, today))];
}

/**
 * What there was of a product at the time of the first count, when more of it
 * turned up in a second place later. What was sold in between may have come from
 * there, or the shelf was filled up from there: as far as that explains what is
 * missing, nothing is.
 */
export function inTwoPlaces(first: { quantity: number; system_quantity: number; sold_between: number }, second: number): number {
  const sum = first.quantity + second;
  return Math.max(sum, Math.min(first.system_quantity, sum + first.sold_between));
}

/** How long a count has been going on, and when it will be over at this pace. Null while there is no telling. */
export function forecast({ products, to_count, created_at }: { products: number; to_count: number; created_at: string }, today: string): { day: number; finish: string | null } {
  const day = daysBetweenISO(created_at.slice(0, 10), today) + 1;
  const daysLeft = Math.ceil((to_count * day) / (products - to_count));
  return { day, finish: daysLeft <= 365 ? addDaysISO(today, daysLeft) : null };
}
