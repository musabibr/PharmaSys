import type { BatchRepository }       from '../repositories/sql/batch.repository';
import type { CycleCountRepository }  from '../repositories/sql/cycle-count.repository';
import type { DashboardRepository }   from '../repositories/sql/dashboard.repository';
import type { ReportRepository }      from '../repositories/sql/report.repository';
import type { SettingsRepository }    from '../repositories/sql/settings.repository';
import type { CopyService }           from './copy.service';
import type { CountRoundService }     from './count-round.service';
import type { DoubledSaleService }    from './doubled-sale.service';
import type { OrderListService }      from './order-list.service';
import type { SupplierPaymentService } from './supplier-payment.service';
import type { DueDebt, SupplierDebt, ToDo, Today, UserPublic } from '../types/models';
import { stockCost }                  from '../common/batch-prices';
import { addDaysISO, todayLocalISO }  from '../common/dates';
import { numberSetting }              from '../common/number-settings';
import { STOCK_COUNT_PERMISSIONS, hasAnyPermission, resolvePermissions, type PermissionKey } from '../common/permissions';

/** A drawer that was wrong, or goods that were found: news for so many days, today included. */
const NEWS_DAYS = 3;

/** What a supplier can ask for by tomorrow. */
function dueSoon({ supplier, late_15, late_30, late_more, late_since, next }: SupplierDebt, tomorrow: string): DueDebt[] {
  const isNext = next !== null && next.due_date <= tomorrow;
  const due = late_since ?? (isNext ? next.due_date : null);
  if (!due) return [];
  return [{ supplier_id: supplier?.id ?? null, supplier: supplier?.name ?? null, due, amount: late_15 + late_30 + late_more + (isNext ? next.amount : 0) }];
}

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
  ) {}

  /** Only what this user may see, and where they can do something about it. */
  async getToday(user: UserPublic): Promise<Today> {
    const permissions = resolvePermissions(user);
    const may = (...keys: PermissionKey[]) => hasAnyPermission(user.role, permissions, keys);
    const today = todayLocalISO();
    const [sold, month] = may('finance.view_totals')
      ? [await this.repo.getSold(today, today), await this.repo.getSold(`${today.slice(0, 8)}01`, today)] : [];
    return {
      ...(sold && month && { sold: { today: sold.amount, sales: sold.sales, month: month.amount } }),
      ...(may('inventory.view_costs') && { stock: await this.reports.getStockWorth() }),
      todo: {
        ...(may('inventory.batches.view', 'inventory.expiry_alerts') && await this._expired(may('inventory.view_costs'))),
        ...(may('purchases.view', 'purchases.manage') && { debts: await this._debts(addDaysISO(today, 1)) }),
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

  private async _expired(withCosts: boolean): Promise<Pick<ToDo, 'expired'>> {
    const batches = await this.batches.getExpired();
    const worth = Math.round(batches.reduce((sum, b) => sum + stockCost(b, b.conversion_factor ?? 1), 0));
    return { expired: { batches: batches.length, ...(withCosts && { worth }) } };
  }

  /** Who waits longest comes first. */
  private async _debts(tomorrow: string): Promise<DueDebt[]> {
    return (await this.supplierPayments.getDebts()).flatMap((debt) => dueSoon(debt, tomorrow))
      .sort((a, b) => a.due.localeCompare(b.due) || b.amount - a.amount);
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
