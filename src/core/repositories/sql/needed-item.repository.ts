import type { BaseRepository } from './base.repository';
import type { ArrivedItem, NeededItem, NeededSource, NeededUnit, PaginatedResult, Product } from '../../types/models';
import type { BatchPrices } from '../../common/batch-prices';
import { TODAY_SQL } from '../../common/expiry';
import type { SupplyBatch, SupplyMove } from '../../common/to-buy';
import { sinceDay } from './search';

export interface NeededItemRow {
  id: number;
  product_id: number | null;
  name: string;
  quantity: number | null;
  unit: NeededUnit;
  unit_name: string | null;
  source: NeededSource;
  status: 'needed' | 'arrived' | 'removed';
  /** The invoice it came with. */
  purchase_id: number | null;
  /** The item this is the rest of: less came than was wanted. */
  rest_of: number | null;
  user_id: number | null;
  created_at: string;
}

export type NewNeededItem = Pick<NeededItemRow, 'product_id' | 'name' | 'quantity' | 'unit' | 'unit_name' | 'source' | 'user_id'>
  & { rest_of?: number; created_at?: string };

/** What the rule in to-buy.ts needs to know. */
export interface SupplyFacts {
  products: Array<Pick<Product, 'id' | 'name' | 'parent_unit' | 'child_unit' | 'conversion_factor' | 'min_stock_level'>>;
  /** In the order they came. */
  batches: Array<SupplyBatch & BatchPrices & { product_id: number }>;
  moves: SupplyMove[];
}

const NOW = `datetime('now', 'localtime')`;
const LIST = '(SELECT value FROM json_each(?))';

/** What the shop is short of, whoever may bring it. */
export class NeededItemRepository {
  constructor(private readonly base: BaseRepository) {}

  async inTransaction<T>(work: () => Promise<T>): Promise<T> {
    return await this.base.inTransaction(work);
  }

  /** What is still needed, in the order it was written down. Numbers on the list count along it. */
  async getOpen(id: number | null = null): Promise<Array<Omit<NeededItem, 'daily'>>> {
    return await this.base.getAll(
      `SELECT n.id, n.product_id, COALESCE(p.name, n.name) AS name, n.quantity, n.unit, n.source, n.user_id, u.username, n.created_at,
              CASE WHEN p.id IS NULL THEN COALESCE(n.unit_name, 'Box') ELSE p.parent_unit END AS parent_unit,
              COALESCE(p.child_unit, '') AS child_unit, COALESCE(NULLIF(p.conversion_factor, 0), 1) AS conversion_factor,
              COALESCE((SELECT SUM(b.quantity_base) FROM batches b
                        WHERE b.product_id = n.product_id AND b.quantity_base > 0 AND b.status = 'active' AND b.expiry_date >= ${TODAY_SQL}), 0) AS stock_base
       FROM needed_items n
       LEFT JOIN products p ON p.id = n.product_id
       LEFT JOIN users u ON u.id = n.user_id
       WHERE n.status = 'needed' AND (? IS NULL OR n.id = ?)
       ORDER BY n.created_at, n.id`, [id, id]
    );
  }

  /** The active products that moved since this day or have a minimum of their own, or only these; their batches, and what went out of them. */
  async getSupplyFacts(since: string, only: number[] | null = null): Promise<SupplyFacts> {
    const chosen = only && JSON.stringify(only);
    const moves = await this.base.getAll<SupplyMove>(
      `SELECT batch_id, day, SUM(sold) AS sold, SUM(gone) AS "out" FROM (
         SELECT ti.batch_id, DATE(t.created_at) AS day,
                CASE t.transaction_type WHEN 'sale' THEN ti.quantity_base ELSE -ti.quantity_base END AS sold,
                CASE t.transaction_type WHEN 'sale' THEN ti.quantity_base ELSE -ti.quantity_base END AS gone
         FROM transactions t CROSS JOIN transaction_items ti ON ti.transaction_id = t.id
         WHERE ${sinceDay('t.created_at')} AND t.is_voided = 0 AND t.transaction_type IN ('sale', 'return')
         UNION ALL
         SELECT batch_id, DATE(created_at), 0, quantity_base FROM inventory_adjustments WHERE ${sinceDay('created_at')}
         UNION ALL
         SELECT batch_id, DATE(created_at), 0, -CAST(ROUND(quantity_received * COALESCE(NULLIF(conversion_factor_snapshot, 0), 1)) AS INTEGER)
         FROM purchase_items WHERE batch_id IS NOT NULL AND ${sinceDay('created_at')}
       ) WHERE ? IS NULL OR batch_id IN (SELECT id FROM batches WHERE product_id IN ${LIST})
       GROUP BY batch_id, day`, [since, since, since, chosen, chosen]
    );
    const wanted = only
      ? `p.is_active = 1 AND p.id IN ${LIST}`
      : `p.is_active = 1 AND (p.min_stock_level > 0 OR p.id IN (SELECT product_id FROM batches WHERE id IN ${LIST}))`;
    const by = chosen ?? JSON.stringify([...new Set(moves.map((m) => m.batch_id))]);
    const products = await this.base.getAll<SupplyFacts['products'][number]>(
      `SELECT p.id, p.name, p.parent_unit, p.child_unit, COALESCE(NULLIF(p.conversion_factor, 0), 1) AS conversion_factor, p.min_stock_level
       FROM products p WHERE ${wanted} ORDER BY p.name, p.id`, [by]
    );
    const batches = await this.base.getAll<SupplyFacts['batches'][number]>(
      `SELECT b.id, b.product_id, b.quantity_base, b.expiry_date, DATE(b.created_at) AS since, b.status = 'quarantine' AS aside,
              b.cost_per_parent, b.selling_price_parent, b.selling_price_parent_override, b.selling_price_child, b.selling_price_child_override
       FROM batches b JOIN products p ON p.id = b.product_id WHERE ${wanted} ORDER BY b.created_at, b.id`, [by]
    );
    return { products, batches, moves };
  }

  /** From whom these products came last, on which day, and what a pack cost. */
  async getLastPurchases(productIds: number[]): Promise<Array<{ product_id: number; supplier_name: string | null; cost_per_parent: number; purchase_date: string }>> {
    return await this.base.getAll(
      `SELECT product_id, supplier_name, cost_per_parent, purchase_date FROM (
         SELECT i.product_id, s.name AS supplier_name, i.cost_per_parent, pu.purchase_date,
                ROW_NUMBER() OVER (PARTITION BY i.product_id ORDER BY pu.purchase_date DESC, i.id DESC) AS place
         FROM purchase_items i JOIN purchases pu ON pu.id = i.purchase_id LEFT JOIN suppliers s ON s.id = pu.supplier_id
         WHERE i.product_id IN ${LIST}
       ) WHERE place = 1`, [JSON.stringify(productIds)]
    );
  }

  /** What came, the last first, with the quantity on that invoice. */
  async getArrived(page: number, limit: number): Promise<PaginatedResult<ArrivedItem>> {
    const total = (await this.base.getOne<{ n: number }>(
      `SELECT COUNT(*) AS n FROM needed_items n JOIN purchases pu ON pu.id = n.purchase_id WHERE n.status = 'arrived'`
    ))?.n ?? 0;
    const data = await this.base.getAll<ArrivedItem>(
      `SELECT n.id, n.product_id, COALESCE(p.name, n.name) AS name, n.closed_at AS arrived_at,
              p.parent_unit, p.child_unit, COALESCE(NULLIF(p.conversion_factor, 0), 1) AS conversion_factor,
              COALESCE((SELECT SUM(ROUND(i.quantity_received * COALESCE(NULLIF(i.conversion_factor_snapshot, 0), 1)))
                        FROM purchase_items i WHERE i.purchase_id = n.purchase_id AND i.product_id = n.product_id), 0) AS quantity_base,
              n.purchase_id, pu.purchase_number, pu.invoice_reference, s.name AS supplier_name
       FROM needed_items n
       JOIN purchases pu ON pu.id = n.purchase_id
       LEFT JOIN suppliers s ON s.id = pu.supplier_id
       LEFT JOIN products p ON p.id = n.product_id
       WHERE n.status = 'arrived'
       ORDER BY n.closed_at DESC, n.id DESC LIMIT ? OFFSET ?`, [limit, (page - 1) * limit]
    );
    return { data, total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) };
  }

  async getById(id: number): Promise<NeededItemRow | undefined> {
    return await this.base.getOne<NeededItemRow>('SELECT * FROM needed_items WHERE id = ?', [id]);
  }

  async getOpenRows(): Promise<NeededItemRow[]> {
    return await this.base.getAll<NeededItemRow>(`SELECT * FROM needed_items WHERE status = 'needed' ORDER BY created_at, id`);
  }

  async getByPurchase(purchaseId: number): Promise<NeededItemRow[]> {
    return await this.base.getAll<NeededItemRow>(
      `SELECT * FROM needed_items WHERE status = 'arrived' AND purchase_id = ? ORDER BY id`, [purchaseId]
    );
  }

  async insert(item: NewNeededItem): Promise<number> {
    return await this.base.runReturningId(
      `INSERT INTO needed_items (product_id, name, quantity, unit, unit_name, source, user_id, rest_of, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, ${NOW}))`,
      [item.product_id, item.name, item.quantity, item.unit, item.unit_name, item.source, item.user_id, item.rest_of ?? null, item.created_at ?? null]
    );
  }

  async setQuantity(id: number, quantity: number | null, unit: NeededUnit, unitName: string | null): Promise<void> {
    await this.base.run('UPDATE needed_items SET quantity = ?, unit = ?, unit_name = ? WHERE id = ?', [quantity, unit, unitName, id]);
  }

  async setRemoved(id: number): Promise<void> {
    await this.base.run(`UPDATE needed_items SET status = 'removed', closed_at = ${NOW} WHERE id = ?`, [id]);
  }

  async setNeeded(id: number): Promise<void> {
    await this.base.run(`UPDATE needed_items SET status = 'needed', purchase_id = NULL, closed_at = NULL WHERE id = ?`, [id]);
  }

  async setArrived(id: number, productId: number, purchaseId: number): Promise<void> {
    await this.base.run(
      `UPDATE needed_items SET status = 'arrived', product_id = ?, purchase_id = ?, closed_at = ${NOW} WHERE id = ?`, [productId, purchaseId, id]
    );
  }

  async removeRestOf(id: number): Promise<void> {
    await this.base.run(`UPDATE needed_items SET status = 'removed', closed_at = ${NOW} WHERE rest_of = ? AND status = 'needed'`, [id]);
  }

  async movePurchase(fromId: number, toId: number): Promise<void> {
    await this.base.run('UPDATE needed_items SET purchase_id = ? WHERE purchase_id = ?', [toId, fromId]);
  }

  /** Of these products, those that are still sold. */
  async getActiveProducts(ids: number[]): Promise<Array<{ id: number; name: string }>> {
    return await this.base.getAll(
      `SELECT id, name FROM products WHERE is_active = 1 AND id IN ${LIST} ORDER BY name COLLATE NOCASE, id`, [JSON.stringify(ids)]
    );
  }
}
