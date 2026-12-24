import { Router, type Request } from 'express';
import type { ServiceContainer } from '../../../core/services/index';
import { requireAdmin }          from '../../middleware/auth.middleware';
import { handle }                from '../../middleware/route-helpers';
import type { Sessions }         from '../sessions';

export function userRoutes(services: ServiceContainer, sessions: Sessions): Router {
  const router = Router();

  /** Administrators who change their own password here stay logged in. */
  const stayLoggedIn = async (req: Request) => {
    if (Number(req.params.id) === req.user!.id) await sessions.renew(req.sessionToken!, req.user!.id);
  };

  router.get('/',           requireAdmin, handle(async (_req, res) => {
    res.json({ data: await services.user.getAll() });
  }));

  router.get('/:id',        requireAdmin, handle(async (req, res) => {
    res.json({ data: await services.user.getById(Number(req.params.id)) });
  }));

  router.post('/',          requireAdmin, handle(async (req, res) => {
    res.status(201).json({ data: await services.user.create(req.body, req.user!.id) });
  }));

  router.put('/:id',        requireAdmin, handle(async (req, res) => {
    const user = await services.user.update(Number(req.params.id), req.body, req.user!.id);
    await stayLoggedIn(req);
    res.json({ data: user });
  }));

  router.post('/:id/reset-password', requireAdmin, handle(async (req, res) => {
    await services.user.resetPassword(Number(req.params.id), req.body.newPassword, req.user!.id);
    await stayLoggedIn(req);
    res.json({ data: { success: true } });
  }));

  router.post('/:id/unlock', requireAdmin, handle(async (req, res) => {
    await services.user.unlock(Number(req.params.id), req.user!.id);
    res.json({ data: { success: true } });
  }));

  return router;
}
