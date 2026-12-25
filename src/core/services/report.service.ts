import { HARDLY_SOLD_DAYS } from '../common/constants';
import type { ReportRepository }  from '../repositories/sql/report.repository';
import type {
  Profit, ProfitSums, UserPublic,
  DeadCapitalItem, ProductMovements,
  InventoryValuationResult, InventoryValuationFilters,
  PurchaseReport, PurchaseReportFilters,
} from '../types/models';
import type { BaseRepository } from '../repositories/sql/base.repository';
import { periodBefore } from '../common/periods';
import { hasPermission, resolvePermissions, type PermissionKey } from '../common/permissions';
import { Validate } from '../common/validation';
import { ValidationError } from '../types/errors';

const NOTHING: ProfitSums = { sales: 0, returned: 0, cost: 0, losses: 0, expenses: 0, left: 0 };

/** The days added up. */
const sumsOf = (days: ProfitSums[]): ProfitSums => days.reduce((all, day) => ({
  sales: all.sales + day.sales, returned: all.returned + day.returned, cost: all.cost + day.cost, losses: all.losses + day.losses, expenses: all.expenses + day.expenses, left: all.left + day.left,
}), NOTHING);

export class ReportService {
  constructor(
    private readonly repo: ReportRepository,
    private readonly base: BaseRepository,
  ) {}

  /** What was earned on these days and what is left of it, all from one moment, with the details this user may see. */
  async getProfit(from: string, to: string, user: UserPublic): Promise<Profit> {
    Validate.dateString(from, 'Start date');
    Validate.dateString(to,   'End date');
    if (from > to) throw new ValidationError('The first day is after the last one', 'date');
    const permissions = resolvePermissions(user);
    const may = (key: PermissionKey) => hasPermission(user.role, permissions, key);

    return await this.base.inTransaction(async () => {
      const days = await this.repo.getProfitDays(from, to);
      const before = periodBefore({ from, to });
      const daysBefore = await this.repo.getProfitDays(before.from, before.to);
      const { sales, left } = sumsOf(daysBefore);
      return {
        from, to, ...sumsOf(days),
        before: daysBefore.length > 0 ? { ...before, sales, left } : null,
        ...(may('reports.profit_loss') && {
          days, products: await this.repo.getProfitProducts(from, to), expense_kinds: await this.repo.getExpenseKinds(from, to),
        }),
        ...(may('reports.cash_flow') && {
          money: await this.repo.getMoneyMoved(from, to), payments: await this.repo.getPaymentMethods(from, to),
        }),
      };
    });
  }

  async getDeadCapital(daysThreshold = HARDLY_SOLD_DAYS): Promise<DeadCapitalItem[]> {
    return await this.repo.getDeadCapital(daysThreshold);
  }

  async getInventoryValuation(filters: InventoryValuationFilters = {}): Promise<InventoryValuationResult> {
    return await this.repo.getInventoryValuation(filters);
  }

  async getPurchaseReport(filters: PurchaseReportFilters): Promise<PurchaseReport> {
    Validate.dateString(filters.start_date, 'Start date');
    Validate.dateString(filters.end_date, 'End date');
    return await this.repo.getPurchaseReport(filters);
  }

  /** Everything that moved the stock of a product, with what it cost only for those who may know. */
  async getProductMovements(productId: number, user: UserPublic): Promise<ProductMovements> {
    const movements = await this.repo.getProductMovements(Validate.id(productId));
    if (hasPermission(user.role, resolvePermissions(user), 'inventory.view_costs')) return movements;
    return { ...movements, purchases: movements.purchases.map(({ cost_per_parent, line_total, ...delivery }) => delivery) };
  }
}
