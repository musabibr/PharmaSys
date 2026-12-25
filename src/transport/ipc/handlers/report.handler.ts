import type { IpcRouter }        from '../ipc-router';
import type { ServiceContainer } from '../../../core/services/index';
import type { InventoryValuationFilters, PurchaseReportFilters, StockMovementKind } from '../../../core/types/models';

export function registerReportHandlers(router: IpcRouter, services: ServiceContainer): void {
  router.handle('reports:getDay', async (user, date?: string) => {
    return await services.day.getDay(date, user!);
  }, { permission: 'reports.dashboard' });

  router.handle('reports:getProfit', async (user, from: string, to: string) => {
    return await services.report.getProfit(from, to, user!);
  }, { anyPermission: ['reports.profit_loss', 'reports.cash_flow'] });

  router.handle('reports:reorderRecommendations', async (_user) => {
    return await services.report.getReorderRecommendations();
  }, { anyPermission: ['inventory.reorder', 'inventory.low_stock'] });

  // Frontend sends days param
  router.handle('reports:deadCapital', async (_user, days?: number) => {
    return await services.report.getDeadCapital(days);
  }, { permission: 'inventory.dead_capital' });

  router.handle('reports:inventoryValuation', async (_user, filters?: InventoryValuationFilters) => {
    return await services.report.getInventoryValuation(filters ?? {});
  }, { permission: 'inventory.valuation' });

  router.handle('reports:purchaseReport', async (_user, filters: PurchaseReportFilters) => {
    return await services.report.getPurchaseReport(filters);
  }, { anyPermission: ['purchases.view', 'purchases.manage'] });

  router.handle('reports:stockCheck', async (user, days: number) => {
    return await services.stockCheck.getAll(days, user!);
  }, { anyPermission: ['inventory.stock_ledger', 'inventory.valuation'] });

  router.handle('reports:stockCheckOf', async (user, productId: number, days: number) => {
    return await services.stockCheck.getOne(productId, days, user!);
  }, { anyPermission: ['inventory.stock_ledger', 'inventory.valuation'] });

  router.handle('reports:stockRecords', async (_user, productId: number, kind: StockMovementKind, page: number) => {
    return await services.stockCheck.getRecords(productId, kind, page);
  }, { anyPermission: ['inventory.stock_ledger', 'inventory.valuation'] });

  router.handle('reports:productMovements', async (_user, productId: number) => {
    return await services.report.getProductMovements(productId);
  }, { anyPermission: ['inventory.stock_ledger', 'inventory.valuation'] });

  router.handle('dashboard:getToday', async (user) => {
    return await services.dashboard.getToday(user!);
  }, { permission: 'reports.dashboard' });
}
