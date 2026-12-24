/**
 * Who may use the app right now: a till on the network and the server's own
 * window, both connected to the same shop.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { createTestContext, type TestContext } from '../helpers/test-db';
import { openDesktop, openLanClient } from './helpers/bridges';

type Device = Pick<ReturnType<typeof openDesktop>, 'api' | 'close'> & { serverUrl?: string };
let dir: string;
let shop: TestContext;
let office: Device;
let till: Device & { serverUrl: string };
let saraId: number;
let tills: Device[];
/** Sessions the screens were told have ended. */
let ended: string[];

const EXPIRED = { code: 'SESSION_EXPIRED', statusCode: 401 };
const refused = (call: Promise<unknown>) => expect(call).rejects;

async function newTill() {
  const device = await openLanClient(shop.services);
  tills.push(device);
  return device;
}

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pharmasys-sessions-'));
  shop = await createTestContext(path.join(dir, 'pharmasys.db'));
  tills = [];
  office = openDesktop(shop.services);
  till = await newTill();
  ended = [];
  office.api.auth.onSessionExpired(() => { ended.push('office'); });
  till.api.auth.onSessionExpired(() => { ended.push('till'); });

  await office.api.auth.login('admin', 'admin123');
  saraId = (await office.api.users.create({
    username: 'sara', full_name: 'Sara', role: 'cashier', password: 'secret-123', permissions: ['pos.sales'],
  } as any)).id;
});
afterEach(async () => {
  await Promise.all(tills.map((t) => t.close()));
  shop.destroy();
  fs.rmSync(dir, { recursive: true });
});

describe.each([['on a till', 'till', 'office'], ['at the server', 'office', 'till']] as const)('someone logged in %s', (_name, hers, admins) => {
  const devices = () => ({ till, office });
  let sara: Device['api'];
  let admin: Device['api'];

  beforeEach(async () => {
    sara = devices()[hers].api;
    admin = devices()[admins].api;
    await sara.auth.login('sara', 'secret-123');
    await admin.auth.login('admin', 'admin123');
  });

  it('gets new rights without logging in again', async () => {
    await refused(sara.categories.create('Syrups')).toMatchObject({ code: 'PERMISSION_ERROR' });
    await admin.users.update(saraId, { permissions: ['pos.sales', 'inventory.categories.manage'] } as any);
    await expect(sara.categories.create('Syrups')).resolves.toMatchObject({ name: 'Syrups' });
    expect(ended).toEqual([]);
  });

  it.each([
    ['is deactivated', () => admin.users.update(saraId, { is_active: 0 } as any)],
    ['gets a new password from an administrator', () => admin.users.resetPassword(saraId, 'secret-456')],
    ['gets a new password on the Users screen', () => admin.users.update(saraId, { password: 'secret-456' } as any)],
  ])('is logged out when she %s', async (_what, change) => {
    await sara.settings.getAll();
    await change();
    await refused(sara.settings.getAll()).toMatchObject(EXPIRED);
    expect(ended).toEqual([hers]);
    await expect(admin.settings.getAll()).resolves.toBeDefined();
  });

  it('stays logged in after changing her own password, but not on other devices', async () => {
    const other = await newTill();
    await other.api.auth.login('sara', 'secret-123');
    await sara.auth.changePassword('secret-123', 'secret-456');
    await expect(sara.settings.getAll()).resolves.toBeDefined();
    await refused(other.api.settings.getAll()).toMatchObject(EXPIRED);
  });

  it('can always log out', async () => {
    await admin.users.update(saraId, { is_active: 0 } as any);
    await expect(sara.auth.logout()).resolves.toEqual({ success: true });
    await expect(sara.auth.logout()).resolves.toEqual({ success: true });
    await expect(sara.auth.getCurrentUser()).resolves.toEqual({ success: false, user: null });
    expect(ended).toEqual([]);
  });

  it('is not logged out by a wrong password', async () => {
    await refused(sara.auth.changePassword('wrong', 'secret-456')).toMatchObject({ code: 'AUTHENTICATION_ERROR' });
    expect(ended).toEqual([]);
    await expect(sara.settings.getAll()).resolves.toBeDefined();
  });
});

it('lets administrators change their own password on the Users screen without logging out', async () => {
  await till.api.auth.login('admin', 'admin123');
  await office.api.users.update(1, { password: 'my-new-password' } as any);
  await expect(office.api.users.getAll()).resolves.toBeDefined();
  await refused(till.api.users.getAll()).toMatchObject(EXPIRED); // someone may have known the old one

  await till.api.auth.login('admin', 'my-new-password');
  await till.api.users.resetPassword(1, 'my-newer-password');
  await expect(till.api.users.getAll()).resolves.toBeDefined();
});

it('keeps those logged in who are in a restored backup, and nobody else', async () => {
  const { filename } = await office.api.backup.create();
  await till.api.auth.login('sara', 'secret-123');
  await office.api.users.create({ username: 'omer', full_name: 'Omer', role: 'cashier', password: 'secret-123' } as any);
  const second = await newTill();
  await second.api.auth.login('omer', 'secret-123');

  await till.api.auth.login('admin', 'admin123');
  await till.api.backup.restore(filename);

  await expect(office.api.users.getAll()).resolves.toHaveLength(4);
  await expect(till.api.users.getAll()).resolves.toHaveLength(4);
  await refused(second.api.settings.getAll()).toMatchObject(EXPIRED);
  // The same number now belongs to someone else.
  await office.api.users.create({ username: 'huda', full_name: 'Huda', role: 'admin', password: 'secret-123' } as any);
  await refused(second.api.settings.getAll()).toMatchObject(EXPIRED);
});

it('logs a till out after eight hours without use, not the server\'s own window', async () => {
  await till.api.auth.login('sara', 'secret-123');
  const now = jest.spyOn(Date, 'now');
  const start = Date.now();
  now.mockReturnValue(start + 7.9 * 3_600_000);
  await till.api.settings.getAll(); // counts as use
  now.mockReturnValue(start + 15 * 3_600_000);
  await till.api.settings.getAll();
  now.mockReturnValue(start + 24 * 3_600_000);
  await refused(till.api.settings.getAll()).toMatchObject(EXPIRED);
  await expect(office.api.settings.getAll()).resolves.toBeDefined();
  now.mockRestore();
  expect(ended).toEqual(['till']);
});

it('does not take a late answer from before the logout for the end of the next session', async () => {
  await till.api.auth.login('sara', 'secret-123');
  const late = till.api.products.getAll();
  const logout = till.api.auth.logout();
  await Promise.allSettled([late, logout]);
  expect(ended).toEqual([]);
});

describe('limits for devices on the network', () => {
  it('does not slow down a busy till', async () => {
    await till.api.auth.login('sara', 'secret-123');
    const answers = await Promise.allSettled(Array.from({ length: 300 }, () => till.api.settings.get('business_name')));
    expect(answers.filter((a) => a.status === 'rejected')).toEqual([]);
  });

  it('stops guessing passwords after thirty tries', async () => {
    for (let i = 0; i < 32; i++) await till.api.auth.login('sara', 'secret-123'); // right ones don't count
    for (let i = 0; i < 30; i++) await refused(till.api.auth.login(`nobody-${i}`, 'guess')).toMatchObject({ statusCode: 401 });
    await refused(till.api.auth.login('nobody', 'guess')).toMatchObject({ code: 'RATE_LIMIT_EXCEEDED', statusCode: 429 });
  });

  it('says so when a request is too big or garbled', async () => {
    await till.api.auth.login('admin', 'admin123');
    await till.api.held.save([{ note: 'x'.repeat(2_000_000) }]); // a large import is as big
    await refused(till.api.held.save([{ note: 'x'.repeat(26_300_000) }])).toMatchObject({ code: 'PAYLOAD_TOO_LARGE', statusCode: 413 });
    const res = await fetch(`${till.serverUrl}/api/v1/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"username":' });
    expect([res.status, await res.json()]).toEqual([400, { error: 'The request could not be read', code: 'INVALID_REQUEST' }]);
  });
});
