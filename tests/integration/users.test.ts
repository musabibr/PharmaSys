/** Editing users: what isn't being changed stays as it is. */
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
