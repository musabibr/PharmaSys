/**
 * What has to be bought: the one rule for everything that speaks of low stock.
 *
 * How fast a product sells is counted from the last days on which it was in
 * stock, so a product that is sold out most of the month doesn't look slow.
 */
import { addDaysISO, daysBetweenISO } from './dates';

/** Sales of so many days in stock say how fast something sells. */
export const COUNTED_DAYS = 30;
/** Older days say nothing any more: what is sold out for so long, and nobody bought, isn't missed. */
export const LOOK_BACK_DAYS = 60;
/** One good day of a new product isn't its usual day. */
const LEAST_DAYS = 7;
/** With fewer days in stock, it is said out loud how little is known. */
export const FEW_DAYS = 14;

export interface SupplyBatch {
  id: number;
  quantity_base: number;
  expiry_date: string;
  /** The day it came. */
  since: string;
  /** Put aside, not for sale. */
  aside: boolean;
}

/** What went out of a batch on a day. Goods that came in count below zero in `out`. */
export interface SupplyMove {
  batch_id: number;
  day: string;
  /** Sold, less what came back. */
  sold: number;
  /** Everything together: sold, taken out, corrected, received. */
  out: number;
}

export interface Pace {
  /** Base units a day. */
  daily: number;
  /** Sold in the days that were counted, and how many these are. */
  sold: number;
  days: number;
  /** The last day on which there was some to sell, if there is none now. */
  last_day: string | null;
}

/** Today and the days before it, the latest first. */
let lastDays: string[] = [];
function daysUntil(today: string): string[] {
  if (lastDays[0] !== today) lastDays = Array.from({ length: LOOK_BACK_DAYS }, (_, back) => addDaysISO(today, -back));
  return lastDays;
}

/** How fast a product sells, from its batches now and what happened to them, one day after the other, backwards. */
export function paceOf(batches: SupplyBatch[], moves: SupplyMove[], today: string): Pace {
  const left = new Map(batches.map((b) => [b.id, b.quantity_base]));
  const byDay = new Map<string, SupplyMove[]>();
  for (const move of moves) {
    const same = byDay.get(move.day);
    if (same) same.push(move);
    else byDay.set(move.day, [move]);
  }

  let days = 0;
  let sold = 0;
  let lastDay: string | null = null;
  for (const day of daysUntil(today)) {
    if (days === COUNTED_DAYS) break;
    const moved = byDay.get(day) ?? [];
    const soldThen = moved.reduce((sum, m) => sum + m.sold, 0);
    const had = batches.some((b) => !b.aside && b.since <= day && b.expiry_date >= day && left.get(b.id)! > 0);
    if (had || soldThen > 0) {
      days++;
      lastDay ??= day;
    }
    sold += soldThen;
    for (const m of moved) left.set(m.batch_id, (left.get(m.batch_id) ?? 0) + m.out);
  }
  sold = Math.max(0, sold);
  const hasSome = batches.some((b) => !b.aside && b.expiry_date >= today && b.quantity_base > 0);
  return { daily: sold / Math.max(days, LEAST_DAYS), sold, days, last_day: hasSome ? null : lastDay };
}

export interface Supply {
  /** In base units: what can be sold before it expires. */
  usable: number;
  /** What will expire before anybody buys it. */
  wasted: number;
  /** How many days it is enough for; null if it isn't sold. */
  lasts: number | null;
}

/** What the stock is worth to the customers, sold oldest expiry first at this pace. */
export function supplyOf(batches: SupplyBatch[], daily: number, today: string): Supply {
  const forSale = batches
    .filter((b) => !b.aside && b.quantity_base > 0 && b.expiry_date >= today)
    .sort((a, b) => (a.expiry_date < b.expiry_date ? -1 : a.expiry_date > b.expiry_date ? 1 : a.id - b.id));
  const all = forSale.reduce((sum, b) => sum + b.quantity_base, 0);
  if (daily <= 0) return { usable: all, wasted: 0, lasts: null };
  let usable = 0;
  for (const b of forSale) {
    const untilThen = (daysBetweenISO(today, b.expiry_date) + 1) * daily;
    usable += Math.min(b.quantity_base, Math.max(0, untilThen - usable));
  }
  return { usable, wasted: Math.floor(all - usable + 1e-6), lasts: usable / daily };
}

export interface ToBuy extends Pace, Supply {
  why: 'sold_out' | 'runs_out' | 'below_minimum';
  /** Whole packs, enough for the days asked for and for the product's own minimum. */
  packs: number;
}

/** Whether and how much of a product to buy so that it is enough for `forDays` days; null if there is enough. */
export function toBuy(
  product: { conversion_factor: number; min_stock_level: number },
  batches: SupplyBatch[], moves: SupplyMove[], forDays: number, today: string,
): ToBuy | null {
  const pace = paceOf(batches, moves, today);
  if (pace.days === 0) return null; // not there for months, and not missed
  const supply = supplyOf(batches, pace.daily, today);
  const pack = product.conversion_factor || 1;
  const minimum = product.min_stock_level * pack;
  const runsOut = supply.lasts !== null && supply.lasts < forDays;
  if (!runsOut && supply.usable >= minimum) return null;
  const missing = Math.max(pace.daily * forDays, minimum) - supply.usable;
  return {
    ...pace, ...supply,
    why: pace.last_day && pace.daily > 0 ? 'sold_out' : runsOut ? 'runs_out' : 'below_minimum',
    packs: Math.max(1, Math.ceil(missing / pack - 1e-6)),
  };
}
