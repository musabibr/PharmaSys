import type { IpcRouter }        from '../ipc-router';
import type { ServiceContainer } from '../../../core/services/index';
import type { CreateBatchInput, UpdateBatchInput, AdjustmentFilters, AdjustmentType, BatchFilters, BulkPriceUpdateOptions, ManualPriceUpdateItem } from '../../../core/types/models';
import { MAY_UNDO } from '../../own-records';

export function registerBatchHandlers(router: IpcRouter, services: ServiceContainer): void {
  router.handle('batches:getByProduct', async (_user, productId: number) => {
    return await services.batch.getByProduct(productId);
  }, { permission: 'inventory.batches.view' });

  // Frontend uses batches:getAvailable (single product) and batches:getAllAvailable (all with filters)
  // Accessible to POS users (need available stock for sales) and inventory viewers
  router.handle('batches:getAvailable', async (_user, productId: number) => {
    return await services.batch.getAvailable(productId);
  }, { anyPermission: ['inventory.batches.view', 'pos.sales'] });

  router.handle('batches:getAllAvailable', async (_user, filters?: BatchFilters) => {
    return await services.batch.getAllAvailable(filters ?? {});
  }, { permission: 'inventory.batches.view' });

  router.handle('batches:create', async (user, data: CreateBatchInput) => {
    return await services.batch.create(data, user!.id);
  }, { permission: 'inventory.batches.manage' });

  router.handle('batches:update', async (user, payload: { id: number; data: Partial<UpdateBatchInput> }) => {
    return await services.batch.update(payload.id, payload.data, user!.id);
  }, { permission: 'inventory.batches.manage' });

  router.handle('batches:getReturns', async (user, months: number) => {
    return await services.batch.getReturns(months, user!);
  }, { anyPermission: ['inventory.batches.view', 'inventory.expiry_alerts'] });

  router.handle('batches:getExpiring', async (_user, days: number) => {
    return await services.batch.getExpiring(days);
  }, { anyPermission: ['inventory.batches.view', 'inventory.expiry_alerts'] });

  router.handle('batches:getExpired', async (_user) => {
    return await services.batch.getExpired();
  }, { anyPermission: ['inventory.batches.view', 'inventory.expiry_alerts'] });

  // Frontend uses inventory:reportDamage (not batches:reportDamage)
  // Payload: { batchId, quantity, reason, type }
  router.handle('inventory:reportDamage', async (user, payload: {
    batchId: number;
    quantity: number;
    reason?: string;
    type: AdjustmentType;
  }) => {
    return await services.batch.reportDamage(payload.batchId, payload.quantity, payload.reason ?? null, payload.type, user!.id);
  }, { anyPermission: ['inventory.batches.damage', 'inventory.batches.adjust'] });

  router.handle('inventory:takeOut', async (user, payload: {
    items: Array<{ batch_id: number; quantity_base: number }>;
    reason?: string;
    type: AdjustmentType;
  }) => {
    return await services.batch.takeOut(payload.items, payload.reason ?? null, payload.type, user!.id);
  }, { anyPermission: ['inventory.batches.damage', 'inventory.batches.adjust'] });

  router.handle('batches:getOverview', async () => {
    return await services.batch.getOverview();
  }, { permission: 'inventory.batches.view' });

  // Only what the same user has just done.
  router.handle('batches:undo', async (user, undoId: string) => {
    await services.batch.undo(undoId, user!.id);
    return { success: true };
  }, { anyPermission: MAY_UNDO });

  // In the hand, although the records say that there is none
  router.handle('batches:addFound', async (user, payload: { productId: number; units: number; expiry?: string | null }) => {
    return await services.batch.addFound(payload.productId, payload.units, payload.expiry ?? null, user!.id);
  }, { permission: 'pos.found' });

  // Frontend uses inventory:getAdjustments (not batches:getAdjustments)
  router.handle('inventory:getAdjustments', async (_user, filters?: AdjustmentFilters) => {
    return await services.batch.getAdjustments(filters ?? {});
  }, { anyPermission: ['inventory.batches.view', 'inventory.batches.damage', 'inventory.batches.adjust'] });

  router.handle('inventory:reverseAdjustment', async (user, id: number) => {
    await services.batch.reverseAdjustment(id, user!.id);
    return { success: true };
  }, { adminOnly: true });

  router.handle('batches:updatePricesByProduct', async (user, payload: { productId: number; sellingPriceParent: number; sellingPriceChild?: number }) => {
    return await services.batch.updateSellingPricesByProduct(
      payload.productId, payload.sellingPriceParent, payload.sellingPriceChild ?? null, user!.id
    );
  }, { permission: 'inventory.batches.manage' });

  router.handle('batches:previewBulkPriceUpdate', async (_user, opts: BulkPriceUpdateOptions) => {
    return await services.batch.previewBulkPriceUpdate(opts);
  }, { permission: 'inventory.batches.manage' });

  router.handle('batches:applyBulkPriceUpdate', async (user, opts: BulkPriceUpdateOptions) => {
    return await services.batch.applyBulkPriceUpdate(opts, user!.id);
  }, { permission: 'inventory.batches.manage' });

  router.handle('batches:applyManualPriceUpdate', async (user, items: ManualPriceUpdateItem[]) => {
    return await services.batch.applyManualPriceUpdate(items, user!.id);
  }, { permission: 'inventory.batches.manage' });

  router.handle('batches:bulkDelete', async (user, ids: number[]) => {
    return await services.batch.bulkDeleteBatches(ids, user!.id);
  }, { adminOnly: true });

  router.handle('batches:getDeleteInfo', async (_user, id: number) => {
    return await services.batch.getBatchDeleteInfo(id);
  }, { adminOnly: true });
}
