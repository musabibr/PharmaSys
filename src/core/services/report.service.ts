import type { ReportRepository }  from '../repositories/sql/report.repository';
import type {
  Profit, ProfitSums, UserPublic,
  ReorderRecommendation, DeadCapitalItem,
  InventoryValuationResult, InventoryValuationFilters,
  PurchaseReport, PurchaseReportFilters,
} from '../types/models';
import type { BaseRepository } from '../repositories/sql/base.repository';
import { periodBefore } from '../common/periods';
import { hasPermission, resolvePermissions, type PermissionKey } from '../common/permissions';
import { Validate } from '../common/validation';
import { ValidationError } from '../types/errors';

const NOTHING: ProfitSums = { sales: 0, cost: 0, losses: 0, expenses: 0, left: 0 };

/** The days added up. */
const sumsOf = (days: ProfitSums[]): ProfitSums => days.reduce((all, day) => ({
  sales: all.sales + day.sales, cost: all.cost + day.cost, losses: all.losses + day.losses, expenses: all.expenses + day.expenses, left: all.left + day.left,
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

  async getReorderRecommendations(): Promise<ReorderRecommendation[]> {
    return await this.repo.getReorderRecommendations();
  }

  async getDeadCapital(daysThreshold = 90): Promise<DeadCapitalItem[]> {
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

  async getInventoryReconciliation(): Promise<any[]> {
    return await this.repo.getInventoryReconciliation();
  }

  /**
   * Per-product stock ledger: purchased vs sold vs returned vs adjusted vs
   * on-hand, with a derived Expected and Variance. Lets the owner audit every
   * product and spot discrepancies (e.g. products corrupted by past CF rescales
   * show Variance ≠ 0). Paginated + filtered server-side — loading the whole
   * catalogue's reconciliation math (several correlated subqueries per
   * product) in one shot doesn't scale past a few hundred products.
   */
  async getProductStockLedger(opts: {
    page?: number; limit?: number; search?: string; onlyVariance?: boolean;
  } = {}): Promise<{
    data: Array<{
      product_id: number; name: string; parent_unit: string; child_unit: string;
      conversion_factor: number; purchased_base: number; sold_base: number;
      returned_base: number; adjusted_removed_base: number; on_hand_base: number;
      expected_base: number; variance_base: number;
    }>;
    total: number;
    page: number;
    limit: number;
    totalPages: number;
    varianceCount: number;
  }> {
    const page = Math.max(1, opts.page ?? 1);
    const limit = Math.min(200, Math.max(1, opts.limit ?? 25));
    const result = await this.repo.getProductStockLedger({
      page, limit, search: opts.search, onlyVariance: opts.onlyVariance,
    });
    return {
      ...result, page, limit,
      totalPages: Math.max(1, Math.ceil(result.total / limit)),
    };
  }

  /** Drill-down: purchases, sales/returns, and adjustments (with reasons) for one product. */
  async getProductMovements(productId: number) {
    Validate.id(productId);
    return await this.repo.getProductMovements(productId);
  }
}
