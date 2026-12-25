import type { BaseRepository } from './base.repository';
import type { ForgottenShift, WrongDrawer } from '../../types/models';
import { sinceDay, untilDay } from './search';

/** What only the first page asks. Everything else on it comes from where it belongs. */
export class DashboardRepository {
  constructor(private readonly base: BaseRepository) {}

  /** What was sold on these days, without what came back. */
  async getSold(from: string, until: string): Promise<{ amount: number; sales: number }> {
    return (await this.base.getOne<{ amount: number; sales: number }>(
      `SELECT COALESCE(SUM(CASE transaction_type WHEN 'sale' THEN total_amount WHEN 'return' THEN -total_amount END), 0) AS amount,
              COUNT(CASE transaction_type WHEN 'sale' THEN 1 END) AS sales
       FROM transactions WHERE is_voided = 0 AND ${sinceDay('created_at')} AND ${untilDay('created_at')}`, [from, until]
    ))!;
  }

  /** The same for each day on which something was sold or came back. */
  async getSoldPerDay(from: string, until: string): Promise<Array<{ date: string; amount: number }>> {
    return await this.base.getAll(
      `SELECT DATE(created_at) AS date, SUM(CASE transaction_type WHEN 'sale' THEN total_amount WHEN 'return' THEN -total_amount ELSE 0 END) AS amount
       FROM transactions WHERE is_voided = 0 AND ${sinceDay('created_at')} AND ${untilDay('created_at')} GROUP BY 1 ORDER BY 1`, [from, until]
    );
  }

  /** Shifts closed since this day with more or less in the drawer than expected, the newest first. */
  async getWrongDrawers(since: string): Promise<WrongDrawer[]> {
    return await this.base.getAll<WrongDrawer>(
      `SELECT s.id AS shift_id, u.username, s.closed_at, s.variance, s.notes
       FROM shifts s JOIN users u ON u.id = s.user_id
       WHERE s.status = 'closed' AND s.variance <> 0 AND ${sinceDay('s.closed_at')}
       ORDER BY s.closed_at DESC, s.id DESC`, [since]
    );
  }

  /** Shifts that are open for more than a day, the oldest first. */
  async getForgottenShifts(): Promise<ForgottenShift[]> {
    return await this.base.getAll<ForgottenShift>(
      `SELECT s.id AS shift_id, u.username, s.opened_at
       FROM shifts s JOIN users u ON u.id = s.user_id
       WHERE s.status = 'open' AND s.opened_at < datetime('now', 'localtime', '-1 day')
       ORDER BY s.opened_at, s.id`
    );
  }

  /** Lines of invoices that are kept for later, and how many invoices have some. */
  async getParked(): Promise<{ lines: number; invoices: number }> {
    return (await this.base.getOne<{ lines: number; invoices: number }>(
      'SELECT COUNT(*) AS lines, COUNT(DISTINCT purchase_id) AS invoices FROM purchase_pending_items'
    ))!;
  }

  /** Stock counts from before this day that nobody has finished. The parts of a full count belong to that. */
  async getForgottenCounts(day: string): Promise<number> {
    return (await this.base.getOne<{ n: number }>(
      `SELECT COUNT(*) AS n FROM cycle_counts WHERE status = 'in_progress' AND round_id IS NULL AND started_at < ?`, [day]
    ))!.n;
  }

  /** The products of a count that nobody has counted yet. */
  async getLeftToCount(countId: number): Promise<number> {
    return (await this.base.getOne<{ n: number }>(
      `SELECT COUNT(*) AS n FROM cycle_count_items WHERE cycle_count_id = ? AND status = 'pending'`, [countId]
    ))!.n;
  }

  /** How often goods were on the shelf since this day although the records said there are none. */
  async getFound(since: string): Promise<{ times: number; last: number }> {
    return (await this.base.getOne<{ times: number; last: number }>(
      `SELECT COUNT(*) AS times, COALESCE(MAX(id), 0) AS last FROM audit_logs WHERE action = 'FOUND_STOCK' AND ${sinceDay('created_at')}`, [since]
    ))!;
  }
}
