import type { IpcRouter }        from '../ipc-router';
import type { ServiceContainer } from '../../../core/services/index';
import type { HeldCart }         from '../../../core/types/models';

export function registerHeldSaleHandlers(router: IpcRouter, services: ServiceContainer): void {
  router.handle('held:getAll', async (user) => {
    return await services.heldSale.getAll(user!.id, user!.role);
  }, { anyPermission: ['pos.held_sales', 'pos.sales'] });

  // Frontend uses 'held:save' with { items, customerNote, cart }
  router.handle('held:save', async (user, payload: {
    items: unknown[];
    customerNote?: string;
    cart?: HeldCart;
  }) => {
    return await services.heldSale.save(user!.id, payload.items, payload.customerNote, payload.cart);
  }, { anyPermission: ['pos.held_sales', 'pos.sales'] });

  // Frontend uses 'held:delete'
  router.handle('held:delete', async (user, id: number) => {
    await services.heldSale.delete(id, user!.id, user!.role);
    return { success: true };
  }, { anyPermission: ['pos.held_sales', 'pos.sales'] });
}
