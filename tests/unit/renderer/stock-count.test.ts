import {
  addMore, asTyped, draftQuantity, matches, mergeRows, plain, productsInScope, rowsToShow, scannedInto, systemQuantity, totalsOf, typedQuantity,
  type Draft, type ScopeChoice,
} from '@/components/inventory/stock-count/count';
import type { CountableProduct, CycleCountItem } from '@/api/types';

const product = (id: number, over: Partial<CountableProduct> = {}): CountableProduct => ({
  id, name: `Product ${id}`, generic_name: null, barcode: null, category_name: 'Tablets', parent_unit: 'Box', child_unit: 'Strip',
  conversion_factor: 10, on_hand: 5, last_counted_at: null, open_count_id: null, ...over,
});

const row = (id: number, over: Partial<CycleCountItem> = {}): CycleCountItem => ({
  id, cycle_count_id: 1, product_id: id, batch_id: null, expected_quantity: 20, counted_quantity: null, system_quantity: null,
  variance: null, status: 'pending', counted_by: null, counted_at: null, entered_at: null, moved_between: null, confirmed_variance: null, unit_cost: null, product_name: `Product ${id}`,
  parent_unit: 'Box', child_unit: 'Strip', conversion_factor: 10, ...over,
});
const counted = (id: number, system: number, quantity: number, over: Partial<CycleCountItem> = {}) =>
  row(id, { counted_quantity: quantity, system_quantity: system, variance: quantity - system, status: 'counted', unit_cost: 10, ...over });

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
    expect(totalsOf(items)).toEqual({ products: 5, counted: 3, shortages: 1, overages: 1, shortageValue: 50, overageValue: 60 });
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
