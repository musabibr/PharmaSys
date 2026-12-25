jest.mock('@/api', () => ({ api: {} }));
import { findProducts, isLow, isSearched, opensOn, productsByChip, shelfOf, usualPrice } from '@/components/inventory/batches/shelf';
import { expiryNote, expiryTone, howFar } from '@/lib/expiry-words';
import type { Batch, StockOverviewRow } from '@/api/types';
import { addDaysISO, todayLocalISO } from '@core/common/dates';

const today = todayLocalISO();
const product = (id: number, more: Partial<StockOverviewRow> = {}) => ({
  id, name: `Product ${id}`, generic_name: null, barcode: null, category_name: null, other_names: null, conversion_factor: 10, min_stock_level: 0,
  on_shelf: 100, total_stock_base: 100, next_expiry: null, batch_numbers: null, ...more,
}) as StockOverviewRow;
const batch = (id: number, days: number, more: Partial<Batch> = {}) => ({
  id, product_id: 1, batch_number: `B-${id}`, expiry_date: addDaysISO(today, days), quantity_base: 10, status: 'active', price_manually_set_at: null, ...more,
}) as Batch;

const amox = product(1, { name: 'Amoxicillin 500mg', barcode: '6291', category_name: 'Antibiotics', batch_numbers: 'H-2071\nH-2140', other_names: 'Amoxil\n777' });
const cetirizine = product(2, { name: 'Cetirizine 10mg', batch_numbers: 'PH-77' });
const empty = product(3, { on_shelf: 0, total_stock_base: 0 });

describe('one search', () => {
  const find = (text: string) => findProducts([amox, cetirizine, empty], text).map((p) => p.id);
  it('finds by name, barcode, earlier name, category and batch number', () => {
    for (const text of ['amox', '500 AMOX', '6291', 'amoxil', 'antibio', 'h-2140', '777']) expect(find(text)).toEqual([1]);
    expect(find('  ')).toEqual([1, 2, 3]);
    expect(find('nowhere')).toEqual([]);
  });
  it('Enter opens the product that was scanned, or the only one found', () => {
    expect(opensOn([amox, cetirizine], '6291')).toBe(amox);
    expect(opensOn([amox, cetirizine], '777')).toBe(amox);
    expect(opensOn([amox, cetirizine], 'ph-77')).toBe(cetirizine);
    expect(opensOn([cetirizine], 'ceti')).toBe(cetirizine);
    expect(opensOn([amox, cetirizine], 'mg')).toBeUndefined();
  });
  it('points at the batch only when its number was searched for', () => {
    expect(isSearched(batch(1, 5, { batch_number: 'H-2071' }), amox, 'h-2071')).toBe(true);
    expect(isSearched(batch(1, 5, { batch_number: 'AMOX-1' }), amox, 'amox')).toBe(false);
  });
});

it('sorts the products to their chips', () => {
  const low = product(4, { total_stock_base: 30, min_stock_level: 3 });
  const chips = productsByChip([amox, empty, low], [batch(1, -3)], [batch(2, 20, { product_id: 4 })]);
  expect(Object.fromEntries(Object.entries(chips).map(([chip, rows]) => [chip, rows.map((p) => p.id)])))
    .toEqual({ all: [1, 3, 4], expired: [1], soon: [4], low: [4], out: [3] });
  expect(isLow(product(5, { total_stock_base: 1 }))).toBe(false); // no minimum
});

it('lists batches as the till sells them', () => {
  const list = [batch(1, 400), batch(2, 30), batch(3, -5), batch(4, 10, { status: 'quarantine' }), batch(5, 30), batch(6, 9, { quantity_base: 0, status: 'sold_out' })];
  const { here, next, soldOut } = shelfOf(list);
  expect(here.map((b) => b.id)).toEqual([2, 5, 1, 3, 4]);
  expect(next?.id).toBe(2);
  expect(soldOut.map((b) => b.id)).toEqual([6]);
  expect(usualPrice([batch(1, 30, { price_manually_set_at: 'x' }), batch(2, 60)], (b) => b.id * 100)).toBe(200);
  expect(usualPrice([batch(1, -30)], () => 1)).toBeUndefined();
});

describe('expiry in words', () => {
  it('says how far away it is', () => {
    const far = (iso: string, language = 'en') => howFar(iso, language, '2026-12-24');
    expect(far('2026-12-31')).toBe('in 7 days');
    expect(far('2026-11-30')).toBe('24 days ago');
    expect(far('2026-12-24')).toBe('today');
    expect(far('2027-04-30')).toBe('in 4 months');
    expect(far('2028-03-31')).toBe('in 15 months');
    expect(far('2030-03-31')).toBe('in 3 years');
    expect(far('2027-04-30', 'ar')).toMatch(/4 أشهر/);
  });
  it('and whether that is a problem', () => {
    const tone = (iso: string) => expiryTone(iso, '2026-12-24');
    expect(['2026-12-23', '2026-12-24', '2027-03-24', '2027-03-25', '2099-12-31'].map(tone)).toEqual(['expired', 'soon', 'soon', 'fine', 'never']);
  });
  it('comments on what is typed', () => {
    expect(expiryNote('', 'en', false)).toMatchObject({ text: 'Month and year, for example 09/28', wrong: false });
    expect(expiryNote('09/38', 'en', true).values?.month).toBe('09/2038');
    expect(expiryNote('13/27', 'en', true)).toMatchObject({ wrong: true, values: { month: '13' } });
    expect(expiryNote('09/20', 'en', true).wrong).toBe(false); // on the way to 09/2028
    expect(expiryNote('09/20', 'en', false).wrong).toBe(true);
    expect(expiryNote('09', 'en', false).wrong).toBe(true);
  });
});
