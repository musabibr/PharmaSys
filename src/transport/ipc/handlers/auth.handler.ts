import type { IpcRouter }        from '../ipc-router';
import type { ServiceContainer } from '../../../core/services/index';
import type { WindowSession }    from '../register';
import { appInfo }               from '../../app-info';

export function registerAuthHandlers(
  router: IpcRouter,
  services: ServiceContainer,
  session: WindowSession
): void {
  // Login — no auth required
  router.handle('auth:login', async (_user, payload: { username: string; password: string }) => {
    const result = await services.auth.login(payload.username, payload.password);
    session.login = result.login;
    return { success: true, user: result.user };
  }, { requireAuth: false });

  // What the login page shows of the people it remembers
  router.handle('auth:getLoginUsers', async (_user, usernames: string[]) => {
    return await services.auth.getLoginUsers(usernames);
  }, { requireAuth: false });

  // Logout
  router.handle('auth:logout', async (user) => {
    if (user) services.auth.logout(user);
    session.login = null;
    return { success: true };
  }, { requireAuth: false });

  // Get current user
  router.handle('auth:getCurrentUser', async (user) => {
    if (!user) return { success: false, user: null };
    return { success: true, user };
  }, { requireAuth: false });

  // Change own password (must be logged in)
  router.handle('auth:changePassword', async (user, payload: {
    currentPassword: string;
    newPassword: string;
  }) => {
    await services.auth.changePassword(user!.id, payload.currentPassword, payload.newPassword);
    session.login = await services.auth.loginOf(user!.id);
    return { success: true };
  });

  // Get security question — no auth required
  // Frontend sends username directly (string), NOT { username }
  router.handle('auth:getSecurityQuestion', async (_user, username: string) => {
    return await services.auth.getSecurityQuestion(username);
  }, { requireAuth: false });

  // Reset password via security question — no auth required
  router.handle('auth:resetPasswordWithSecurityAnswer', async (_user, payload: {
    username: string;
    answer: string;
    newPassword: string;
  }) => {
    await services.auth.resetPasswordWithSecurityAnswer(
      payload.username, payload.answer, payload.newPassword
    );
    return { success: true };
  }, { requireAuth: false });

  // Set own security question (must be logged in)
  router.handle('auth:setSecurityQuestion', async (user, payload: {
    question: string;
    answer: string;
  }) => {
    await services.auth.setSecurityQuestion(user!.id, payload.question, payload.answer);
    return { success: true };
  });

  router.handle('app:info', async (_user) => {
    return await appInfo(services);
  }, { requireAuth: false });
}
