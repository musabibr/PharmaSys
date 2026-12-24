import type { BaseRepository } from './base.repository';
import type { CountableProduct, CreateCycleCountInput, CycleCount, CycleCountItem, CycleCountSummary } from '../../types/models';
import { TODAY_SQL } from '../../common/expiry';

/** What the system says is on the shelf: everything not sold out, also what is expired or in quarantine. */
const onHandSql = (product: string, only = ''): string =>
  `COALESCE((SELECT SUM(quantity_base) FROM batches
     WHERE product_id = ${product} AND status IN ('active', 'quarantine')${only}), 0)`;

const COUNT_WITH_NAMES = `
  cycle_counts c
  LEFT JOIN users u1 ON c.created_by = u1.id
  LEFT JOIN users u2 ON c.assigned_to = u2.id`;

const ITEM_SQL = `
  SELECT i.*, c.status AS count_status, u.username AS counted_by_username, b.batch_number,
         p.name AS product_name, p.generic_name, p.barcode, p.parent_unit, p.child_unit, p.conversion_factor,
         ${onHandSql('i.product_id')} AS stock_now,
         ${onHandSql('i.product_id', ` AND (status = 'quarantine' OR expiry_date < ${TODAY_SQL})`)} AS unsellable_now
  FROM cycle_count_items i
  JOIN cycle_counts c ON c.id = i.cycle_count_id
  JOIN products p ON p.id = i.product_id
  LEFT JOIN batches b ON b.id = i.batch_id
  LEFT JOIN users u ON u.id = i.counted_by`;

/** A row of a count, with the status of the count it belongs to. */
export type CountItemRow = CycleCountItem & { count_status: CycleCount['status']; stock_now: number };

export class CycleCountRepository {
  constructor(private readonly base: BaseRepository) {}

  async inTransaction<T>(work: () => Promise<T>): Promise<T> {
    return await this.base.inTransaction(work);
  }

  /** Every count with how far it got and what it found, the open ones first. */
  async getAll(): Promise<CycleCountSummary[]> {
    return await this.base.getAll<CycleCountSummary>(
      `SELECT c.*, u1.username AS created_by_username, u2.username AS assigned_to_username,
              COALESCE(s.products, 0) AS products, COALESCE(s.counted, 0) AS counted,
              COALESCE(s.differences, 0) AS differences,
              COALESCE(s.shortage_value, 0) AS shortage_value, COALESCE(s.overage_value, 0) AS overage_value
       FROM ${COUNT_WITH_NAMES}
       LEFT JOIN (
         SELECT cycle_count_id, COUNT(*) AS products,
                SUM(status <> 'pending') AS counted,
                SUM(COALESCE(variance, 0) <> 0) AS differences,
                SUM(CASE WHEN variance < 0 THEN ROUND(-variance * COALESCE(unit_cost, 0)) ELSE 0 END) AS shortage_value,
                SUM(CASE WHEN variance > 0 THEN ROUND(variance * COALESCE(unit_cost, 0)) ELSE 0 END) AS overage_value
         FROM cycle_count_items
         GROUP BY cycle_count_id
       ) s ON s.cycle_count_id = c.id
       ORDER BY c.status IN ('pending', 'in_progress') DESC, c.created_at DESC, c.id DESC`
    );
  }

  /** One count, without its rows. */
  async getHead(id: number): Promise<CycleCount | undefined> {
    return await this.base.getOne<CycleCount>(
      `SELECT c.*, u1.username AS created_by_username, u2.username AS assigned_to_username
       FROM ${COUNT_WITH_NAMES}
       WHERE c.id = ?`,
      [id]
    );
  }

  async getById(id: number): Promise<CycleCount | undefined> {
    const count = await this.getHead(id);
    if (count) count.items = await this.getItems(id);
    return count;
  }

  /** The rows of a count, or only those of some products. */
  async getItems(countId: number, productIds?: number[]): Promise<CountItemRow[]> {
    return await this.base.getAll<CountItemRow>(
      `${ITEM_SQL}
       WHERE i.cycle_count_id = ?${productIds ? ' AND i.product_id IN (SELECT value FROM json_each(?))' : ''}
       ORDER BY p.name COLLATE NOCASE, p.id, b.expiry_date`,
      productIds ? [countId, JSON.stringify(productIds)] : [countId]
    );
  }

  async getItemById(id: number): Promise<CountItemRow | undefined> {
    return await this.base.getOne<CountItemRow>(`${ITEM_SQL} WHERE i.id = ?`, [id]);
  }

  /** Every product on sale, with its stock and when it was last counted. */
  async getCountableProducts(): Promise<CountableProduct[]> {
    return await this.base.getAll<CountableProduct>(
      `SELECT p.id, p.name, p.generic_name, p.barcode, p.parent_unit, p.child_unit, p.conversion_factor,
              cat.name AS category_name, ${onHandSql('p.id')} AS on_hand, last.counted_at AS last_counted_at
       FROM products p
       LEFT JOIN categories cat ON cat.id = p.category_id
       LEFT JOIN (
         SELECT i.product_id, MAX(COALESCE(i.counted_at, c.completed_at, c.started_at)) AS counted_at
         FROM cycle_count_items i
         JOIN cycle_counts c ON c.id = i.cycle_count_id
         WHERE i.status <> 'pending' AND c.status <> 'cancelled'
         GROUP BY i.product_id
       ) last ON last.product_id = p.id
       WHERE p.is_active = 1
       ORDER BY p.name COLLATE NOCASE, p.id`
    );
  }

  async create(data: Omit<CreateCycleCountInput, 'product_ids'> & { created_by: number }): Promise<number> {
    return await this.base.runReturningId(
      `INSERT INTO cycle_counts (name, created_by, assigned_to, notes)
       VALUES (?, ?, ?, ?)`,
      [data.name, data.created_by, data.assigned_to ?? null, data.notes ?? null]
    );
  }

  async markStarted(id: number): Promise<void> {
    await this.base.run(
      `UPDATE cycle_counts SET status = 'in_progress', started_at = datetime('now', 'localtime') WHERE id = ?`,
      [id]
    );
  }

  async close(id: number, status: 'completed' | 'cancelled', adjusted: boolean): Promise<void> {
    await this.base.run(
      `UPDATE cycle_counts SET status = ?, adjusted = ?, completed_at = datetime('now', 'localtime') WHERE id = ?`,
      [status, adjusted ? 1 : 0, id]
    );
  }

  /** Add products with the stock they have now, leaving out those the count already has. Returns how many were added. */
  async addProducts(countId: number, productIds: number[]): Promise<number> {
    return await this.base.runAndGetChanges(
      `INSERT INTO cycle_count_items (cycle_count_id, product_id, expected_quantity)
       SELECT ?, p.id, ${onHandSql('p.id')}
       FROM products p
       WHERE p.id IN (SELECT value FROM json_each(?))
         AND NOT EXISTS (SELECT 1 FROM cycle_count_items i WHERE i.cycle_count_id = ? AND i.product_id = p.id)`,
      [countId, JSON.stringify(productIds), countId]
    );
  }

  async saveCount(itemId: number, count: { counted_quantity: number; system_quantity: number; unit_cost: number; counted_by: number }): Promise<void> {
    await this.base.run(
      `UPDATE cycle_count_items
       SET counted_quantity = ?, system_quantity = ?, variance = ?, unit_cost = ?,
           counted_by = ?, counted_at = datetime('now', 'localtime'), status = 'counted'
       WHERE id = ?`,
      [count.counted_quantity, count.system_quantity, count.counted_quantity - count.system_quantity,
        count.unit_cost, count.counted_by, itemId]
    );
  }

  async clearCount(itemId: number): Promise<void> {
    await this.base.run(
      `UPDATE cycle_count_items
       SET counted_quantity = NULL, system_quantity = NULL, variance = NULL, unit_cost = NULL,
           counted_by = NULL, counted_at = NULL, status = 'pending'
       WHERE id = ?`,
      [itemId]
    );
  }
}
