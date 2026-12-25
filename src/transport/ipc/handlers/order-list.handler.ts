import type { IpcRouter } from '../ipc-router';
import type { ServiceContainer } from '../../../core/services/index';
import type { NeededItemInput, NeededUnit, ToBuyItem } from '../../../core/types/models';

/** Everybody may write on the list. What of it one may change is up to the service. */
export function registerOrderListHandlers(router: IpcRouter, services: ServiceContainer): void {
  router.handle('orderList:getAll', async () => {
    return await services.orderList.getAll();
  });

  router.handle('orderList:getToBuy', async (user, days?: number) => {
    return await services.orderList.getToBuy(user!, days);
  }, { anyPermission: ['inventory.reorder', 'inventory.low_stock'] });

  router.handle('orderList:getLow', async () => {
    return await services.orderList.getLow();
  });

  router.handle('orderList:getArrived', async (_user, filters?: { page?: number; limit?: number }) => {
    return await services.orderList.getArrived(filters ?? {});
  }, { anyPermission: ['purchases.view', 'purchases.manage'] });

  router.handle('orderList:add', async (user, input: NeededItemInput) => {
    return await services.orderList.add(input, user!.id);
  });

  router.handle('orderList:addMany', async (user, items: ToBuyItem[]) => {
    return await services.orderList.addMany(items, user!.id);
  });

  router.handle('orderList:update', async (user, id: number, change: { quantity?: number | null; unit?: NeededUnit; unit_name?: string | null }) => {
    return await services.orderList.update(id, change, user!);
  });

  router.handle('orderList:remove', async (user, id: number) => {
    return await services.orderList.remove(id, user!);
  });

  router.handle('orderList:restore', async (user, id: number) => {
    return await services.orderList.restore(id, user!);
  });
}
