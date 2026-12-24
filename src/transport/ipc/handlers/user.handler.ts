import type { IpcRouter }        from '../ipc-router';
import type { ServiceContainer } from '../../../core/services/index';
import type { WindowSession }    from '../register';
import type { CreateUserInput, UpdateUserInput, UserPublic } from '../../../core/types/models';

export function registerUserHandlers(
  router: IpcRouter,
  services: ServiceContainer,
  session: WindowSession
): void {
  /** Administrators who change their own password here stay logged in. */
  const stayLoggedIn = async (user: UserPublic | null, changed: number) => {
    if (changed === user!.id) session.login = await services.auth.loginOf(changed);
  };

  router.handle('users:getAll', async (_user) => {
    return await services.user.getAll();
  }, { adminOnly: true });

  router.handle('users:getById', async (_user, id: number) => {
    return await services.user.getById(id);
  }, { adminOnly: true });

  router.handle('users:create', async (user, data: CreateUserInput) => {
    return await services.user.create(data, user!.id);
  }, { adminOnly: true });

  router.handle('users:update', async (user, payload: { id: number; data: UpdateUserInput & { password?: string } }) => {
    const updated = await services.user.update(payload.id, payload.data, user!.id);
    await stayLoggedIn(user, payload.id);
    return updated;
  }, { adminOnly: true });

  router.handle('users:resetPassword', async (user, payload: { userId: number; newPassword: string }) => {
    await services.user.resetPassword(payload.userId, payload.newPassword, user!.id);
    await stayLoggedIn(user, payload.userId);
    return { success: true };
  }, { adminOnly: true });

  // Frontend sends userId directly (not { userId })
  router.handle('users:unlockAccount', async (user, userId: number) => {
    await services.user.unlock(userId, user!.id);
    return { success: true };
  }, { adminOnly: true });
}
