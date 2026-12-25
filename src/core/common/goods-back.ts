/**
 * Goods of a sale that come back, one line for each product. A sale is saved
 * with a row for each batch its goods were taken from, and the units go back to
 * these batches. Pure: the screen shows the amount the server will save.
 */
import type { CreateReturnItemInput, UnitType } from '../types/models';
import { allocateRefund, refundTotal, type SoldLine } from './sale-math';

/** A row of a sale, as far as it matters here. */
export interface SoldRow extends SoldLine {
  product_id: number;
  batch_id: number;
  unit_type: UnitType;
  conversion_factor_snapshot: number;
}

/** What one batch gave to the sale. */
interface FromBatch<R> {
  batch_id: number;
  rows: R[];
  back: number;
  left: number;
}

/** A product of the sale. All quantities are in small units. */
export interface Goods<R extends SoldRow = SoldRow> {
  product_id: number;
  rows: R[];
  sold: number;
  /** Came back earlier. */
  back: number;
  /** Can still come back. */
  left: number;
  /** Small units in a pack, or 1 if no pack was sold. */
  cf: number;
  batches: Array<FromBatch<R>>;
}

const sum = (numbers: number[]) => numbers.reduce((total, n) => total + n, 0);

/** `returned`: small units that came back earlier, by batch. */
export function goodsOfSale<R extends SoldRow>(rows: readonly R[], returned: Record<string, number>): Array<Goods<R>> {
  const products = [...new Set(rows.map((row) => row.product_id))];
  return products.map((product_id) => {
    const own = rows.filter((row) => row.product_id === product_id);
    const batches = [...new Set(own.map((row) => row.batch_id))].map((batch_id) => {
      const from = own.filter((row) => row.batch_id === batch_id);
      const sold = sum(from.map((row) => row.quantity_base));
      const back = Math.min(sold, returned[batch_id] ?? 0);
      return { batch_id, rows: from, back, left: sold - back };
    });
    const sold = sum(own.map((row) => row.quantity_base));
    const left = sum(batches.map((batch) => batch.left));
    const pack = own.find((row) => row.unit_type === 'parent');
    return { product_id, rows: own, sold, back: sold - left, left, cf: pack?.conversion_factor_snapshot || 1, batches };
  });
}

/** Which batches take `quantity` small units back, `first` before the others, and what the customer gets for them. */
export function takeBack(goods: Goods, quantity: number, first?: number): { items: CreateReturnItemInput[]; refund: number } {
  const items: CreateReturnItemInput[] = [];
  let refund = 0;
  let open = quantity;
  for (const batch of [...goods.batches].sort((a, b) => Number(b.batch_id === first) - Number(a.batch_id === first))) {
    const units = Math.min(open, batch.left);
    if (units <= 0) continue;
    open -= units;
    items.push({ batch_id: batch.batch_id, quantity: units, unit_type: 'child' });
    refund += refundTotal(allocateRefund(batch.rows, batch.back, units));
  }
  return { items, refund };
}
