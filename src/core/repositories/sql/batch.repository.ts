import { lostCostSql, RECEIVED_BASE } from './report.repository';
import type { BaseRepository } from './base.repository';
import { containsText } from './search';
import { packPriceSql, unitPriceSql } from './price-sql';
import { coversSql, holderSql } from './merged-products';
import type { IBatchRepository, IFIFOBatch } from '../../types/repositories';
import type {
  Batch, BatchDelivery, BatchStatus, CreateBatchInput, UpdateBatchInput,
  InventoryAdjustment, AdjustmentFilters, AdjustmentType, BatchFilters,
  LatestBatchPricing, PaginatedResult, StockEntry,
} from '../../types/models';
import type { PriceColumns } from '../../common/batch-prices';
import { TODAY_SQL } from '../../common/expiry';
import { REASONS } from '../../common/stock-check';
import { PAGINATION } from '../../common/constants';

/** The product a batch came in for, whatever that was merged into since. */
const BATCH_OWNER = '(SELECT COALESCE(merged_from, product_id) FROM batches WHERE id = ?)';

/** Units on hand of a batch `b` that nothing explains, neither what came in with it nor its sales and adjustments. */
export const UNEXPLAINED_SQL = `(b.quantity_base
  - (SELECT COALESCE(SUM(ROUND(quantity_received * conversion_factor_snapshot)), 0) FROM purchase_items WHERE batch_id = b.id)
  - (SELECT COALESCE(SUM(quantity_base), 0) FROM stock_entries WHERE batch_id = b.id)
  + (SELECT COALESCE(SUM(CASE t.transaction_type WHEN 'sale' THEN ti.quantity_base ELSE -ti.quantity_base END), 0)
     FROM transaction_items ti
     JOIN transactions t ON t.id = ti.transaction_id
     WHERE ti.batch_id = b.id AND t.is_voided = 0 AND t.transaction_type IN ('sale', 'return'))
  + (SELECT COALESCE(SUM(quantity_base), 0) FROM inventory_adjustments WHERE batch_id = b.id))`;

export class BatchRepository implements IBatchRepository {
  constructor(private readonly base: BaseRepository) {}

  /** Return the ID of the most recently created batch for a product (highest id). */
  async getLatestBatchId(productId: number): Promise<number | null> {
    const row = await this.base.getOne<{ id: number }>(
      `SELECT id FROM batches WHERE product_id = ? ORDER BY id DESC LIMIT 1`,
      [productId]
    );
    return row?.id ?? null;
  }

  async inTransaction<T>(work: () => Promise<T>): Promise<T> {
    return await this.base.inTransaction(work);
  }

  async getByProduct(productId: number): Promise<Batch[]> {
    return await this.base.getAll<Batch>(
      `SELECT b.*, p.name as product_name, p.parent_unit, p.child_unit, p.conversion_factor
       FROM batches b
       JOIN products p ON b.product_id = p.id
       WHERE b.product_id = ?
       ORDER BY b.expiry_date, b.id`,
      [productId]
    );
  }

  async getById(id: number): Promise<Batch | undefined> {
    return await this.base.getOne<Batch>(
      `SELECT b.*, p.name as product_name, p.parent_unit, p.child_unit, p.conversion_factor
       FROM batches b
       JOIN products p ON b.product_id = p.id
       WHERE b.id = ?`,
      [id]
    );
  }

  async getByNumber(productId: number, batchNumber: string): Promise<Batch | undefined> {
    return await this.base.getOne<Batch>(
      `SELECT * FROM batches WHERE product_id = ? AND lower(trim(batch_number)) = lower(trim(?))`,
      [productId, batchNumber]
    );
  }

  async getAvailableByProduct(productId: number): Promise<IFIFOBatch[]> {
    return await this.base.getAll<IFIFOBatch>(
      `SELECT b.id, b.product_id, b.quantity_base, b.expiry_date,
              b.cost_per_parent, b.cost_per_child, b.cost_per_child_override,
              b.selling_price_parent, b.selling_price_child,
              b.selling_price_parent_override, b.selling_price_child_override,
              b.status, b.version, p.conversion_factor
       FROM batches b
       JOIN products p ON b.product_id = p.id
       WHERE b.product_id = ? AND b.status = 'active' AND b.quantity_base > 0
         AND b.expiry_date >= ${TODAY_SQL}
       ORDER BY b.expiry_date, b.id`,
      [productId]
    );
  }

  async getAllAvailable(filters: { categoryId?: number; search?: string } = {}): Promise<Batch[]> {
    let sql = `SELECT b.*, p.name as product_name, p.parent_unit, p.child_unit, p.conversion_factor,
               c.name as category_name
               FROM batches b
               JOIN products p ON b.product_id = p.id
               LEFT JOIN categories c ON p.category_id = c.id
               WHERE b.quantity_base > 0
                 AND b.status = 'active'
                 AND b.expiry_date >= ${TODAY_SQL}`;
    const params: unknown[] = [];

    if (filters.categoryId) {
      sql += ' AND p.category_id = ?';
      params.push(filters.categoryId);
    }

    if (filters.search) {
      const match = containsText(['p.name', 'p.generic_name', 'p.barcode', 'p.other_names', 'b.batch_number'], filters.search);
      sql += ` AND ${match.sql}`;
      params.push(...match.params);
    }

    sql += ' ORDER BY p.name ASC, b.expiry_date ASC';

    return await this.base.getAll<Batch>(sql, params);
  }

  async getAll(filters: BatchFilters = {}): Promise<Batch[]> {
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (filters.status) { conditions.push('b.status = ?');              params.push(filters.status); }
    if (filters.category_id) { conditions.push('p.category_id = ?');   params.push(filters.category_id); }
    if (filters.search) {
      const match = containsText(['p.name', 'p.other_names', 'b.batch_number'], filters.search);
      conditions.push(match.sql);
      params.push(...match.params);
    }

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

    const page = Math.max(1, filters.page ?? 1);
    const limit = Math.min(500, filters.limit ?? 100);
    const offset = (page - 1) * limit;

    return await this.base.getAll<Batch>(
      `SELECT b.*, p.name as product_name, p.parent_unit, p.child_unit, p.conversion_factor
       FROM batches b
       JOIN products p ON b.product_id = p.id
       ${where}
       ORDER BY b.expiry_date, p.name, b.id
       LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );
  }

  async create(data: CreateBatchInput) {
    return await this.base.runImmediate(
      `INSERT INTO batches (product_id, batch_number, expiry_date, quantity_base,
       cost_per_parent, cost_per_child, cost_per_child_override,
       selling_price_parent, selling_price_child,
       selling_price_parent_override, selling_price_child_override, status, version)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
      [
        data.product_id,
        data.batch_number ?? null,
        data.expiry_date,
        data.quantity_base,
        data.cost_per_parent,
        data.cost_per_child ?? 0,
        data.cost_per_child_override ?? data.cost_per_child ?? 0,
        data.selling_price_parent ?? 0,
        data.selling_price_child ?? 0,
        data.selling_price_parent_override ?? data.selling_price_parent ?? 0,
        data.selling_price_child_override ?? data.selling_price_child ?? 0,
        // B7: caller computes 'quarantine' when expiry_date is already
        // today or earlier — an already-expired batch must never start
        // active/sellable. Defaults to 'active' when not specified.
        data.status ?? 'active',
      ]
    );
  }

  async update(id: number, expectedVersion: number, data: Partial<UpdateBatchInput>): Promise<boolean> {
    const changes = await this.base.runAndGetChanges(
      `UPDATE batches SET
         batch_number = COALESCE(?, batch_number),
         expiry_date = COALESCE(?, expiry_date),
         quantity_base = COALESCE(?, quantity_base),
         cost_per_parent = COALESCE(?, cost_per_parent),
         cost_per_child = COALESCE(?, cost_per_child),
         selling_price_parent = COALESCE(?, selling_price_parent),
         selling_price_child = COALESCE(?, selling_price_child),
         selling_price_parent_override = COALESCE(?, selling_price_parent_override),
         cost_per_child_override = COALESCE(?, cost_per_child_override),
         selling_price_child_override = COALESCE(?, selling_price_child_override),
         status = COALESCE(?, status),
         price_manually_set_at = COALESCE(?, price_manually_set_at),
         version = version + 1,
         updated_at = datetime('now', 'localtime')
       WHERE id = ? AND version = ?`,
      [
        data.batch_number ?? null,
        data.expiry_date ?? null,
        data.quantity_base ?? null,
        data.cost_per_parent ?? null,
        data.cost_per_child ?? null,
        data.selling_price_parent ?? null,
        data.selling_price_child ?? null,
        data.selling_price_parent_override ?? null,
        data.cost_per_child_override ?? null,
        data.selling_price_child_override ?? null,
        data.status ?? null,
        data.price_manually_set_at ?? null,
        id,
        expectedVersion,
      ]
    );
    return changes > 0;
  }

  /**
   * Atomically update batch quantity with optimistic locking.
   * Returns false if the version has changed (concurrent modification detected).
   */
  async updateQuantityOptimistic(
    id: number,
    newQuantityBase: number,
    newStatus: BatchStatus,
    expectedVersion: number
  ): Promise<boolean> {
    const changes = await this.base.runAndGetChanges(
      `UPDATE batches
       SET quantity_base = ?, status = ?, version = version + 1, updated_at = datetime('now', 'localtime')
       WHERE id = ? AND version = ?`,
      [newQuantityBase, newStatus, id, expectedVersion]
    );
    return changes > 0;
  }

  async getExpiring(days: number): Promise<Batch[]> {
    return await this.base.getAll<Batch>(
      `SELECT b.*, p.name as product_name, p.parent_unit, p.child_unit, p.conversion_factor
       FROM batches b
       JOIN products p ON b.product_id = p.id
       WHERE b.status IN ('active', 'quarantine')
         AND b.quantity_base > 0
         AND b.expiry_date >= ${TODAY_SQL}
         AND b.expiry_date <= date('now', 'localtime', ?)
       ORDER BY b.expiry_date, p.name, b.id`,
      [`+${days} days`]
    );
  }

  /** The invoices that brought goods into batches, the latest first. Units are small units. */
  async getDeliveries(batchIds: number[]): Promise<BatchDelivery[]> {
    return await this.base.getAll<BatchDelivery>(
      `SELECT pi.batch_id, ${RECEIVED_BASE} AS units, pu.id AS purchase_id, pu.purchase_number, pu.invoice_reference, pu.purchase_date,
              s.id AS supplier_id, s.name AS supplier_name
       FROM purchase_items pi
       JOIN purchases pu ON pu.id = pi.purchase_id
       LEFT JOIN suppliers s ON s.id = pu.supplier_id
       WHERE pi.batch_id IN (SELECT value FROM json_each(?))
       ORDER BY pu.purchase_date DESC, pi.id DESC`, [JSON.stringify(batchIds)]
    );
  }

  async getExpired(): Promise<Batch[]> {
    return await this.base.getAll<Batch>(
      `SELECT b.*, p.name as product_name, p.parent_unit, p.child_unit, p.conversion_factor
       FROM batches b
       JOIN products p ON b.product_id = p.id
       WHERE b.expiry_date < ${TODAY_SQL} AND b.status IN ('active', 'quarantine') AND b.quantity_base > 0
       ORDER BY b.expiry_date, p.name, b.id`
    );
  }

  async insertAdjustment(data: {
    product_id: number;
    batch_id: number;
    quantity_base: number;
    reason: string | null;
    type: AdjustmentType;
    user_id: number;
    reverses_adjustment_id?: number | null;
    cycle_count_id?: number | null;
    corrects_batch_id?: number | null;
  }) {
    return await this.base.run(
      `INSERT INTO inventory_adjustments
       (product_id, batch_id, quantity_base, reason, type, user_id, reverses_adjustment_id, cycle_count_id, corrects_batch_id, cost)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, CASE WHEN ? IN ('damage', 'expiry') THEN ${lostCostSql('?', '?')} END)`,
      [data.product_id, data.batch_id, data.quantity_base, data.reason, data.type, data.user_id,
        data.reverses_adjustment_id ?? null, data.cycle_count_id ?? null, data.corrects_batch_id ?? null,
        data.type, data.quantity_base, data.batch_id]
    );
  }

  /** Units that come in without an invoice. Every batch that no invoice line brings in needs one. */
  async insertEntry({ product_id, batch_id, quantity_base, kind, user_id }: Omit<StockEntry, 'id' | 'created_at'>) {
    return await this.base.run(
      'INSERT INTO stock_entries (product_id, batch_id, quantity_base, kind, user_id) VALUES (?, ?, ?, ?, ?)',
      [product_id, batch_id, quantity_base, kind, user_id]
    );
  }

  async getLastAdjustmentId(): Promise<number> {
    return (await this.base.getOne<{ id: number | null }>('SELECT MAX(id) AS id FROM inventory_adjustments'))?.id ?? 0;
  }

  async getAdjustmentIdsAfter(lastId: number, batchIds: number[]): Promise<number[]> {
    return (await this.base.getAll<{ id: number }>(
      `SELECT id FROM inventory_adjustments
       WHERE id > ? AND batch_id IN (SELECT value FROM json_each(?)) ORDER BY id`, [lastId, JSON.stringify(batchIds)]
    )).map((a) => a.id);
  }

  /** What a stock count has booked and nobody has taken back. */
  async getAdjustmentsOfCount(countId: number): Promise<InventoryAdjustment[]> {
    return await this.base.getAll<InventoryAdjustment>(
      `SELECT * FROM inventory_adjustments a
       WHERE cycle_count_id = ? AND reverses_adjustment_id IS NULL
         AND NOT EXISTS (SELECT 1 FROM inventory_adjustments r WHERE r.reverses_adjustment_id = a.id)
       ORDER BY id`,
      [countId]
    );
  }

  /**
   * The last stock count that has set the stock of the batch's product after
   * the batch came in, or after this adjustment or this sale of it. The stock
   * is right since then, whatever the record turns out to have been.
   */
  async getCountSince(batchId: number, record: { adjustment: number } | { sale: number } | null): Promise<number | undefined> {
    const [column, id] = !record ? ['last_batch_id', batchId]
      : 'sale' in record ? ['last_transaction_id', record.sale] : ['last_adjustment_id', record.adjustment];
    return (await this.base.getOne<{ id: number }>(
      `WITH ${holderSql(BATCH_OWNER)}
       SELECT i.cycle_count_id AS id FROM cycle_count_items i JOIN cycle_counts c ON c.id = i.cycle_count_id
       WHERE i.product_id IN (SELECT product_id FROM holder) AND i.status = 'verified' AND i.${column} >= ? AND ${coversSql('i.product_id', 'c')}
       ORDER BY i.counted_at DESC, i.id DESC LIMIT 1`, [batchId, id]
    ))?.id;
  }

  /** Is there an entry for the product in a stock count that is still going on? */
  async isBeingCounted(productId: number): Promise<boolean> {
    return !!(await this.base.getOne(
      `SELECT 1 FROM cycle_count_items i JOIN cycle_counts c ON c.id = i.cycle_count_id
       WHERE i.product_id = ? AND i.status = 'counted' AND c.status = 'in_progress'`, [productId]
    ));
  }

  /** The count no longer stands for the stock of the batch's product, because what it booked was taken back. */
  async dropCounted(countId: number, batchId: number): Promise<void> {
    await this.base.run(
      `UPDATE cycle_count_items SET status = 'counted' WHERE status = 'verified' AND id IN (
         WITH ${holderSql(BATCH_OWNER)}
         SELECT i.id FROM cycle_count_items i JOIN cycle_counts c ON c.id = i.cycle_count_id
         WHERE i.cycle_count_id = ? AND ${coversSql('i.product_id', 'c')})`, [batchId, countId]
    );
  }

  /** True when some other adjustment already reverses this one (B6). */
  async getReversalOf(adjustmentId: number): Promise<InventoryAdjustment | undefined> {
    return await this.base.getOne<InventoryAdjustment>(
      `SELECT * FROM inventory_adjustments WHERE reverses_adjustment_id = ?`,
      [adjustmentId]
    );
  }

  // G7: had no LIMIT at all — the Adjustments tab loaded the entire
  // movement history, unbounded, on every visit. Paginated server-side,
  // matching the pattern already used for the product lists.
  async getAdjustments(filters: AdjustmentFilters = {}): Promise<PaginatedResult<InventoryAdjustment>> {
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (filters.product_id) { conditions.push('ia.product_id = ?'); params.push(filters.product_id); }
    if (filters.batch_id)   { conditions.push('ia.batch_id = ?');   params.push(filters.batch_id); }
    if (filters.type)       { conditions.push('ia.type = ?');        params.push(filters.type); }
    if (filters.start_date) { conditions.push("ia.created_at >= ?"); params.push(filters.start_date + ' 00:00:00'); }
    if (filters.end_date)   { conditions.push("ia.created_at <= ?"); params.push(filters.end_date + ' 23:59:59'); }
    if (filters.search?.trim()) {
      const match = containsText(['p.name', 'p.other_names', 'b.batch_number', 'ia.reason'], filters.search);
      conditions.push(match.sql);
      params.push(...match.params);
    }

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const page  = Math.max(1, filters.page ?? 1);
    const limit = Math.min(PAGINATION.MAX_LIMIT, Math.max(PAGINATION.MIN_LIMIT, filters.limit ?? PAGINATION.DEFAULT_LIMIT));
    const offset = (page - 1) * limit;

    const countRow = await this.base.getOne<{ total: number }>(
      `SELECT COUNT(*) as total
       FROM inventory_adjustments ia
       LEFT JOIN products p ON ia.product_id = p.id
       LEFT JOIN batches b ON ia.batch_id = b.id
       ${where}`,
      params
    );

    const data = await this.base.getAll<InventoryAdjustment>(
      `SELECT ia.*, p.name as product_name, b.batch_number, u.username
       FROM inventory_adjustments ia
       LEFT JOIN products p ON ia.product_id = p.id
       LEFT JOIN batches b ON ia.batch_id = b.id
       LEFT JOIN users u ON ia.user_id = u.id
       ${where}
       ORDER BY ia.created_at DESC, ia.id DESC
       LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );
    for (const row of data as Array<{ cost?: number }>) delete row.cost; // not everybody who sees this list may see costs

    const total = countRow?.total ?? 0;
    return { data, total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) };
  }

  async getAdjustmentById(id: number): Promise<InventoryAdjustment | undefined> {
    return await this.base.getOne<InventoryAdjustment>(
      `SELECT ia.*, p.name as product_name, b.batch_number, u.username
       FROM inventory_adjustments ia
       LEFT JOIN products p ON ia.product_id = p.id
       LEFT JOIN batches b ON ia.batch_id = b.id
       LEFT JOIN users u ON ia.user_id = u.id
       WHERE ia.id = ?`,
      [id]
    );
  }

  /**
   * One row per active product that has at least one in-stock, unexpired active
   * batch: the product's latest batch cost and its current effective (FIFO,
   * override-wins) selling price. Basis for the bulk margin price update.
   */
  async getLatestBatchPricingPerProduct(): Promise<LatestBatchPricing[]> {
    return await this.base.getAll<LatestBatchPricing>(
      `SELECT p.id AS product_id, p.name AS product_name, p.category_id,
              c.name AS category_name,
              COALESCE(NULLIF(p.conversion_factor, 0), 1) AS conversion_factor,
              lb.cost_per_parent AS latest_cost,
              ${packPriceSql('next')} AS current_sell, ${unitPriceSql('next')} AS current_sell_child
       FROM products p
       LEFT JOIN categories c ON p.category_id = c.id
       JOIN batches next ON next.id = (
              SELECT b2.id FROM batches b2
               WHERE b2.product_id = p.id AND b2.status = 'active'
                 AND b2.quantity_base > 0 AND b2.expiry_date >= ${TODAY_SQL}
               ORDER BY b2.expiry_date ASC, b2.id ASC LIMIT 1)
       JOIN batches lb ON lb.id = (
              SELECT b.id FROM batches b
               WHERE b.product_id = p.id AND b.status = 'active'
                 AND b.quantity_base > 0 AND b.expiry_date >= ${TODAY_SQL}
               ORDER BY b.id DESC LIMIT 1)
       WHERE p.is_active = 1
       ORDER BY p.name`
    );
  }

  /**
   * Set one price for all sellable batches of a product. The till prefers the
   * override prices, so they are cleared, or it would keep charging the old
   * ones. A price set by hand earlier ends here too: the batch follows new
   * deliveries again (see price_manually_set_at). Returns how many batches
   * changed.
   */
  async bulkUpdateSellingPrices(
    productId: number,
    sellingPriceParent: number,
    sellingPriceChildBase: number,
    sellingPriceChildOverride: number | null,
  ): Promise<number> {
    return await this.base.runAndGetChanges(
      `UPDATE batches SET
         selling_price_parent = ?,
         selling_price_child = ?,
         selling_price_parent_override = 0,
         selling_price_child_override = MAX(0, ?),
         price_manually_set_at = NULL,
         version = version + 1,
         updated_at = datetime('now', 'localtime')
       WHERE product_id = ? AND status = 'active' AND quantity_base > 0
         AND expiry_date >= ${TODAY_SQL}
         AND (price_manually_set_at IS NOT NULL OR ${packPriceSql('batches')} != ? OR ${unitPriceSql('batches')} != ?)`,
      [
        sellingPriceParent, sellingPriceChildBase, sellingPriceChildOverride ?? 0, productId,
        sellingPriceParent, sellingPriceChildOverride || sellingPriceChildBase,
      ]
    );
  }

  /**
   * Give the product's other batches on sale these selling prices, except those
   * with a price set by hand (price_manually_set_at). Returns the batches that
   * changed, with what they cost before.
   */
  async passOnPrices(
    productId: number,
    exceptId: number,
    prices: PriceColumns,
  ): Promise<Array<{ batch_id: number; selling_price_parent: number; selling_price_child: number }>> {
    const pack = packPriceSql('batches');
    const unit = unitPriceSql('batches');
    const changing = `product_id = ? AND id != ? AND status = 'active' AND price_manually_set_at IS NULL
         AND (${pack} != ? OR ${unit} != ?)`;
    const params = [productId, exceptId, prices.selling_price_parent_override, prices.selling_price_child_override];
    const before = await this.base.getAll<{ batch_id: number; selling_price_parent: number; selling_price_child: number }>(
      `SELECT id AS batch_id, ${pack} AS selling_price_parent, ${unit} AS selling_price_child
       FROM batches WHERE ${changing} ORDER BY id`,
      params
    );
    if (before.length > 0) {
      await this.base.run(
        `UPDATE batches SET
           selling_price_parent = ?,
           selling_price_child = ?,
           selling_price_parent_override = ?,
           selling_price_child_override = ?,
           version = version + 1,
           updated_at = datetime('now', 'localtime')
         WHERE ${changing}`,
        [
          prices.selling_price_parent, prices.selling_price_child,
          prices.selling_price_parent_override, prices.selling_price_child_override,
          ...params,
        ]
      );
    }
    return before;
  }

  /**
   * Recalculate all child prices for a product's batches when conversion_factor changes.
   * Clears overrides (they were set for the old CF and are now meaningless).
   * Prices come from the box price the till uses and are rounded down to whole
   * SDG; costs are rounded down to 3 decimals (the same as Money.divideToChild / costPerChild).
   * Every batch is covered: a return can put a sold-out one back on sale.
   */
  async recalculateChildPricesForProduct(productId: number, newCf: number): Promise<number> {
    return await this.base.runAndGetChanges(
      `UPDATE batches SET
         cost_per_child = CAST(ROUND(cost_per_parent * 1000) / ? AS INTEGER) / 1000.0,
         selling_price_child = CAST(COALESCE(NULLIF(selling_price_parent_override, 0), selling_price_parent) / ? AS INTEGER),
         cost_per_child_override = 0,
         selling_price_child_override = 0,
         version = version + 1,
         updated_at = datetime('now', 'localtime')
       WHERE product_id = ?`,
      [newCf, newCf, productId]
    );
  }

  /**
   * Pack cost and pack price of every batch of a product follow a new pack
   * size, when the stock keeps its count of smallest units: each unit keeps
   * what it cost and what it sells for (a box of 3 strips at 6,000 becomes a
   * box of 10 at 20,000). Costs keep 3 decimals; prices stay whole SDG.
   * The override price goes along, because the till prefers it.
   */
  async rescalePackValuesForProduct(productId: number, oldCf: number, newCf: number): Promise<void> {
    if (oldCf === newCf || !(oldCf > 0) || !(newCf > 0)) return;
    await this.base.runImmediate(
      `UPDATE batches SET
         cost_per_parent = ROUND(cost_per_parent * ? / ?, 3),
         selling_price_parent = CAST(ROUND(selling_price_parent * 1.0 * ? / ?) AS INTEGER),
         selling_price_parent_override = CAST(ROUND(selling_price_parent_override * 1.0 * ? / ?) AS INTEGER),
         version = version + 1,
         updated_at = datetime('now', 'localtime')
       WHERE product_id = ?`,
      [newCf, oldCf, newCf, oldCf, newCf, oldCf, productId]
    );
  }

  /**
   * Keep the number of boxes when the pack size changes: quantities in the old
   * small unit are restated in the new one (5 boxes, counted as 5 units, become
   * 50 strips), ROUNDED (not floored) to avoid losing the remainder. Only called
   * when rescaleStock === 'keep_packs'.
   *
   * Everything else that is known of these batches is restated as well, so that
   * it still reads "5 boxes": invoice lines, other entries, adjustments and
   * finished stock counts. What an open count has so far has to be counted
   * again: it can no longer be compared with the sales since. Past sales keep
   * the units they were recorded in; an adjustment covers the difference, or
   * the stock check would report it as missing stock.
   */
  async rescaleQuantitiesForProduct(productId: number, oldCf: number, newCf: number, userId: number): Promise<void> {
    if (oldCf === newCf) return;
    const before = await this.getUnexplained(productId);
    const restated = (column: string) => `CAST(ROUND(${column} * 1.0 * ? / ?) AS INTEGER)`;
    const ofBatches = 'product_id = ? AND batch_id IN (SELECT id FROM batches)';
    await this.base.runImmediate(
      `UPDATE purchase_items SET conversion_factor_snapshot = MAX(1, ${restated('conversion_factor_snapshot')}) WHERE ${ofBatches}`,
      [newCf, oldCf, productId]
    );
    for (const table of ['stock_entries', 'inventory_adjustments']) {
      await this.base.run(`UPDATE ${table} SET quantity_base = ${restated('quantity_base')} WHERE ${ofBatches}`, [newCf, oldCf, productId]);
    }
    await this.base.run(
      `UPDATE cycle_count_items SET counted_quantity = NULL, status = 'pending'
       WHERE product_id = ? AND status = 'counted' AND cycle_count_id IN (SELECT id FROM cycle_counts WHERE status = 'in_progress')`,
      [productId]
    );
    await this.base.run(
      `UPDATE cycle_count_items
       SET expected_quantity = ${restated('expected_quantity')},
           counted_quantity = ${restated('counted_quantity')},
           first_quantity = ${restated('first_quantity')},
           system_quantity = ${restated('system_quantity')},
           variance = ${restated('counted_quantity')} - ${restated('COALESCE(system_quantity, expected_quantity)')},
           unit_cost = ROUND(unit_cost * ? / ?, 3)
       WHERE product_id = ?`,
      [newCf, oldCf, newCf, oldCf, newCf, oldCf, newCf, oldCf, newCf, oldCf, newCf, oldCf, oldCf, newCf, productId]
    );
    await this.base.runImmediate(
      `UPDATE batches SET
         quantity_base = CAST(ROUND(quantity_base * 1.0 * ? / ?) AS INTEGER),
         status = CASE WHEN status = 'active' AND CAST(ROUND(quantity_base * 1.0 * ? / ?) AS INTEGER) = 0 THEN 'sold_out' ELSE status END,
         version = version + 1,
         updated_at = datetime('now', 'localtime')
       WHERE product_id = ?`,
      [newCf, oldCf, newCf, oldCf, productId]
    );
    const now = new Map(await this.getUnexplained(productId));
    for (const [batch_id, units] of before) {
      // A difference that was there before stays, in the new units.
      const quantity_base = Math.round((units * newCf) / oldCf) - now.get(batch_id)!;
      if (quantity_base === 0) continue;
      await this.insertAdjustment({
        product_id: productId, batch_id, quantity_base,
        reason: REASONS.packSize(oldCf, newCf), type: 'correction', user_id: userId,
      });
    }
  }

  /** Per batch: units on hand that nothing explains. */
  async getUnexplained(productId: number): Promise<Array<[number, number]>> {
    const rows = await this.base.getAll<{ id: number; units: number }>(
      `SELECT b.id, ${UNEXPLAINED_SQL} AS units FROM batches b WHERE b.product_id = ? ORDER BY b.id`, [productId]
    );
    return rows.map(({ id, units }) => [id, units]);
  }

  async getBatchDeleteInfo(id: number): Promise<{ quantity_base: number; txn_count: number; adj_count: number } | undefined> {
    const batch = await this.base.getOne<{ quantity_base: number }>(
      'SELECT quantity_base FROM batches WHERE id = ?', [id]
    );
    if (!batch) return undefined;
    const txnRow = await this.base.getOne<{ cnt: number }>(
      'SELECT COUNT(*) as cnt FROM transaction_items WHERE batch_id = ?', [id]
    );
    const adjRow = await this.base.getOne<{ cnt: number }>(
      'SELECT COUNT(*) as cnt FROM inventory_adjustments WHERE batch_id = ?', [id]
    );
    return {
      quantity_base: batch.quantity_base,
      txn_count: txnRow?.cnt ?? 0,
      adj_count: adjRow?.cnt ?? 0,
    };
  }

  /** Whether a stock count or an invoice refers to a batch. */
  async isCountedOrInvoiced(id: number): Promise<boolean> {
    const row = await this.base.getOne<{ used: number }>(
      `SELECT EXISTS (SELECT 1 FROM cycle_count_items WHERE batch_id = ?)
           OR EXISTS (SELECT 1 FROM purchase_items WHERE batch_id = ?) AS used`, [id, id]
    );
    return !!row?.used;
  }

  /** Set columns to earlier values, also to none, which `update` can't. The quantity needs an adjustment instead. */
  async putBack(id: number, columns: Partial<Omit<Batch, 'id' | 'version' | 'quantity_base'>>): Promise<void> {
    const names = Object.keys(columns);
    await this.base.run(
      `UPDATE batches SET ${names.map((column) => `${column} = ?`).join(', ')}, version = version + 1, updated_at = datetime('now', 'localtime')
       WHERE id = ?`, [...Object.values(columns), id]
    );
  }

  async deleteBatch(id: number): Promise<void> {
    await this.base.runImmediate('DELETE FROM batches WHERE id = ?', [id]);
  }

  /**
   * Reconstruct a deleted batch from transaction_items data during a return.
   * The batch is created with status='quarantine' so a pharmacist must review it.
   * Returns the new batch id.
   */
  async restoreDeletedBatch(data: {
    product_id: number;
    batch_number: string;
    expiry_date: string;
    quantity_base: number;
    cost_per_parent: number;
    cost_per_child: number;
    selling_price_parent: number;
    selling_price_child: number;
  }): Promise<number> {
    return await this.base.runReturningId(
      `INSERT INTO batches (
         product_id, batch_number, expiry_date, quantity_base,
         cost_per_parent, cost_per_child, cost_per_child_override,
         selling_price_parent, selling_price_child,
         selling_price_parent_override, selling_price_child_override,
         status, version
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'quarantine', 1)`,
      [
        data.product_id,
        data.batch_number,
        data.expiry_date,
        data.quantity_base,
        data.cost_per_parent,
        data.cost_per_child,
        data.cost_per_child,
        data.selling_price_parent,
        data.selling_price_child,
        data.selling_price_parent,
        data.selling_price_child,
      ]
    );
  }
}
