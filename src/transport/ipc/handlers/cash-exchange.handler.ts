import type { IpcRouter } from '../ipc-router';
import type { ServiceContainer } from '../../../core/services/index';
import type { CashExchangeFilters, CreateCashExchangeInput, CashExchangeValidationSettings } from '../../../core/types/models';
import * as own from '../../own-records';

export function registerCashExchangeHandlers(router: IpcRouter, services: ServiceContainer): void {
  router.handle('cashExchanges:getAll', async (user, filters?: CashExchangeFilters) => {
    return await own.getCashExchanges(services, user!, filters);
  });

  router.handle('cashExchanges:getById', async (user, id: number) => {
    return await own.getCashExchange(services, user!, id);
  });

  router.handle('cashExchanges:create', async (user, data: CreateCashExchangeInput) => {
    return await services.cashExchange.create(data, user!.id, user!.role);
  }, { permission: 'finance.cash_exchanges.manage' });

  router.handle('cashExchanges:getValidationSettings', async () => {
    return await services.cashExchange.getValidationSettings();
  }, { anyPermission: own.MAY_EXCHANGE_CASH });

  router.handle('cashExchanges:updateValidationSettings', async (user, settings: Partial<CashExchangeValidationSettings>) => {
    return await services.cashExchange.updateValidationSettings(settings, user!.id);
  }, { adminOnly: true });

  router.handle('cashExchanges:validateCashAvailability', async (user, data: { amount: number; shiftId: number | null; adminOverride?: boolean }) => {
    return await own.validateCashAvailability(services, user!, data);
  });
}
