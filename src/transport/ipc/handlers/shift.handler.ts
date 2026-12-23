import type { IpcRouter }        from '../ipc-router';
import type { ServiceContainer } from '../../../core/services/index';
import type { ShiftFilters }     from '../../../core/types/models';
import * as own from '../../own-records';

export function registerShiftHandlers(router: IpcRouter, services: ServiceContainer): void {
  router.handle('shifts:getCurrent', async (user) => {
    return (await services.shift.getCurrent(user!.id)) ?? null;
  });

  router.handle('shifts:getAll', async (user, filters?: ShiftFilters) => {
    return await own.getShifts(services, user!, filters);
  });

  // Any POS user can open/close their own shift
  router.handle('shifts:open', async (user, payload: { openingAmount: number }) => {
    return await services.shift.open(user!.id, payload.openingAmount ?? 0);
  }, { anyPermission: ['finance.shifts.manage', 'pos.sales'] });

  router.handle('shifts:close', async (user, payload: {
    shiftId: number;
    actualCash: number;
    notes?: string;
  }) => {
    const shift = await services.shift.close(payload.shiftId, payload.actualCash, payload.notes ?? null, user!.id, user!.role);
    // Frontend reads result.variance & result.variance_type at top level
    return { success: true, ...shift };
  }, { anyPermission: ['finance.shifts.close', 'pos.sales'] });

  // Edit opening amount — shift owner or admin
  router.handle('shifts:updateOpeningAmount', async (user, payload: { shiftId: number; openingAmount: number; reason?: string }) => {
    return await services.shift.updateOpeningAmount(payload.shiftId, payload.openingAmount, user!.id, user!.role, payload.reason);
  }, { anyPermission: ['finance.shifts.manage', 'pos.sales'] });

  router.handle('shifts:getExpectedCash', async (user, shiftId: number) => {
    return await own.getExpectedCash(services, user!, shiftId);
  });

  router.handle('shifts:getReport', async (user, shiftId: number) => {
    return await own.getShiftReport(services, user!, shiftId);
  });

  // Frontend uses 'shifts:getLastCash' (not 'shifts:getLastClosedCash')
  router.handle('shifts:getLastCash', async (user) => {
    return await services.shift.getLastClosedCash(user!.id);
  });

  // Admin-only: force-close any user's shift
  router.handle('shifts:forceClose', async (user, payload: {
    shiftId: number;
    actualCash: number;
    notes?: string;
  }) => {
    const shift = await services.shift.forceClose(
      payload.shiftId, payload.actualCash, payload.notes ?? null, user!.id
    );
    return { success: true, ...shift };
  }, { adminOnly: true });
}
