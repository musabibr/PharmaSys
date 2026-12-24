import { Router } from 'express';
import type { ServiceContainer } from '../../../core/services/index';
import { requireAnyMicroPerm, requireAuth } from '../../middleware/auth.middleware';
import { filtersFrom, handle } from '../../middleware/route-helpers';

/** Everybody may write on the list. What of it one may change is up to the service. */
export function orderListRoutes(services: ServiceContainer): Router {
  const router = Router();

  router.get('/', requireAuth, handle(async (_req, res) => {
    res.json({ data: await services.orderList.getAll() });
  }));

  router.get('/low', requireAuth, handle(async (_req, res) => {
    res.json({ data: await services.orderList.getLow() });
  }));

  router.get('/arrived', requireAnyMicroPerm(['purchases.view', 'purchases.manage']), handle(async (req, res) => {
    res.json({ data: await services.orderList.getArrived(filtersFrom<{ page?: number; limit?: number }>(req)) });
  }));

  router.post('/', requireAuth, handle(async (req, res) => {
    res.status(201).json({ data: await services.orderList.add(req.body, req.user!.id) });
  }));

  router.post('/many', requireAuth, handle(async (req, res) => {
    res.status(201).json({ data: await services.orderList.addMany(req.body?.product_ids, req.user!.id) });
  }));

  router.put('/:id', requireAuth, handle(async (req, res) => {
    res.json({ data: await services.orderList.update(Number(req.params.id), req.body, req.user!) });
  }));

  router.delete('/:id', requireAuth, handle(async (req, res) => {
    res.json({ data: await services.orderList.remove(Number(req.params.id), req.user!) });
  }));

  router.post('/:id/restore', requireAuth, handle(async (req, res) => {
    res.json({ data: await services.orderList.restore(Number(req.params.id), req.user!) });
  }));

  return router;
}
