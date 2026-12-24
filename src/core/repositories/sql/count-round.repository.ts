import type { BaseRepository } from './base.repository';
import type { CountRound, CountRoundInput, CountRoundSummary, CycleCount } from '../../types/models';
import { BOOKS_THEN, isEntry, onHandSql } from './cycle-count.repository';

/** A product of a full count, with what is known of it so far. */
export interface RoundProduct {
  product_id: number;
  name: string;
  category_name: string | null;
  parent_unit: string;
  child_unit: string;
  conversion_factor: number;
  part_id: number;
  title: string | null;
  position: number;
  /** What the system had when its shelf was searched in vain. */
  not_found: number | null;
  stock_now: number;
  /** Its entry, if there is one: the last, when it was counted several times. */
  item_id: number | null;
  variance: number | null;
  /** The entry says that nobody found it, and waits for the end of the full count. */
  is_absent: number;
  /** It is in the list of an open count. */
  is_open: number;
}

/** An open count of a full count, who is at it, and since when. */
export interface OpenCount extends Pick<CycleCount, 'id' | 'name' | 'part_id' | 'kind'> {
  counter_id: number | null;
  counter: string | null;
  created_by_username: string | null;
  active_at: string;
  counted: number;
}

/** What row `i` was counted as is now this product, if `g`, the one in the row, was merged. */
const COUNTED_PRODUCT = 'COALESCE(g.merged_into, g.id)';

const ROUND_WITH_NAME = 'SELECT r.*, u.username AS created_by_username FROM count_rounds r LEFT JOIN users u ON u.id = r.created_by';

/** Full counts, their parts, and which products are in which part. What is counted is in the stock counts that belong to them. */
export class CountRoundRepository {
  constructor(private readonly base: BaseRepository) {}

  async inTransaction<T>(work: () => Promise<T>): Promise<T> {
    return await this.base.inTransaction(work);
  }

  /** What each full count has found so far. Differences are those of the parts that are finished. */
  async getAll(): Promise<CountRoundSummary[]> {
    return await this.base.getAll<CountRoundSummary>(
      `WITH entry AS (
         SELECT c.round_id, i.variance, i.variance * COALESCE(i.unit_cost, 0) AS value,
                ROW_NUMBER() OVER (PARTITION BY c.round_id, i.product_id ORDER BY i.counted_at DESC, i.id DESC) AS nth
         FROM cycle_counts c JOIN cycle_count_items i ON i.cycle_count_id = c.id
         WHERE c.round_id IS NOT NULL AND ${isEntry()}
       )
       SELECT r.*, u.username AS created_by_username,
              COUNT(e.nth) AS counted, COALESCE(SUM(e.variance <> 0), 0) AS differences,
              CAST(ROUND(COALESCE(SUM(CASE WHEN e.variance < 0 THEN -e.value END), 0)) AS INTEGER) AS shortage_value,
              CAST(ROUND(COALESCE(SUM(CASE WHEN e.variance > 0 THEN e.value END), 0)) AS INTEGER) AS overage_value
       FROM count_rounds r
       LEFT JOIN users u ON u.id = r.created_by
       LEFT JOIN entry e ON e.round_id = r.id AND e.nth = 1
       GROUP BY r.id
       ORDER BY r.status = 'open' DESC, r.id DESC`
    );
  }

  async getById(id: number): Promise<CountRound | undefined> {
    return await this.base.getOne<CountRound>(`${ROUND_WITH_NAME} WHERE r.id = ?`, [id]);
  }

  /** The full count that is going on; there is only one at a time. */
  async getOpen(): Promise<CountRound | undefined> {
    return await this.base.getOne<CountRound>(`${ROUND_WITH_NAME} WHERE r.status = 'open' ORDER BY r.id DESC LIMIT 1`);
  }

  async create({ name, order_by, part_size }: CountRoundInput, userId: number): Promise<number> {
    return await this.base.runReturningId(
      'INSERT INTO count_rounds (name, order_by, part_size, created_by) VALUES (?, ?, ?, ?)', [name, order_by, part_size, userId]
    );
  }

  async update(id: number, { name, order_by, part_size }: CountRoundInput): Promise<void> {
    await this.base.run('UPDATE count_rounds SET name = ?, order_by = ?, part_size = ? WHERE id = ?', [name, order_by, part_size, id]);
  }

  async setStatus(id: number, status: CountRound['status']): Promise<void> {
    await this.base.run(
      `UPDATE count_rounds SET status = ?, finished_at = CASE WHEN ? = 'finished' THEN datetime('now', 'localtime') END WHERE id = ?`,
      [status, status, id]
    );
  }

  /**
   * Counts that are still going on when a full count starts belong to it from
   * then on, with what was counted since `since`.
   */
  async adoptOpenCounts(roundId: number, since: string): Promise<void> {
    await this.base.run(
      `UPDATE cycle_count_items SET outdated = 2 -- for good, unlike what an administrator has counted again
       WHERE status = 'counted' AND counted_at < ? AND cycle_count_id IN (SELECT id FROM cycle_counts WHERE status = 'in_progress')`, [since]
    );
    await this.base.run(`UPDATE cycle_counts SET round_id = ? WHERE status = 'in_progress' AND round_id IS NULL`, [roundId]);
  }

  // ─── Parts ──────────────────────────────────────────────────────────────────

  async getPart(id: number): Promise<{ id: number; round_id: number; title: string | null } | undefined> {
    return await this.base.getOne('SELECT id, round_id, title FROM count_parts WHERE id = ?', [id]);
  }

  async addPart(roundId: number, title: string | null, productIds: number[], position: number): Promise<void> {
    const partId = await this.base.runReturningId('INSERT INTO count_parts (round_id, title) VALUES (?, ?)', [roundId, title]);
    await this.base.run(
      `INSERT INTO count_round_products (round_id, product_id, part_id, position)
       SELECT ?, value, ?, ? + key FROM json_each(?)`, [roundId, partId, position, JSON.stringify(productIds)]
    );
  }

  /** Take products out of their parts, to cut them anew. */
  async removeProducts(roundId: number, productIds: number[]): Promise<void> {
    await this.base.run(
      'DELETE FROM count_round_products WHERE round_id = ? AND product_id IN (SELECT value FROM json_each(?))', [roundId, JSON.stringify(productIds)]
    );
    await this.base.run(
      `DELETE FROM count_parts WHERE round_id = ? AND id NOT IN (SELECT part_id FROM count_round_products)
         AND id NOT IN (SELECT part_id FROM cycle_counts WHERE part_id IS NOT NULL)`, [roundId]
    );
  }

  /** The products of a full count in the order of its parts. */
  async getProducts(roundId: number): Promise<RoundProduct[]> {
    return await this.base.getAll<RoundProduct>(
      `WITH entry AS (
         SELECT ${COUNTED_PRODUCT} AS product_id, i.id AS item_id,
                CASE WHEN c.status = 'in_progress' THEN i.counted_quantity - ${BOOKS_THEN} ELSE i.variance END AS variance,
                c.status = 'in_progress' AND COALESCE(c.kind, '') = 'absent' AS is_absent,
                ROW_NUMBER() OVER (PARTITION BY ${COUNTED_PRODUCT} ORDER BY i.counted_at DESC, i.id DESC) AS nth
         FROM cycle_counts c JOIN cycle_count_items i ON i.cycle_count_id = c.id JOIN products g ON g.id = i.product_id
         WHERE c.round_id = ? AND ${isEntry()}
       )
       SELECT rp.product_id, rp.part_id, pt.title, rp.position, CASE WHEN rp.outdated = 0 THEN rp.not_found END AS not_found,
              p.name, cat.name AS category_name, p.parent_unit, p.child_unit, p.conversion_factor,
              ${onHandSql('p.id')} AS stock_now, e.item_id, e.variance, COALESCE(e.is_absent, 0) AS is_absent,
              EXISTS (SELECT 1 FROM cycle_count_items i JOIN cycle_counts c ON c.id = i.cycle_count_id
                      WHERE i.product_id = p.id AND c.status = 'in_progress') AS is_open
       FROM count_round_products rp
       JOIN count_parts pt ON pt.id = rp.part_id
       JOIN products p ON p.id = rp.product_id AND p.is_active = 1
       LEFT JOIN categories cat ON cat.id = p.category_id
       LEFT JOIN entry e ON e.product_id = rp.product_id AND e.nth = 1
       WHERE rp.round_id = ?
       ORDER BY rp.position`, [roundId, roundId]
    );
  }

  /** The counts of a full count that are still going on. */
  async getOpenCounts(roundId: number): Promise<OpenCount[]> {
    return await this.base.getAll<OpenCount>(
      `SELECT c.id, c.name, c.part_id, c.kind, c.assigned_to AS counter_id, u.username AS counter, uc.username AS created_by_username,
              MAX(COALESCE(c.assigned_at, c.started_at, ''), COALESCE(MAX(i.entered_at), '')) AS active_at,
              COALESCE(SUM(i.status <> 'pending'), 0) AS counted
       FROM cycle_counts c
       LEFT JOIN cycle_count_items i ON i.cycle_count_id = c.id
       LEFT JOIN users u ON u.id = c.assigned_to
       LEFT JOIN users uc ON uc.id = c.created_by
       WHERE c.round_id = ? AND c.status = 'in_progress'
       GROUP BY c.id
       ORDER BY c.id`, [roundId]
    );
  }

  /** One row for each product of a part: its entry, or one that didn't change the stock, or its place on the list of an open count. */
  async getItemIds(partId: number): Promise<number[]> {
    const rows = await this.base.getAll<{ id: number }>(
      `SELECT id FROM (
         SELECT i.id, ROW_NUMBER() OVER (PARTITION BY i.product_id ORDER BY ${isEntry()} DESC, i.status = 'pending', i.counted_at DESC, i.id DESC) AS nth
         FROM count_round_products rp
         JOIN cycle_count_items i ON i.product_id = rp.product_id
         JOIN cycle_counts c ON c.id = i.cycle_count_id AND c.round_id = rp.round_id
         WHERE rp.part_id = ? AND i.outdated = 0 AND c.status <> 'cancelled' AND (i.status <> 'pending' OR c.status = 'in_progress')
       ) WHERE nth = 1`, [partId]
    );
    return rows.map(({ id }) => id);
  }

  /** The shelf was searched for these products in vain, or with `found` they are to be counted after all. */
  async setNotFound(roundId: number, productIds: number[], found = false): Promise<void> {
    await this.base.run(
      `UPDATE count_round_products SET outdated = 0, not_found = ${found ? 'NULL' : onHandSql('count_round_products.product_id')}
       WHERE round_id = ? AND product_id IN (SELECT value FROM json_each(?))`, [roundId, JSON.stringify(productIds)]
    );
  }

  /** What was entered for a part, or not found, no longer counts: it is to be counted again. Or it does after all. */
  async setOutdated(partId: number, outdated: boolean): Promise<void> {
    await this.base.run('UPDATE count_round_products SET outdated = ? WHERE part_id = ?', [outdated ? 1 : 0, partId]);
    await this.base.run(
      `UPDATE cycle_count_items AS i SET outdated = ?
       WHERE i.status <> 'pending' AND i.outdated <> 2
         AND (SELECT ${COUNTED_PRODUCT} FROM products g WHERE g.id = i.product_id) IN (SELECT product_id FROM count_round_products WHERE part_id = ?)
         AND i.cycle_count_id IN (SELECT id FROM cycle_counts WHERE round_id = (SELECT round_id FROM count_parts WHERE id = ?))`,
      [outdated ? 1 : 0, partId, partId]
    );
  }

  // ─── What to begin with ─────────────────────────────────────────────────────

  /** What the stock of each product cost. */
  async getStockValues(): Promise<Map<number, number>> {
    const rows = await this.base.getAll<{ id: number; value: number }>(
      `SELECT b.product_id AS id,
              SUM(b.quantity_base * CASE WHEN p.conversion_factor > 1
                THEN COALESCE(NULLIF(b.cost_per_child_override, 0), NULLIF(b.cost_per_child, 0), b.cost_per_parent * 1.0 / p.conversion_factor)
                ELSE b.cost_per_parent END) AS value
       FROM batches b JOIN products p ON p.id = b.product_id
       WHERE b.status IN ('active', 'quarantine')
       GROUP BY b.product_id`
    );
    return new Map(rows.map(({ id, value }) => [id, value]));
  }

  /** The place of each product in the last counts: the order in which people went along the shelves. */
  async getLastOrder(): Promise<Map<number, number>> {
    const rows = await this.base.getAll<{ id: number }>(
      `SELECT product_id AS id FROM (
         SELECT i.product_id, i.cycle_count_id, i.counted_at, i.id AS item_id,
                ROW_NUMBER() OVER (PARTITION BY i.product_id ORDER BY i.counted_at DESC, i.id DESC) AS nth
         FROM cycle_count_items i
         WHERE i.status <> 'pending' AND i.entered_at IS NOT NULL
       ) WHERE nth = 1 ORDER BY cycle_count_id, counted_at, item_id`
    );
    return new Map(rows.map(({ id }, place) => [id, place]));
  }
}
