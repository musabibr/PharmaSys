import { Router } from 'express';
import type { ServiceContainer } from '../../../core/services/index';
import type { InventoryValuationFilters, PurchaseReportFilters, StockMovementKind } from '../../../core/types/models';
import { requireMicroPerm, requireAnyMicroPerm } from '../../middleware/auth.middleware';
import { filtersFrom, handle } from '../../middleware/route-helpers';

export function reportRoutes(services: ServiceContainer): Router {
  const router = Router();

  router.get('/today', requireMicroPerm('reports.dashboard'), handle(async (req, res) => {
    res.json({ data: await services.dashboard.getToday(req.user!) });
  }));

  router.get('/day', requireMicroPerm('reports.dashboard'), handle(async (req, res) => {
    res.json({ data: await services.day.getDay(filtersFrom<{ date?: string }>(req).date, req.user!) });
  }));

  router.get('/profit', requireAnyMicroPerm(['reports.profit_loss', 'reports.cash_flow']), handle(async (req, res) => {
    res.json({ data: await services.report.getProfit(String(req.query.from ?? ''), String(req.query.to ?? ''), req.user!) });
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

  router.get('/stock-check', requireAnyMicroPerm(['inventory.stock_ledger', 'inventory.valuation']), handle(async (req, res) => {
    res.json({ data: await services.stockCheck.getAll(Number(req.query.days), req.user!) });
  }));

  router.get('/stock-check/:id', requireAnyMicroPerm(['inventory.stock_ledger', 'inventory.valuation']), handle(async (req, res) => {
    res.json({ data: await services.stockCheck.getOne(Number(req.params.id), Number(req.query.days), req.user!) });
  }));

  router.get('/stock-check/:id/records', requireAnyMicroPerm(['inventory.stock_ledger', 'inventory.valuation']), handle(async (req, res) => {
    const { kind, page } = filtersFrom<{ kind: StockMovementKind; page: number }>(req);
    res.json({ data: await services.stockCheck.getRecords(Number(req.params.id), kind, page) });
  }));

  router.get('/product-movements/:id', requireAnyMicroPerm(['inventory.stock_ledger', 'inventory.valuation']), handle(async (req, res) => {
    res.json({ data: await services.report.getProductMovements(Number(req.params.id)) });
  }));

  return router;
}
