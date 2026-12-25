import { Router } from 'express';
import type { ServiceContainer } from '../../../core/services/index';
import type { ProductFilters, StockListFilters } from '../../../core/types/models';
import { assertImportAllowed } from '../../../core/common/product-permissions';
import { requireAuth, requireMicroPerm } from '../../middleware/auth.middleware';
import { filtersFrom, handle } from '../../middleware/route-helpers';

export function productRoutes(services: ServiceContainer): Router {
  const router = Router();

  // Read-only — any authenticated user can browse products (needed for POS)
  router.get('/', requireAuth, handle(async (req, res) => {
    res.json({ data: await services.product.getAll(req.query.search as string | undefined) });
  }));

  router.get('/list', requireAuth, handle(async (req, res) => {
    res.json({ data: await services.product.getList(filtersFrom<ProductFilters>(req)) });
  }));

  router.get('/stock-list', requireMicroPerm('inventory.products.view'), handle(async (req, res) => {
    res.json({ data: await services.product.getStockList(filtersFrom<StockListFilters>(req), req.user!) });
  }));

  router.get('/search', requireAuth, handle(async (req, res) => {
    res.json({ data: await services.product.search(String(req.query.q ?? '')) });
  }));

  router.get('/barcode/:barcode', requireAuth, handle(async (req, res) => {
    const product = await services.product.findByBarcode(String(req.params.barcode));
    res.json({ data: product ?? null });
  }));

  // Products that were entered twice
  router.get('/look-alikes', requireMicroPerm('inventory.products.manage'), handle(async (req, res) => {
    const { first, second } = req.query;
    res.json({ data: await services.productMerge.getLookAlikes(first && second ? [Number(first), Number(second)] : undefined) });
  }));

  router.post('/look-alikes/different', requireMicroPerm('inventory.products.manage'), handle(async (req, res) => {
    await services.productMerge.markDifferent(req.body.firstId, req.body.secondId, req.body.different === true, req.user!.id);
    res.json({ data: { success: true } });
  }));

  router.get('/merges', requireMicroPerm('inventory.products.manage'), handle(async (_req, res) => {
    res.json({ data: await services.productMerge.getMerges() });
  }));

  router.post('/merges', requireMicroPerm('inventory.products.manage'), handle(async (req, res) => {
    res.status(201).json({ data: await services.productMerge.merge(req.body.keepId, req.body.goneId, req.body.options ?? {}, req.user!.id) });
  }));

  router.post('/merges/:id/undo', requireMicroPerm('inventory.products.manage'), handle(async (req, res) => {
    await services.productMerge.undo(Number(req.params.id), req.user!.id);
    res.json({ data: { success: true } });
  }));

  router.get('/:id', requireAuth, handle(async (req, res) => {
    res.json({ data: await services.product.getById(Number(req.params.id)) });
  }));

  router.post('/', requireMicroPerm('inventory.products.manage'), handle(async (req, res) => {
    res.status(201).json({ data: await services.product.create(req.body, req.user!.id) });
  }));

  router.put('/:id', requireMicroPerm('inventory.products.manage'), handle(async (req, res) => {
    res.json({ data: await services.product.update(Number(req.params.id), req.body, req.user!.id) });
  }));

  router.delete('/:id', requireMicroPerm('inventory.products.delete'), handle(async (req, res) => {
    await services.product.delete(Number(req.params.id), req.user!.id);
    res.json({ data: { success: true } });
  }));

  router.get('/:id/replacements', requireAuth, handle(async (req, res) => {
    res.json({ data: await services.product.getReplacements(Number(req.params.id)) });
  }));
  router.post('/bulk', requireMicroPerm('inventory.products.bulk_import'), handle(async (req, res) => {
    assertImportAllowed(req.user!, req.body);
    res.status(201).json({ data: await services.product.bulkCreate(req.body, req.user!.id) });
  }));

  router.get('/:id/delete-info', requireMicroPerm('inventory.products.delete'), handle(async (req, res) => {
    res.json({ data: await services.product.getDeleteInfo(Number(req.params.id)) });
  }));

  router.post('/bulk-delete', requireMicroPerm('inventory.products.delete'), handle(async (req, res) => {
    res.json({ data: await services.product.bulkDelete(req.body.ids, req.user!.id) });
  }));

  return router;
}
