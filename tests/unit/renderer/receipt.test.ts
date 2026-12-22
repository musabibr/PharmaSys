import { receiptLines, soldQuantity } from '@/lib/receipt';
import type { TransactionItem } from '@/api/types';

const t = (key: string) => key;

const item = (over: Partial<TransactionItem>): TransactionItem => ({
  id: 1, transaction_id: 1, product_id: 1, batch_id: 1, quantity_base: 10, unit_type: 'parent',
  unit_price: 1000, cost_price: 1, discount_percent: 0, line_total: 1000, gross_profit: 0,
  conversion_factor_snapshot: 10, conversion_factor: 10, parent_unit: 'Box', child_unit: 'Strip', ...over,
} as TransactionItem);

describe('soldQuantity', () => {
  it('shows boxes as boxes and strips as strips', () => {
    expect(soldQuantity(item({}), t)).toBe('1 Box');
    expect(soldQuantity(item({ unit_type: 'child', quantity_base: 12 }), t)).toBe('12 Strip');
  });

  it('never rounds part of a box away', () => {
    expect(soldQuantity(item({ quantity_base: 3 }), t)).toBe('3 Strip');
    expect(soldQuantity(item({ quantity_base: 13 }), t)).toBe('1 Box + 3 Strip');
  });

  it('uses the pack size at the time of the sale', () => {
    expect(soldQuantity(item({ conversion_factor: 5 }), t)).toBe('1 Box');
  });

  it('falls back to the generic unit names', () => {
    expect(soldQuantity(item({ parent_unit: undefined }), t)).toBe('1 Base Unit');
  });
});

describe('receiptLines', () => {
  it('joins a line that was filled from two batches', () => {
    const lines = receiptLines([
      item({ id: 1, batch_id: 1, quantity_base: 3, line_total: 300 }),
      item({ id: 2, batch_id: 2, quantity_base: 7, line_total: 700 }),
    ]);
    expect(lines).toHaveLength(1);
    expect(lines[0].line_total).toBe(1000);
    expect(soldQuantity(lines[0], t)).toBe('1 Box');
  });

  it('keeps lines with another unit, price or discount apart', () => {
    const items = [
      item({}), item({ unit_type: 'child', unit_price: 100 }), item({ unit_price: 900 }),
      item({ discount_percent: 5 }), item({ product_id: 2 }),
    ];
    expect(receiptLines(items)).toHaveLength(5);
  });

  it('leaves the original rows alone', () => {
    const rows = [item({ quantity_base: 3 }), item({ quantity_base: 7 })];
    receiptLines(rows);
    expect(rows.map((r) => r.quantity_base)).toEqual([3, 7]);
  });
});
