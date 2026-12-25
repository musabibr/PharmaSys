jest.mock('@/api', () => ({ api: {} }));
jest.mock('@/lib/print', () => ({ ...jest.requireActual('@/lib/print'), printHtml: jest.fn() }));
import type { ProductToBuy } from '@/api/types';
import { chosenOf, emptyDraft, groupsOf, namedLike, reasonText } from '@/components/inventory/buy/buy';
import { printToBuy } from '@/components/inventory/buy/print-buy';
import { placeOf } from '@/components/inventory/places';
import { printHtml } from '@/lib/print';

const today = '2026-12-24';
const t = (text: string, values: Record<string, unknown> = {}) => text.replace(/{{(\w+)}}/g, (_, name) => String(values[name]));
const product = (more: Partial<ProductToBuy>): ProductToBuy => ({
  product_id: 1, name: 'Amoxil', parent_unit: 'Box', child_unit: 'Strip', conversion_factor: 10, min_stock_level: 0, needed_id: null,
  stock_base: 160, usable: 160, wasted: 0, lasts: 5.9, daily: 27, sold: 810, days: 30, last_day: null, why: 'runs_out', packs: 65, ...more,
});
const why = (more: Partial<ProductToBuy>) => reasonText(product(more), 'en', t, today).replace(/[\u2068\u2069]/g, '');

describe('why something has to be bought', () => {
  it('in words', () => {
    expect(why({})).toBe('sells 2 Box + 7 Strip a day');
    expect(why({ why: 'sold_out', stock_base: 0, lasts: 0, last_day: '2026-12-22', daily: 0.5 })).toBe('sold out 2 days ago · sells 4 Strip a week');
    expect(why({ wasted: 140 })).toBe('14 Box will expire before it is sold · sells 2 Box + 7 Strip a day');
    expect(why({ why: 'below_minimum', daily: 0, lasts: null, min_stock_level: 20 })).toBe('Below your minimum');
    expect(why({ why: 'below_minimum', daily: 0.1, stock_base: 0, last_day: today, min_stock_level: 2 })).toBe('sold out today · sells 3 Strip a month');
  });
  it('and says how little is known about a new product', () => {
    expect(why({ days: 5, sold: 3, daily: 3 / 7 })).toBe('sold 3 Strip in 5 days');
  });
});

it('finds products by parts of their names, in any order', () => {
  const list = ['Amoxil 500mg', 'Amoxil 250mg', 'Panadol'].map((name, i) => product({ product_id: i, name }));
  const found = (text: string) => namedLike(list, text).map((p) => p.name);
  expect(found('500 amox')).toEqual(['Amoxil 500mg']);
  expect(found(' ')).toHaveLength(3);
  expect(found('xyz')).toEqual([]);
});

it('proposes nothing twice, and takes what has a tick with the number somebody typed', () => {
  const list = [product({ why: 'sold_out' }), product({ product_id: 2 }), product({ product_id: 3, needed_id: 8 }), product({ product_id: 4, why: 'below_minimum' })];
  const groups = groupsOf(list);
  expect(Object.values(groups).map((g) => g.map((p) => p.product_id))).toEqual([[1, 2, 4], [1], [2], [4], [3]]);
  expect(chosenOf(list, { ...emptyDraft(today), off: [2], packs: { 4: 7 } })).toEqual([{ product_id: 1, quantity: 65 }, { product_id: 4, quantity: 7 }]);
});

it('prints the list with stock, minimum, reason and the number somebody typed', () => {
  const list = [product({ min_stock_level: 20, last_bought: { supplier_name: 'A & B', cost_per_parent: 900 } } as Partial<ProductToBuy>), product({ product_id: 2, name: 'Panadol', why: 'sold_out', stock_base: 0, lasts: 0, daily: 0 })];
  printToBuy(list, (p) => (p.product_id === 2 ? 7 : p.packs), 'All', 'en', t as never);
  const page = (printHtml as jest.Mock).mock.calls[0][0].source.replace(/[\u2068\u2069]/g, '');
  const cells = page.split('<tr>').slice(2).map((row: string) => [...row.matchAll(/<td>(.*?)<\/td>/gs)].map((cell) => cell[1]));
  expect(cells).toEqual([
    ['1', 'Amoxil', 'sells 2 Box + 7 Strip a day', '16 Box', '20 Box', '5 days', 'A &amp; B', '<b>65 Box</b>'],
    ['2', 'Panadol', 'Below your minimum', 'Sold out', '–', '–', '–', '<b>7 Box</b>'],
  ]);
});

it('finds the tabs of the Stock page by their earlier names, too', () => {
  expect(placeOf({ tab: 'reorder' })).toEqual({ tab: 'buy' });
  expect(placeOf({ tab: 'expiry' })).toEqual({ tab: 'batches', show: 'expired' });
  expect(placeOf({ tab: 'batches', show: 'soon' })).toEqual({ tab: 'batches', show: 'soon' });
  expect(placeOf({ tab: 'products', show: 'sold-out' })).toEqual({ tab: 'products', show: 'sold-out' });
  for (const name of ['cycle-counts', 'adjustments', 'dead-capital', 'sales-history', 'by-supplier']) expect(placeOf({ tab: name })?.tab).toBe(name);
  expect(placeOf({ tab: 'nowhere' })).toBeNull();
  expect(placeOf(null)).toBeNull();
});
