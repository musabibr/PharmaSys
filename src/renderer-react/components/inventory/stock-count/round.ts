import type { CountPart, CountRoundDetails, CycleCountItem } from '@/api/types';
import { isBusy, partsInTurn } from '../../../../core/common/count-parts';
import { isCounted } from './count';

/** Who is looking at the map. */
export interface Viewer {
  id: number;
  isAdmin: boolean;
}

/** How a part is drawn: finished, somebody is at it, the one to go on with, or still to do. */
export type PartLook = 'done' | 'mine' | 'busy' | 'next' | 'left';

export function lookOf(part: CountPart, viewer: Viewer, next: CountPart | undefined, today: string): PartLook {
  if (part.count_id !== null && part.counter_id === viewer.id) return 'mine';
  if (part.count_id !== null && isBusy(part, today)) return 'busy';
  if (part.to_count === 0) return 'done';
  return part.id === next?.id ? 'next' : 'left';
}

/**
 * What a click on a part does. An administrator sees what others have counted,
 * and can correct it. Everybody else counts, or is told why that part is not
 * for them.
 */
export function clickOn(part: CountPart, viewer: Viewer, today: string): 'count' | 'look' | 'finished' | 'taken' {
  if (part.count_id !== null && part.counter_id === viewer.id) return 'count';
  if (viewer.isAdmin) return part.count_id !== null || part.to_count < part.products ? 'look' : 'count';
  if (part.to_count === 0) return 'finished';
  return isBusy(part, today) ? 'taken' : 'count';
}

export const nextFor = (round: CountRoundDetails, viewer: Viewer, today: string): CountPart | undefined =>
  round.status === 'open' ? partsInTurn(round.parts, viewer.id, today)[0] : undefined;

const LETTERS = 4;
const start = (name: string): string => name.trim().slice(0, LETTERS).trim();

/** A part in short, by its first and last product: "Amox – Cefi". Where the names don't follow each other, its number. */
export function shortLabel(part: CountPart, number: number, byName: boolean): string {
  if (!byName) return String(number);
  const [first, last] = [start(part.first), start(part.last)];
  return first.toLowerCase() === last.toLowerCase() ? first : `${first} – ${last}`;
}

/** The parts under their category, in the order of the map. */
export function byCategory(parts: CountPart[]): Array<{ title: string | null; parts: CountPart[]; products: number; done: number }> {
  const groups = new Map<string | null, CountPart[]>();
  for (const part of parts) groups.set(part.title, [...(groups.get(part.title) ?? []), part]);
  return [...groups].map(([title, own]) => ({
    title, parts: own,
    products: own.reduce((sum, p) => sum + p.products, 0),
    done: own.reduce((sum, p) => sum + p.products - p.to_count, 0),
  }));
}

/** What the count is called on its own page: the name of the full count is left out. */
export const partName = (count: { name: string; round_name?: string | null }): string =>
  count.round_name && count.name.startsWith(`${count.round_name} · `) ? count.name.slice(count.round_name.length + 3) : count.name;

/** Rows of a part for the administrator. Once it is finished, what differs or was corrected comes first, and the `rest` only on request. */
export function rowsToLookAt(items: CycleCountItem[], isDone: boolean, all: boolean): { rows: CycleCountItem[]; rest: number } {
  const counted = items.filter(isCounted);
  if (!isDone) return { rows: counted, rest: 0 };
  const special = counted.filter((item) => item.variance || item.first_quantity != null);
  const rest = counted.filter((item) => !special.includes(item));
  return { rows: all ? [...special, ...rest] : special, rest: rest.length };
}

/**
 * Units that have left since a product was counted, or came in if negative. If
 * there are any, a corrected number can be of that time or of now, and that is
 * not the same.
 */
export function movedSince(item: CycleCountItem): number {
  const then = item.status === 'verified' ? item.counted_quantity : item.system_quantity;
  return (then ?? 0) - (item.stock_now ?? then ?? 0);
}

/** Everything that was entered in a full count: the entry that stands for each product, and those it replaced. */
export function entriesOf(items: CycleCountItem[]): { last: CycleCountItem[]; replaced: CycleCountItem[] } {
  const last = new Map<number, CycleCountItem>();
  for (const item of items) {
    const known = last.get(item.product_id);
    if (item.outdated || item.left_out) continue;
    if (!known || item.counted_at! > known.counted_at! || (item.counted_at === known.counted_at && item.id > known.id)) last.set(item.product_id, item);
  }
  const standing = [...last.values()];
  return { last: standing, replaced: items.filter((item) => !standing.includes(item)) };
}
