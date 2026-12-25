import type { BaseRepository } from './base.repository';
import { COST_PER_CHILD_SQL, RECEIVED_BASE } from './report.repository';
import type { StockCheckRow, StockDifference, StockMovementKind, StockRecord } from '../../types/models';
import { REASONS, type StockFinding } from '../../common/stock-check';
import { PAGINATION } from '../../common/constants';

/**
 * What everything that ever moved a product's stock adds up to, in small units.
 *
 * Nearly all lines are sales, so instead of looking up the transaction of each
 * one, all lines are added up straight from an index and the few that are
 * returned or voided are taken off again.
 */
const TOTALS = `
  bought AS (
    SELECT pi.product_id, SUM(${RECEIVED_BASE}) AS units FROM purchase_items pi GROUP BY pi.product_id
  ),
  entered AS (
    SELECT product_id, SUM(quantity_base) AS units, SUM(IIF(kind = 'changed', quantity_base, 0)) AS changed FROM stock_entries GROUP BY product_id
  ),
  lines AS (
    SELECT product_id, SUM(quantity_base) AS units FROM transaction_items GROUP BY product_id
  ),
  not_sold AS (
    SELECT ti.product_id, SUM(ti.quantity_base) + SUM(CASE WHEN t.transaction_type = 'return' AND t.is_voided = 0 THEN ti.quantity_base ELSE 0 END) AS units,
           SUM(CASE WHEN t.transaction_type = 'return' AND t.is_voided = 0 THEN ti.quantity_base ELSE 0 END) AS came_back
    FROM transactions t CROSS JOIN transaction_items ti ON ti.transaction_id = t.id
    WHERE t.transaction_type <> 'sale' OR t.is_voided IS NOT 0
    GROUP BY ti.product_id
  ),
  adjusted AS (
    SELECT product_id, SUM(quantity_base) AS units FROM inventory_adjustments GROUP BY product_id
  ),
  stock AS (
    SELECT b.product_id, SUM(b.quantity_base) AS units, MAX(b.id) AS last_batch_id FROM batches b GROUP BY b.product_id
  )`;

/** What kind of movement an adjustment `a` is. What is over when a count is opened again belongs to the count. */
const ADJUSTED_AS = `CASE
  WHEN a.type = 'damage' THEN 'damaged'
  WHEN a.type = 'expiry' THEN 'expired'
  WHEN a.reason = '${REASONS.found}' THEN 'found'
  WHEN a.reason LIKE '${REASONS.reopened('%')}' THEN 'counted'
  ELSE 'corrected' END`;

/** Corrections with a reason of their own, which are never about something that a count found. */
const OF_PROGRAM = `(a.corrects_batch_id IS NOT NULL OR a.reason = '${REASONS.separated}'
  OR a.reason LIKE '${REASONS.givenBack('%')}' OR a.reason LIKE '${REASONS.packSize('%', '%')}' OR a.reason LIKE '${REASONS.forced('%', '%')}')`;

/** An adjustment `a` with what of it was taken back (`r`). What stock counts booked is added up by count instead. */
const ADJUSTMENTS = `inventory_adjustments a LEFT JOIN inventory_adjustments r ON r.reverses_adjustment_id = a.id
    WHERE a.cycle_count_id IS NULL AND a.reverses_adjustment_id IS NULL`;
const LEFT_OF_IT = '(a.quantity_base + COALESCE(r.quantity_base, 0))';

/** The entry of a product `a.product_id` in the count `c`, also under a product that was merged into it. `+`: a product is in few counts, but a count has all products. */
const ITEM_OF_COUNT = `(SELECT MAX(i.id) FROM cycle_count_items i
  WHERE +i.cycle_count_id = c.id AND i.product_id IN (SELECT a.product_id UNION ALL SELECT gone_id FROM product_merges WHERE kept_id = a.product_id))`;

/** Every record that changed the stock of a product: `WITH ${RECORDS} SELECT … FROM records`, with the product as parameter. */
const RECORDS = `
  chosen AS (SELECT ? AS id),
  counts AS (
    SELECT c.id, c.name, c.notes, COALESCE(c.completed_at, MAX(a.created_at)) AS at, -SUM(a.quantity_base) AS units, ${ITEM_OF_COUNT} AS item_id
    FROM inventory_adjustments a JOIN cycle_counts c ON c.id = a.cycle_count_id
    WHERE a.product_id = (SELECT id FROM chosen)
    GROUP BY c.id
  ),
  records AS (
    SELECT CASE e.kind WHEN 'earlier' THEN 'entered' WHEN 'changed' THEN 'corrected' ELSE e.kind END AS kind,
           e.created_at AS at, e.quantity_base AS units, e.user_id, NULL AS number, e.kind AS note, NULL AS purchase_id, NULL AS transaction_id, e.id
    FROM stock_entries e WHERE e.product_id = (SELECT id FROM chosen)
    UNION ALL
    SELECT 'bought', pu.purchase_date, SUM(${RECEIVED_BASE}), pu.user_id, COALESCE(NULLIF(TRIM(pu.invoice_reference), ''), pu.purchase_number), s.name, pu.id, NULL, pu.id
    FROM purchase_items pi JOIN purchases pu ON pu.id = pi.purchase_id LEFT JOIN suppliers s ON s.id = pu.supplier_id
    WHERE pi.product_id = (SELECT id FROM chosen)
    GROUP BY pu.id
    UNION ALL
    SELECT IIF(t.transaction_type = 'sale', 'sold', 'returned'), t.created_at, SUM(IIF(t.transaction_type = 'sale', -ti.quantity_base, ti.quantity_base)),
           t.user_id, t.transaction_number, NULL, NULL, t.id, t.id
    FROM transaction_items ti JOIN transactions t ON t.id = ti.transaction_id
    WHERE ti.product_id = (SELECT id FROM chosen) AND t.is_voided = 0 AND t.transaction_type IN ('sale', 'return')
    GROUP BY t.id
    UNION ALL
    SELECT ${ADJUSTED_AS}, a.created_at, -SUM(${LEFT_OF_IT}), a.user_id, NULL, a.reason, NULL, NULL, MIN(a.id)
    FROM ${ADJUSTMENTS} AND a.product_id = (SELECT id FROM chosen)
    GROUP BY 1, a.created_at, a.reason, a.user_id
    UNION ALL
    SELECT 'counted', COALESCE(i.counted_at, c.at), c.units, i.counted_by, c.name, c.notes, NULL, NULL, c.id
    FROM counts c LEFT JOIN cycle_count_items i ON i.id = c.item_id
  )`;

export interface StockTotal extends Omit<StockCheckRow, 'difference' | 'worth'> {
  /** Of a small unit, in the batch that came last. */
  unit_cost: number;
}

export type ProductFinding = StockFinding & Pick<StockDifference, 'count_id' | 'count_name' | 'note' | 'username'> & { product_id: number; unit_cost: number | null };

export class StockCheckRepository {
  constructor(private readonly base: BaseRepository) {}

  /** All products with their stock, and how much of that their movements don't explain. */
  async getTotals(): Promise<StockTotal[]> {
    return await this.base.getAll<StockTotal>(
      `WITH ${TOTALS}
       SELECT p.id AS product_id, p.name, p.generic_name, p.other_names, p.barcode, p.parent_unit, p.child_unit,
              COALESCE(NULLIF(p.conversion_factor, 0), 1) AS conversion_factor, p.is_active,
              COALESCE(stock.units, 0) AS on_hand,
              COALESCE(bought.units, 0) + COALESCE(entered.units, 0) - COALESCE(entered.changed, 0) AS came_in,
              COALESCE(lines.units, 0) - COALESCE(not_sold.units, 0) + COALESCE(not_sold.came_back, 0) AS sold,
              COALESCE(not_sold.came_back, 0) AS came_back,
              COALESCE(entered.changed, 0) - COALESCE(adjusted.units, 0) AS adjusted,
              COALESCE(stock.units, 0) - COALESCE(bought.units, 0) - COALESCE(entered.units, 0)
                + COALESCE(lines.units, 0) - COALESCE(not_sold.units, 0) + COALESCE(adjusted.units, 0) AS unexplained,
              COALESCE((SELECT ${COST_PER_CHILD_SQL} FROM batches b WHERE b.id = stock.last_batch_id), 0) AS unit_cost
       FROM products p
       LEFT JOIN stock    ON stock.product_id = p.id
       LEFT JOIN bought   ON bought.product_id = p.id
       LEFT JOIN entered  ON entered.product_id = p.id
       LEFT JOIN lines    ON lines.product_id = p.id
       LEFT JOIN not_sold ON not_sold.product_id = p.id
       LEFT JOIN adjusted ON adjusted.product_id = p.id
       ORDER BY p.name, p.id`
    );
  }

  /** What was found missing or too many, of all products or of one, oldest first. */
  async getFindings(productId?: number): Promise<ProductFinding[]> {
    const of = (table: string) => (productId === undefined ? '' : `AND ${table}.product_id = (SELECT id FROM chosen)`);
    const invoiced = (table: string) => `(SELECT MIN(i.created_at) FROM purchase_items i WHERE i.product_id = ${table}.product_id AND i.created_at > ${table}.created_at)`;
    return await this.base.getAll<ProductFinding>(
      `WITH chosen AS (SELECT ? AS id),
       counts AS (
         SELECT a.product_id, c.id, c.name, c.notes, COALESCE(c.completed_at, MAX(a.created_at)) AS at, SUM(a.quantity_base) AS units,
                MAX(a.id) AS last_id, ${ITEM_OF_COUNT} AS item_id
         FROM inventory_adjustments a JOIN cycle_counts c ON c.id = a.cycle_count_id
         WHERE 1 ${of('a')}
         GROUP BY a.product_id, c.id
       )
       SELECT product_id, kind, at, units, count_id, count_name, note, username, unit_cost, invoiced_at, counted_at
       FROM (
         SELECT c.last_id AS id, c.product_id, 'count' AS kind, COALESCE(i.counted_at, c.at) AS at, c.units, c.id AS count_id, c.name AS count_name, c.notes AS note, u.username,
                i.unit_cost, NULL AS invoiced_at, NULL AS counted_at
         FROM counts c LEFT JOIN cycle_count_items i ON i.id = c.item_id LEFT JOIN users u ON u.id = i.counted_by
         UNION ALL
         SELECT a.id, a.product_id, CASE ${ADJUSTED_AS} WHEN 'counted' THEN 'count' WHEN 'found' THEN 'found' ELSE 'hand' END, a.created_at, ${LEFT_OF_IT}, NULL, NULL, NULL, NULL,
                NULL, IIF(a.reason = '${REASONS.found}', ${invoiced('a')}, NULL), NULL
         FROM ${ADJUSTMENTS} AND a.type = 'correction' AND NOT COALESCE(${OF_PROGRAM}, 0) ${of('a')}
         UNION ALL
         SELECT 0, e.product_id, e.kind, e.created_at, -e.quantity_base, NULL, NULL, NULL, NULL,
                NULL, IIF(e.kind = 'found', ${invoiced('e')}, NULL),
                (SELECT MAX(c.completed_at) FROM cycle_count_items i JOIN cycle_counts c ON c.id = i.cycle_count_id
                 WHERE i.product_id = e.product_id AND i.status = 'verified' AND c.status = 'completed')
         FROM stock_entries e
         WHERE e.kind IN ('found', 'unknown') ${of('e')}
       )
       WHERE units <> 0
       ORDER BY at, id`, [productId ?? null]
    );
  }

  /** What the records of a product add up to, by the kind of movement. */
  async getMovements(productId: number): Promise<Array<{ kind: StockMovementKind; units: number; records: number; first_at: string | null }>> {
    return await this.base.getAll(
      `WITH ${RECORDS}
       SELECT kind, SUM(units) AS units, COUNT(*) AS records, MIN(at) AS first_at FROM records WHERE units <> 0 GROUP BY kind`, [productId]
    );
  }

  /** One page of the records of one kind, the latest first. */
  async getRecords(productId: number, kind: StockMovementKind, page: number): Promise<{ data: Array<StockRecord & { id: number }>; total: number }> {
    const rows = await this.base.getAll<StockRecord & { id: number; total: number }>(
      `WITH ${RECORDS}
       SELECT r.kind, r.at, r.units, u.username, r.number, r.note, r.purchase_id, r.transaction_id, r.id, COUNT(*) OVER () AS total
       FROM records r LEFT JOIN users u ON u.id = r.user_id
       WHERE r.kind = ? AND r.units <> 0
       ORDER BY r.at DESC, r.id DESC LIMIT ? OFFSET ?`,
      [productId, kind, PAGINATION.DEFAULT_LIMIT, (page - 1) * PAGINATION.DEFAULT_LIMIT]
    );
    return { data: rows.map(({ total, ...row }) => row), total: rows[0]?.total ?? 0 };
  }

  /** Counts since a day that differed, but were only kept on record, and that no count has followed that set the stock. */
  async getNotBooked(productId: number, since: string): Promise<StockDifference[]> {
    return await this.base.getAll<StockDifference>(
      `SELECT i.variance AS units, i.counted_at AS at, c.id AS count_id, c.name AS count_name, c.notes AS note, u.username
       FROM cycle_count_items i JOIN cycle_counts c ON c.id = i.cycle_count_id LEFT JOIN users u ON u.id = i.counted_by
       WHERE i.product_id = ? AND c.status = 'completed' AND c.adjusted = 0 AND i.variance <> 0 AND i.outdated = 0 AND i.counted_at >= ?
         AND NOT EXISTS (
           SELECT 1 FROM cycle_count_items later
           WHERE later.product_id = i.product_id AND later.status = 'verified' AND (later.counted_at, later.id) > (i.counted_at, i.id)
         )
       ORDER BY i.counted_at DESC, i.id DESC`, [productId, since]
    );
  }
}
