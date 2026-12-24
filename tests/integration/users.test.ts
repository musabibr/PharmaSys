/** Editing users: what isn't being changed stays as it is. */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { MigrationRepository } from '@core/repositories/sql/migration.repository';
import { createTestContext, type TestContext } from '../helpers/test-db';
import { ADMIN } from '../helpers/till';
import { resolvePermissions } from '@core/common/permissions';

let ctx: TestContext;

beforeEach(async () => { ctx = await createTestContext(); });
afterEach(() => ctx.destroy());

const PERMISSIONS = ['inventory.products.view', 'finance.expenses.view', 'reports.dashboard'] as const;

async function user() {
  return await ctx.services.user.create({
    username: 'amna', full_name: 'Amna', password: 'password123', role: 'cashier', permissions: [...PERMISSIONS],
  } as any, ADMIN);
}

it('keeps the permissions of a user who is deactivated and activated again', async () => {
  const before = await user();
  await ctx.services.user.update(before.id, { is_active: 0 } as any, ADMIN); // what the Users screen sends
  const after = await ctx.services.user.update(before.id, { is_active: 1 } as any, ADMIN);
  expect(after).toEqual({ ...before, updated_at: after.updated_at });
  expect([...resolvePermissions(after)].sort()).toEqual([...PERMISSIONS].sort());
});

it('keeps a user inactive when only the name is changed', async () => {
  const { id } = await user();
  await ctx.services.user.update(id, { is_active: 0 } as any, ADMIN);
  expect(await ctx.services.user.update(id, { full_name: 'Amna Ali' }, ADMIN)).toMatchObject({ full_name: 'Amna Ali', is_active: 0 });
});

it('changes permissions when they are given', async () => {
  const { id } = await user();
  const after = await ctx.services.user.update(id, { permissions: ['pos.sales'] } as any, ADMIN);
  expect([...resolvePermissions(after)]).toEqual(['pos.sales']);
});

it('refuses permissions in any other form than a list', async () => {
  const { id } = await user();
  await expect(ctx.services.user.update(id, { permissions: { 'pos.sales': true } } as any, ADMIN)).rejects.toThrow('Permissions must be a list');
});

it('refuses a password that is too short instead of ignoring it', async () => {
  const { id } = await user();
  await expect(ctx.services.user.update(id, { password: 'short' }, ADMIN)).rejects.toMatchObject({ statusCode: 400 });
  await ctx.services.user.update(id, { password: 'new-password' }, ADMIN);
  await expect(ctx.services.auth.login('amna', 'new-password')).resolves.toBeDefined();
});

describe('the only active administrator', () => {
  it.each([
    ['demoted', { role: 'cashier' }],
    ['deactivated', { is_active: 0 }],
  ])('cannot be %s', async (_what, change) => {
    await expect(ctx.services.user.update(ADMIN, change as any, ADMIN)).rejects.toMatchObject({ statusCode: 422 });
    expect(await ctx.services.user.getById(ADMIN)).toMatchObject({ role: 'admin', is_active: 1 });

    const second = await user();
    await ctx.services.user.update(second.id, { role: 'admin' }, ADMIN);
    await expect(ctx.services.user.update(ADMIN, change as any, second.id)).resolves.toMatchObject(change);
  });
});

// Moving from the portable version to the installed one, or to a new computer.
it('keeps the administrator\'s password when the app is installed over an existing database', async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'pharmasys-install-'));
  fs.writeFileSync(path.join(data, 'fresh_install'), ''); // left by the installers so far
  await ctx.services.auth.changePassword(ADMIN, 'admin123', 'my-own-password');
  await new MigrationRepository(ctx.repos.base, data).initialise();
  await expect(ctx.services.auth.login('admin', 'my-own-password')).resolves.toMatchObject({ mustChangePassword: false });
  fs.rmSync(data, { recursive: true });
});
