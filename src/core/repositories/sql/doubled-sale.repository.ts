import type { BaseRepository } from './base.repository';
import type { DoubledSale } from '../../types/models';

/** Setting: all sales up to this ID were searched. */
const SEARCHED = 'doubled_sales_searched';
/** Sales before that one that a new sale can still be equal to. */
const OVERLAP = 50;

/** What a sale consists of, whichever batches it came from. */
const goodsOf = (sale: string) => `(
  SELECT group_concat(goods) FROM (
    SELECT product_id || unit_type || SUM(quantity_base) AS goods FROM transaction_items
    WHERE transaction_id = ${sale} GROUP BY product_id, unit_type ORDER BY product_id, unit_type))`;
const HAS_RETURNS = (sale: string) =>
  `EXISTS (SELECT 1 FROM transactions r WHERE r.parent_transaction_id = ${sale} AND r.is_voided = 0)`;

export interface OpenPair extends Omit<DoubledSale, 'items' | 'likely'> {
  same_reference: boolean;
  first_has_returns: boolean;
}

/** Sales that look as if they had been saved twice. */
export class DoubledSaleRepository {
  constructor(private readonly base: BaseRepository) {}

  /**
   * Look for them among the sales since the last time. Each sale is compared
   * with the equal one before it. Two with a cart of their own are two sales.
   */
  async search(withinSeconds: number): Promise<void> {
    await this.base.inTransaction(async () => {
      const last = (await this.base.getOne<{ id: number }>('SELECT COALESCE(MAX(id), 0) AS id FROM transactions'))!.id;
      const searched = Number((await this.base.getOne<{ value: string }>('SELECT value FROM settings WHERE key = ?', [SEARCHED]))?.value) || 0;
      if (last === searched) return;
      await this.base.run(
        `INSERT OR IGNORE INTO look_alikes (kind, first_id, second_id)
         SELECT 'sale', a.id, b.id
         FROM (
           SELECT id, created_at, cart_id, LAG(id) OVER (
             PARTITION BY user_id, total_amount, payment_method, COALESCE(reference_number, ''), COALESCE(customer_name, '') ORDER BY id
           ) AS before
           FROM transactions WHERE id > ? AND transaction_type = 'sale' AND is_voided = 0
         ) b JOIN transactions a ON a.id = b.before
         WHERE ROUND((julianday(b.created_at) - julianday(a.created_at)) * 86400) BETWEEN 0 AND ?
           AND (a.cart_id IS NULL OR b.cart_id IS NULL)
           AND ${goodsOf('a.id')} = ${goodsOf('b.id')}`,
        [searched - OVERLAP, withinSeconds]
      );
      await this.base.run(
        'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [SEARCHED, String(last)]
      );
    });
  }

  /** The pairs nobody has decided about and where one can still be cancelled. */
  async getOpen(): Promise<OpenPair[]> {
    const rows = await this.base.getAll<{
      first_id: number; first_number: string; first_at: string; second_id: number; second_number: string; second_at: string;
      seconds: number; username: string; total_amount: number; same_reference: number; first_has_returns: number;
    }>(
      `SELECT a.id AS first_id, a.transaction_number AS first_number, a.created_at AS first_at,
              b.id AS second_id, b.transaction_number AS second_number, b.created_at AS second_at,
              CAST(ROUND((julianday(b.created_at) - julianday(a.created_at)) * 86400) AS INTEGER) AS seconds,
              u.username, b.total_amount, COALESCE(b.reference_number, '') <> '' AS same_reference, ${HAS_RETURNS('a.id')} AS first_has_returns
       FROM look_alikes l
       JOIN transactions a ON a.id = l.first_id
       JOIN transactions b ON b.id = l.second_id
       JOIN users u ON u.id = b.user_id
       WHERE l.kind = 'sale' AND l.user_id IS NULL AND a.is_voided = 0 AND b.is_voided = 0
         AND NOT (${HAS_RETURNS('a.id')} AND ${HAS_RETURNS('b.id')})
       ORDER BY seconds, b.id DESC`
    );
    return rows.map((r) => ({
      first: { id: r.first_id, transaction_number: r.first_number, created_at: r.first_at },
      second: { id: r.second_id, transaction_number: r.second_number, created_at: r.second_at },
      seconds: r.seconds, username: r.username, total_amount: r.total_amount,
      same_reference: !!r.same_reference, first_has_returns: !!r.first_has_returns,
    }));
  }

  async getGoods(saleId: number): Promise<DoubledSale['items']> {
    return await this.base.getAll(
      `SELECT p.name AS product_name, CASE ti.unit_type WHEN 'parent' THEN p.parent_unit ELSE p.child_unit END AS unit,
              SUM(ti.quantity_base) / CASE ti.unit_type WHEN 'parent' THEN COALESCE(ti.conversion_factor_snapshot, 1) ELSE 1 END AS quantity
       FROM transaction_items ti JOIN products p ON p.id = ti.product_id
       WHERE ti.transaction_id = ? GROUP BY ti.product_id, ti.unit_type ORDER BY MIN(ti.id)`,
      [saleId]
    );
  }

  /** `userId` null: ask again. */
  async decide(firstId: number, secondId: number, userId: number | null): Promise<void> {
    await this.base.run(
      `UPDATE look_alikes SET user_id = ? WHERE kind = 'sale' AND first_id = ? AND second_id = ?`, [userId, firstId, secondId]
    );
  }

  /** A sale that was saved three times: what is left of it is compared with the one that stays. */
  async replace(cancelledId: number, keptId: number): Promise<void> {
    for (const column of ['first_id', 'second_id']) {
      await this.base.run(
        `UPDATE OR IGNORE look_alikes SET ${column} = ? WHERE kind = 'sale' AND ${column} = ? AND user_id IS NULL`, [keptId, cancelledId]
      );
    }
  }
}
