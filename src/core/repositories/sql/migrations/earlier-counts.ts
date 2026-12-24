/**
 * Stock counts of earlier versions kept no time for an entry, and set the stock
 * to it when the count was finished. Now an entry is compared with the books of
 * its own moment, and what was booked before a finished count no longer changes
 * the stock when it is corrected. This fills in what both need.
 */
import type { BaseRepository } from '../base.repository';

/** Finishing booked its corrections right after the count was closed. */
const BOOKED_BY = `a.type = 'correction' AND a.reverses_adjustment_id IS NULL AND a.reason = 'Stock count (' || c.name || ')'
  AND a.created_at BETWEEN c.completed_at AND datetime(c.completed_at, '+10 minutes')`;

const OPEN = `cycle_count_id IN (SELECT id FROM cycle_counts WHERE status = 'in_progress')`;

/** The last of these records that there was when row `i` was counted. */
const lastBefore = (table: string, order: string): string =>
  `COALESCE((SELECT x.id FROM ${table} x WHERE x.created_at <= i.counted_at ORDER BY ${order} LIMIT 1), 0)`;
const LAST_TRANSACTION = lastBefore('transactions', 'x.created_at DESC, x.id DESC'); // there is an index for this
const LAST_BATCH = lastBefore('batches', 'x.id DESC');
const LAST_ADJUSTMENT = lastBefore('inventory_adjustments', 'x.id DESC');

export async function updateEarlierCounts(base: BaseRepository): Promise<void> {
  const statements = [
    // Finished counts: whether they changed the stock, and with what.
    `UPDATE cycle_counts AS c SET adjusted = EXISTS (SELECT 1 FROM inventory_adjustments a WHERE ${BOOKED_BY})
     WHERE c.status = 'completed' AND c.adjusted IS NULL`,
    `UPDATE inventory_adjustments AS a
     SET cycle_count_id = (SELECT c.id FROM cycle_counts c WHERE c.status = 'completed' AND ${BOOKED_BY} ORDER BY c.id DESC LIMIT 1)
     WHERE a.reason LIKE 'Stock count (%'`,
    `UPDATE cycle_count_items SET status = 'verified',
            counted_at = (SELECT completed_at FROM cycle_counts WHERE id = cycle_count_id),
            entered_at = (SELECT completed_at FROM cycle_counts WHERE id = cycle_count_id)
     WHERE counted_quantity IS NOT NULL AND cycle_count_id IN (SELECT id FROM cycle_counts WHERE status = 'completed' AND adjusted = 1)`,

    // Open counts: one row per product. Counts by batch are of a still older version, and can't be compared with a product's stock.
    `INSERT INTO cycle_count_items (cycle_count_id, product_id, expected_quantity)
     SELECT cycle_count_id, product_id, SUM(expected_quantity) FROM cycle_count_items
     WHERE batch_id IS NOT NULL AND ${OPEN} GROUP BY cycle_count_id, product_id`,
    `DELETE FROM cycle_count_items WHERE batch_id IS NOT NULL AND ${OPEN}`,
    // The audit log knows when a row was counted. Without that the entry says nothing: the shop went on selling.
    `UPDATE cycle_count_items SET counted_at = (
       SELECT MAX(l.created_at) FROM audit_logs l
       WHERE l.table_name = 'cycle_count_items' AND l.record_id = cycle_count_items.id AND l.action = 'RECORD_CYCLE_COUNT_ITEM')
     WHERE counted_at IS NULL AND counted_quantity IS NOT NULL AND ${OPEN}`,
    `UPDATE cycle_count_items SET counted_quantity = NULL, variance = NULL, status = 'pending'
     WHERE counted_at IS NULL AND counted_quantity IS NOT NULL AND ${OPEN}`,
    `UPDATE cycle_count_items AS i SET entered_at = counted_at, moved_between = 0,
            last_transaction_id = ${LAST_TRANSACTION}, last_batch_id = ${LAST_BATCH}, last_adjustment_id = ${LAST_ADJUSTMENT}
     WHERE counted_at IS NOT NULL AND ${OPEN}`,
  ];
  for (const sql of statements) await base.rawRun(sql);

  // The rows of a finished count all have its time, so looking it up once per count will do.
  const finished = await base.getAll<{ id: number; txn: number; batch: number; adjustment: number }>(
    `SELECT i.cycle_count_id AS id, ${LAST_TRANSACTION} AS txn, ${LAST_BATCH} AS batch, ${LAST_ADJUSTMENT} AS adjustment
     FROM (SELECT DISTINCT cycle_count_id, counted_at FROM cycle_count_items
           WHERE status = 'verified' AND last_batch_id IS NULL) i`
  );
  for (const { id, txn, batch, adjustment } of finished) {
    await base.run(
      `UPDATE cycle_count_items SET last_transaction_id = ?, last_batch_id = ?, last_adjustment_id = ?
       WHERE cycle_count_id = ? AND status = 'verified'`,
      [txn, batch, adjustment, id]
    );
  }
}

/** Without a time to compare them with, the entries of open counts are worth nothing. */
export async function clearOpenCounts(base: BaseRepository): Promise<void> {
  await base.rawRun(
    `UPDATE cycle_count_items SET counted_quantity = NULL, variance = NULL, counted_at = NULL, status = 'pending' WHERE ${OPEN}`
  );
}
