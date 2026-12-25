import type { IpcRouter }        from '../ipc-router';
import type { ServiceContainer } from '../../../core/services/index';
import type { CreateTransactionInput, CreateReturnInput, TransactionFilters, ProductSaleFilters } from '../../../core/types/models';
import { saleRights } from '../../../core/common/sale-permissions';
import * as own from '../../own-records';

export function registerTransactionHandlers(router: IpcRouter, services: ServiceContainer): void {
  router.handle('transactions:getAll', async (user, filters?: TransactionFilters) => {
    return await own.getTransactions(services, user!, filters);
  });

  router.handle('transactions:getById', async (user, id: number) => {
    return await own.getTransaction(services, user!, id);
  });

  // Frontend uses 'transactions:create' (not 'transactions:createSale')
  router.handle('transactions:create', async (user, data: CreateTransactionInput) => {
    return await services.transaction.createSale(data, user!.id, user!.role, saleRights(user!));
  }, { permission: 'pos.sales' });

  router.handle('transactions:getByCart', async (user, cartId: string) => {
    return await services.transaction.getByCart(cartId, user!.id);
  }, { permission: 'pos.sales' });

  router.handle('transactions:return', async (user, data: CreateReturnInput) => {
    return await own.createReturn(services, user!, data);
  });

  // Frontend sends { id, reason, force }
  router.handle('transactions:void', async (user, payload: { id: number; reason: string; force?: boolean }) => {
    const txn = await services.transaction.voidTransaction(payload.id, payload.reason, user!.id, payload.force, user!.role);
    return { success: true, restored_items: txn.items?.length ?? 0 };
  }, { permission: 'finance.transactions.void' });

  router.handle('transactions:getSalesByProduct', async (_user, filters: ProductSaleFilters) => {
    return await services.transaction.getSalesByProduct(filters);
  }, { permission: 'inventory.batches.view' });

  router.handle('transactions:getDoubled', async () => {
    return await services.doubledSale.getAll();
  }, { adminOnly: true });

  router.handle('transactions:cancelDoubled', async (user, pairs: Array<[number, number]>) => {
    return await services.doubledSale.cancel(pairs, user!.id);
  }, { adminOnly: true });

  router.handle('transactions:setReal', async (user, payload: { pairs: Array<[number, number]>; real: boolean }) => {
    await services.doubledSale.setReal(payload.pairs, payload.real, user!.id);
    return { success: true };
  }, { adminOnly: true });

  router.handle('transactions:findForReturn', async (user, text: string) => {
    return await own.findForReturn(services, user!, text);
  });

  router.handle('transactions:getForReturn', async (user, id: number) => {
    return await own.getForReturn(services, user!, id);
  });
}
