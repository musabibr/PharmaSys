import { Router } from 'express';
import type { ServiceContainer } from '../../../core/services/index';
import type { InventoryValuationFilters, PurchaseReportFilters } from '../../../core/types/models';
import { requireAuth, requireMicroPerm, requireAnyMicroPerm, requireAdmin } from '../../middleware/auth.middleware';
import { filtersFrom, handle } from '../../middleware/route-helpers';

export function reportRoutes(services: ServiceContainer): Router {
  const router = Router();

  router.get('/dashboard', requireMicroPerm('reports.dashboard'), handle(async (_req, res) => {
    res.json({ data: await services.dashboard.getStats() });
  }));

  router.get('/cash-flow', requireMicroPerm('reports.cash_flow'), handle(async (req, res) => {
    res.json({ data: await services.report.getCashFlow(
      String(req.query.startDate ?? ''), String(req.query.endDate ?? '')
    )});
  }));

  router.get('/profit-loss', requireMicroPerm('reports.profit_loss'), handle(async (req, res) => {
    res.json({ data: await services.report.getProfitLoss(
      String(req.query.startDate ?? ''), String(req.query.endDate ?? '')
    )});
  }));

  router.get('/reorder', requireAnyMicroPerm(['inventory.reorder', 'inventory.low_stock']), handle(async (_req, res) => {
    res.json({ data: await services.report.getReorderRecommendations() });
  }));

  router.get('/dead-capital', requireMicroPerm('inventory.dead_capital'), handle(async (req, res) => {
    res.json({ data: await services.report.getDeadCapital(filtersFrom<{ days?: number }>(req).days) });
  }));

  router.get('/inventory-valuation', requireMicroPerm('inventory.valuation'), handle(async (req, res) => {
    res.json({ data: await services.report.getInventoryValuation(filtersFrom<InventoryValuationFilters>(req)) });
  }));

  router.get('/purchase-report', requireAnyMicroPerm(['purchases.view', 'purchases.manage']), handle(async (req, res) => {
    res.json({ data: await services.report.getPurchaseReport(filtersFrom<PurchaseReportFilters>(req)) });
  }));

  router.get('/inventory-reconciliation', requireAdmin, handle(async (_req, res) => {
    res.json({ data: await services.report.getInventoryReconciliation() });
  }));

  router.get('/product-stock-ledger', requireAnyMicroPerm(['inventory.stock_ledger', 'inventory.valuation']), handle(async (req, res) => {
    res.json({ data: await services.report.getProductStockLedger(filtersFrom(req)) });
  }));

  router.get('/product-movements/:id', requireAnyMicroPerm(['inventory.stock_ledger', 'inventory.valuation']), handle(async (req, res) => {
    res.json({ data: await services.report.getProductMovements(Number(req.params.id)) });
  }));

  return router;
}
