import {
  finishPlan, matches, mergeRows, productsInScope, rowsToShow, systemQuantity, totalsOf, type ScopeChoice,
} from '@/components/inventory/stock-count/count';
import { doubtOf, questionOf } from '@/components/inventory/stock-count/doubts';
import {
  addMore, asTyped, draftQuantity, plain, quantityText, scannedInto, typedQuantity, type Draft,
} from '@/components/inventory/stock-count/quantities';
import type { CountableProduct, CycleCountItem } from '@/api/types';

const product = (id: number, over: Partial<CountableProduct> = {}): CountableProduct => ({
  id, name: `Product ${id}`, generic_name: null, barcode: null, other_names: null, category_name: 'Tablets', parent_unit: 'Box', child_unit: 'Strip',
  conversion_factor: 10, on_hand: 5, last_counted_at: null, open_count_id: null, ...over,
});

const row = (id: number, over: Partial<CycleCountItem> = {}): CycleCountItem => ({
  id, cycle_count_id: 1, product_id: id, batch_id: null, expected_quantity: 20, counted_quantity: null, system_quantity: null,
  variance: null, status: 'pending', counted_by: null, counted_at: null, entered_at: null, moved_between: null, confirmed_variance: null, unit_cost: null, product_name: `Product ${id}`,
  parent_unit: 'Box', child_unit: 'Strip', conversion_factor: 10, ...over,
});
const counted = (id: number, system: number, quantity: number, over: Partial<CycleCountItem> = {}) =>
  row(id, { counted_quantity: quantity, system_quantity: system, variance: quantity - system, status: 'counted', unit_cost: 10, has_batch: 1, ...over });

describe('what a new count covers', () => {
  const products = [
    product(1), product(2, { on_hand: 0 }), product(3, { category_name: 'Syrups' }), product(4, { category_name: null }),
    product(5, { last_counted_at: '2026-12-01 10:00:00' }), product(6, { last_counted_at: '2026-11-24 23:59:00' }),
  ];
  const inScope = (choice: Partial<ScopeChoice>) =>
    productsInScope(products, { scope: 'stock', category: '', days: 30, chosen: new Set(), ...choice }, '2026-12-24');

  it('is what the system has in stock', () => {
    expect(inScope({})).toEqual([1, 3, 4, 5, 6]);
    expect(inScope({ scope: 'category', category: 'Tablets' })).toEqual([1, 5, 6]);
  });
  it('is what was not counted for a while, or never', () => {
    expect(inScope({ scope: 'stale' })).toEqual([1, 3, 4, 6]);
    expect(inScope({ scope: 'stale', days: 23 })).toEqual([1, 3, 4, 5, 6]);
  });
  it('is what was picked, in stock or not, or nothing yet', () => {
    expect(inScope({ scope: 'chosen', chosen: new Set([2, 3]) })).toEqual([2, 3]);
    expect(inScope({ scope: 'empty' })).toEqual([]);
  });
});

describe('the rows on screen', () => {
  const items = [
    row(1), counted(2, 20, 20), counted(3, 20, 15), counted(4, 20, 26, { barcode: '6281000000014' }),
    row(5, { product_name: 'Panadol Extra 500mg' }),
  ];
  const ids = (list: CycleCountItem[]) => list.map((i) => i.id);

  it('are filtered', () => {
    expect(ids(rowsToShow(items, 'all', ''))).toEqual([1, 2, 3, 4, 5]);
    expect(ids(rowsToShow(items, 'open', ' '))).toEqual([1, 5]);
    expect(ids(rowsToShow(items, 'counted', ''))).toEqual([2, 3, 4]);
    expect(ids(rowsToShow(items, 'shortage', ''))).toEqual([3]);
    expect(ids(rowsToShow(items, 'overage', ''))).toEqual([4]);
  });
  it('are found by name, generic name or barcode whatever the filter says', () => {
    expect(ids(rowsToShow([row(1, { generic_name: 'Paracetamol' }), row(2)], 'counted', 'paracet'))).toEqual([1]);
    expect(ids(rowsToShow(items, 'shortage', '6281000000014'))).toEqual([4]);
    expect(ids(rowsToShow(items, 'counted', 'pana 500'))).toEqual([5]);
    expect(matches('٥٠٠ extra', 'Panadol Extra 500mg')).toBe(true);
    expect(matches('panadol 250', 'Panadol Extra 500mg', null)).toBe(false);
  });
  it('add up', () => {
    expect(totalsOf(items)).toEqual({ products: 5, counted: 3, toCheck: 0, leftOut: 0, shortages: 1, overages: 1, shortageValue: 50, overageValue: 60 });
    // Counts of earlier versions don't know what a unit cost.
    expect(totalsOf([counted(1, 5, 1, { unit_cost: null })])).toMatchObject({ shortages: 1, shortageValue: 0 });
  });
  it('take in changed and added ones', () => {
    const merged = mergeRows([row(1), row(3)], [counted(3, 20, 19), row(2)]);
    expect(merged.map((i) => [i.id, i.counted_quantity])).toEqual([[1, null], [2, null], [3, 19]]);
  });
});

it('compares with the stock of the right moment', () => {
  expect(systemQuantity(counted(1, 18, 18, { stock_now: 12 }), true)).toBe(18);
  expect(systemQuantity(row(1, { stock_now: 12 }), true)).toBe(12);
  expect(systemQuantity(row(1, { stock_now: 12 }), false)).toBe(20);
  expect(systemQuantity(row(1, { counted_quantity: 3, stock_now: 12 }), true)).toBe(20); // counted by an earlier version
});

describe('a typed quantity', () => {
  it('is packs and small units', () => {
    expect(typedQuantity({ packs: '3', units: '2' }, 10)).toBe(32);
    expect(typedQuantity({ packs: '', units: '35' }, 10)).toBe(35);
    expect(typedQuantity({ packs: '4', units: '' }, 1)).toBe(4);
  });
  it('is 0 only when 0 was typed', () => {
    expect(typedQuantity({ packs: '', units: '' }, 10)).toBeNull();
    expect(typedQuantity({ packs: '0', units: '' }, 10)).toBe(0);
  });
  it('is a whole number, and no barcode', () => {
    for (const packs of ['6281000000014', '2.5', '-1', 'A12']) expect(typedQuantity({ packs, units: '' }, 10)).toBeNaN();
    expect(typedQuantity({ packs: '1', units: '1234567' }, 10)).toBeNaN();
  });
  it('can be typed with Arabic digits', () => {
    expect(plain(' ٣٥')).toBe('35');
  });
  it('comes back the way it was counted', () => {
    expect(asTyped(32, 10)).toEqual({ packs: '3', units: '2' });
    expect(asTyped(0, 10)).toEqual({ packs: '0', units: '0' });
    expect(asTyped(7, 1)).toEqual({ packs: '7', units: '' });
    expect(asTyped(null, 10)).toEqual({ packs: '', units: '' });
  });
});

describe('"+"', () => {
  const typed = (packs: string, over: Partial<Draft> = {}): Draft => ({ packs, units: '', before: null, add: false, ...over });
  const next = (draft: Draft | null, packs: string) => ({ ...draft!, packs });

  it('sums up what was found in several places', () => {
    const draft = next(addMore(next(addMore(typed('5'), false, 10), '2'), false, 10), '1');
    expect(draft).toMatchObject({ before: 70, add: false });
    expect(draftQuantity(draft, 10)).toBe(80);
  });
  it('adds to the entry when nothing was typed instead of it', () => {
    expect(addMore(null, true, 10)).toEqual({ packs: '', units: '', before: null, add: true });
    expect(addMore(typed(''), true, 10)).toMatchObject({ before: null, add: true });
    expect(addMore(typed('5'), true, 10)).toMatchObject({ before: 50, add: false });
    expect(addMore(typed('3', { add: true }), true, 10)).toMatchObject({ before: 30, add: true });
  });
  it('can be pressed twice', () => {
    for (const draft of [typed('5'), typed('0'), null]) {
      const once = addMore(draft, true, 10);
      expect(addMore(once, true, 10)).toEqual(once);
    }
  });
  it('does nothing without a number to add to', () => {
    expect(addMore(null, false, 10)).toBeNull();
    expect(addMore(typed('2.5'), true, 10)).toEqual(typed('2.5'));
  });
  it('loses nothing when no more is typed', () => {
    expect(draftQuantity(addMore(typed('0'), false, 10)!, 10)).toBe(0);
    expect(draftQuantity(addMore(null, true, 10)!, 10)).toBeNull();
  });
});

it('tells a barcode that went into a quantity field from the quantity before it', () => {
  const known = (code: string) => ['6281000000014', 'ABC-12'].includes(code);
  expect(scannedInto('6281000000014', known)).toEqual({ typed: '', barcode: '6281000000014' });
  expect(scannedInto('36281000000014', known)).toEqual({ typed: '3', barcode: '6281000000014' });
  expect(scannedInto('12ABC-12', known)).toEqual({ typed: '12', barcode: 'ABC-12' });
  expect(scannedInto('9999999999999', known)).toEqual({ typed: '', barcode: '9999999999999' });
});

describe('an entry is questioned', () => {
  const entry = (system: number, quantity: number, over: Partial<CycleCountItem> = {}) => counted(1, system, quantity, over);
  /** The kind of question, with the quantities to choose from. */
  const asked = (item: CycleCountItem) => {
    const doubt = doubtOf(item);
    return doubt && [doubt.kind, ...questionOf(doubt, item, false, (text) => text).answers.map((a) => ('quantity' in a ? a.quantity : a.does))];
  };

  it('not when it agrees with the system, or somebody has confirmed it', () => {
    expect(asked(entry(200, 200, { moved_between: -30, received_since: 50, damaged_since: 3 }))).toBeNull();
    expect(asked(entry(200, 0))).toEqual(['far', 0]);
    expect(asked(entry(200, 0, { confirmed_variance: -200 }))).toBeNull();
    expect(asked(entry(190, 0, { confirmed_variance: -200 }))).toEqual(['far', 0]); // an invoice has been corrected since
    expect(asked(row(1))).toBeNull();
  });

  it('when the same full count has found some of it before, in another place or on another day', () => {
    const before = { id: 9, quantity: 50, system_quantity: 80, counted_at: '2026-12-21 10:00:00', username: 'Sara', sold_between: 0, received_since: 0 };
    expect(asked(entry(80, 30, { before }))).toEqual(['again', 'add', 30, 'remove']);
    expect(asked(entry(30, 30, { before }))).toEqual(['again', 'add', 30, 'remove']); // also when the number agrees
    expect(asked(entry(80, 0, { before }))).toEqual(['again', 'remove', 0]);
    // What came in since may be among the boxes counted now, so they can't just be added.
    expect(asked(entry(80, 30, { before: { ...before, received_since: 10 } }))).toEqual(['again', 30, 'remove']);
    expect(asked(entry(30, 30, { before, confirmed_variance: 0 }))).toBeNull();
    expect(asked(row(1, { before }))).toBeNull(); // nothing entered yet
  });

  it('and says how many there are in all, with what was sold in between', () => {
    const before = { id: 9, quantity: 50, system_quantity: 80, counted_at: '2026-12-21 10:00:00', username: 'Sara', sold_between: 10, received_since: 0 };
    const texts = (item: CycleCountItem) => questionOf(doubtOf(item)!, item, false, (text, values) => text.replace(/\{\{(\w+)\}\}/g, (_, key) => String(values?.[key]))).answers.map((a) => a.label);
    expect(texts(entry(70, 20, { before }))[0]).toBe('Extra ones: 8 Box in all, with what was sold since');
    expect(texts(entry(70, 30, { before }))[0]).toBe('Extra ones: 8 Box in all');
  });

  it('not for the usual small differences', () => {
    for (const [system, quantity] of [[200, 197], [200, 160], [20, 15], [12, 8], [50, 90], [30, 0], [100, 60], [7, 9]]) {
      expect([system, quantity, asked(entry(system, quantity))]).toEqual([system, quantity, null]);
    }
  });

  it('when packs and small units may have been mixed up', () => {
    expect(asked(entry(20, 200))).toEqual(['unit', 200, 20]); // 20 boxes, or 20 strips?
    expect(asked(entry(5, 50))).toEqual(['unit', 50, 5]);
    expect(asked(entry(25, 2))).toEqual(['unit', 20, 2]); // 2 boxes, or 2 strips?
    expect(asked(entry(120, 10))).toEqual(['far', 10]); // 1 box; that 10 strips were typed is too far-fetched to ask
    expect(asked(entry(120, 12))).toEqual(['far', 12]);
    expect(asked(entry(20, 200, { conversion_factor: 1 }))).toEqual(['far', 200]);
  });

  it('when it is far off', () => {
    expect(asked(entry(120, 250))).toEqual(['far', 250]);
    expect(asked(entry(120, 21))).toEqual(['far', 21]);
    expect(asked(entry(0, 60))).toEqual(['far', 60]);
  });

  it('when units went out or came in between two entries, if that explains the difference', () => {
    expect(asked(entry(47, 50, { moved_between: -3 }))).toEqual(['between', 47, 50]);
    expect(asked(entry(47, 46, { moved_between: -3 }))).toBeNull(); // one is missing, whatever was sold
    expect(asked(entry(60, 50, { moved_between: 10 }))).toEqual(['between', 50, 60]);
  });

  it('when units moved after it was counted, if that explains the difference', () => {
    expect(asked(entry(50, 70, { received_since: 20 }))).toEqual(['received', 50, 70]); // on the shelf already, entered later
    expect(asked(entry(50, 48, { received_since: 20 }))).toBeNull();
    expect(asked(entry(50, 47, { damaged_since: 3 }))).toEqual(['damaged', 47, 50]); // already sorted out, reported later
    expect(asked(entry(47, 50, { corrected_since: 3 }))).toEqual(['corrected', 47, 50]);
    expect(asked(entry(55, 50, { corrected_since: -5 }))).toEqual(['corrected', 50, 55]);
    expect(asked(entry(0, 12, { received_since: 20 }))).toEqual(['changed', 12]); // there can't have been -8
  });

  it('when there is no batch to put it in, or its pack size has changed', () => {
    expect(asked(entry(0, 12, { has_batch: 0 }))).toEqual(['no-batch']);
    expect(asked(row(1, { counted_at: '2026-12-24 10:00:00' }))).toEqual(['pack-size']);
  });

  it('not when a later count has replaced it', () => {
    expect(asked(entry(200, 0, { later_count: 'December' }))).toBeNull();
  });

  it('without saying what the system expects when that is hidden', () => {
    const text = (blind: boolean) => questionOf(doubtOf(entry(200, 0))!, entry(200, 0), blind, (key, values) => key.replace('{{quantity}}', String(values?.quantity))).text;
    expect(text(false)).toContain(quantityText(200, entry(200, 0)));
    expect(text(true)).not.toContain('20');
  });
});

describe('finishing', () => {
  const items = [
    counted(1, 20, 20), counted(2, 20, 17), counted(3, 200, 0), counted(4, 200, 0, { later_count: 'December' }),
    row(5, { stock_now: 20 }), row(6, { stock_now: 12 }), row(7, { stock_now: 0, expected_quantity: 0 }),
    row(8, { stock_now: 20, counted_at: '2026-12-24 10:00:00' }),
  ];
  const ids = (list: CycleCountItem[]) => list.map((i) => i.id);

  it('leaves out what is doubtful, and only calls absent what nobody has touched', () => {
    const { settled, doubtful, uncounted, absent } = finishPlan(items);
    expect([ids(settled), ids(doubtful), ids(uncounted), ids(absent)]).toEqual([[1, 2], [3], [5, 6, 7, 8], [5]]);
  });
  it('does not add up what was left out of it', () => {
    const closed = [counted(1, 20, 17), counted(2, 200, 10, { left_out: 1 }), counted(3, 0, 60, { left_out: 1 })];
    expect(totalsOf(closed)).toMatchObject({ leftOut: 2, shortages: 1, shortageValue: 30, overages: 0, overageValue: 0 });
    expect(ids(rowsToShow(closed, 'left-out', ''))).toEqual([2, 3]);
  });
  it('says how many are left to check', () => {
    expect(totalsOf(items)).toMatchObject({ products: 8, counted: 4, toCheck: 2 });
    expect(ids(rowsToShow(items, 'check', ''))).toEqual([3, 8]);
  });
});

it('a new count leaves out what is being counted already', () => {
  const products = [product(1), product(2, { open_count_id: 7 })];
  expect(productsInScope(products, { scope: 'stock', category: '', days: 30, chosen: new Set() }, '2026-12-24')).toEqual([1]);
});
