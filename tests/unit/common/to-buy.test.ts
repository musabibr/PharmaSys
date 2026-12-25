import { paceOf, supplyOf, toBuy, type SupplyBatch, type SupplyMove } from '@core/common/to-buy';
import { addDaysISO } from '@core/common/dates';

const TODAY = '2026-06-30';
const ago = (days: number) => addDaysISO(TODAY, -days);

const batch = (over: Partial<SupplyBatch> = {}): SupplyBatch => ({ id: 1, quantity_base: 0, expiry_date: '2030-01-31', since: '2026-01-01', aside: false, ...over });
const sale = (days: number, sold: number, batch_id = 1): SupplyMove => ({ batch_id, day: ago(days), sold, out: sold });
/** One sale of `sold` on each of these days. */
const daily = (from: number, until: number, sold: number, batch_id = 1) => Array.from({ length: from - until + 1 }, (_, i) => sale(from - i, sold, batch_id));
const came = (days: number, quantity: number, batch_id = 1): SupplyMove => ({ batch_id, day: ago(days), sold: 0, out: -quantity });
const box = { conversion_factor: 1, min_stock_level: 0 };

describe('how fast it sells', () => {
  it('goes by the last 30 days', () => {
    expect(paceOf([batch({ quantity_base: 50 })], [sale(45, 600), ...daily(29, 0, 2)], TODAY)).toMatchObject({ daily: 2, sold: 60, days: 30, last_day: null });
  });

  it('counts only days on which there was some', () => {
    // Sold out for 20 days: the 30 days before them count, and not 10 of 30.
    expect(paceOf([batch()], daily(59, 20, 3), TODAY)).toMatchObject({ daily: 3, days: 30, last_day: ago(20) });
  });

  it('knows the days between two deliveries on which there was none', () => {
    const moves = [...daily(29, 25, 4), came(4, 100, 2), ...daily(4, 0, 4, 2)];
    expect(paceOf([batch({ since: ago(29) }), batch({ id: 2, quantity_base: 80, since: ago(4) })], moves, TODAY)).toMatchObject({ daily: 4, sold: 40, days: 10 });
  });

  it('also when the second delivery went into the same batch', () => {
    const moves = [...daily(29, 25, 4), came(4, 100), ...daily(4, 0, 4)];
    expect(paceOf([batch({ quantity_base: 80, since: ago(29) })], moves, TODAY).days).toBe(10);
  });

  it('leaves out days on which the goods had expired or were put aside', () => {
    expect(paceOf([batch({ quantity_base: 9, expiry_date: ago(10) })], daily(19, 10, 1), TODAY)).toMatchObject({ days: 30, last_day: ago(10) });
    expect(paceOf([batch({ quantity_base: 9, aside: true })], [], TODAY)).toMatchObject({ days: 0, last_day: null });
  });

  it('takes off what came back, but never below nothing', () => {
    expect(paceOf([batch({ quantity_base: 5 })], [sale(3, 30), sale(1, -15)], TODAY)).toMatchObject({ sold: 15 });
    expect(paceOf([batch({ quantity_base: 5 })], [sale(1, -15)], TODAY)).toMatchObject({ sold: 0, daily: 0 });
  });

  it('is careful with a product that is new', () => {
    expect(paceOf([batch({ quantity_base: 5, since: ago(1) })], [sale(1, 7)], TODAY)).toMatchObject({ sold: 7, days: 2, daily: 1 });
  });
});

describe('how long the stock is enough', () => {
  it('sells the oldest expiry first', () => {
    expect(supplyOf([batch({ quantity_base: 20 }), batch({ id: 2, quantity_base: 10, expiry_date: '2026-08-31' })], 2, TODAY)).toEqual({ usable: 30, wasted: 0, lasts: 15 });
  });

  it('leaves out what expires before anybody buys it', () => {
    // 5 days, today included, at 2 a day
    const ending = batch({ quantity_base: 100, expiry_date: '2026-07-04' });
    expect(supplyOf([ending], 2, TODAY)).toEqual({ usable: 10, wasted: 90, lasts: 5 });
    expect(supplyOf([ending, batch({ id: 2, quantity_base: 40 })], 2, TODAY)).toMatchObject({ usable: 50, lasts: 25 });
  });

  it('never ends for what nobody buys', () => {
    expect(supplyOf([batch({ quantity_base: 4 })], 0, TODAY)).toEqual({ usable: 4, wasted: 0, lasts: null });
  });
});

describe('what to buy', () => {
  it('sold out, and sold before', () => {
    expect(toBuy(box, [batch()], daily(31, 2, 2), 30, TODAY)).toMatchObject({ why: 'sold_out', last_day: ago(2), packs: 60 });
  });

  it('sold out for months: nobody misses it', () => {
    expect(toBuy({ ...box, min_stock_level: 5 }, [batch()], [], 30, TODAY)).toBeNull();
    expect(toBuy(box, [], [], 30, TODAY)).toBeNull();
  });

  it('what is used up before the days are over, but not what is enough', () => {
    const sold = daily(29, 0, 2);
    expect(toBuy(box, [batch({ quantity_base: 59 })], sold, 30, TODAY)).toMatchObject({ why: 'runs_out', lasts: 29.5, packs: 1 });
    expect(toBuy(box, [batch({ quantity_base: 60 })], sold, 30, TODAY)).toBeNull();
    expect(toBuy(box, [batch({ quantity_base: 60 })], sold, 60, TODAY)).toMatchObject({ packs: 60 });
    expect(toBuy(box, [batch({ quantity_base: 20 })], sold, 7, TODAY)).toBeNull();
  });

  it('in whole packs, rounded up', () => {
    const strips = { conversion_factor: 10, min_stock_level: 0 };
    const left = (quantity_base: number) => toBuy(strips, [batch({ quantity_base })], daily(29, 0, 1), 30, TODAY);
    expect(left(0)).toMatchObject({ packs: 3 });
    expect(left(9)).toMatchObject({ packs: 3 });
    expect(left(29)).toMatchObject({ packs: 1 });
  });

  it('a minimum of its own counts in packs, also for what is hardly sold', () => {
    const wanted = { conversion_factor: 10, min_stock_level: 5 };
    const left = (quantity_base: number, moves: SupplyMove[] = []) => toBuy(wanted, [batch({ quantity_base })], moves, 30, TODAY);
    expect(left(49)).toMatchObject({ why: 'below_minimum', lasts: null, packs: 1 });
    expect(left(50)).toBeNull();
    // Enough for the month, but not for the minimum.
    expect(left(40, daily(29, 0, 1))).toMatchObject({ why: 'below_minimum', lasts: 40, packs: 1 });
    // The larger of the two is bought.
    expect(left(0, daily(29, 0, 1))).toMatchObject({ why: 'sold_out', packs: 5 });
  });

  it('goods that expire first are no stock', () => {
    expect(toBuy(box, [batch({ quantity_base: 500, expiry_date: '2026-07-04' })], daily(29, 0, 2), 30, TODAY)).toMatchObject({ why: 'runs_out', wasted: 490, packs: 50 });
  });
});
