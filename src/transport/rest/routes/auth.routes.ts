import { Router } from 'express';
import type { ServiceContainer } from '../../../core/services/index';
import { requireAuth, requireAdmin } from '../../middleware/auth.middleware';
import { handle }                from '../../middleware/route-helpers';
import type { Sessions }         from '../sessions';

export function authRoutes(services: ServiceContainer, sessions: Sessions): Router {
  const router = Router();

  // POST /api/v1/auth/login
  router.post('/login', handle(async (req, res) => {
    const { username, password } = req.body;
    const result = await services.auth.login(username, password);
    const token  = sessions.start(result.login);
    res.json({ data: { user: result.user, mustChangePassword: result.mustChangePassword, token } });
  }));

  // POST /api/v1/auth/login-users: what the login page shows of the people it remembers
  router.post('/login-users', handle(async (req, res) => {
    res.json({ data: await services.auth.getLoginUsers(req.body.usernames) });
  }));

  // POST /api/v1/auth/logout
  router.post('/logout', (req, res) => {
    if (req.user) services.auth.logout(req.user);
    if (req.sessionToken) sessions.end(req.sessionToken);
    res.json({ data: { success: true } });
  });

  // GET /api/v1/auth/me
  router.get('/me', requireAuth, (req, res) => {
    res.json({ data: req.user });
  });

  // POST /api/v1/auth/change-password
  router.post('/change-password', requireAuth, handle(async (req, res) => {
    const { currentPassword, newPassword } = req.body;
    await services.auth.changePassword(req.user!.id, currentPassword, newPassword);
    await sessions.renew(req.sessionToken!, req.user!.id);
    res.json({ data: { success: true } });
  }));

  // POST /api/v1/auth/admin-reset-password
  router.post('/admin-reset-password', requireAdmin, handle(async (req, res) => {
    const { targetUserId, newPassword, mustChange } = req.body;
    await services.auth.adminResetPassword(targetUserId, newPassword, req.user!.id, mustChange ?? true);
    res.json({ data: { success: true } });
  }));

  // GET /api/v1/auth/security-question?username=...
  router.get('/security-question', handle(async (req, res) => {
    const result = await services.auth.getSecurityQuestion(String(req.query.username ?? ''));
    res.json({ data: result });
  }));

  // POST /api/v1/auth/reset-password
  router.post('/reset-password', handle(async (req, res) => {
    const { username, answer, newPassword } = req.body;
    await services.auth.resetPasswordWithSecurityAnswer(username, answer, newPassword);
    res.json({ data: { success: true } });
  }));

  // POST /api/v1/auth/security-question/set
  router.post('/security-question/set', requireAuth, handle(async (req, res) => {
    const { question, answer } = req.body;
    await services.auth.setSecurityQuestion(req.user!.id, question, answer);
    res.json({ data: { success: true } });
  }));

  // POST /api/v1/auth/unlock/:userId
  router.post('/unlock/:userId', requireAdmin, handle(async (req, res) => {
    await services.auth.unlockAccount(Number(req.params.userId), req.user!.id);
    res.json({ data: { success: true } });
  }));

  return router;
}
