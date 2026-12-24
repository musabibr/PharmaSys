import { countSheet } from '@/components/inventory/stock-count/print-count';
import type { CycleCount, CycleCountItem } from '@/api/types';

const row = (id: number, over: Partial<CycleCountItem> = {}): CycleCountItem => ({
  id, cycle_count_id: 1, product_id: id, batch_id: null, expected_quantity: 20, counted_quantity: null, system_quantity: null,
  variance: null, status: 'pending', counted_by: null, counted_at: null, entered_at: null, moved_between: null, confirmed_variance: null, unit_cost: null, product_name: `Product <${id}>`,
  parent_unit: 'Box', child_unit: 'Strip', conversion_factor: 10, stock_now: 20, ...over,
});
const short = row(2, { counted_quantity: 15, system_quantity: 20, variance: -5, status: 'counted', unit_cost: 10 });
const text = (items: CycleCountItem[], over = {}) =>
  countSheet({ name: 'Shelf A', notes: null } as CycleCount, items, { open: true, blind: false, showValue: true, t: (x) => x, ...over }).source
    .replace(/<[^>]+>/g, '|').replace(/[\s|]+/g, ' ').trim();

it('is a sheet to write on until something was counted', () => {
  expect(text([row(1)])).toMatch(/# Product System Qty Counted Qty 1 Product &lt;1&gt; 2 Box ______ Box &nbsp; ______ Strip$/);
});
it('shows what was found', () => {
  expect(text([row(1), short])).toMatch(/Difference Value .* 2 Product &lt;2&gt; 2 Box 1 Box \+ 5 Strip Shortage: 5 Strip 50 SDG$/);
});
it('gives nothing away on a sheet without the system\'s quantities', () => {
  expect(text([row(1), short], { blind: true, showValue: false })).toMatch(/# Product Counted Qty 1 .* 2 Product &lt;2&gt; 1 Box \+ 5 Strip$/);
});
