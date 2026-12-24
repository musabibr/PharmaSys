import { Router } from 'express';
import type { ServiceContainer } from '../../../core/services/index';
import { STOCK_COUNT_PERMISSIONS } from '../../../core/common/permissions';
import { requireAdmin, requireAnyMicroPerm, requireMicroPerm } from '../../middleware/auth.middleware';
import { handle }           from '../../middleware/route-helpers';

/** Full stock counts, cut into parts. */
export function createCountRoundRoutes(services: ServiceContainer): Router {
  const router = Router();
  const view = requireMicroPerm('inventory.batches.view');
  const count = requireAnyMicroPerm(STOCK_COUNT_PERMISSIONS);

  router.get('/', view, handle(async (_req, res) => {
    res.json({ data: await services.countRound.getAll() });
  }));

  router.get('/parts/:partId', view, handle(async (req, res) => {
    res.json({ data: await services.countRound.getPart(Number(req.params.partId)) });
  }));

  router.get('/:id', view, handle(async (req, res) => {
    res.json({ data: await services.countRound.getById(Number(req.params.id)) });
  }));

  router.get('/:id/items', view, handle(async (req, res) => {
    res.json({ data: await services.countRound.getItems(Number(req.params.id)) });
  }));

  router.post('/', count, handle(async (req, res) => {
    res.status(201).json({ data: await services.countRound.create(req.body, req.user!) });
  }));

  router.put('/:id', count, handle(async (req, res) => {
    res.json({ data: await services.countRound.change(Number(req.params.id), req.body, req.user!) });
  }));

  router.post('/:id/open-part', count, handle(async (req, res) => {
    res.json({ data: await services.countRound.openPart(Number(req.params.id), req.body?.partId ?? null, req.user!) });
  }));

  router.post('/:id/walk', count, handle(async (req, res) => {
    res.json({ data: await services.countRound.walk(Number(req.params.id), req.user!) });
  }));

  router.post('/parts/:partId/again', requireAdmin, handle(async (req, res) => {
    await services.countRound.countAgain(Number(req.params.partId), req.body?.again !== false, req.user!);
    res.json({});
  }));

  router.post('/:id/absent', count, handle(async (req, res) => {
    res.json({ data: await services.countRound.setAbsent(Number(req.params.id), req.body?.productIds, req.body?.absent !== false, req.user!) });
  }));

  router.post('/:id/look-again', count, handle(async (req, res) => {
    res.json({ data: await services.countRound.lookAgain(Number(req.params.id), req.body?.productIds, req.body?.again !== false, req.user!) });
  }));

  router.post('/:id/finish', count, handle(async (req, res) => {
    res.json({ data: await services.countRound.finish(Number(req.params.id), req.user!) });
  }));

  router.post('/:id/reopen', requireAdmin, handle(async (req, res) => {
    res.json({ data: await services.countRound.reopen(Number(req.params.id), req.user!) });
  }));

  return router;
}
