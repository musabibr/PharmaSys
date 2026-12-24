import { countsInList, mergeRows, newestFirst } from '@/components/inventory/stock-count/count';
import { roundReport } from '@/components/inventory/stock-count/print-round';
import { byCategory, clickOn, entriesOf, lookOf, movedSince, nextFor, partName, rowsToLookAt, shortLabel } from '@/components/inventory/stock-count/round';
import type { CountPart, CountRoundDetails, CycleCountItem } from '@/api/types';

const TODAY = '2026-12-24';
const SARA = { id: 7, isAdmin: false };
const OMAR = { id: 8, isAdmin: false };
const BOSS = { id: 1, isAdmin: true };

const part = (id: number, over: Partial<CountPart> = {}): CountPart => ({
  id, title: 'Antibiotics', first: 'Amoxicillin 500mg', last: 'Cefixime 200mg', products: 50, to_count: 50, not_found: 0,
  count_id: null, counter_id: null, counter: null, active_at: null, ...over,
});
const bySara = { count_id: 31, counter_id: 7, counter: 'Sara', active_at: `${TODAY} 09:00:00` };
const round = (parts: CountPart[], over: Partial<CountRoundDetails> = {}): CountRoundDetails => ({
  id: 1, name: 'Full count, December 2026', order_by: 'category', part_size: 50, status: 'open', created_by: 1, created_at: '2026-12-21 08:00:00', finished_at: null,
  products: 100, to_count: 50, parts, counts: [], missing: [], right: 48, less: 1, more: 1, ...over,
});
const item = (id: number, system: number, quantity: number, over: Partial<CycleCountItem> = {}): CycleCountItem => ({
  id, cycle_count_id: 1, product_id: id, batch_id: null, expected_quantity: system, counted_quantity: quantity, system_quantity: system,
  variance: quantity - system, status: 'verified', counted_by: 7, counted_at: `${TODAY} 09:00:00`, entered_at: `${TODAY} 09:00:00`, moved_between: null, confirmed_variance: null, unit_cost: 10,
  product_name: `Product ${id}`, counted_by_username: 'Sara', parent_unit: 'Box', child_unit: 'Strip', conversion_factor: 10, part_id: 1, stock_now: quantity, ...over,
});

describe('a part on the map', () => {
  it('shows who is at it, what is done, and what comes next', () => {
    const parts = [part(1, { to_count: 0 }), part(2, { to_count: 20, ...bySara }), part(3), part(4), part(5, { to_count: 20, ...bySara, active_at: '2026-12-23 09:00:00' })];
    const looks = (viewer: typeof SARA) => parts.map((p) => lookOf(p, viewer, nextFor(round(parts), viewer, TODAY), TODAY));
    expect(looks(SARA)).toEqual(['done', 'mine', 'left', 'left', 'mine']);
    expect(looks(OMAR)).toEqual(['done', 'busy', 'next', 'left', 'left']); // what was left yesterday is free
    expect(nextFor(round(parts, { status: 'finished' }), OMAR, TODAY)).toBeUndefined();
  });

  it('is counted, looked at, or not for this user, when it is clicked', () => {
    const does = (viewer: typeof SARA, over: Partial<CountPart>) => clickOn(part(1, over), viewer, TODAY);
    expect(does(SARA, {})).toBe('count');
    expect(does(SARA, bySara)).toBe('count');
    expect(does(OMAR, bySara)).toBe('taken');
    expect(does(OMAR, { ...bySara, active_at: '2026-12-23 09:00:00' })).toBe('count');
    expect(does(SARA, { to_count: 0 })).toBe('finished');
    // An administrator can look into every part, also into finished ones and those of others.
    expect(does(BOSS, bySara)).toBe('look');
    expect(does(BOSS, { to_count: 0 })).toBe('look');
    expect(does(BOSS, { to_count: 30 })).toBe('look');
    expect(does(BOSS, {})).toBe('count');
    expect(does(BOSS, { ...bySara, counter_id: 1 })).toBe('count');
  });

  it('is named by its first and last product, or by a number', () => {
    expect(shortLabel(part(1), 3, true)).toBe('Amox – Cefi');
    expect(shortLabel(part(1, { first: 'Paracetamol 250mg', last: 'Paracetamol 500mg' }), 3, true)).toBe('Para');
    expect(shortLabel(part(1, { first: 'B12', last: 'أموكسيسيلين' }), 3, true)).toBe('B12 – أموك');
    expect(shortLabel(part(1), 3, false)).toBe('3');
  });

  it('is under its category', () => {
    const groups = byCategory([part(1, { to_count: 0 }), part(2, { to_count: 20 }), part(3, { title: null })]);
    expect(groups.map((g) => [g.title, g.parts.length, g.done, g.products])).toEqual([['Antibiotics', 2, 80, 100], [null, 1, 0, 50]]);
  });
});

it('a count is called by its part, without the name of the full count', () => {
  expect(partName({ name: 'Full count · Antibiotics · A – B', round_name: 'Full count' })).toBe('Antibiotics · A – B');
  expect(partName({ name: 'Behind the counter', round_name: 'Full count' })).toBe('Behind the counter');
  expect(partName({ name: 'Behind the counter' })).toBe('Behind the counter');
});

describe('what an administrator looks at', () => {
  const items = [item(1, 20, 20), item(2, 20, 15), item(3, 20, 20, { first_quantity: 12 }), item(4, 20, 0, { counted_quantity: null, variance: null, status: 'pending', counted_at: null })];
  const ids = (rows: CycleCountItem[]) => rows.map((r) => r.id);

  it('begins with what differs or was corrected, once the part is finished', () => {
    expect([ids(rowsToLookAt(items, true, false).rows), rowsToLookAt(items, true, false).rest]).toEqual([[2, 3], 1]);
    expect(ids(rowsToLookAt(items, true, true).rows)).toEqual([2, 3, 1]);
    expect(ids(rowsToLookAt(items, false, false).rows)).toEqual([1, 2, 3]);
  });

  it('has to be asked which time is meant, when stock has moved since', () => {
    expect(movedSince(item(1, 20, 20))).toBe(0);
    expect(movedSince(item(1, 20, 15, { stock_now: 12 }))).toBe(3); // booked, then 3 sold
    expect(movedSince(item(1, 20, 15, { status: 'counted', stock_now: 20 }))).toBe(0); // not booked yet
    expect(movedSince(item(1, 20, 15, { status: 'counted', stock_now: 26 }))).toBe(-6);
  });
});

it('of what was entered several times, the last entry stands', () => {
  const items = [
    item(1, 20, 20), item(2, 20, 15, { product_id: 1, counted_at: `${TODAY} 10:00:00` }), item(3, 20, 15, { product_id: 1, counted_at: `${TODAY} 10:00:00` }),
    item(4, 20, 19, { product_id: 4, outdated: 1 }), item(5, 20, 2, { product_id: 5, left_out: 1 }), item(6, 20, 20, { product_id: 5, counted_at: `${TODAY} 07:00:00` }),
  ];
  const { last, replaced } = entriesOf(items);
  expect(last.map((i) => i.id)).toEqual([3, 6]);
  expect(replaced.map((i) => i.id)).toEqual([1, 2, 4, 5]);
});

describe('the rows of a count', () => {
  it('keep the order of the shelf in a part, with new ones behind', () => {
    const [a, b, c] = [item(1, 5, 5, { product_name: 'Zinc' }), item(2, 5, 5, { product_name: 'Bandage' }), item(3, 5, 5, { product_name: 'Aspirin' })];
    expect(mergeRows([a, b], [c], false)).toEqual([a, b, c]);
    expect(mergeRows([a, b], [c])).toEqual([c, b, a]);
  });
  it('begin with the last scan along the shelves, before what waits for its number', () => {
    const waiting = item(4, 5, 5, { entered_at: null });
    expect(newestFirst([item(1, 5, 5, { entered_at: `${TODAY} 09:00:00` }), waiting, item(2, 5, 5, { entered_at: `${TODAY} 09:05:00` }), item(3, 5, 5, { entered_at: `${TODAY} 09:05:00` })]).map((i) => i.id)).toEqual([4, 3, 2, 1]);
  });
});

it('the list shows full counts as one row, what is open first, and not the parts', () => {
  const count = (id: number, over: object) => ({ id, name: `Count ${id}`, status: 'completed', part_id: null, kind: null, created_at: `2026-12-0${id} 08:00:00`, ...over });
  const rounds = [{ ...round([]), id: 100, created_at: '2026-12-01 07:00:00' }, { ...round([]), id: 101, status: 'finished', created_at: '2026-12-08 07:00:00' }];
  const counts = [count(1, {}), count(2, { part_id: 5 }), count(3, { kind: 'walk' }), count(4, { kind: 'absent' }), count(5, { kind: 'daily' }), count(6, { status: 'in_progress' })];
  expect(countsInList(rounds as any, counts as any).map((c) => c.id)).toEqual([6, 100, 101, 5, 1]);
});

it('one report tells about every part, who counted it, and every difference', () => {
  const t = (text: string, values: Record<string, unknown> = {}) => text.replace(/\{\{(\w+)\}\}/g, (_, key) => String(values[key]));
  const items = [
    item(1, 20, 20), item(2, 30, 15, { first_quantity: 12, corrected_by_username: 'boss', product_name: 'Aspirin <b>100</b>' }),
    item(3, 20, 26, { counted_by_username: 'Omar', counted_at: '2026-12-23 09:00:00' }), item(4, 20, 11, { product_id: 1, counted_at: '2026-12-22 09:00:00' }),
  ];
  const source = roundReport(round([part(1, { to_count: 0 }), part(2, { title: null })]), items, { showValue: true, t }).source;
  const text = source.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  expect(text).toContain('Full count, December 2026');
  expect(text).toContain('Antibiotics · Amoxicillin 500mg – Cefixime 200mg 50 / 50 Omar, Sara 23/12/2026 – 24/12/2026 2');
  expect(text).toContain('was 1 Box + 2 Strip, corrected by boss');
  expect(text).toContain('Counted again later');
  expect(source).not.toContain('<b>100</b>'); // names are printed as they are
  expect(roundReport(round([part(1)]), items, { showValue: false, t }).source).not.toContain('SDG');
});
