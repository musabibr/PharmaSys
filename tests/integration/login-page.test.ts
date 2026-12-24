/** What the login page is told before anyone has logged in. */
import { createTestContext, type TestContext } from '../helpers/test-db';
import { ADMIN } from '../helpers/till';

let ctx: TestContext;
let amna: number;
const add = async (username: string, full_name: string) => (await ctx.services.user.create({ username, full_name, password: 'password123', role: 'cashier' } as any, ADMIN)).id;
const page = async (...names: string[]) => await ctx.services.auth.getLoginUsers(names);
const login = async (name: string, password: string) => await ctx.services.auth.login(name, password).then((r) => r.user.username, (e: Error) => e.message);

beforeEach(async () => { ctx = await createTestContext(); amna = await add('amna', 'Amna'); });
afterEach(() => ctx.destroy());

it('knows only the active ones of the names it is asked for', async () => {
  const omar = await add('omar', 'Omar');
  await ctx.services.user.update(omar, { is_active: 0 } as any, ADMIN);
  expect(await page('omar', 'amna', 'nobody')).toEqual({
    show_names: true, lock_minutes: 15,
    users: [{ username: 'amna', full_name: 'Amna', role: 'cashier', tries_left: 5, locked_seconds: 0 }],
  });
  expect((await page()).users).toEqual([]);
});

it('counts the tries and the time to wait', async () => {
  await login('amna', 'nope'); await login('amna', 'nope');
  expect((await page('amna')).users[0]).toMatchObject({ tries_left: 3, locked_seconds: 0 });
  for (let i = 0; i < 3; i++) await login('amna', 'nope');
  const { locked_seconds } = (await page('amna')).users[0];
  expect(locked_seconds).toBeGreaterThan(890);
  expect(locked_seconds).toBeLessThanOrEqual(900);
});

it('says whether names may be shown', async () => {
  await ctx.services.settings.set('login_show_names', 'false', ADMIN);
  expect((await page('amna')).show_names).toBe(false);
});

it('refuses anything but a list of names', async () => {
  await expect(ctx.services.auth.getLoginUsers('amna' as any)).rejects.toThrow('Usernames must be a list');
  await expect(ctx.services.auth.getLoginUsers([{} as any])).rejects.toThrow();
});

it('understands capitals, and a keyboard set to Arabic', async () => {
  expect(await login('Amna', 'password123')).toBe('amna');
  expect(await login('شةىش', 'حشسسصخقي123')).toBe('amna');
  expect(await login('amna', 'PASSWORD123')).toBe('Invalid username or password');
  await ctx.services.auth.setSecurityQuestion(amna, 'Which city?', 'Khartoum');
  expect(await ctx.services.auth.getSecurityQuestion('AMNA')).toEqual({ question: 'Which city?' });
  await ctx.services.auth.resetPasswordWithSecurityAnswer('AMNA', 'khartoum', 'new-secret-1');
  expect(await login('amna', 'new-secret-1')).toBe('amna');
});

it('prefers the exact name if two differ only by capitals', async () => {
  const repo = ctx.repos.base;
  await add('sara', 'Sara'); const other = await add('sara2', 'Other');
  await repo.run("UPDATE users SET username = 'SARA' WHERE id = ?", [other]);
  expect(await login('SARA', 'password123')).toBe('SARA');
  expect(await login('sara', 'password123')).toBe('sara');
});

it('offers the first setup only in a new shop', async () => {
  expect(await ctx.services.auth.isFirstLaunch()).toBe(false); // others work here already
  await ctx.repos.base.run("UPDATE users SET is_active = 0 WHERE username <> 'admin'");
  expect(await ctx.services.auth.isFirstLaunch()).toBe(true);
});
