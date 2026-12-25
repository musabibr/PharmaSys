/**
 * Registers all IPC handlers with the Electron ipcMain.
 * Called once from platform/electron/main.ts after the DB and services are ready.
 */

import type { IpcMain }          from 'electron';
import type { ServiceContainer } from '../../core/services/index';
import type { Login }                  from '../../core/services/auth.service';
import { IpcRouter }             from './ipc-router';

import { registerAuthHandlers }        from './handlers/auth.handler';
import { registerUserHandlers }        from './handlers/user.handler';
import { registerCategoryHandlers }    from './handlers/category.handler';
import { registerProductHandlers }     from './handlers/product.handler';
import { registerBatchHandlers }       from './handlers/batch.handler';
import { registerTransactionHandlers } from './handlers/transaction.handler';
import { registerShiftHandlers }       from './handlers/shift.handler';
import { registerExpenseHandlers }     from './handlers/expense.handler';
import { registerCashExchangeHandlers } from './handlers/cash-exchange.handler';
import { registerHeldSaleHandlers }    from './handlers/held-sale.handler';
import { registerReportHandlers }      from './handlers/report.handler';
import { registerAuditHandlers }       from './handlers/audit.handler';
import { registerSettingsHandlers }    from './handlers/settings.handler';
import { registerBackupHandlers }      from './handlers/backup.handler';
import { registerPurchaseHandlers }          from './handlers/purchase.handler';
import { registerRecurringExpenseHandlers }  from './handlers/recurring-expense.handler';
import { registerOrderListHandlers }         from './handlers/order-list.handler';
import { registerCycleCountHandlers }        from './handlers/cycle-count.handler';
import { registerPurchaseOrderHandlers }     from './handlers/purchase-order.handler';

/** Who is logged in at the server's own window. */
export interface WindowSession {
  login: Login | null;
}

export function registerAllHandlers(
  ipcMain: IpcMain,
  services: ServiceContainer,
  session: WindowSession
): IpcRouter {
  const router = new IpcRouter(ipcMain, async () =>
    (session.login && await services.auth.whoIs(session.login)) ?? null);

  registerAuthHandlers(router, services, session);
  registerUserHandlers(router, services, session);
  registerCategoryHandlers(router, services);
  registerProductHandlers(router, services);
  registerBatchHandlers(router, services);
  registerTransactionHandlers(router, services);
  registerShiftHandlers(router, services);
  registerExpenseHandlers(router, services);
  registerCashExchangeHandlers(router, services);
  registerHeldSaleHandlers(router, services);
  registerReportHandlers(router, services);
  registerAuditHandlers(router, services);
  registerSettingsHandlers(router, services);
  registerBackupHandlers(router, services);
  registerPurchaseHandlers(router, services);
  registerRecurringExpenseHandlers(router, services);
  registerOrderListHandlers(router, services);
  registerCycleCountHandlers(router, services);
  registerPurchaseOrderHandlers(router, services);
  router.handle('live:getDevices', async () => services.live.devices, { adminOnly: true });
  router.handle('clock:getDoubt', async () => await services.clock.getDoubt());
  router.handle('clock:confirm', async (user) => {
    await services.clock.confirm(user!.id);
    return await services.clock.getDoubt();
  }, { adminOnly: true });
  return router;
}
