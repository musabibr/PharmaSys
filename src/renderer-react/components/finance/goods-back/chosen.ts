import type { SaleForReturn } from '@/api/types';
import type { UnitType } from '../../../../core/types/models';
import { isExpired } from '../../../../core/common/expiry';
import type { Goods } from '../../../../core/common/goods-back';

export type SoldItem = SaleForReturn['items'][number];
export type SoldProduct = Goods<SoldItem>;

/** How much of a product comes back. */
export interface Chosen {
  quantity: number;
  unit: UnitType;
  /** The batch it goes to first, if somebody said which one it is. */
  batch?: number;
}

export const mostOf = ({ left, cf }: SoldProduct, unit: UnitType): number => (unit === 'parent' ? Math.floor(left / cf) : left);
export const baseOf = ({ cf }: SoldProduct, { quantity, unit }: Chosen): number => (unit === 'parent' ? quantity * cf : quantity);

export const startOf = (goods: SoldProduct): Chosen =>
  ({ quantity: 0, unit: goods.rows.some((row) => row.unit_type === 'parent') && mostOf(goods, 'parent') > 0 ? 'parent' : 'child' });

export const allOf = (goods: SoldProduct): Chosen =>
  (goods.left % goods.cf === 0 ? { quantity: goods.left / goods.cf, unit: 'parent' } : { quantity: goods.left, unit: 'child' });

/** The same amount in the other unit, as far as that is possible. */
export function asUnit(goods: SoldProduct, chosen: Chosen, unit: UnitType): Chosen {
  const base = baseOf(goods, chosen);
  return { ...chosen, unit, quantity: unit === 'parent' ? Math.floor(base / goods.cf) : base };
}

/** The dates on the boxes, if it matters which of them comes back. */
export function needsWhich(goods: SoldProduct, base: number): Array<{ batch: number; expiry: string }> {
  if (base === 0 || base === goods.left) return [];
  const dates = new Map<string, number>();
  for (const { batch_id, rows: [row], left } of goods.batches) {
    if (left > 0 && row.expiry_date && !dates.has(row.expiry_date)) dates.set(row.expiry_date, batch_id);
  }
  return dates.size > 1 ? [...dates].map(([expiry, batch]) => ({ batch, expiry })) : [];
}

export type Apart = 'missing' | 'expired' | 'blocked' | 'retired';

/** Why a box must not go back on the shelf, if so. */
export function notForSale(item: SoldItem): Apart | null {
  if (item.batch_missing) return 'missing';
  if (isExpired(item.expiry_date)) return 'expired';
  if (item.batch_status === 'quarantine') return 'blocked';
  return item.product_is_active === 0 ? 'retired' : null;
}

/** The same for what comes back of a product. Before anything is chosen, only if it is true of all that is left. */
export function whyApart(goods: SoldProduct, back: Array<{ batch_id: number }>): Apart | null {
  const reasons = goods.batches
    .filter((batch) => (back.length ? back.some((item) => item.batch_id === batch.batch_id) : batch.left > 0))
    .map((batch) => notForSale(batch.rows[0]));
  return back.length || reasons.every(Boolean) ? reasons.find(Boolean) ?? null : null;
}
