import type { BaseRepository } from './base.repository';
import { containsText, sinceDay, untilDay } from './search';
import type { ITransactionRepository, ITransactionInsertData, ITransactionItemInsertData, SaleSearch } from '../../types/repositories';
import type { Transaction, TransactionItem, TransactionFilters, PaginatedResult, ReturnedQuantityMap, ProductSaleRecord, ProductSaleFilters, CashExchange, SoldGoods, SoldSale } from '../../types/models';
import { PAGINATION } from '../../common/constants';
import { nextNumber } from './next-number';
import { todayLocalISO } from '../../common/dates';

/*
 * "+column" below keeps SQLite from using an index on that column: it would
 * look through every return there is instead of the few of one sale.
 */

/** What was refunded of sale `t`. */
const RETURNED_AMOUNT_SQL = `COALESCE((
  SELECT SUM(r.total_amount) FROM transactions r
  WHERE r.parent_transaction_id = t.id AND +r.transaction_type = 'return' AND r.is_voided = 0), 0)`;

export class TransactionRepository implements ITransactionRepository {
  constructor(private readonly base: BaseRepository) {}

  async getAll(filters: TransactionFilters): Promise<PaginatedResult<Transaction>> {
    const conditions: string[] = ['1=1'];
    const params: unknown[] = [];

    if (filters.start_date)     { conditions.push(sinceDay('t.created_at')); params.push(filters.start_date); }
    if (filters.end_date)       { conditions.push(untilDay('t.created_at')); params.push(filters.end_date); }
    if (filters.transaction_type) { conditions.push("t.transaction_type = ?"); params.push(filters.transaction_type); }
    if (filters.user_id)        { conditions.push("t.user_id = ?");           params.push(filters.user_id); }
    if (filters.shift_id)       { conditions.push("t.shift_id = ?");          params.push(filters.shift_id); }
    if (filters.payment_method) { conditions.push("t.payment_method = ?");    params.push(filters.payment_method); }
    if (filters.is_voided != null) {
      conditions.push("t.is_voided = ?");
      params.push(filters.is_voided ? 1 : 0);
    }
    if (filters.min_amount != null) { conditions.push("t.total_amount >= ?"); params.push(filters.min_amount); }
    if (filters.max_amount != null) { conditions.push("t.total_amount <= ?"); params.push(filters.max_amount); }
    if (filters.search) {
      const match = containsText(['t.customer_name', 't.customer_phone', 't.reference_number'], filters.search);
      conditions.push(`(t.transaction_number = ? OR ${match.sql})`);
      params.push(String(filters.search).trim(), ...match.params);
    }

    const page  = Math.max(1, filters.page  ?? 1);
    const limit = Math.min(PAGINATION.MAX_LIMIT, Math.max(PAGINATION.MIN_LIMIT, filters.limit ?? PAGINATION.DEFAULT_LIMIT));
    const offset = (page - 1) * limit;
    const where = `WHERE ${conditions.join(' AND ')}`;

    const countRow = await this.base.getOne<{ count: number; agg_sales: number; agg_returns: number }>(
      `SELECT COUNT(*) as count,
              COALESCE(SUM(CASE WHEN t.transaction_type='sale'   AND t.is_voided=0 THEN t.total_amount ELSE 0 END), 0) as agg_sales,
              COALESCE(SUM(CASE WHEN t.transaction_type='return' AND t.is_voided=0 THEN t.total_amount ELSE 0 END), 0) as agg_returns
       FROM transactions t ${where}`,
      [...params]
    );
    const total = countRow?.count ?? 0;
    const agg_sales = countRow?.agg_sales ?? 0;
    const agg_returns = countRow?.agg_returns ?? 0;

    const data = await this.base.getAll<Transaction>(
      `SELECT t.*, u.username, ${RETURNED_AMOUNT_SQL} AS returned_amount
       FROM transactions t
       JOIN users u ON t.user_id = u.id
       ${where}
       ORDER BY t.created_at DESC, t.id DESC
       LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );

    return { data, total, page, limit, totalPages: Math.ceil(total / limit), agg_sales, agg_returns };
  }

  async getIdByCart(cartId: string): Promise<number | undefined> {
    return (await this.base.getOne<{ id: number }>('SELECT id FROM transactions WHERE cart_id = ?', [cartId]))?.id;
  }

  /** The sale with this number, or the one a return with this number belongs to. */
  async findSale(number: string): Promise<{ id: number; user_id: number } | undefined> {
    return await this.base.getOne(
      `SELECT s.id, s.user_id FROM transactions t
       JOIN transactions s ON s.id = COALESCE(t.parent_transaction_id, t.id)
       WHERE t.transaction_number = ?`,
      [number]
    );
  }

  /** The newest first, whatever their day. Cancelled ones only by their number. */
  async findSales(wanted: SaleSearch, limit: number): Promise<SoldSale[]> {
    const conditions = ["+t.transaction_type = 'sale'"];
    const params: unknown[] = [];
    if (wanted.user_id) { conditions.push('t.user_id = ?'); params.push(wanted.user_id); }
    const products = wanted.product_ids ?? [];
    const isWanted = `ti.product_id IN (${products.map(() => '?').join(', ')})`;
    if (wanted.ending) {
      conditions.push('t.transaction_number LIKE ?');
      params.push(`%-${wanted.ending}`);
    } else {
      conditions.push('t.is_voided = 0');
    }
    if (wanted.text) {
      const customer = containsText(['t.customer_name', 't.customer_phone', 't.reference_number'], wanted.text);
      conditions.push(`(t.id IN (SELECT ti.transaction_id FROM transaction_items ti WHERE ${isWanted}) OR ${customer.sql})`);
      params.push(...products, ...customer.params);
    }
    const sales = await this.base.getAll<Omit<SoldSale, 'goods'>>(
      `SELECT t.id, t.transaction_number, t.created_at, t.customer_name, t.total_amount, t.is_voided,
              u.username, ${RETURNED_AMOUNT_SQL} AS returned_amount
       FROM transactions t
       JOIN users u ON t.user_id = u.id
       WHERE ${conditions.join(' AND ')}
       ORDER BY t.created_at DESC, t.id DESC
       LIMIT ?`,
      [...params, limit]
    );

    const goods = await this.base.getAll<SoldGoods & { transaction_id: number }>(
      `SELECT ti.transaction_id, ti.product_id, p.name AS product_name, p.parent_unit, p.child_unit,
              ti.unit_type, ti.conversion_factor_snapshot, SUM(ti.quantity_base) AS quantity_base
       FROM transaction_items ti
       LEFT JOIN products p ON p.id = ti.product_id
       WHERE ti.transaction_id IN (${sales.map(() => '?').join(', ')})
       GROUP BY ti.transaction_id, ti.product_id, ti.unit_type, ti.conversion_factor_snapshot
       ORDER BY ${products.length ? `${isWanted} DESC, ` : ''}MIN(ti.id)`,
      [...sales.map((sale) => sale.id), ...products]
    );
    return sales.map((sale) => ({
      ...sale,
      goods: goods.filter((g) => g.transaction_id === sale.id).map(({ transaction_id: _sale, ...product }) => product),
    }));
  }

  /** The one that was saved last, whatever its date says. */
  async getLast(): Promise<{ id: number; created_at: string } | undefined> {
    return await this.base.getOne('SELECT id, created_at FROM transactions ORDER BY id DESC LIMIT 1');
  }

  async getById(id: number): Promise<Transaction | undefined> {
    const txn = await this.base.getOne<Transaction>(
      `SELECT t.*, u.username, ${RETURNED_AMOUNT_SQL} AS returned_amount,
              (SELECT s.transaction_number FROM transactions s WHERE s.id = t.parent_transaction_id) AS parent_number
       FROM transactions t
       JOIN users u ON t.user_id = u.id
       WHERE t.id = ?`,
      [id]
    );
    if (txn) {
      txn.items = await this.getItems(id);
      if (txn.transaction_type === 'sale') {
        txn.returns = await this.getReturnsByParent(id);
        txn.cash_exchange = await this.base.getOne<CashExchange>(
          `SELECT ce.*, u.username,
                  t.transaction_number,
                  t.is_voided AS linked_transaction_is_voided
           FROM cash_exchanges ce
           JOIN users u ON u.id = ce.user_id
           LEFT JOIN transactions t ON t.id = ce.linked_transaction_id
           WHERE ce.linked_transaction_id = ?`,
          [id],
        );
      }
    }
    return txn;
  }

  private async getReturnsByParent(parentId: number): Promise<Transaction[]> {
    return await this.base.getAll<Transaction>(
      `SELECT t.*, u.username
       FROM transactions t
       JOIN users u ON t.user_id = u.id
       WHERE t.parent_transaction_id = ? AND +t.transaction_type = 'return' AND t.is_voided = 0
       ORDER BY t.created_at ASC, t.id ASC`,
      [parentId]
    );
  }

  async getItems(transactionId: number): Promise<TransactionItem[]> {
    return await this.base.getAll<TransactionItem>(
      `SELECT ti.*, p.name as product_name, p.parent_unit, p.child_unit,
              p.conversion_factor, p.barcode, p.is_active as product_is_active,
              b.batch_number, b.id IS NULL AS batch_missing, b.status AS batch_status, b.expiry_date
       FROM transaction_items ti
       LEFT JOIN products p ON ti.product_id = p.id
       LEFT JOIN batches b ON ti.batch_id = b.id
       WHERE ti.transaction_id = ?
       ORDER BY ti.id`,
      [transactionId]
    );
  }

  async getSalesByProduct(filters: ProductSaleFilters): Promise<PaginatedResult<ProductSaleRecord>> {
    const conditions = ['t.is_voided = 0', "+t.transaction_type IN ('sale','return')"];
    const params: unknown[] = [];

    if (filters.product_ids && filters.product_ids.length > 0) {
      const placeholders = filters.product_ids.map(() => '?').join(',');
      conditions.push(`ti.product_id IN (${placeholders})`);
      params.push(...filters.product_ids);
    }
    if (filters.batch_id !== undefined)   { conditions.push('ti.batch_id = ?');          params.push(filters.batch_id); }
    if (filters.user_id !== undefined)    { conditions.push('t.user_id = ?');             params.push(filters.user_id); }
    if (filters.start_date)               { conditions.push(sinceDay('t.created_at'));  params.push(filters.start_date); }
    if (filters.end_date)                 { conditions.push(untilDay('t.created_at'));  params.push(filters.end_date); }
    if (filters.transaction_type)         { conditions.push('t.transaction_type = ?');  params.push(filters.transaction_type); }

    // Start with the few lines of the product or batch or, without one, with
    // the newest transactions, so that one page is all that has to be read.
    const lines = filters.product_ids?.length || filters.batch_id !== undefined
      ? 'transaction_items ti CROSS JOIN transactions t ON t.id = ti.transaction_id'
      : 'transactions t CROSS JOIN transaction_items ti ON ti.transaction_id = t.id';

    const where  = `WHERE ${conditions.join(' AND ')}`;
    const page   = Math.max(1, filters.page  ?? 1);
    const limit  = Math.min(100, filters.limit ?? 25);
    const offset = (page - 1) * limit;

    const countRow = await this.base.getOne<{ count: number }>(
      `SELECT COUNT(*) as count FROM ${lines} ${where}`,
      [...params]
    );
    const total = countRow?.count ?? 0;

    const data = await this.base.getAll<ProductSaleRecord>(
      `SELECT ti.id as item_id, ti.transaction_id, ti.product_id,
              ti.batch_id, ti.quantity_base, ti.unit_type,
              ti.unit_price, ti.line_total, ti.conversion_factor_snapshot,
              t.transaction_number, t.transaction_type, t.created_at,
              t.customer_name, t.payment_method,
              u.username,
              p.name as product_name, p.parent_unit, p.child_unit,
              b.batch_number
       FROM ${lines}
       JOIN users        u ON t.user_id = u.id
       JOIN products     p ON ti.product_id = p.id
       LEFT JOIN batches b ON ti.batch_id = b.id
       ${where}
       ORDER BY t.created_at DESC, t.id DESC, ti.id
       LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );

    return { data, total, page, limit, totalPages: Math.ceil(total / limit) };
  }

  async insert(data: ITransactionInsertData): Promise<number> {
    const params = [
      data.transaction_number, data.user_id, data.shift_id, data.transaction_type,
      data.subtotal, data.discount_amount, data.tax_amount, data.total_amount,
      data.payment_method, data.bank_name, data.reference_number,
      data.cash_tendered, data.cash_received, data.payment,
      data.customer_name, data.customer_phone, data.notes,
      data.parent_transaction_id, data.cart_id ?? null,
    ];

    if (data.created_at) {
      params.push(data.created_at);
      return await this.base.runReturningId(
        `INSERT INTO transactions (
           transaction_number, user_id, shift_id, transaction_type,
           subtotal, discount_amount, tax_amount, total_amount,
           payment_method, bank_name, reference_number,
           cash_tendered, cash_received, payment,
           customer_name, customer_phone, notes,
           parent_transaction_id, cart_id, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        params
      );
    }

    return await this.base.runReturningId(
      `INSERT INTO transactions (
         transaction_number, user_id, shift_id, transaction_type,
         subtotal, discount_amount, tax_amount, total_amount,
         payment_method, bank_name, reference_number,
         cash_tendered, cash_received, payment,
         customer_name, customer_phone, notes,
         parent_transaction_id, cart_id
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      params
    );
  }

  async insertItem(data: ITransactionItemInsertData): Promise<void> {
    await this.base.rawRun(
      `INSERT INTO transaction_items (
         transaction_id, product_id, batch_id, quantity_base,
         unit_type, unit_price, cost_price, discount_percent,
         line_total, gross_profit, checkout_discount_allocation, conversion_factor_snapshot
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        data.transaction_id, data.product_id, data.batch_id, data.quantity_base,
        data.unit_type, data.unit_price, data.cost_price, data.discount_percent,
        data.line_total, data.gross_profit, data.checkout_discount_allocation, data.conversion_factor_snapshot,
      ]
    );
  }

  async markVoided(id: number, reason: string, voidedBy: number): Promise<void> {
    await this.base.rawRun(
      `UPDATE transactions
       SET is_voided = 1, void_reason = ?, voided_by = ?, voided_at = datetime('now', 'localtime')
       WHERE id = ?`,
      [reason, voidedBy, id]
    );
  }

  async getReturnedQuantities(originalTransactionId: number): Promise<ReturnedQuantityMap> {
    // Key is batch_id only (not batch_id+unit_type) so that cross-unit returns
    // (e.g. returning strips from a box purchase) share the same base-unit pool.
    //
    // When the original batch was hard-deleted, the return was stored against a
    // reconstructed quarantine batch named 'RESTORED-<originalId>-REVIEW'. Map it
    // back to <originalId> so the return-limit check — which is keyed by the
    // ORIGINAL batch id — sees prior returns and cannot be bypassed by repeating
    // the return (which previously fabricated stock + double refunds).
    const rows = await this.base.getAll<{ batch_key: number; returned_base: number }>(
      `SELECT
         CASE WHEN b.batch_number LIKE 'RESTORED-%-REVIEW'
              THEN CAST(REPLACE(REPLACE(b.batch_number, 'RESTORED-', ''), '-REVIEW', '') AS INTEGER)
              ELSE ti.batch_id END as batch_key,
         SUM(ti.quantity_base) as returned_base
       FROM transactions t
       JOIN transaction_items ti ON ti.transaction_id = t.id
       LEFT JOIN batches b ON ti.batch_id = b.id
       WHERE t.parent_transaction_id = ? AND t.transaction_type = 'return' AND t.is_voided = 0
       GROUP BY batch_key`,
      [originalTransactionId]
    );
    const map: ReturnedQuantityMap = {};
    for (const r of rows) {
      map[`${r.batch_key}`] = (map[`${r.batch_key}`] ?? 0) + r.returned_base;
    }
    return map;
  }

  async getNextNumber(prefix: string): Promise<string> {
    return nextNumber(this.base, 'transactions', `${prefix}-${todayLocalISO().replace(/-/g, '')}`, 4);
  }
}
