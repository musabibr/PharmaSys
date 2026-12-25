import type { BaseRepository } from './base.repository';
import { addDaysISO, todayLocalISO } from '../../common/dates';
import { containsText, sinceDay, untilDay } from './search';
import type { IReportRepository } from '../../types/repositories';
import type {
  MoneyMoved, Profit, ProfitDay, ProfitProduct, ReorderRecommendation,
  DeadCapitalItem, InventoryValuationResult, InventoryValuationFilters,
  PurchaseReport, PurchaseReportFilters,
} from '../../types/models';
import { TODAY_SQL } from '../../common/expiry';

/**
 * Consistent cost-per-child SQL fragment.
 * Priority: override (if > 0) → pre-calculated child → parent / cf fallback.
 */
export const COST_PER_CHILD_SQL = `COALESCE(
  NULLIF(b.cost_per_child_override, 0),
  b.cost_per_child,
  CASE WHEN p.conversion_factor > 0
       THEN CAST(b.cost_per_parent / p.conversion_factor AS INTEGER)
       ELSE b.cost_per_parent END)`;

/**
 * Consistent selling-price-per-child SQL fragment.
 * Priority: override (if > 0) → pre-calculated child → parent / cf fallback.
 */
const SELL_PER_CHILD_SQL = `COALESCE(
  NULLIF(b.selling_price_child_override, 0),
  b.selling_price_child,
  CASE WHEN p.conversion_factor > 0
       THEN CAST(b.selling_price_parent / p.conversion_factor AS INTEGER)
       ELSE b.selling_price_parent END)`;

/**
 * A batch counts as "sellable" the same way everywhere it's asked (E1): the
 * Dashboard's stock/expiry alert counts already used this exact filter,
 * while Inventory Valuation and the Reorder/Dead-Capital reports counted
 * ANY batch with quantity_base > 0 — including expired and quarantined
 * stock, booked as a sellable asset at full retail. Shared here so the
 * definition can't drift apart between reports again.
 */
const SELLABLE_BATCH_SQL = `b.status = 'active' AND b.expiry_date >= ${TODAY_SQL}`;

/**
 * Units an invoice line brought in: its quantity times the pack size at that
 * time (not today's). Rounded like the batch it created, because a quantity in
 * boxes and strips is stored as a fraction of a box.
 */
const RECEIVED_BASE = 'ROUND(pi.quantity_received * COALESCE(NULLIF(pi.conversion_factor_snapshot, 0), 1))';

/**
 * What a line adds to net sales and to the cost of goods; a return takes both
 * back. Everything about profit is built from these two, so it is the same everywhere.
 */
export const SIGN_SQL = `(CASE t.transaction_type WHEN 'return' THEN -1 ELSE 1 END)`;
export const LINE_NET_SQL = `(${SIGN_SQL} * (ti.line_total - COALESCE(ti.checkout_discount_allocation, 0)))`;
/**
 * The cost booked with the line: line_total − gross_profit for a sale, line_total
 * + gross_profit for a return (stored as cost − refund). Until December 2026 the
 * decimals of a small unit's cost were cut off before multiplying (30 strips at
 * 333.333 booked as 9,990), so there the unit cost itself is used.
 */
const BOOKED_COST_SQL = `(ti.line_total - ${SIGN_SQL} * ti.gross_profit)`;
export const LINE_COST_SQL = `(${SIGN_SQL} * CASE
  WHEN ti.unit_type = 'child' AND ABS(ti.cost_price * ti.quantity_base - ${BOOKED_COST_SQL}) >= 2
  THEN ROUND(ti.cost_price * ti.quantity_base)
  ELSE ${BOOKED_COST_SQL} END)`;

/** Sales and returns that count. */
export const COUNTED_SALE_SQL = `t.is_voided = 0 AND t.transaction_type IN ('sale', 'return')`;

/** The part of a sale or a return that went through the bank. */
export const BANK_PART_SQL = `(CASE t.payment_method WHEN 'bank_transfer' THEN t.total_amount WHEN 'mixed' THEN t.total_amount - t.cash_tendered ELSE 0 END)`;

/**
 * What was lost on goods that were sold for less than they cost; what came back is taken off again.
 * The price of a small unit is rounded down, so up to a pound for each of them is no loss.
 */
const LOST_ON_SALE_SQL = `(CASE
  WHEN t.transaction_type = 'return' THEN MIN(0, ${LINE_COST_SQL} - ${LINE_NET_SQL})
  WHEN ${LINE_COST_SQL} - ${LINE_NET_SQL} > (CASE ti.unit_type WHEN 'child' THEN ti.quantity_base ELSE 1 END) THEN ${LINE_COST_SQL} - ${LINE_NET_SQL}
  ELSE 0 END)`;

/** What so many small units of a batch cost now. Takes the quantity first, then the batch. */
export const lostCostSql = (batch: string, quantity: string): string => `(
  SELECT ROUND(${quantity} * ${COST_PER_CHILD_SQL}) FROM batches b JOIN products p ON p.id = b.product_id WHERE b.id = ${batch})`;

/** Goods that were thrown away because they were broken or expired, unless that was taken back. */
export const LOST_GOODS_SQL = `ia.type IN ('damage', 'expiry')
  AND NOT EXISTS (SELECT 1 FROM inventory_adjustments back WHERE back.reverses_adjustment_id = ia.id)`;

/** Expenses that count: not deleted ones, nor payments to suppliers, which are already in the cost of goods. */
export const COUNTED_EXPENSE_SQL = `e.is_revoked = 0
  AND e.id NOT IN (SELECT expense_id FROM purchase_payments WHERE expense_id IS NOT NULL)`;

/** Made between two days, both included. Takes the two days as parameters. */
export const madeBetween = (column: string): string => `${sinceDay(column)} AND ${untilDay(column)}`;

/**
 * Everything that ever moved the stock of each product, in small units, and
 * whether the shelf agrees: `WITH ${LEDGER_SQL} SELECT … FROM ledger`.
 * adjusted_removed_base is what adjustments took away.
 *
 * Nearly all lines are sales, so instead of looking up the transaction of each
 * one, all lines are added up straight from an index and the few that are
 * returned or voided are taken off again.
 */
const LEDGER_SQL = `
  received AS (
    SELECT pi.product_id, SUM(${RECEIVED_BASE}) AS base FROM purchase_items pi GROUP BY pi.product_id
  ),
  lines AS (
    SELECT product_id, SUM(quantity_base) AS base FROM transaction_items GROUP BY product_id
  ),
  not_sold AS (
    SELECT ti.product_id, SUM(ti.quantity_base) AS base,
           SUM(CASE WHEN t.transaction_type = 'return' AND t.is_voided = 0 THEN ti.quantity_base ELSE 0 END) AS returned
    FROM transactions t CROSS JOIN transaction_items ti ON ti.transaction_id = t.id
    WHERE t.transaction_type <> 'sale' OR t.is_voided IS NOT 0
    GROUP BY ti.product_id
  ),
  adjusted AS (
    SELECT product_id, SUM(quantity_base) AS base FROM inventory_adjustments GROUP BY product_id
  ),
  on_hand AS (
    SELECT product_id, SUM(quantity_base) AS base FROM batches GROUP BY product_id
  ),
  moved AS (
    SELECT p.id AS product_id, p.name, p.is_active, p.parent_unit, p.child_unit,
           COALESCE(NULLIF(p.conversion_factor, 0), 1) AS conversion_factor,
           COALESCE(received.base, 0) AS purchased_base,
           COALESCE(lines.base, 0) - COALESCE(not_sold.base, 0) AS sold_base,
           COALESCE(not_sold.returned, 0) AS returned_base,
           COALESCE(adjusted.base, 0) AS adjusted_removed_base,
           COALESCE(on_hand.base, 0) AS on_hand_base
    FROM products p
    LEFT JOIN received ON received.product_id = p.id
    LEFT JOIN lines    ON lines.product_id = p.id
    LEFT JOIN not_sold ON not_sold.product_id = p.id
    LEFT JOIN adjusted ON adjusted.product_id = p.id
    LEFT JOIN on_hand  ON on_hand.product_id = p.id
  ),
  ledger AS (
    SELECT *,
      purchased_base + returned_base - sold_base - adjusted_removed_base AS expected_base,
      on_hand_base - (purchased_base + returned_base - sold_base - adjusted_removed_base) AS variance_base
    FROM moved
  )`;

interface LedgerRow {
  product_id: number; name: string; parent_unit: string; child_unit: string;
  conversion_factor: number; purchased_base: number; sold_base: number;
  returned_base: number; adjusted_removed_base: number; on_hand_base: number;
  expected_base: number; variance_base: number;
}

export class ReportRepository implements IReportRepository {
  constructor(private readonly base: BaseRepository) {}

  /**
   * The Stock Ledger, one page of it. `varianceCount` is about the whole
   * catalogue, whatever is searched for.
   */
  async getProductStockLedger(opts: {
    page: number; limit: number; search?: string; onlyVariance?: boolean;
  }): Promise<{ data: LedgerRow[]; total: number; varianceCount: number }> {
    const page = Math.max(1, opts.page);
    const limit = Math.min(200, Math.max(1, opts.limit));

    const match = opts.search?.trim() ? containsText(['name'], opts.search) : { sql: '1', params: [] };
    const rows = await this.base.getAll<LedgerRow & { matches: number }>(
      `WITH ${LEDGER_SQL}
       SELECT product_id, name, parent_unit, child_unit, conversion_factor,
              purchased_base, sold_base, returned_base, adjusted_removed_base, on_hand_base,
              expected_base, variance_base, ${match.sql} AS matches
       FROM ledger WHERE is_active = 1
       ORDER BY name, product_id`,
      match.params
    );
    const differing = rows.filter((row) => row.variance_base !== 0);
    const listed = (opts.onlyVariance ? differing : rows).filter((row) => row.matches);

    return {
      data: listed.slice((page - 1) * limit, page * limit).map(({ matches, ...row }) => row),
      total: listed.length,
      varianceCount: differing.length,
    };
  }

  /**
   * Full movement history for one product (drill-down from the Stock Ledger):
   * every purchase, every sale/return, and every inventory adjustment (with its
   * reason, e.g. "Manual batch quantity edit") that explains stock changes.
   */
  async getProductMovements(productId: number): Promise<{
    purchases: Array<{
      purchase_number: string; invoice_reference: string | null; purchase_date: string;
      supplier_name: string | null; quantity_received: number; cost_per_parent: number;
      line_total: number; expiry_date: string | null; batch_number: string | null;
    }>;
    sales: Array<{
      transaction_number: string; transaction_type: string; created_at: string;
      is_voided: number; quantity_base: number; unit_type: string;
      unit_price: number; line_total: number;
    }>;
    adjustments: Array<{
      created_at: string; type: string; reason: string | null;
      quantity_base: number; batch_id: number | null; username: string | null;
    }>;
  }> {
    const purchases = await this.base.getAll<{
      purchase_number: string; invoice_reference: string | null; purchase_date: string;
      supplier_name: string | null; quantity_received: number; cost_per_parent: number;
      line_total: number; expiry_date: string | null; batch_number: string | null;
    }>(
      `SELECT pu.purchase_number, pu.invoice_reference, pu.purchase_date,
              s.name AS supplier_name, pi.quantity_received, pi.cost_per_parent,
              pi.line_total, pi.expiry_date, pi.batch_number
       FROM purchase_items pi
       JOIN purchases pu ON pi.purchase_id = pu.id
       LEFT JOIN suppliers s ON pu.supplier_id = s.id
       WHERE pi.product_id = ?
       ORDER BY pu.purchase_date DESC, pu.id DESC`,
      [productId]
    );
    const sales = await this.base.getAll<{
      transaction_number: string; transaction_type: string; created_at: string;
      is_voided: number; quantity_base: number; unit_type: string;
      unit_price: number; line_total: number;
    }>(
      `SELECT t.transaction_number, t.transaction_type, t.created_at, t.is_voided,
              ti.quantity_base, ti.unit_type, ti.unit_price, ti.line_total
       FROM transaction_items ti
       JOIN transactions t ON ti.transaction_id = t.id
       WHERE ti.product_id = ? AND t.transaction_type IN ('sale','return')
       ORDER BY t.created_at DESC, t.id DESC`,
      [productId]
    );
    const adjustments = await this.base.getAll<{
      created_at: string; type: string; reason: string | null;
      quantity_base: number; batch_id: number | null; username: string | null;
    }>(
      `SELECT ia.created_at, ia.type, ia.reason, ia.quantity_base, ia.batch_id, u.username
       FROM inventory_adjustments ia
       LEFT JOIN users u ON ia.user_id = u.id
       WHERE ia.product_id = ?
       ORDER BY ia.created_at DESC, ia.id DESC`,
      [productId]
    );
    return { purchases, sales, adjustments };
  }

  /**
   * What every day brought in and cost, only days on which something happened.
   * All sums of the profit page are added up from these, so they always agree.
   */
  async getProfitDays(from: string, to: string): Promise<ProfitDay[]> {
    return await this.base.getAll<ProfitDay>(
      `SELECT date, SUM(sales) AS sales, SUM(cost) AS cost, SUM(losses) AS losses, SUM(expenses) AS expenses,
              SUM(sales) - SUM(cost) - SUM(losses) - SUM(expenses) AS left
       FROM (
         SELECT DATE(t.created_at) AS date, SUM(${SIGN_SQL} * t.total_amount) AS sales, 0 AS cost, 0 AS losses, 0 AS expenses
         FROM transactions t WHERE ${COUNTED_SALE_SQL} AND ${madeBetween('t.created_at')} GROUP BY 1
         UNION ALL
         SELECT DATE(t.created_at), 0, SUM(${LINE_COST_SQL}), 0, 0
         FROM transaction_items ti JOIN transactions t ON t.id = ti.transaction_id
         WHERE ${COUNTED_SALE_SQL} AND ${madeBetween('t.created_at')} GROUP BY 1
         UNION ALL
         SELECT DATE(ia.created_at), 0, 0, SUM(COALESCE(ia.cost, 0)), 0
         FROM inventory_adjustments ia
         WHERE ${LOST_GOODS_SQL} AND ${madeBetween('ia.created_at')} GROUP BY 1
         UNION ALL
         SELECT e.expense_date, 0, 0, 0, SUM(e.amount)
         FROM expenses e WHERE ${COUNTED_EXPENSE_SQL} AND e.expense_date BETWEEN ? AND ? GROUP BY 1
       ) GROUP BY date ORDER BY date`,
      [from, to, from, to, from, to, from, to]
    );
  }

  /** Every product that was sold, or came back, what it brought in most first. */
  async getProfitProducts(from: string, to: string): Promise<ProfitProduct[]> {
    return await this.base.getAll<ProfitProduct>(
      `SELECT p.id AS product_id, p.name, p.parent_unit, p.child_unit, p.conversion_factor,
              SUM(${SIGN_SQL} * ti.quantity_base) AS sold_base, SUM(${LINE_NET_SQL}) AS sales, SUM(${LINE_COST_SQL}) AS cost,
              MAX(0, SUM(${LOST_ON_SALE_SQL})) AS lost
       FROM transaction_items ti
       JOIN transactions t ON t.id = ti.transaction_id
       JOIN products p ON p.id = ti.product_id
       WHERE ${COUNTED_SALE_SQL} AND ${madeBetween('t.created_at')}
       GROUP BY p.id ORDER BY sales - cost DESC, p.name, p.id`,
      [from, to]
    );
  }

  async getExpenseKinds(from: string, to: string): Promise<NonNullable<Profit['expense_kinds']>> {
    return await this.base.getAll(
      `SELECT ec.name AS category, COUNT(*) AS count, SUM(e.amount) AS amount
       FROM expenses e JOIN expense_categories ec ON ec.id = e.category_id
       WHERE ${COUNTED_EXPENSE_SQL} AND e.expense_date BETWEEN ? AND ?
       GROUP BY ec.id ORDER BY amount DESC, ec.id`,
      [from, to]
    );
  }

  /**
   * The money itself, which is not the profit: goods are paid when the supplier gets his money, not
   * when they are sold. What somebody paid out of their own pocket is not money of the shop.
   */
  async getMoneyMoved(from: string, to: string): Promise<NonNullable<Profit['money']>> {
    const byBank = (method: string, amount: string) => `CASE ${method} WHEN 'bank_transfer' THEN ${amount} ELSE 0 END`;
    const paid = 'COALESCE(pp.paid_amount, pp.amount)';
    const rows = await this.base.getAll<MoneyMoved & { what: keyof NonNullable<Profit['money']>; total: number }>(
      `SELECT CASE t.transaction_type WHEN 'sale' THEN 'sales' ELSE 'returns' END AS what,
              SUM(${SIGN_SQL} * t.total_amount) AS total, SUM(${SIGN_SQL} * ${BANK_PART_SQL}) AS bank
       FROM transactions t WHERE ${COUNTED_SALE_SQL} AND ${madeBetween('t.created_at')} GROUP BY 1
       UNION ALL
       SELECT 'expenses', -SUM(e.amount), -SUM(${byBank('e.payment_method', 'e.amount')})
       FROM expenses e WHERE ${COUNTED_EXPENSE_SQL} AND e.expense_date BETWEEN ? AND ?
       UNION ALL
       SELECT 'suppliers', -SUM(${paid}), -SUM(${byBank('pp.payment_method', paid)})
       FROM purchase_payments pp LEFT JOIN supplier_payments sp ON sp.id = pp.supplier_payment_id
       WHERE pp.is_paid = 1 AND sp.taken_from IS NOT 'own' AND ${madeBetween('pp.paid_date')}
       UNION ALL
       SELECT 'exchanges', SUM(ce.bank_amount - ce.cash_amount), SUM(ce.bank_amount)
       FROM cash_exchanges ce WHERE ${madeBetween('ce.created_at')}`,
      [from, to, from, to, from, to, from, to]
    );
    const moved = (what: string): MoneyMoved => {
      const { total, bank } = rows.find((row) => row.what === what) ?? {};
      return { cash: (total ?? 0) - (bank ?? 0), bank: bank ?? 0 };
    };
    return { sales: moved('sales'), returns: moved('returns'), expenses: moved('expenses'), suppliers: moved('suppliers'), exchanges: moved('exchanges') };
  }

  /** How the customers have paid. */
  async getPaymentMethods(from: string, to: string): Promise<NonNullable<Profit['payments']>> {
    return await this.base.getAll(
      `SELECT t.payment_method, COUNT(*) AS count, SUM(t.total_amount) AS amount
       FROM transactions t WHERE t.is_voided = 0 AND t.transaction_type = 'sale' AND ${madeBetween('t.created_at')}
       GROUP BY t.payment_method ORDER BY amount DESC, t.payment_method`,
      [from, to]
    );
  }

  async getReorderRecommendations(): Promise<ReorderRecommendation[]> {
    // E2: expired/quarantined stock used to count as "on hand" here, so a
    // product whose entire stock expired last month looked fully stocked
    // and was never recommended for reorder — it silently went out of
    // stock on the shelf with no warning. Also, velocity was always
    // SUM(sold in last 30 days) / 30 regardless of how long the product has
    // actually been stocked, so a product introduced 3 days ago got a
    // velocity ~10x too low (its true daily rate divided by a 30-day window
    // it wasn't even stocked for). Divide by the actual number of days
    // stocked instead, capped at 30 and floored at 1.
    const daysStockedSql = `MAX(1, MIN(30, CAST(JULIANDAY('now','localtime') - JULIANDAY(p.created_at) AS INTEGER)))`;
    return await this.base.getAll<ReorderRecommendation>(`
      WITH velocity AS (
        SELECT ti.product_id, SUM(ti.quantity_base) as sold_base_30d
        FROM transaction_items ti
        JOIN transactions t ON ti.transaction_id = t.id
        WHERE t.is_voided = 0 AND t.transaction_type = 'sale'
          AND t.created_at >= datetime('now', 'localtime', '-30 days')
        GROUP BY ti.product_id
      )
      SELECT p.id, p.name, p.parent_unit, p.child_unit, p.conversion_factor,
             p.min_stock_level,
             COALESCE(SUM(b.quantity_base), 0) as current_stock_base,
             (COALESCE(v.sold_base_30d, 0) * 1.0 / ${daysStockedSql}) as daily_velocity_base,
             MAX(0, COALESCE(
               CASE WHEN (COALESCE(v.sold_base_30d, 0) * 1.0 / ${daysStockedSql}) > 0
                    THEN CAST(((COALESCE(v.sold_base_30d, 0) * 1.0 / ${daysStockedSql}) * 14 - COALESCE(SUM(b.quantity_base), 0))
                         / COALESCE(NULLIF(p.conversion_factor, 0), 1) AS INTEGER)
                    ELSE p.min_stock_level - CAST(COALESCE(SUM(b.quantity_base), 0)
                         / COALESCE(NULLIF(p.conversion_factor, 0), 1) AS INTEGER)
               END, 0)) as recommended_order
      FROM products p
      LEFT JOIN batches b ON p.id = b.product_id AND b.quantity_base > 0 AND ${SELLABLE_BATCH_SQL}
      LEFT JOIN velocity v ON v.product_id = p.id
      WHERE p.is_active = 1
      GROUP BY p.id
      HAVING COALESCE(SUM(b.quantity_base), 0) <= (p.min_stock_level * COALESCE(NULLIF(p.conversion_factor, 0), 1))
         OR ((COALESCE(v.sold_base_30d, 0) * 1.0 / ${daysStockedSql}) > 0
             AND COALESCE(SUM(b.quantity_base), 0) / (COALESCE(v.sold_base_30d, 0) * 1.0 / ${daysStockedSql}) <= 14)
      ORDER BY CASE WHEN (COALESCE(v.sold_base_30d, 0) * 1.0 / ${daysStockedSql}) > 0
                    THEN COALESCE(SUM(b.quantity_base), 0) / (COALESCE(v.sold_base_30d, 0) * 1.0 / ${daysStockedSql})
                    ELSE 9999 END ASC, p.name, p.id
    `);
  }

  async getDeadCapital(daysThreshold: number): Promise<DeadCapitalItem[]> {
    const days = Math.max(1, Math.min(365, daysThreshold));
    const cutoff = addDaysISO(todayLocalISO(), -days);

    // First what did sell since then, by date, and the date of the last sale
    // only for the rest: those have few sales to look through.
    return await this.base.getAll<DeadCapitalItem>(`
      WITH slow AS (
        SELECT p.*, (
          SELECT MAX(t.created_at) FROM transaction_items ti CROSS JOIN transactions t ON t.id = ti.transaction_id
          WHERE ti.product_id = p.id AND t.is_voided = 0 AND t.transaction_type = 'sale') AS last_sold
        FROM products p
        WHERE p.is_active = 1 AND p.id NOT IN (
          SELECT ti.product_id FROM transactions t CROSS JOIN transaction_items ti ON ti.transaction_id = t.id
          WHERE ${sinceDay('t.created_at')} AND t.is_voided = 0 AND t.transaction_type = 'sale')
      )
      SELECT p.id, p.name, p.parent_unit, p.child_unit, p.conversion_factor,
             SUM(b.quantity_base) as stock_quantity,
             COALESCE(SUM(b.quantity_base * ${COST_PER_CHILD_SQL}), 0) as stock_value,
             p.last_sold,
             CAST(JULIANDAY('now', 'localtime') - JULIANDAY(COALESCE(p.last_sold, '2000-01-01')) AS INTEGER) as days_since_sale,
             MIN(b.created_at) as oldest_batch_date,
             CAST(JULIANDAY('now', 'localtime') - JULIANDAY(COALESCE(MIN(b.created_at), datetime('now', 'localtime'))) AS INTEGER) as days_in_inventory
      FROM slow p
      -- E2: expired/quarantined stock isn't "dead capital" (slow-moving,
      -- still sellable if it moved) — it's already a realized write-off, a
      -- different problem entirely (surfaced separately in Inventory
      -- Valuation's unsellable_cost_value). Without this filter it inflated
      -- stock_value and hid which products are genuinely just slow to sell.
      JOIN batches b ON p.id = b.product_id AND b.quantity_base > 0 AND ${SELLABLE_BATCH_SQL}
      GROUP BY p.id
      ORDER BY stock_value DESC, p.id
    `, [cutoff]);
  }

  async getInventoryValuation(filters: InventoryValuationFilters): Promise<InventoryValuationResult> {
    const page  = Math.max(1, filters.page  ?? 1);
    const limit = Math.min(5000, filters.limit ?? 50);
    const offset = (page - 1) * limit;
    const conditions: string[] = ['p.is_active = 1'];
    const params: unknown[] = [];

    if (filters.category_id) { conditions.push('p.category_id = ?');                      params.push(filters.category_id); }
    if (filters.search) {
      const match = containsText(['p.name', 'p.barcode', 'p.other_names'], filters.search);
      conditions.push(match.sql);
      params.push(...match.params);
    }

    const where = `WHERE ${conditions.join(' AND ')}`;

    // E1: cost_value/retail_value now count only SELLABLE stock (matching
    // the Dashboard's definition exactly) instead of any batch with
    // quantity_base > 0 — the old query booked expired and quarantined
    // stock as a full-value asset, and disagreed with the Dashboard's total
    // for the same moment. total_stock_base stays a RAW count across every
    // status so a product whose entire stock has expired still appears in
    // the report (with $0 sellable value) instead of silently vanishing —
    // its write-off exposure is now visible via unsellable_cost_value/
    // unsellable_retail_value rather than hidden by a HAVING filter.
    const data = await this.base.getAll<{
      product_id: number; name: string; category_id: number | null; category_name: string | null;
      parent_unit: string; child_unit: string; conversion_factor: number;
      total_stock_base: number; cost_value: number; retail_value: number;
      unsellable_cost_value: number; unsellable_retail_value: number; batch_count: number;
    }>(`
      SELECT p.id as product_id, p.name, p.category_id, c.name as category_name,
             p.parent_unit, p.child_unit, p.conversion_factor,
             COALESCE(SUM(b.quantity_base), 0) as total_stock_base,
             COALESCE(SUM(CASE WHEN ${SELLABLE_BATCH_SQL} THEN b.quantity_base * ${COST_PER_CHILD_SQL} ELSE 0 END), 0) as cost_value,
             COALESCE(SUM(CASE WHEN ${SELLABLE_BATCH_SQL} THEN b.quantity_base * ${SELL_PER_CHILD_SQL} ELSE 0 END), 0) as retail_value,
             COALESCE(SUM(CASE WHEN NOT (${SELLABLE_BATCH_SQL}) THEN b.quantity_base * ${COST_PER_CHILD_SQL} ELSE 0 END), 0) as unsellable_cost_value,
             COALESCE(SUM(CASE WHEN NOT (${SELLABLE_BATCH_SQL}) THEN b.quantity_base * ${SELL_PER_CHILD_SQL} ELSE 0 END), 0) as unsellable_retail_value,
             COUNT(b.id) as batch_count
      FROM products p
      LEFT JOIN categories c ON p.category_id = c.id
      LEFT JOIN batches b ON p.id = b.product_id AND b.quantity_base > 0
      ${where}
      GROUP BY p.id
      HAVING total_stock_base > 0
      ORDER BY cost_value DESC, p.id
      LIMIT ? OFFSET ?
    `, [...params, limit, offset]);

    const totalsRow = await this.base.getOne<{
      total: number; total_cost: number; total_retail: number;
      total_unsellable_cost: number; total_unsellable_retail: number;
    }>(`
      SELECT COUNT(*) as total,
             COALESCE(SUM(cost_value), 0) as total_cost,
             COALESCE(SUM(retail_value), 0) as total_retail,
             COALESCE(SUM(unsellable_cost_value), 0) as total_unsellable_cost,
             COALESCE(SUM(unsellable_retail_value), 0) as total_unsellable_retail
      FROM (
        SELECT p.id,
               COALESCE(SUM(CASE WHEN ${SELLABLE_BATCH_SQL} THEN b.quantity_base * ${COST_PER_CHILD_SQL} ELSE 0 END), 0) as cost_value,
               COALESCE(SUM(CASE WHEN ${SELLABLE_BATCH_SQL} THEN b.quantity_base * ${SELL_PER_CHILD_SQL} ELSE 0 END), 0) as retail_value,
               COALESCE(SUM(CASE WHEN NOT (${SELLABLE_BATCH_SQL}) THEN b.quantity_base * ${COST_PER_CHILD_SQL} ELSE 0 END), 0) as unsellable_cost_value,
               COALESCE(SUM(CASE WHEN NOT (${SELLABLE_BATCH_SQL}) THEN b.quantity_base * ${SELL_PER_CHILD_SQL} ELSE 0 END), 0) as unsellable_retail_value
        FROM products p
        LEFT JOIN categories c ON p.category_id = c.id
        LEFT JOIN batches b ON p.id = b.product_id AND b.quantity_base > 0
        ${where} GROUP BY p.id HAVING COALESCE(SUM(b.quantity_base), 0) > 0
      )
    `, [...params]);

    return {
      data,
      total: totalsRow?.total ?? 0,
      page,
      limit,
      total_cost:   totalsRow?.total_cost ?? 0,
      total_retail:  totalsRow?.total_retail ?? 0,
      total_unsellable_cost:  totalsRow?.total_unsellable_cost ?? 0,
      total_unsellable_retail: totalsRow?.total_unsellable_retail ?? 0,
    };
  }

  /** What the goods that can be sold have cost, and what they will bring in. */
  async getStockWorth(): Promise<{ cost: number; retail: number }> {
    const { cost, retail } = (await this.base.getOne<{ cost: number; retail: number }>(
      `SELECT COALESCE(SUM(b.quantity_base * ${COST_PER_CHILD_SQL}), 0) AS cost, COALESCE(SUM(b.quantity_base * ${SELL_PER_CHILD_SQL}), 0) AS retail
       FROM batches b JOIN products p ON p.id = b.product_id
       WHERE b.quantity_base > 0 AND ${SELLABLE_BATCH_SQL} AND p.is_active = 1`
    ))!;
    return { cost: Math.round(cost), retail: Math.round(retail) };
  }

  async getPurchaseReport(filters: PurchaseReportFilters): Promise<PurchaseReport> {
    const conditions: string[] = ['p.purchase_date BETWEEN ? AND ?'];
    const params: unknown[] = [filters.start_date, filters.end_date];

    if (filters.supplier_id) {
      conditions.push('p.supplier_id = ?');
      params.push(filters.supplier_id);
    }
    if (filters.payment_status) {
      conditions.push('p.payment_status = ?');
      params.push(filters.payment_status);
    }

    const where = conditions.join(' AND ');

    // Summary
    const summary = await this.base.getOne<{
      total_purchases: number;
      total_amount: number;
      total_paid: number;
      paid_count: number;
      partial_count: number;
      unpaid_count: number;
    }>(
      `SELECT
         COUNT(*) as total_purchases,
         COALESCE(SUM(p.total_amount), 0) as total_amount,
         COALESCE(SUM(p.total_paid), 0) as total_paid,
         COUNT(CASE WHEN p.payment_status = 'paid' THEN 1 END) as paid_count,
         COUNT(CASE WHEN p.payment_status = 'partial' THEN 1 END) as partial_count,
         COUNT(CASE WHEN p.payment_status = 'unpaid' THEN 1 END) as unpaid_count
       FROM purchases p
       WHERE ${where}`,
      params
    );

    // Detail list
    const purchases = await this.base.getAll<{
      id: number;
      purchase_number: string;
      purchase_date: string;
      supplier_name: string | null;
      invoice_reference: string | null;
      total_amount: number;
      total_paid: number;
      payment_status: string;
      item_count: number;
      created_by: string;
    }>(
      `SELECT
         p.id, p.purchase_number, p.purchase_date,
         s.name as supplier_name, p.invoice_reference,
         p.total_amount, p.total_paid, p.payment_status,
         (SELECT COUNT(*) FROM purchase_items pi WHERE pi.purchase_id = p.id) as item_count,
         u.username as created_by
       FROM purchases p
       LEFT JOIN suppliers s ON p.supplier_id = s.id
       LEFT JOIN users u ON p.user_id = u.id
       WHERE ${where}
       ORDER BY p.purchase_date DESC, p.id DESC`,
      params
    );

    const s = summary ?? {
      total_purchases: 0, total_amount: 0, total_paid: 0,
      paid_count: 0, partial_count: 0, unpaid_count: 0,
    };

    return {
      total_purchases: s.total_purchases,
      total_amount: s.total_amount,
      total_paid: s.total_paid,
      total_outstanding: s.total_amount - s.total_paid,
      paid_count: s.paid_count,
      partial_count: s.partial_count,
      unpaid_count: s.unpaid_count,
      purchases: purchases as PurchaseReport['purchases'],
    };
  }

  /** Every product, also deactivated ones, whose stock differs from what its movements add up to. */
  async getInventoryReconciliation(): Promise<any[]> {
    return await this.base.getAll(
      `WITH ${LEDGER_SQL}
       SELECT product_id, name AS product_name, parent_unit, child_unit, conversion_factor,
              purchased_base AS purchased, sold_base AS sold, returned_base AS returned,
              -adjusted_removed_base AS adjustments, expected_base AS expected_qty,
              on_hand_base AS actual_qty, variance_base AS variance
       FROM ledger WHERE variance_base <> 0
       ORDER BY ABS(variance_base) DESC, product_id`
    );
  }
}
