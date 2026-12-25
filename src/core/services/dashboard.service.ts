import type { BatchRepository }       from '../repositories/sql/batch.repository';
import type { CycleCountRepository }  from '../repositories/sql/cycle-count.repository';
import type { DashboardRepository }   from '../repositories/sql/dashboard.repository';
import type { ReportRepository }      from '../repositories/sql/report.repository';
import type { SettingsRepository }    from '../repositories/sql/settings.repository';
import type { ShiftRepository }       from '../repositories/sql/shift.repository';
import type { CopyService }           from './copy.service';
import type { CountRoundService }     from './count-round.service';
import { bestOf, type DayService }    from './day.service';
import type { DoubledSaleService }    from './doubled-sale.service';
import type { OrderListService }      from './order-list.service';
import type { SupplierPaymentService } from './supplier-payment.service';
import type { ToDo, Today, UserPublic } from '../types/models';
import { stockCost }                  from '../common/batch-prices';
import { addDaysISO, todayLocalISO }  from '../common/dates';
import { PAGINATION }                 from '../common/constants';
import { numberSetting }              from '../common/number-settings';
import { periodBefore }               from '../common/periods';
import { STOCK_COUNT_PERMISSIONS, hasAnyPermission, resolvePermissions, type PermissionKey } from '../common/permissions';

/** A drawer that was wrong, or goods that were found: news for so many days, today included. */
const NEWS_DAYS = 3;

/** The days of the small chart. */
const CHART_DAYS = 14;

const firstOfMonth = (day: string): string => `${day.slice(0, 8)}01`;

/** The first page: how the day goes, and what somebody should do. */
export class DashboardService {
  constructor(
    private readonly repo:             DashboardRepository,
    private readonly reports:          ReportRepository,
    private readonly batches:          BatchRepository,
    private readonly counts:           CycleCountRepository,
    private readonly settings:         SettingsRepository,
    private readonly rounds:           CountRoundService,
    private readonly supplierPayments: SupplierPaymentService,
    private readonly orderList:        OrderListService,
    private readonly doubledSales:     DoubledSaleService,
    private readonly copies:           CopyService,
    private readonly day:              DayService,
    private readonly shifts:           ShiftRepository,
  ) {}

  /** Only what this user may see, and where they can do something about it. */
  async getToday(user: UserPublic): Promise<Today> {
    const permissions = resolvePermissions(user);
    const may = (...keys: PermissionKey[]) => hasAnyPermission(user.role, permissions, keys);
    const today = todayLocalISO();
    return {
      ...(may('finance.view_totals') && { sold: await this._sold(today) }),
      ...(may('reports.profit_loss', 'reports.cash_flow') && { left: await this._left(today) }),
      ...(may('finance.shifts.view') && { drawers: await this._drawers() }),
      ...(may('purchases.view', 'purchases.manage') && { owed: (await this.supplierPayments.getDebts()).reduce((sum, { owed }) => sum + owed, 0) }),
      ...(may('inventory.view_costs') && { stock: await this.reports.getStockWorth() }),
      todo: {
        ...(may('inventory.batches.view', 'inventory.expiry_alerts') && await this._expired(may('inventory.view_costs'))),
        ...(may('purchases.view', 'purchases.manage') && { debts: await this.supplierPayments.getDue(addDaysISO(today, 1)) }),
        ...(may('finance.shifts.view') && {
          drawers: await this.repo.getWrongDrawers(addDaysISO(today, 1 - NEWS_DAYS)), forgotten_shifts: await this.repo.getForgottenShifts(),
        }),
        ...(may('inventory.batches.manage') && { no_price: (await this.batches.getLatestBatchPricingPerProduct()).filter((p) => !p.current_sell).length }),
        ...(may('purchases.manage') && { parked: await this.repo.getParked() }),
        ...(may('inventory.reorder', 'inventory.low_stock') && await this._runningOut()),
        ...(may('inventory.batches.view') && may(...STOCK_COUNT_PERMISSIONS) && await this._counts(today)),
        ...(user.role === 'admin' && {
          doubled_sales: (await this.doubledSales.getAll()).length,
          found: await this.repo.getFound(addDaysISO(today, 1 - NEWS_DAYS)),
          ...await this._oldCopy(),
        }),
      },
    };
  }

  private async _sold(today: string): Promise<NonNullable<Today['sold']>> {
    const { amount, sales } = await this.repo.getSold(today, today);
    const from = firstOfMonth(today);
    const before = periodBefore({ from, to: today });
    const earlier = await this.repo.getSold(before.from, before.to);
    const perDay = new Map((await this.repo.getSoldPerDay(addDaysISO(today, 1 - CHART_DAYS), today)).map((day) => [day.date, day.amount]));
    const products = await this.reports.getProfitProducts(addDaysISO(today, -6), today);
    return {
      today: amount, sales, usual: await this.day.getUsual(today),
      month: (await this.repo.getSold(from, today)).amount,
      month_before: earlier.sales > 0 ? { ...before, amount: earlier.amount } : null,
      days: Array.from({ length: CHART_DAYS }, (_, i) => addDaysISO(today, i + 1 - CHART_DAYS)).map((date) => ({ date, amount: perDay.get(date) ?? 0 })),
      best: bestOf(products, 5),
    };
  }

  private async _left(today: string): Promise<NonNullable<Today['left']>> {
    const days = await this.reports.getProfitDays(firstOfMonth(today), today);
    return { today: days.find(({ date }) => date === today)?.left ?? 0, month: days.reduce((sum, { left }) => sum + left, 0) };
  }

  private async _drawers(): Promise<NonNullable<Today['drawers']>> {
    const { data } = await this.shifts.getAll({ status: 'open', limit: PAGINATION.MAX_LIMIT });
    let cash = 0;
    for (const { id } of data) cash += (await this.shifts.getExpectedCash(id)).expected_cash;
    return { cash, open: data.length };
  }

  private async _expired(withCosts: boolean): Promise<Pick<ToDo, 'expired'>> {
    const batches = await this.batches.getExpired();
    const worth = Math.round(batches.reduce((sum, b) => sum + stockCost(b, b.conversion_factor ?? 1), 0));
    return { expired: { batches: batches.length, ...(withCosts && { worth }) } };
  }

  private async _runningOut(): Promise<Pick<ToDo, 'running_out'>> {
    const products = (await this.orderList.getLow()).filter((p) => p.stock_base <= p.weekly_base);
    return { running_out: { products: products.length, sold_out: products.filter((p) => p.stock_base <= 0).length } };
  }

  private async _counts(today: string): Promise<Pick<ToDo, 'full_count' | 'daily_count' | 'forgotten_counts'>> {
    const round = (await this.rounds.getAll()).find((r) => r.status === 'open');
    const { to_count } = round ? await this.rounds.getById(round.id) : { to_count: 0 };
    const daily = await this.counts.getDaily(today);
    const aDay = numberSetting('daily_count_products', await this.settings.get('daily_count_products'));
    return {
      ...(round && to_count > 0 && { full_count: { name: round.name, counted: round.counted, to_count } }),
      daily_count: daily ? (daily.status === 'in_progress' ? await this.repo.getLeftToCount(daily.id) : 0) : aDay,
      forgotten_counts: await this.repo.getForgottenCounts(today),
    };
  }

  /** Copies of the data that are not on this computer. */
  private async _oldCopy(): Promise<Pick<ToDo, 'old_copy'>> {
    const { due, newest } = await this.copies.getPlaces();
    return due ? { old_copy: { last: newest } } : {};
  }
}
