import type { BaseRepository } from './base.repository';
import type { CountableProduct, CycleCount, CycleCountItem, CycleCountSummary, EarlierEntry } from '../../types/models';
import { TODAY_SQL } from '../../common/expiry';
import { UNEXPLAINED_SQL } from './batch.repository';
import { coversSql, holderSql } from './merged-products';

/** What the system says is on the shelf: everything not sold out, also what is expired or in quarantine. */
export const onHandSql = (product: string, only = ''): string =>
  `COALESCE((SELECT SUM(quantity_base) FROM batches
     WHERE product_id = ${product} AND status IN ('active', 'quarantine')${only}), 0)`;

/** Units of row `i`'s product that these sales took off the shelf, less those that returns put back. */
const soldSql = (tables: string, where: string): string =>
  `COALESCE((SELECT SUM(CASE t.transaction_type WHEN 'sale' THEN ti.quantity_base WHEN 'return' THEN -ti.quantity_base END)
     FROM ${tables} WHERE ti.product_id = i.product_id AND ${where}), 0)`;

const SOLD_SINCE = `transaction_items ti CROSS JOIN transactions t ON t.id = ti.transaction_id`;
const VOIDED_SINCE = soldSql(
  'transactions t CROSS JOIN transaction_items ti ON ti.transaction_id = t.id',
  't.is_voided = 1 AND t.voided_at > i.counted_at AND t.id <= i.last_transaction_id AND ti.batch_id <= i.last_batch_id'
);
const REPORTED_SINCE = `COALESCE((SELECT SUM(a.quantity_base) FROM inventory_adjustments a
  WHERE a.product_id = i.product_id AND a.id > i.last_adjustment_id AND a.batch_id <= i.last_batch_id AND a.type IN ('damage', 'expiry')
    AND NOT EXISTS (SELECT 1 FROM inventory_adjustments r WHERE r.reverses_adjustment_id = a.id)), 0)`;

/**
 * When an invoice is corrected, what was sold of it comes off other batches.
 * Those sales are of the time after counting if the invoice is, whichever
 * batch it comes off.
 */
const CORRECTED_FOR_OTHERS = `COALESCE((SELECT SUM(quantity_base * ((batch_id <= i.last_batch_id) - (corrects_batch_id <= i.last_batch_id)))
  FROM inventory_adjustments WHERE product_id = i.product_id AND id > i.last_adjustment_id AND corrects_batch_id IS NOT NULL), 0)`;

/**
 * What was in stock when row `i` was counted, by the records as they are today:
 * the stock now, without what moved since. A record that was wrong then and has
 * been put right since (an invoice, a batch edited by hand, another count)
 * counts as it is now, or finishing the count would correct it a second time.
 */
export const BOOKS_THEN = `(${onHandSql('i.product_id', ' AND id <= i.last_batch_id')}
  + ${soldSql(SOLD_SINCE, 'ti.transaction_id > i.last_transaction_id AND ti.batch_id <= i.last_batch_id AND t.is_voided = 0')}
  - ${VOIDED_SINCE}
  + ${REPORTED_SINCE}
  + ${CORRECTED_FOR_OTHERS})`;

const RECEIVED_SINCE = `(${onHandSql('i.product_id', ' AND id > i.last_batch_id')}
  + ${soldSql(SOLD_SINCE, 'ti.transaction_id > i.last_transaction_id AND ti.batch_id > i.last_batch_id AND t.is_voided = 0')}
  + COALESCE((SELECT SUM(quantity_base) FROM inventory_adjustments
      WHERE product_id = i.product_id AND id > i.last_adjustment_id AND batch_id > i.last_batch_id), 0)
  + ${VOIDED_SINCE})`;
/** By hand, on any batch: nobody can tell whether that was about the time before counting or after. */
const CORRECTED_SINCE = `COALESCE((SELECT SUM(quantity_base) FROM inventory_adjustments
  WHERE product_id = i.product_id AND id > i.last_adjustment_id
    AND type = 'correction' AND COALESCE(cycle_count_id, corrects_batch_id, reverses_adjustment_id) IS NULL), 0)`;
const LATER_COUNT = `(SELECT c.name FROM cycle_count_items v JOIN cycle_counts c ON c.id = v.cycle_count_id
  WHERE v.product_id = i.product_id AND v.status = 'verified' AND v.cycle_count_id <> i.cycle_count_id
    AND (v.counted_at > i.counted_at OR (v.counted_at = i.counted_at AND v.id > i.id))
  LIMIT 1)`;

const IS_COUNTED = `c.status = 'in_progress' AND i.status = 'counted'`;
/**
 * Whether a row settles its product for the full count. Not if it differs from
 * the books and the stock was left as it was: such a product has to be counted
 * again.
 */
export const isEntry = (count = 'c', item = 'i'): string =>
  `${count}.status <> 'cancelled' AND ${item}.status <> 'pending' AND ${item}.outdated = 0
   AND (${count}.status = 'in_progress' OR ${item}.status = 'verified' OR ${item}.variance = 0)`;
/** The entry the same full count has for row `i`'s product from another place or day. */
const BEFORE = `(SELECT v.id FROM cycle_count_items v JOIN cycle_counts x ON x.id = v.cycle_count_id
  WHERE v.product_id = i.product_id AND x.round_id = i.round_id AND x.id <> i.cycle_count_id AND ${isEntry('x', 'v')} AND v.counted_quantity > 0
    AND (i.counted_at IS NULL OR v.counted_at < i.counted_at OR (v.counted_at = i.counted_at AND v.id < i.id))
  ORDER BY v.counted_at DESC, v.id DESC LIMIT 1)`;
/** The count has set the stock, but not by this row. */
const IS_LEFT_OUT = `(c.adjusted = 1 AND i.status = 'counted' AND i.variance <> 0)`;

/** The product that has the stock of row `i` now: another one if it was merged. */
const STOCK_OF = 'COALESCE(p.merged_into, p.id)';

/** Rows of counts. While a count is open they are compared with the records as they are now; closing it settles them. */
const itemSql = (where: string): string => `
  WITH compared AS MATERIALIZED (
    SELECT i.*, c.status AS count_status, c.round_id, ${IS_LEFT_OUT} AS left_out, CASE WHEN ${IS_COUNTED} THEN ${BOOKS_THEN} ELSE i.system_quantity END AS books
    FROM cycle_count_items i
    JOIN cycle_counts c ON c.id = i.cycle_count_id
    WHERE ${where}
  ), measured AS MATERIALIZED (
    SELECT *, count_status = 'in_progress' AND status = 'counted' AS is_live,
           CASE WHEN count_status = 'in_progress' THEN counted_quantity - books ELSE variance END AS difference
    FROM compared
  )
  SELECT i.id, i.cycle_count_id, i.product_id, i.batch_id, i.expected_quantity, i.counted_quantity,
         i.books AS system_quantity, i.difference AS variance, i.status, i.counted_by, i.counted_at, i.entered_at,
         i.unit_cost, i.moved_between, i.confirmed_variance, i.count_status, COALESCE(i.left_out, 0) AS left_out,
         i.first_quantity, i.corrected_at, i.outdated, rp.part_id, pt.title AS part_title,
         u.username AS counted_by_username, uc.username AS corrected_by_username, b.batch_number,
         p.name AS product_name, p.generic_name, p.barcode, p.other_names, p.parent_unit, p.child_unit, p.conversion_factor,
         ${STOCK_OF} AS stock_product_id, ${onHandSql(STOCK_OF)} AS stock_now,
         ${onHandSql(STOCK_OF, ` AND (status = 'quarantine' OR expiry_date < ${TODAY_SQL})`)} AS unsellable_now,
         EXISTS (SELECT 1 FROM batches WHERE product_id = ${STOCK_OF}) AS has_batch,
         CASE WHEN i.is_live AND i.difference <> 0 THEN ${RECEIVED_SINCE} ELSE 0 END AS received_since,
         CASE WHEN i.is_live AND i.difference <> 0 THEN ${REPORTED_SINCE} ELSE 0 END AS damaged_since,
         CASE WHEN i.is_live AND i.difference <> 0 THEN ${CORRECTED_SINCE} ELSE 0 END AS corrected_since,
         CASE WHEN i.is_live THEN ${LATER_COUNT} END AS later_count,
         CASE WHEN i.count_status = 'in_progress' AND i.round_id IS NOT NULL THEN ${BEFORE} END AS before_id
  FROM measured i
  JOIN products p ON p.id = i.product_id
  LEFT JOIN batches b ON b.id = i.batch_id
  LEFT JOIN users u ON u.id = i.counted_by
  LEFT JOIN users uc ON uc.id = i.corrected_by
  LEFT JOIN count_round_products rp ON rp.round_id = i.round_id AND rp.product_id = i.product_id
  LEFT JOIN count_parts pt ON pt.id = rp.part_id
  ORDER BY rp.position IS NULL, rp.position, p.name COLLATE NOCASE, p.id, b.expiry_date`;

const COUNT_WITH_NAMES = `
  cycle_counts c
  LEFT JOIN users u1 ON c.created_by = u1.id
  LEFT JOIN users u2 ON c.assigned_to = u2.id
  LEFT JOIN count_rounds r ON r.id = c.round_id
  LEFT JOIN count_parts pt ON pt.id = c.part_id`;
const NAMES = `u1.username AS created_by_username, u2.username AS assigned_to_username,
              r.name AS round_name, r.status AS round_status, pt.title AS part_title`;

/** A row of a count, with the status of the count it belongs to. */
export type CountItemRow = CycleCountItem & { count_status: CycleCount['status']; stock_now: number; stock_product_id: number };

/** What a new count starts with. */
interface NewCount extends Pick<CycleCount, 'name'>, Partial<Pick<CycleCount, 'notes' | 'assigned_to' | 'round_id' | 'part_id' | 'kind'>> {
  created_by: number;
}

export class CycleCountRepository {
  constructor(private readonly base: BaseRepository) {}

  async inTransaction<T>(work: () => Promise<T>): Promise<T> {
    return await this.base.inTransaction(work);
  }

  /** Every count with how far it got and what it found, the open ones first. */
  async getAll(): Promise<CycleCountSummary[]> {
    return await this.base.getAll<CycleCountSummary>(
      `WITH measured AS MATERIALIZED (
         SELECT i.cycle_count_id, i.status, i.unit_cost,
                CASE WHEN ${IS_COUNTED} THEN i.counted_quantity - ${BOOKS_THEN} WHEN ${IS_LEFT_OUT} THEN 0 ELSE i.variance END AS variance
         FROM cycle_count_items i
         JOIN cycle_counts c ON c.id = i.cycle_count_id
       )
       SELECT c.*, ${NAMES},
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
         FROM measured
         GROUP BY cycle_count_id
       ) s ON s.cycle_count_id = c.id
       ORDER BY c.status IN ('pending', 'in_progress') DESC, c.created_at DESC, c.id DESC`
    );
  }

  /** One count, without its rows. */
  async getHead(id: number): Promise<CycleCount | undefined> {
    return await this.base.getOne<CycleCount>(
      `SELECT c.*, ${NAMES}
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

  private async _items(where: string, params: unknown[]): Promise<CountItemRow[]> {
    const rows = await this.base.getAll<CountItemRow & { before_id: number | null }>(itemSql(where), params);
    const ids = rows.flatMap((row) => row.before_id ?? []);
    const before = new Map(ids.length === 0 ? [] : (await this.base.getAll<Omit<EarlierEntry, 'sold_between'> & { books: number }>(
      `SELECT i.id, i.counted_quantity AS quantity, i.counted_at, u.username, ${RECEIVED_SINCE} AS received_since,
              ${BOOKS_THEN} AS books, CASE WHEN ${IS_COUNTED} THEN ${BOOKS_THEN} ELSE i.system_quantity END AS system_quantity
       FROM cycle_count_items i
       JOIN cycle_counts c ON c.id = i.cycle_count_id
       LEFT JOIN users u ON u.id = i.counted_by
       WHERE i.id IN (SELECT value FROM json_each(?))`, [JSON.stringify(ids)]
    )).map((entry) => [entry.id, entry]));
    return rows.map(({ before_id, ...row }) => {
      const earlier = before.get(before_id ?? 0);
      if (!earlier) return { ...row, before: null };
      const { books, ...entry } = earlier;
      return { ...row, before: { ...entry, sold_between: Math.max(0, books - (row.system_quantity ?? books)) } };
    });
  }

  /** The rows of a count, or only those of some products. */
  async getItems(countId: number, productIds?: number[]): Promise<CountItemRow[]> {
    return productIds
      ? await this._items('i.cycle_count_id = ? AND i.product_id IN (SELECT value FROM json_each(?))', [countId, JSON.stringify(productIds)])
      : await this._items('i.cycle_count_id = ?', [countId]);
  }

  async getItemById(id: number): Promise<CountItemRow | undefined> {
    return (await this._items('i.id = ?', [id]))[0];
  }

  async getItemsById(ids: number[]): Promise<CountItemRow[]> {
    return await this._items('i.id IN (SELECT value FROM json_each(?))', [JSON.stringify(ids)]);
  }

  /** Everything that was entered in a full count, also what was counted again later. */
  async getItemsOfRound(roundId: number): Promise<CountItemRow[]> {
    return await this._items(`c.round_id = ? AND c.status <> 'cancelled' AND i.status <> 'pending'`, [roundId]);
  }

  /** The finished count that has counted the goods of this entry later, if any: the stock is as that one left it. */
  async getLaterCount(itemId: number): Promise<string | undefined> {
    return (await this.base.getOne<{ name: string }>(
      `WITH ${holderSql('(SELECT product_id FROM cycle_count_items WHERE id = ?)')}
       SELECT c.name FROM cycle_count_items i
       JOIN cycle_count_items v ON v.product_id IN (SELECT product_id FROM holder) AND v.status = 'verified' AND v.cycle_count_id <> i.cycle_count_id
         AND (v.counted_at > i.counted_at OR (v.counted_at = i.counted_at AND v.id > i.id))
       JOIN cycle_counts c ON c.id = v.cycle_count_id
       WHERE i.id = ? AND ${coversSql('v.product_id', 'c')} LIMIT 1`, [itemId, itemId]
    ))?.name;
  }

  /** Products by their numbers, with the one they were merged into instead of those that were. */
  async current(productIds: number[]): Promise<number[]> {
    return (await this.base.getAll<{ id: number }>(
      `SELECT DISTINCT COALESCE(p.merged_into, p.id) AS id FROM json_each(?) ids JOIN products p ON p.id = ids.value ORDER BY ids.key`, [JSON.stringify(productIds)]
    )).map(({ id }) => id);
  }

  /** The product of a finished count that was merged with another one since, or separated from it: the stock is no longer that of the count. */
  async getMergedSince(countId: number): Promise<string | undefined> {
    return (await this.base.getOne<{ name: string }>(
      `SELECT p.name FROM cycle_counts c
       JOIN cycle_count_items i ON i.cycle_count_id = c.id
       JOIN products p ON p.id = i.product_id
       JOIN product_merges m ON i.product_id IN (m.gone_id, m.kept_id)
       WHERE c.id = ? AND CASE WHEN m.undone_at IS NULL THEN m.created_at >= c.completed_at
                          ELSE m.undone_at >= c.completed_at AND m.created_at < c.completed_at END
       LIMIT 1`, [countId]
    ))?.name;
  }

  /** The rows of these products in other open counts than `except`. */
  async getOpenElsewhere(
    productIds: number[], except = 0
  ): Promise<Array<{ id: number; product_id: number; count_id: number; round_id: number | null; count_name: string }>> {
    return await this.base.getAll(
      `SELECT i.id, i.product_id, c.id AS count_id, c.round_id, c.name AS count_name
       FROM cycle_count_items i
       JOIN cycle_counts c ON c.id = i.cycle_count_id
       WHERE c.status = 'in_progress' AND c.id <> ? AND i.product_id IN (SELECT value FROM json_each(?))`,
      [except, JSON.stringify(productIds)]
    );
  }

  /** Every product on sale, with its stock and when it was last counted. */
  async getCountableProducts(): Promise<CountableProduct[]> {
    return await this.base.getAll<CountableProduct>(
      `SELECT p.id, p.name, p.generic_name, p.barcode, p.other_names, p.parent_unit, p.child_unit, p.conversion_factor,
              cat.name AS category_name, ${onHandSql('p.id')} AS on_hand, last.counted_at AS last_counted_at,
              (SELECT c.id FROM cycle_count_items i JOIN cycle_counts c ON c.id = i.cycle_count_id
               WHERE i.product_id = p.id AND c.status = 'in_progress' LIMIT 1) AS open_count_id
       FROM products p
       LEFT JOIN categories cat ON cat.id = p.category_id
       LEFT JOIN (
         SELECT i.product_id, MAX(COALESCE(i.counted_at, c.completed_at, c.started_at)) AS counted_at
         FROM cycle_count_items i
         JOIN cycle_counts c ON c.id = i.cycle_count_id
         WHERE i.status = 'verified' OR (i.status = 'counted' AND (c.status = 'in_progress' OR (c.status = 'completed' AND c.adjusted = 0)))
         GROUP BY i.product_id
       ) last ON last.product_id = p.id
       WHERE p.is_active = 1
       ORDER BY p.name COLLATE NOCASE, p.id`
    );
  }

  async create(data: NewCount): Promise<number> {
    return await this.base.runReturningId(
      `INSERT INTO cycle_counts (name, created_by, assigned_to, notes, round_id, part_id, kind)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [data.name, data.created_by, data.assigned_to ?? null, data.notes ?? null, data.round_id ?? null, data.part_id ?? null, data.kind ?? null]
    );
  }

  /** Who is counting it from now on; null for nobody in particular. */
  async assign(id: number, userId: number | null): Promise<void> {
    await this.base.run(`UPDATE cycle_counts SET assigned_to = ?, assigned_at = datetime('now', 'localtime') WHERE id = ?`, [userId, id]);
  }

  /** The count with the few products of this day, unless it was cancelled. */
  async getDaily(day: string): Promise<CycleCount | undefined> {
    return await this.base.getOne<CycleCount>(
      `SELECT * FROM cycle_counts WHERE kind = 'daily' AND status <> 'cancelled' AND substr(started_at, 1, 10) = ? ORDER BY id DESC LIMIT 1`, [day]
    );
  }

  async markStarted(id: number): Promise<void> {
    await this.base.run(
      `UPDATE cycle_counts SET status = 'in_progress', started_at = datetime('now', 'localtime') WHERE id = ?`,
      [id]
    );
  }

  /** What the rows were compared with, for good. To be done before anything is booked. */
  async settleItems(countId: number): Promise<void> {
    await this.base.run(
      `UPDATE cycle_count_items AS i SET system_quantity = ${BOOKS_THEN} WHERE cycle_count_id = ? AND status = 'counted'`, [countId]
    );
    await this.base.run(
      `UPDATE cycle_count_items SET variance = counted_quantity - system_quantity WHERE cycle_count_id = ? AND status = 'counted'`, [countId]
    );
  }

  /** Write down what nothing explains: a stock count that sets the stock ends it. */
  async insertUnexplained(productIds: number[]): Promise<void> {
    await this.base.run(
      `INSERT INTO stock_entries (product_id, batch_id, quantity_base, kind)
       SELECT product_id, id, units, 'unknown'
       FROM (SELECT b.id, b.product_id, ${UNEXPLAINED_SQL} AS units FROM batches b WHERE b.product_id IN (SELECT value FROM json_each(?)))
       WHERE units <> 0`, [JSON.stringify(productIds)]
    );
  }

  /** The stock is now what was counted in these rows. */
  async markBooked(itemIds: number[]): Promise<void> {
    await this.base.run(
      `UPDATE cycle_count_items SET status = 'verified' WHERE id IN (SELECT value FROM json_each(?))`, [JSON.stringify(itemIds)]
    );
  }

  async close(id: number, status: 'completed' | 'cancelled', adjusted: boolean): Promise<void> {
    await this.base.run(
      `UPDATE cycle_counts SET status = ?, adjusted = ?, completed_at = datetime('now', 'localtime') WHERE id = ?`,
      [status, adjusted ? 1 : 0, id]
    );
  }

  /** What was counted is open to change again; what nobody entered still has to be counted. */
  async reopen(id: number): Promise<void> {
    await this.base.run(`UPDATE cycle_counts SET status = 'in_progress', adjusted = NULL, completed_at = NULL WHERE id = ?`, [id]);
    await this.base.run(
      `UPDATE cycle_count_items SET status = 'pending', counted_quantity = NULL, system_quantity = NULL, variance = NULL,
              unit_cost = NULL, counted_by = NULL, counted_at = NULL
       WHERE cycle_count_id = ? AND status = 'verified' AND entered_at IS NULL`, [id]
    );
    await this.base.run(`UPDATE cycle_count_items SET status = 'counted' WHERE cycle_count_id = ? AND status = 'verified'`, [id]);
  }

  /** Take rows nobody has counted yet over from other counts. */
  async moveItems(itemIds: number[], countId: number): Promise<void> {
    await this.base.run(
      `UPDATE cycle_count_items SET cycle_count_id = ? WHERE status = 'pending' AND id IN (SELECT value FROM json_each(?))`,
      [countId, JSON.stringify(itemIds)]
    );
  }

  async removeItem(id: number): Promise<void> {
    await this.base.run('DELETE FROM cycle_count_items WHERE id = ?', [id]);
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

  /**
   * Save an entry. `moment` is when the shelf was counted: when it is entered,
   * a time on a paper list, or 'kept' when only the number changes. It is kept as the last
   * sale, batch and adjustment there were by then; unlike a time, that tells
   * records of the same second apart. `entered_at` stays empty for a product
   * nobody has counted.
   */
  async saveCount(
    itemId: number,
    count: { counted_quantity: number; unit_cost: number; counted_by: number; moved_between?: number; entered?: boolean },
    moment: 'entered' | 'kept' | { at: string } = 'entered',
  ): Promise<void> {
    const at = typeof moment === 'object' ? moment.at : null;
    const last = (table: string, order: string) => at === null
      ? `(SELECT COALESCE(MAX(id), 0) FROM ${table})`
      : `COALESCE((SELECT id FROM ${table} WHERE created_at <= ? ORDER BY ${order} LIMIT 1), 0)`;
    const position = moment === 'kept' ? '' : `
           first_quantity = NULL, corrected_by = NULL, corrected_at = NULL, outdated = 0,
           counted_at = COALESCE(?, datetime('now', 'localtime')),
           last_transaction_id = ${last('transactions', 'created_at DESC, id DESC')},
           last_batch_id = ${last('batches', 'id DESC')},
           last_adjustment_id = ${last('inventory_adjustments', 'id DESC')},`;
    await this.base.run(
      `UPDATE cycle_count_items
       SET counted_quantity = ?, unit_cost = ?, counted_by = ?, moved_between = ?,
           entered_at = ${count.entered === false ? 'NULL' : "datetime('now', 'localtime')"},${position}
           confirmed_variance = NULL, status = 'counted'
       WHERE id = ?`,
      [
        count.counted_quantity, count.unit_cost, count.counted_by, count.moved_between ?? 0,
        ...(moment === 'kept' ? [] : at === null ? [null] : [at, at, at, at]), itemId,
      ]
    );
  }

  /** Put a number right later. The first one stays on record; back to it, nothing was corrected. */
  async saveCorrection(itemId: number, quantity: number, userId: number, status: CycleCountItem['status']): Promise<void> {
    const back = 'COALESCE(first_quantity, counted_quantity) = ?';
    await this.base.run(
      `UPDATE cycle_count_items
       SET first_quantity = CASE WHEN ${back} THEN NULL ELSE COALESCE(first_quantity, counted_quantity) END,
           corrected_by = CASE WHEN ${back} THEN NULL ELSE ? END,
           corrected_at = CASE WHEN ${back} THEN NULL ELSE datetime('now', 'localtime') END,
           counted_quantity = ?, variance = ? - system_quantity, status = ?
       WHERE id = ?`,
      [quantity, quantity, userId, quantity, quantity, quantity, status, itemId]
    );
  }

  async saveMovedBetween(itemId: number, units: number): Promise<void> {
    await this.base.run('UPDATE cycle_count_items SET moved_between = ? WHERE id = ?', [units, itemId]);
  }

  /** Someone has looked at this variance again: it is right. */
  async saveConfirmed(itemId: number, variance: number | null): Promise<void> {
    await this.base.run('UPDATE cycle_count_items SET confirmed_variance = ? WHERE id = ?', [variance, itemId]);
  }

  async clearCount(itemId: number): Promise<void> {
    await this.base.run(
      `UPDATE cycle_count_items
       SET counted_quantity = NULL, system_quantity = NULL, variance = NULL, unit_cost = NULL, counted_by = NULL,
           counted_at = NULL, entered_at = NULL, moved_between = NULL, confirmed_variance = NULL, status = 'pending',
           first_quantity = NULL, corrected_by = NULL, corrected_at = NULL, outdated = 0
       WHERE id = ?`,
      [itemId]
    );
  }
}
