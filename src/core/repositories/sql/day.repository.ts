import type { BaseRepository } from './base.repository';
import type { DayReport } from '../../types/models';
import { TODAY_SQL } from '../../common/expiry';
import { BANK_PART_SQL, COUNTED_EXPENSE_SQL, COUNTED_SALE_SQL, LOST_GOODS_SQL, SIGN_SQL } from './report.repository';
import { sinceDay, untilDay } from './search';

const on = (column: string): string => `${sinceDay(column)} AND ${untilDay(column)}`;

/** What only the message about a day asks. The rest of it comes from the other reports. */
export class DayRepository {
  constructor(private readonly base: BaseRepository) {}

  /** What was sold, by the bank it was paid to, if any. Returns are taken off. */
  async getSold(day: string): Promise<Array<{ bank_name: string | null; amount: number; bank: number; sales: number; came_back: number }>> {
    return await this.base.getAll(
      `SELECT t.bank_name, SUM(${SIGN_SQL} * t.total_amount) AS amount, SUM(${SIGN_SQL} * ${BANK_PART_SQL}) AS bank,
              SUM(t.transaction_type = 'sale') AS sales, SUM(CASE t.transaction_type WHEN 'return' THEN t.total_amount ELSE 0 END) AS came_back
       FROM transactions t WHERE ${COUNTED_SALE_SQL} AND ${on('t.created_at')}
       GROUP BY t.bank_name ORDER BY bank DESC, t.bank_name`, [day, day]
    );
  }

  /** What was sold on a day until this time of it (HH:MM). */
  async getSoldBy(day: string, time: string): Promise<{ amount: number; sales: number }> {
    return (await this.base.getOne<{ amount: number; sales: number }>(
      `SELECT COALESCE(SUM(${SIGN_SQL} * t.total_amount), 0) AS amount, COUNT(CASE t.transaction_type WHEN 'sale' THEN 1 END) AS sales
       FROM transactions t WHERE ${COUNTED_SALE_SQL} AND ${sinceDay('t.created_at')} AND t.created_at <= ?`, [day, `${day} ${time}:59`]
    ))!;
  }

  async getExpenses(day: string): Promise<NonNullable<DayReport['expenses']>> {
    return await this.base.getAll(
      `SELECT COALESCE(NULLIF(TRIM(e.description), ''), ec.name) AS name, e.amount
       FROM expenses e JOIN expense_categories ec ON ec.id = e.category_id
       WHERE ${COUNTED_EXPENSE_SQL} AND e.expense_date = ? ORDER BY e.amount DESC, e.id`, [day]
    );
  }

  /** The shifts that went on during this day, also if they were closed after midnight, and those that are still open. */
  async getDrawers(day: string): Promise<NonNullable<DayReport['drawers']>> {
    const shifts = await this.base.getAll<{ username: string; is_open: number; variance: number; notes: string | null }>(
      `SELECT u.username, s.status = 'open' AS is_open, COALESCE(s.variance, 0) AS variance, NULLIF(TRIM(s.notes), '') AS notes
       FROM shifts s JOIN users u ON u.id = s.user_id
       WHERE (s.status = 'closed' AND ${untilDay('s.opened_at')} AND ${sinceDay('s.closed_at')}) OR (s.status = 'open' AND ${untilDay('s.opened_at')})
       ORDER BY is_open, s.closed_at, s.id`, [day, day, day]
    );
    return shifts.map((shift) => ({ ...shift, is_open: shift.is_open === 1 }));
  }

  /** Goods that somebody had in the hand at the till although the records said there are none. */
  async getFound(day: string): Promise<NonNullable<DayReport['found']>> {
    return await this.base.getAll(
      `SELECT DISTINCT p.name, u.username
       FROM audit_logs a JOIN batches b ON b.id = a.record_id JOIN products p ON p.id = b.product_id JOIN users u ON u.id = a.user_id
       WHERE a.action = 'FOUND_STOCK' AND ${on('a.created_at')} ORDER BY p.name, u.username`, [day, day]
    );
  }

  async getThrownAway(day: string): Promise<Array<{ name: string; type: 'damage' | 'expiry'; cost: number }>> {
    return await this.base.getAll(
      `SELECT p.name, ia.type, SUM(COALESCE(ia.cost, 0)) AS cost
       FROM inventory_adjustments ia JOIN products p ON p.id = ia.product_id
       WHERE ${LOST_GOODS_SQL} AND ${on('ia.created_at')}
       GROUP BY p.id, ia.type ORDER BY cost DESC, p.name, ia.type`, [day, day]
    );
  }

  /** Sold on this day, and nothing is left that could be sold. */
  async getSoldOut(day: string): Promise<string[]> {
    return (await this.base.getAll<{ name: string }>(
      `SELECT p.name FROM products p
       WHERE p.is_active = 1
         AND p.id IN (SELECT ti.product_id FROM transactions t CROSS JOIN transaction_items ti ON ti.transaction_id = t.id
                      WHERE t.is_voided = 0 AND t.transaction_type = 'sale' AND ${on('t.created_at')})
         AND NOT EXISTS (SELECT 1 FROM batches b WHERE b.product_id = p.id AND b.quantity_base > 0 AND b.status = 'active' AND b.expiry_date >= ${TODAY_SQL})
       ORDER BY p.name, p.id`, [day, day]
    )).map(({ name }) => name);
  }

  /** What can still be sold today, but not after this day. */
  async getExpiringBy(day: string): Promise<string[]> {
    return (await this.base.getAll<{ name: string }>(
      `SELECT p.name FROM products p
       WHERE p.id IN (SELECT b.product_id FROM batches b
                      WHERE b.quantity_base > 0 AND b.status = 'active' AND b.expiry_date >= ${TODAY_SQL} AND b.expiry_date <= ?)
       ORDER BY p.name, p.id`, [day]
    )).map(({ name }) => name);
  }
}
