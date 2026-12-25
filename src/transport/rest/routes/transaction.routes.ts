import { Router } from 'express';
import type { ServiceContainer } from '../../../core/services/index';
import type { ProductSaleFilters, TransactionFilters } from '../../../core/types/models';
import { requireAdmin, requireAuth, requireMicroPerm } from '../../middleware/auth.middleware';
import { filtersFrom, handle } from '../../middleware/route-helpers';
import { saleRights } from '../../../core/common/sale-permissions';
import * as own from '../../own-records';

export function transactionRoutes(services: ServiceContainer): Router {
  const router = Router();

  router.get('/', requireAuth, handle(async (req, res) => {
    res.json({ data: await own.getTransactions(services, req.user!, filtersFrom<TransactionFilters>(req)) });
  }));

  router.get('/doubled', requireAdmin, handle(async (_req, res) => {
    res.json({ data: await services.doubledSale.getAll() });
  }));

  router.post('/doubled/cancel', requireAdmin, handle(async (req, res) => {
    res.json({ data: await services.doubledSale.cancel(req.body.pairs, req.user!.id) });
  }));

  router.post('/doubled/real', requireAdmin, handle(async (req, res) => {
    await services.doubledSale.setReal(req.body.pairs, req.body.real, req.user!.id);
    res.json({ data: { success: true } });
  }));

  // Before /:id, which would take "by-product" for an id.
  router.get('/by-product', requireMicroPerm('inventory.batches.view'), handle(async (req, res) => {
    res.json({ data: await services.transaction.getSalesByProduct(filtersFrom<ProductSaleFilters>(req)) });
  }));

  router.get('/by-cart/:cart', requireMicroPerm('pos.sales'), handle(async (req, res) => {
    res.json({ data: await services.transaction.getByCart(String(req.params.cart), req.user!.id) });
  }));

  router.get('/for-return', requireAuth, handle(async (req, res) => {
    res.json({ data: await own.findForReturn(services, req.user!, String(req.query.q ?? '')) });
  }));

  router.get('/:id', requireAuth, handle(async (req, res) => {
    res.json({ data: await own.getTransaction(services, req.user!, Number(req.params.id)) });
  }));

  router.post('/sale', requireMicroPerm('pos.sales'), handle(async (req, res) => {
    const user = req.user!;
    res.status(201).json({ data: await services.transaction.createSale(req.body, user.id, user.role, saleRights(user)) });
  }));

  router.post('/return', requireAuth, handle(async (req, res) => {
    res.status(201).json({ data: await own.createReturn(services, req.user!, req.body) });
  }));

  router.get('/:id/for-return', requireAuth, handle(async (req, res) => {
    res.json({ data: await own.getForReturn(services, req.user!, Number(req.params.id)) });
  }));

  router.post('/:id/void', requireMicroPerm('finance.transactions.void'), handle(async (req, res) => {
    const txn = await services.transaction.voidTransaction(Number(req.params.id), req.body.reason, req.user!.id, req.body.force, req.user!.role);
    res.json({ data: { success: true, restored_items: txn.items?.length ?? 0 } });
  }));

  return router;
}
