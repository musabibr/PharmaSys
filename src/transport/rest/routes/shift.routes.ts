import { Router } from 'express';
import type { ServiceContainer } from '../../../core/services/index';
import type { ShiftFilters } from '../../../core/types/models';
import { requireAuth, requireAdmin, requireAnyMicroPerm } from '../../middleware/auth.middleware';
import { filtersFrom, handle } from '../../middleware/route-helpers';
import * as own from '../../own-records';

export function shiftRoutes(services: ServiceContainer): Router {
  const router = Router();

  router.get('/current', requireAuth, handle(async (req, res) => {
    res.json({ data: await services.shift.getCurrent(req.user!.id) ?? null });
  }));

  router.get('/last-cash', requireAuth, handle(async (req, res) => {
    res.json({ data: await services.shift.getLastClosedCash(req.user!.id) });
  }));

  router.get('/', requireAuth, handle(async (req, res) => {
    res.json({ data: await own.getShifts(services, req.user!, filtersFrom<ShiftFilters>(req)) });
  }));

  router.get('/:id', requireAuth, handle(async (req, res) => {
    res.json({ data: await own.getShift(services, req.user!, Number(req.params.id)) });
  }));

  router.get('/:id/expected-cash', requireAuth, handle(async (req, res) => {
    res.json({ data: await own.getExpectedCash(services, req.user!, Number(req.params.id)) });
  }));

  router.get('/:id/report', requireAuth, handle(async (req, res) => {
    res.json({ data: await own.getShiftReport(services, req.user!, Number(req.params.id)) });
  }));

  // Any POS user can open/close their own shift
  router.post('/open', requireAnyMicroPerm(['finance.shifts.manage', 'pos.sales']), handle(async (req, res) => {
    res.status(201).json({ data: await services.shift.open(req.user!.id, req.body.openingAmount ?? 0) });
  }));

  router.patch('/:id/opening-amount', requireAnyMicroPerm(['finance.shifts.manage', 'pos.sales']), handle(async (req, res) => {
    res.json({ data: await services.shift.updateOpeningAmount(Number(req.params.id), req.body.openingAmount, req.user!.id, req.user!.role, req.body.reason) });
  }));

  router.post('/:id/close', requireAnyMicroPerm(['finance.shifts.close', 'pos.sales']), handle(async (req, res) => {
    const { actualCash, notes } = req.body;
    const shift = await services.shift.close(Number(req.params.id), actualCash, notes ?? null, req.user!.id, req.user!.role);
    res.json({ data: { success: true, ...shift } });
  }));

  // Admin-only: force-close any user's shift
  router.post('/:id/force-close', requireAdmin, handle(async (req, res) => {
    const { actualCash, notes } = req.body;
    const shift = await services.shift.forceClose(Number(req.params.id), actualCash, notes ?? null, req.user!.id);
    res.json({ data: { success: true, ...shift } });
  }));

  return router;
}
