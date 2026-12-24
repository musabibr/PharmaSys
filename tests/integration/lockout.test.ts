/** Locking an account after wrong passwords, by the limits saved in Settings. */
import { createTestContext, type TestContext } from '../helpers/test-db';
import { ADMIN } from '../helpers/till';

let ctx: TestContext;
let userId: number;

beforeEach(async () => {
  ctx = await createTestContext();
  userId = (await ctx.services.user.create({
    username: 'amna', full_name: 'Amna', password: 'password123', role: 'cashier',
  } as any, ADMIN)).id;
});
afterEach(() => { jest.restoreAllMocks(); ctx.destroy(); });

const login = async (password: string): Promise<string> =>
  await ctx.services.auth.login('amna', password).then(() => 'in', (e: Error) => e.message);
const later = (minutes: number) => { const then = Date.now() + minutes * 60_000; jest.spyOn(Date, 'now').mockReturnValue(then); };
const save = async (attempts: string, minutes: string) => {
  await ctx.services.settings.set('account_lockout_attempts', attempts, ADMIN);
  await ctx.services.settings.set('account_lockout_duration_minutes', minutes, ADMIN);
};
/** Makes a lock run out without waiting for it. */
const lockRunsOut = async () => await ctx.repos.base.run("UPDATE users SET locked_until = '2026-01-01T00:00:00.000Z' WHERE id = ?", [userId]);

const wrong = 'Invalid username or password';

it('locks after 5 wrong passwords for 15 minutes unless told otherwise', async () => {
  for (let i = 0; i < 4; i++) expect(await login('nope')).toBe(wrong);
  expect(await login('nope')).toBe('Too many failed attempts. Account locked for 15 minutes.');
  expect(await login('password123')).toBe('Account is locked. Try again in 15 minute(s).');
});

it('goes by the numbers saved in Settings', async () => {
  await save('2', '60');
  expect(await login('nope')).toBe(wrong);
  expect(await login('nope')).toBe('Too many failed attempts. Account locked for 60 minutes.');
  later(30);
  expect(await login('password123')).toBe('Account is locked. Try again in 30 minute(s).');
});

it('counts from zero after a lock has run out', async () => {
  await save('3', '15');
  for (let i = 0; i < 3; i++) await login('nope');
  await lockRunsOut();
  expect(await login('nope')).toBe(wrong);
  expect(await login('nope')).toBe(wrong);
  expect(await login('nope')).toMatch(/^Too many failed attempts/);
});

it('lets the right password in after a lock, and forgets the wrong ones', async () => {
  await save('2', '15');
  await login('nope'); await login('nope');
  await lockRunsOut();
  expect(await login('password123')).toBe('in');
  expect(await login('nope')).toBe(wrong);
});

it('ends the lock of someone who gets a new password', async () => {
  await save('1', '15');
  await login('nope');
  await ctx.services.auth.adminResetPassword(userId, 'new-password', ADMIN);
  expect(await login('new-password')).toBe('in');

  await login('nope');
  await ctx.services.user.resetPassword(userId, 'from-users-page', ADMIN);
  expect(await login('from-users-page')).toBe('in');

  await ctx.services.auth.setSecurityQuestion(userId, 'City?', 'Omdurman');
  await login('nope');
  await ctx.services.auth.resetPasswordWithSecurityAnswer('amna', 'omdurman', 'newer-password');
  expect(await login('newer-password')).toBe('in');
});

it('counts wrong security answers from zero after their lock', async () => {
  await ctx.services.auth.setSecurityQuestion(userId, 'City?', 'Omdurman');
  const answer = async () => await ctx.services.auth.resetPasswordWithSecurityAnswer('amna', 'x', 'new-password').catch((e: Error) => e.message);
  expect([await answer(), await answer()]).toEqual(['Incorrect answer', 'Incorrect answer']);
  expect(await answer()).toMatch(/^Too many wrong answers/);
  await ctx.repos.base.run("UPDATE users SET security_answer_locked_until = '2026-01-01T00:00:00.000Z' WHERE id = ?", [userId]);
  expect(await answer()).toBe('Incorrect answer');
});
