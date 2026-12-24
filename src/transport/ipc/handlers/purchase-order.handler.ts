import type { IpcRouter, IpcHandlerOptions } from '../ipc-router';
import type { ServiceContainer } from '../../../core/services/index';
import type { PurchaseOrderFilters } from '../../../core/services/purchase-order.service';

export function registerPurchaseOrderHandlers(router: IpcRouter, services: ServiceContainer): void {
  const canView = { anyPermission: ['purchases.view', 'purchases.manage'] } satisfies IpcHandlerOptions;

  router.handle('purchaseOrders:list', async (_user, filters?: PurchaseOrderFilters) => {
    return await services.purchaseOrder.list(filters ?? {});
  }, canView);

  router.handle('purchaseOrders:getById', async (_user, id: number) => {
    return await services.purchaseOrder.getById(id);
  }, canView);
}
