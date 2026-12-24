import { Router } from 'express';
import type { ServiceContainer } from '../../../core/services/index';
import type { PurchaseOrderFilters } from '../../../core/services/purchase-order.service';
import { requireAnyMicroPerm } from '../../middleware/auth.middleware';
import { filtersFrom, handle } from '../../middleware/route-helpers';

export function purchaseOrderRoutes(services: ServiceContainer): Router {
  const router = Router();
  const canView = requireAnyMicroPerm(['purchases.view', 'purchases.manage']);

  router.get('/', canView, handle(async (req, res) => {
    res.json({ data: await services.purchaseOrder.list(filtersFrom<PurchaseOrderFilters>(req)) });
  }));

  router.get('/:id', canView, handle(async (req, res) => {
    res.json({ data: await services.purchaseOrder.getById(Number(req.params.id)) });
  }));

  return router;
}
