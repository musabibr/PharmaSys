import type { TransactionItem } from '@/api/types';
import { formatQuantity } from '@/lib/utils';

type Translate = (key: string) => string;

/** A sold quantity in the unit it was sold in: "2 Box", "12 Strip", or "1 Box + 3 Strip" for part of a box. */
export function soldQuantity(item: TransactionItem, t: Translate): string {
  const box = item.parent_unit || t('Base Unit');
  const strip = item.child_unit || t('Small Unit');
  // The pack size at the time of the sale, not today's.
  return item.unit_type === 'child'
    ? `${item.quantity_base} ${strip}`
    : formatQuantity(item.quantity_base, box, strip, item.conversion_factor_snapshot ?? 1);
}

/**
 * The lines as the customer bought them. A line filled from several batches is
 * stored as one row per batch; on a receipt those belong together.
 */
export function receiptLines(items: TransactionItem[]): TransactionItem[] {
  const lines = new Map<string, TransactionItem>();
  for (const item of items) {
    const key = [
      item.product_id, item.unit_type, item.unit_price, item.discount_percent, item.conversion_factor_snapshot,
    ].join('|');
    const line = lines.get(key);
    if (line) {
      line.quantity_base += item.quantity_base;
      line.line_total += item.line_total;
    } else {
      lines.set(key, { ...item });
    }
  }
  return [...lines.values()];
}
