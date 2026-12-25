import type { IpcRouter }        from '../ipc-router';
import type { ServiceContainer } from '../../../core/services/index';
import type { CreateProductInput, UpdateProductInput, BulkCreateProductInput, MergeOptions, ProductFilters, StockListFilters } from '../../../core/types/models';
import { assertImportAllowed } from '../../../core/common/product-permissions';

export function registerProductHandlers(router: IpcRouter, services: ServiceContainer): void {
  // Read-only — any authenticated user can browse products (needed for POS)
  router.handle('products:getAll', async (_user, search?: string) => {
    return await services.product.getAll(search);
  });

  router.handle('products:getList', async (_user, filters?: ProductFilters) => {
    return await services.product.getList(filters ?? {});
  });

  router.handle('products:getStockList', async (user, filters?: StockListFilters) => {
    return await services.product.getStockList(filters ?? {}, user!);
  }, { permission: 'inventory.products.view' });

  router.handle('products:getById', async (_user, id: number) => {
    return await services.product.getById(id);
  });

  router.handle('products:search', async (_user, query: string) => {
    return await services.product.search(query);
  });

  router.handle('products:findByBarcode', async (_user, barcode: string) => {
    return await services.product.findByBarcode(barcode) ?? null;
  });

  router.handle('products:getReplacements', async (_user, id: number) => {
    return await services.product.getReplacements(id);
  });
  router.handle('products:create', async (user, data: CreateProductInput) => {
    return await services.product.create(data, user!.id);
  }, { permission: 'inventory.products.manage' });

  router.handle('products:update', async (user, payload: { id: number; data: UpdateProductInput }) => {
    return await services.product.update(payload.id, payload.data, user!.id);
  }, { permission: 'inventory.products.manage' });

  router.handle('products:delete', async (user, id: number) => {
    await services.product.delete(id, user!.id);
    return { success: true };
  }, { permission: 'inventory.products.delete' });

  router.handle('products:bulkCreate', async (user, items: BulkCreateProductInput[]) => {
    assertImportAllowed(user!, items);
    return await services.product.bulkCreate(items, user!.id);
  }, { permission: 'inventory.products.bulk_import' });

  router.handle('products:getDeleteInfo', async (_user, id: number) => {
    return await services.product.getDeleteInfo(id);
  }, { permission: 'inventory.products.delete' });

  // Products that were entered twice
  router.handle('products:getLookAlikes', async (_user, ids?: [number, number]) => {
    return await services.productMerge.getLookAlikes(ids);
  }, { permission: 'inventory.products.manage' });

  router.handle('products:markDifferent', async (user, payload: { firstId: number; secondId: number; different: boolean }) => {
    await services.productMerge.markDifferent(payload.firstId, payload.secondId, payload.different, user!.id);
    return { success: true };
  }, { permission: 'inventory.products.manage' });

  router.handle('products:getMerges', async () => {
    return await services.productMerge.getMerges();
  }, { permission: 'inventory.products.manage' });

  router.handle('products:merge', async (user, payload: { keepId: number; goneId: number; options?: MergeOptions }) => {
    return await services.productMerge.merge(payload.keepId, payload.goneId, payload.options ?? {}, user!.id);
  }, { permission: 'inventory.products.manage' });

  router.handle('products:unmerge', async (user, mergeId: number) => {
    await services.productMerge.undo(mergeId, user!.id);
    return { success: true };
  }, { permission: 'inventory.products.manage' });

  router.handle('products:bulkDelete', async (user, ids: number[]) => {
    return await services.product.bulkDelete(ids, user!.id);
  }, { permission: 'inventory.products.delete' });
}
