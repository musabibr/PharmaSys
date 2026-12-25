import type { DashboardRepository }   from '../repositories/sql/dashboard.repository';
import type { DayRepository }         from '../repositories/sql/day.repository';
import type { ReportRepository }      from '../repositories/sql/report.repository';
import type { SupplierPaymentService } from './supplier-payment.service';
import type { DayReport, UserPublic } from '../types/models';
import { addDaysISO, daysInMonth, nowLocal, timeText, todayLocalISO } from '../common/dates';
import { hasAnyPermission, resolvePermissions, type PermissionKey } from '../common/permissions';
import { Validate }                   from '../common/validation';

/** A weekday is compared with the same one of so many weeks before, if at least two of them had sales. */
const WEEKS = 4;

/** The products that brought in most. */
export const bestOf = (products: Array<{ name: string; sales: number }>, count: number): Array<{ name: string; amount: number }> =>
  [...products].sort((a, b) => b.sales - a.sales).slice(0, count).filter(({ sales }) => sales > 0).map(({ name, sales }) => ({ name, amount: sales }));

/** How a day went, for the message that the owner gets. */
export class DayService {
  constructor(
    private readonly repo:             DayRepository,
    private readonly sales:            Pick<DashboardRepository, 'getSold'>,
    private readonly reports:          Pick<ReportRepository, 'getProfitDays' | 'getProfitProducts'>,
    private readonly supplierPayments: Pick<SupplierPaymentService, 'getDue'>,
  ) {}

  /**
   * One day, or without one the last on which something happened: today, or
   * yesterday while nothing was sold yet. Only what this user may see.
   */
  async getDay(chosen: string | null | undefined, user: UserPublic): Promise<DayReport> {
    const today = todayLocalISO();
    if (chosen) Validate.dateString(chosen, 'Date');
    const date = chosen || ((await this.sales.getSold(today, today)).sales > 0 ? today : addDaysISO(today, -1));
    const permissions = resolvePermissions(user);
    const may = (...keys: PermissionKey[]) => hasAnyPermission(user.role, permissions, keys);

    const drawers = await this.repo.getDrawers(date);
    const until = date < today ? null : timeText(nowLocal());
    const products = await this.reports.getProfitProducts(date, date);
    const thrownAway = await this.repo.getThrownAway(date);
    const isRecent = date <= today && date >= addDaysISO(today, -1);

    return {
      date, until,
      ...(may('finance.view_totals') && { sold: await this._sold(date, until, products) }),
      ...(may('finance.expenses.view') && { expenses: await this.repo.getExpenses(date) }),
      ...(may('reports.profit_loss', 'reports.cash_flow') && { left: (await this.reports.getProfitDays(date, date))[0]?.left ?? 0 }),
      ...(may('finance.shifts.view') && { drawers }),
      ...(may('inventory.view_costs') && { below_cost: products.filter(({ lost }) => lost > 0).map(({ name, lost }) => ({ name, lost })) }),
      ...(user.role === 'admin' && { found: await this.repo.getFound(date) }),
      ...(may('inventory.batches.view', 'inventory.expiry_alerts') && {
        thrown_away: thrownAway.map(({ cost, ...goods }) => (may('inventory.view_costs') ? { ...goods, cost } : goods)),
      }),
      // What is so today says nothing about a day of last month
      ...(isRecent && {
        ...(may('purchases.view', 'purchases.manage') && { bills: await this.supplierPayments.getDue(addDaysISO(today, 7)) }),
        ...(may('inventory.reorder', 'inventory.low_stock') && { sold_out: await this.repo.getSoldOut(date) }),
        ...(may('inventory.batches.view', 'inventory.expiry_alerts') && { expiring: await this.repo.getExpiringBy(endOfMonth(today)) }),
      }),
    };
  }

  private async _sold(date: string, until: string | null, products: Array<{ name: string; sales: number }>): Promise<NonNullable<DayReport['sold']>> {
    const paid = await this.repo.getSold(date);
    const sum = (of: (row: typeof paid[number]) => number) => paid.reduce((total, row) => total + of(row), 0);
    return {
      amount: sum((row) => row.amount), sales: sum((row) => row.sales), came_back: sum((row) => row.came_back),
      cash: sum((row) => row.amount - row.bank),
      banks: paid.filter((row) => row.bank !== 0).map(({ bank_name, bank }) => ({ name: bank_name || null, amount: bank })),
      usual: await this.getUsual(date, until),
      best: bestOf(products, 3),
    };
  }

  /** What is sold on such a weekday, or until this time of it (HH:MM). Null if that isn't known yet. */
  async getUsual(date: string, until: string | null = null): Promise<number | null> {
    const days = [];
    for (let week = 1; week <= WEEKS; week++) {
      const day = addDaysISO(date, -7 * week);
      days.push(until ? await this.repo.getSoldBy(day, until) : await this.sales.getSold(day, day));
    }
    const worked = days.filter(({ sales }) => sales > 0);
    return worked.length >= 2 ? Math.round(worked.reduce((total, { amount }) => total + amount, 0) / worked.length) : null;
  }
}

function endOfMonth(day: string): string {
  const [year, month] = day.split('-').map(Number);
  return `${day.slice(0, 8)}${daysInMonth(year, month)}`;
}
