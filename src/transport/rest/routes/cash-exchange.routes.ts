import { Router } from 'express';
import type { ServiceContainer } from '../../../core/services/index';
import type { CashExchangeFilters } from '../../../core/types/models';
import { requireAnyMicroPerm, requireAuth, requireMicroPerm } from '../../middleware/auth.middleware';
import { filtersFrom, handle } from '../../middleware/route-helpers';
import * as own from '../../own-records';

export function cashExchangeRoutes(services: ServiceContainer): Router {
  const router = Router();

  router.get('/', requireAuth, handle(async (req, res) => {
    res.json({ data: await own.getCashExchanges(services, req.user!, filtersFrom<CashExchangeFilters>(req)) });
  }));

  router.get('/settings/validation', requireAnyMicroPerm(own.MAY_EXCHANGE_CASH), handle(async (_req, res) => {
    res.json({ data: await services.cashExchange.getValidationSettings() });
  }));

  router.get('/transfer', requireAnyMicroPerm(own.MAY_EXCHANGE_CASH), handle(async (req, res) => {
    res.json({ data: await services.cashExchange.getTransferUse(String(req.query.number ?? ''), String(req.query.bank ?? '')) });
  }));

  router.post('/validate/cash-availability', requireAuth, handle(async (req, res) => {
    res.json({ data: await own.validateCashAvailability(services, req.user!, req.body) });
  }));

  router.get('/:id', requireAuth, handle(async (req, res) => {
    res.json({ data: await own.getCashExchange(services, req.user!, Number(req.params.id)) });
  }));

  router.post('/', requireMicroPerm('finance.cash_exchanges.manage'), handle(async (req, res) => {
    res.status(201).json({ data: await services.cashExchange.create(req.body, req.user!.id, req.user!.role) });
  }));

  return router;
}
