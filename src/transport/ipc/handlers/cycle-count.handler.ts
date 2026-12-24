import type { IpcRouter } from '../ipc-router';
import type { ServiceContainer } from '../../../core/services/index';
import type { CountEntry, CountRoundInput, CreateCycleCountInput, FinishCount } from '../../../core/types/models';
import { STOCK_COUNT_PERMISSIONS } from '../../../core/common/permissions';

export function registerCycleCountHandlers(router: IpcRouter, services: ServiceContainer): void {
  const view = { permission: 'inventory.batches.view' } as const;
  const count = { anyPermission: STOCK_COUNT_PERMISSIONS };
  const admin = { adminOnly: true } as const;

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

  router.handle('cycleCounts:startDaily', async (user, name: string) => {
    return await services.cycleCount.startDaily(name, user!.id);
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

  router.handle('cycleCounts:removeItem', async (user, itemId: number) => {
    await services.cycleCount.removeItem(itemId, user!.id);
  }, count);

  router.handle('cycleCounts:addToEarlier', async (user, itemId: number) => {
    return await services.cycleCount.addToEarlier(itemId, user!.id);
  }, count);

  router.handle('cycleCounts:correct', async (user, itemId: number, quantity: number) => {
    return await services.cycleCount.correct(itemId, quantity, user!.id);
  }, admin);

  router.handle('cycleCounts:assign', async (user, id: number, to: number | null) => {
    return await services.cycleCount.assign(id, to, user!.id);
  }, admin);

  router.handle('cycleCounts:complete', async (user, id: number, how: FinishCount) => {
    return await services.cycleCount.complete(id, how, user!.id);
  }, count);

  router.handle('cycleCounts:cancel', async (user, id: number) => {
    return await services.cycleCount.cancel(id, user!.id);
  }, count);

  router.handle('cycleCounts:reopen', async (user, id: number) => {
    return await services.cycleCount.reopen(id, user!.id, user!.role);
  }, count);

  // ─── Full counts, cut into parts ────────────────────────────────────────────

  router.handle('countRounds:getAll', async () => {
    return await services.countRound.getAll();
  }, view);

  router.handle('countRounds:getById', async (_user, id: number) => {
    return await services.countRound.getById(id);
  }, view);

  router.handle('countRounds:getPart', async (_user, partId: number) => {
    return await services.countRound.getPart(partId);
  }, view);

  router.handle('countRounds:getItems', async (_user, id: number) => {
    return await services.countRound.getItems(id);
  }, view);

  router.handle('countRounds:create', async (user, data: CountRoundInput) => {
    return await services.countRound.create(data, user!);
  }, count);

  router.handle('countRounds:change', async (user, id: number, data: CountRoundInput) => {
    return await services.countRound.change(id, data, user!);
  }, count);

  router.handle('countRounds:openPart', async (user, id: number, partId: number | null) => {
    return await services.countRound.openPart(id, partId ?? null, user!);
  }, count);

  router.handle('countRounds:walk', async (user, id: number) => {
    return await services.countRound.walk(id, user!);
  }, count);

  router.handle('countRounds:countAgain', async (user, partId: number, again: boolean) => {
    await services.countRound.countAgain(partId, again, user!);
  }, admin);

  router.handle('countRounds:setAbsent', async (user, id: number, productIds: number[], absent: boolean) => {
    return await services.countRound.setAbsent(id, productIds, absent, user!);
  }, count);

  router.handle('countRounds:lookAgain', async (user, id: number, productIds: number[], again: boolean) => {
    return await services.countRound.lookAgain(id, productIds, again, user!);
  }, count);

  router.handle('countRounds:finish', async (user, id: number) => {
    return await services.countRound.finish(id, user!);
  }, count);

  router.handle('countRounds:reopen', async (user, id: number) => {
    return await services.countRound.reopen(id, user!);
  }, admin);
}
