import type { IpcRouter } from '../ipc-router';
import type { ServiceContainer } from '../../../core/services/index';
import type { CountEntry, CreateCycleCountInput, FinishCount } from '../../../core/types/models';
import { STOCK_COUNT_PERMISSIONS } from '../../../core/common/permissions';

export function registerCycleCountHandlers(router: IpcRouter, services: ServiceContainer): void {
  const view = { permission: 'inventory.batches.view' } as const;
  const count = { anyPermission: STOCK_COUNT_PERMISSIONS };

  router.handle('cycleCounts:getAll', async () => {
    return await services.cycleCount.getAll();
  }, view);

  router.handle('cycleCounts:getProducts', async () => {
    return await services.cycleCount.getProducts();
  }, view);

  router.handle('cycleCounts:getById', async (_user, id: number) => {
    return await services.cycleCount.getById(id);
  }, view);

  router.handle('cycleCounts:create', async (user, payload: CreateCycleCountInput) => {
    return await services.cycleCount.create(payload, user!.id);
  }, count);

  router.handle('cycleCounts:start', async (user, id: number, productIds?: number[]) => {
    return await services.cycleCount.start(id, user!.id, productIds);
  }, count);

  router.handle('cycleCounts:addProducts', async (user, id: number, productIds: number[]) => {
    return await services.cycleCount.addProducts(id, productIds, user!.id);
  }, count);

  router.handle('cycleCounts:recordCount', async (user, payload: { itemId: number; counted_quantity: number } & CountEntry) => {
    return await services.cycleCount.recordCount(payload.itemId, payload.counted_quantity, user!.id, { add: payload.add === true, known: payload.known, at: payload.at });
  }, count);

  router.handle('cycleCounts:confirmCount', async (user, payload: { itemId: number; counted_quantity: number } & Pick<CountEntry, 'known'>) => {
    return await services.cycleCount.confirmCount(payload.itemId, payload.counted_quantity, user!.id, { known: payload.known });
  }, count);

  router.handle('cycleCounts:clearCount', async (user, itemId: number) => {
    return await services.cycleCount.clearCount(itemId, user!.id);
  }, count);

  router.handle('cycleCounts:complete', async (user, id: number, how: FinishCount) => {
    return await services.cycleCount.complete(id, how, user!.id);
  }, count);

  router.handle('cycleCounts:cancel', async (user, id: number) => {
    return await services.cycleCount.cancel(id, user!.id);
  }, count);

  router.handle('cycleCounts:reopen', async (user, id: number) => {
    return await services.cycleCount.reopen(id, user!.id);
  }, count);
}
