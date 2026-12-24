import { Router } from 'express';
import type { ServiceContainer } from '../../../core/services/index';
import { STOCK_COUNT_PERMISSIONS } from '../../../core/common/permissions';
import { requireAdmin, requireAnyMicroPerm, requireMicroPerm } from '../../middleware/auth.middleware';
import { handle }           from '../../middleware/route-helpers';

export function createCycleCountRoutes(services: ServiceContainer): Router {
  const router = Router();
  const view = requireMicroPerm('inventory.batches.view');
  const count = requireAnyMicroPerm(STOCK_COUNT_PERMISSIONS);

  router.get('/', view, handle(async (_req, res) => {
    res.json({ data: await services.cycleCount.getAll() });
  }));

  router.get('/products', view, handle(async (_req, res) => {
    res.json({ data: await services.cycleCount.getProducts() });
  }));

  router.get('/:id', view, handle(async (req, res) => {
    res.json({ data: await services.cycleCount.getById(Number(req.params.id)) });
  }));

  router.post('/', count, handle(async (req, res) => {
    res.status(201).json({ data: await services.cycleCount.create(req.body, req.user!.id) });
  }));

  router.post('/daily', count, handle(async (req, res) => {
    res.json({ data: await services.cycleCount.startDaily(req.body?.name, req.user!.id) });
  }));

  router.post('/:id/start', count, handle(async (req, res) => {
    res.json({ data: await services.cycleCount.start(Number(req.params.id), req.user!.id, req.body?.productIds) });
  }));

  router.post('/:id/products', count, handle(async (req, res) => {
    res.json({ data: await services.cycleCount.addProducts(Number(req.params.id), req.body?.productIds, req.user!.id) });
  }));

  router.post('/items/:itemId', count, handle(async (req, res) => {
    const { counted_quantity, add, known, at } = req.body;
    res.json({ data: await services.cycleCount.recordCount(Number(req.params.itemId), counted_quantity, req.user!.id, { add: add === true, known, at }) });
  }));

  router.post('/items/:itemId/confirm', count, handle(async (req, res) => {
    const { counted_quantity, known } = req.body;
    res.json({ data: await services.cycleCount.confirmCount(Number(req.params.itemId), counted_quantity, req.user!.id, { known }) });
  }));

  router.post('/items/:itemId/clear', count, handle(async (req, res) => {
    res.json({ data: await services.cycleCount.clearCount(Number(req.params.itemId), req.user!.id) });
  }));

  router.delete('/items/:itemId', count, handle(async (req, res) => {
    await services.cycleCount.removeItem(Number(req.params.itemId), req.user!.id);
    res.json({});
  }));

  router.post('/items/:itemId/add-to-earlier', count, handle(async (req, res) => {
    res.json({ data: await services.cycleCount.addToEarlier(Number(req.params.itemId), req.user!.id) });
  }));

  router.post('/items/:itemId/correct', requireAdmin, handle(async (req, res) => {
    res.json({ data: await services.cycleCount.correct(Number(req.params.itemId), req.body?.quantity, req.user!.id) });
  }));

  router.post('/:id/assign', requireAdmin, handle(async (req, res) => {
    res.json({ data: await services.cycleCount.assign(Number(req.params.id), req.body?.to ?? null, req.user!.id) });
  }));

  router.post('/:id/complete', count, handle(async (req, res) => {
    res.json({ data: await services.cycleCount.complete(Number(req.params.id), req.body, req.user!.id) });
  }));

  router.post('/:id/cancel', count, handle(async (req, res) => {
    res.json({ data: await services.cycleCount.cancel(Number(req.params.id), req.user!.id) });
  }));

  router.post('/:id/reopen', count, handle(async (req, res) => {
    res.json({ data: await services.cycleCount.reopen(Number(req.params.id), req.user!.id, req.user!.role) });
  }));

  return router;
}
