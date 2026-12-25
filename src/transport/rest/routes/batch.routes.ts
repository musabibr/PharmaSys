import { Router } from 'express';
import type { ServiceContainer } from '../../../core/services/index';
import type { AdjustmentFilters, BatchFilters } from '../../../core/types/models';
import { requireMicroPerm, requireAnyMicroPerm, requireAdmin } from '../../middleware/auth.middleware';
import { filtersFrom, handle } from '../../middleware/route-helpers';
import { MAY_UNDO } from '../../own-records';

export function batchRoutes(services: ServiceContainer): Router {
  const router = Router();

  router.get('/', requireMicroPerm('inventory.batches.view'), handle(async (req, res) => {
    res.json({ data: await services.batch.getAll(filtersFrom<BatchFilters>(req)) });
  }));

  router.get('/overview', requireMicroPerm('inventory.batches.view'), handle(async (_req, res) => {
    res.json({ data: await services.batch.getOverview() });
  }));

  router.post('/undo', requireAnyMicroPerm(MAY_UNDO), handle(async (req, res) => {
    await services.batch.undo(req.body.undoId, req.user!.id);
    res.json({ data: { success: true } });
  }));

  // In the hand, although the records say that there is none
  router.post('/found', requireMicroPerm('pos.found'), handle(async (req, res) => {
    const { productId, units, expiry } = req.body;
    res.status(201).json({ data: await services.batch.addFound(productId, units, expiry ?? null, req.user!.id) });
  }));

  router.post('/take-out', requireAnyMicroPerm(['inventory.batches.damage', 'inventory.batches.adjust']), handle(async (req, res) => {
    const { items, reason, type } = req.body;
    res.json({ data: await services.batch.takeOut(items, reason ?? null, type, req.user!.id) });
  }));

  router.get('/available', requireMicroPerm('inventory.batches.view'), handle(async (req, res) => {
    res.json({ data: await services.batch.getAllAvailable(filtersFrom<BatchFilters>(req)) });
  }));

  router.get('/available/:productId', requireAnyMicroPerm(['inventory.batches.view', 'pos.sales']), handle(async (req, res) => {
    res.json({ data: await services.batch.getAvailable(Number(req.params.productId)) });
  }));

  router.get('/returns', requireAnyMicroPerm(['inventory.batches.view', 'inventory.expiry_alerts']), handle(async (req, res) => {
    res.json({ data: await services.batch.getReturns(Number(req.query.months), req.user!) });
  }));

  router.get('/expiring', requireAnyMicroPerm(['inventory.batches.view', 'inventory.expiry_alerts']), handle(async (req, res) => {
    res.json({ data: await services.batch.getExpiring(Number(req.query.days ?? 30)) });
  }));

  router.get('/expired', requireAnyMicroPerm(['inventory.batches.view', 'inventory.expiry_alerts']), handle(async (_req, res) => {
    res.json({ data: await services.batch.getExpired() });
  }));

  router.get('/by-product/:productId', requireMicroPerm('inventory.batches.view'), handle(async (req, res) => {
    res.json({ data: await services.batch.getByProduct(Number(req.params.productId)) });
  }));

  router.get('/adjustments', requireAnyMicroPerm(['inventory.batches.view', 'inventory.batches.damage', 'inventory.batches.adjust']), handle(async (req, res) => {
    res.json({ data: await services.batch.getAdjustments(filtersFrom<AdjustmentFilters>(req)) });
  }));

  router.get('/:id/delete-info', requireAdmin, handle(async (req, res) => {
    res.json({ data: await services.batch.getBatchDeleteInfo(Number(req.params.id)) });
  }));

  router.get('/:id', requireMicroPerm('inventory.batches.view'), handle(async (req, res) => {
    res.json({ data: await services.batch.getById(Number(req.params.id)) });
  }));

  router.post('/', requireMicroPerm('inventory.batches.manage'), handle(async (req, res) => {
    res.status(201).json({ data: await services.batch.create(req.body, req.user!.id) });
  }));

  router.post('/update-prices', requireMicroPerm('inventory.batches.manage'), handle(async (req, res) => {
    const { productId, sellingPriceParent, sellingPriceChild } = req.body;
    res.json({
      data: await services.batch.updateSellingPricesByProduct(
        Number(productId),
        Number(sellingPriceParent),
        sellingPriceChild != null ? Number(sellingPriceChild) : null,
        req.user!.id,
      ),
    });
  }));

  router.post('/price-update/preview', requireMicroPerm('inventory.batches.manage'), handle(async (req, res) => {
    res.json({ data: await services.batch.previewBulkPriceUpdate(req.body) });
  }));

  router.post('/price-update/apply', requireMicroPerm('inventory.batches.manage'), handle(async (req, res) => {
    res.json({ data: await services.batch.applyBulkPriceUpdate(req.body, req.user!.id) });
  }));

  router.post('/price-update/manual', requireMicroPerm('inventory.batches.manage'), handle(async (req, res) => {
    res.json({ data: await services.batch.applyManualPriceUpdate(req.body, req.user!.id) });
  }));

  router.post('/bulk-delete', requireAdmin, handle(async (req, res) => {
    res.json({ data: await services.batch.bulkDeleteBatches(req.body.ids, req.user!.id) });
  }));

  router.put('/:id', requireMicroPerm('inventory.batches.manage'), handle(async (req, res) => {
    res.json({ data: await services.batch.update(Number(req.params.id), req.body, req.user!.id) });
  }));

  router.post('/:id/damage', requireAnyMicroPerm(['inventory.batches.damage', 'inventory.batches.adjust']), handle(async (req, res) => {
    const { quantityBase, reason, type } = req.body;
    res.json({ data: await services.batch.reportDamage(Number(req.params.id), quantityBase, reason ?? null, type, req.user!.id) });
  }));

  router.post('/adjustments/:id/reverse', requireAdmin, handle(async (req, res) => {
    await services.batch.reverseAdjustment(Number(req.params.id), req.user!.id);
    res.json({ data: { success: true } });
  }));

  return router;
}
