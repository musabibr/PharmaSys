jest.mock('@/api', () => ({ localMessage: (text: string) => text }));

import i18n from '@/i18n';
import { inOrder, movementText, recordText, signed, verdict } from '@/components/inventory/stock-check/words';
import type { StockCheckDetails, StockCheckRow, StockRecord } from '@/api/types';

const t = i18n.t;
const row = (name: string, over: Partial<StockCheckRow> = {}): StockCheckRow => ({
  product_id: name.length, name, generic_name: null, other_names: null, barcode: null, parent_unit: 'Box', child_unit: 'Strip', conversion_factor: 10,
  is_active: 1, on_hand: 100, came_in: 130, sold: 32, came_back: 4, adjusted: -2, difference: 0, unexplained: 0, ...over,
});
type Movement = StockCheckDetails['movements'][number];
const moved = (kind: Movement['kind'], units: number, records = 1, first_at = '2026-10-03 09:00:00'): Movement => ({ kind, units, records, first_at });
const words = (text: string) => text.replace(/[\u2068\u2069]/g, '');

beforeAll(() => i18n.changeLanguage('en'));

it('says in words how the stock of a product is', () => {
  expect(verdict(row('a'), t)).toEqual({ tone: 'right', text: 'right' });
  expect(verdict(row('a', { difference: -3 }), t)).toEqual({ tone: 'missing', text: '3 Strip missing' });
  expect(verdict(row('a', { difference: 12 }), t)).toEqual({ tone: 'extra', text: '1 Box + 2 Strip too many' });
  expect(verdict(row('a', { unexplained: -4 }), t)).toEqual({ tone: 'unclear', text: 'not known' });
  expect(verdict(row('a', { difference: -3, unexplained: -4 }), t).tone).toBe('missing');
});

it('puts what is worth most at the top, and what is right at the end', () => {
  const names = (rows: StockCheckRow[]) => inOrder(rows).map((r) => r.name);
  expect(names([
    row('right'), row('extra', { difference: 50, worth: 9000 }), row('cheap', { difference: -30, worth: 50 }), row('unclear', { unexplained: 5, worth: 0 }),
    row('dear', { difference: -1, worth: 4000 }), row('also right'),
  ])).toEqual(['dear', 'cheap', 'extra', 'unclear', 'right', 'also right']);
  // Without the costs: by packs.
  expect(names([row('strips', { difference: -9 }), row('packs', { difference: -2, conversion_factor: 1 })])).toEqual(['packs', 'strips']);
});

it('tells what moved the stock', () => {
  const all = [moved('entered', 600), moved('bought', 200, 3, '2026-10-10'), moved('sold', -262, 90, '2026-10-05 10:00:00')];
  const text = (m: Movement, others = all) => words(movementText(m, others, t));
  expect(text(all[0])).toBe('First stock, entered without an invoice on 03/10/2026');
  expect(text(moved('entered', 600, 1, '2026-11-03 09:00:00'))).toBe('Entered without an invoice on 03/11/2026');
  expect(text(moved('entered', 600, 4))).toBe('Entered without an invoice (4)');
  expect(text(all[1])).toBe('Bought (invoices: 3)');
  expect(text(moved('bought', 5, 1, '2026-10-10'))).toBe('Bought on 10/10/2026');
  expect(text(all[2])).toBe('Sold');
  expect(text(moved('expired', -1))).toBe('Expired, taken out');
});

it('writes a sum so that one sees whether it came or went', () => {
  expect([signed(1600), signed(-262), signed(0)]).toEqual(['\u2066+1,600\u2069', '\u2066−262\u2069', '0']);
});

it('says how an entry came about', () => {
  const record = (over: Partial<StockRecord>): StockRecord => ({ kind: 'entered', at: null, units: 1, username: null, number: null, note: null, purchase_id: null, transaction_id: null, ...over });
  expect(recordText(record({ note: 'entered' }), t)).toBe('Entered without an invoice');
  expect(recordText(record({ note: 'earlier' }), t)).toBe('Was there before the program wrote this down');
  expect(recordText(record({ kind: 'corrected', note: 'changed' }), t)).toBe('Changed by hand, without a reason');
  expect(recordText(record({ kind: 'bought', number: 'P-7', note: 'Al Noor' }), t)).toBe('Al Noor');
  expect(recordText(record({ kind: 'damaged', note: 'Broken' }), t)).toBe('Broken');
  expect(recordText(record({ kind: 'sold', number: 'S-20261224-0007' }), t)).toBe('');
});
