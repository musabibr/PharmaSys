/** What one computer changes, the others hear of. */
import type { LiveTopic } from '@/api/types';
import { createTestContext, type TestContext } from '../helpers/test-db';
import { ADMIN, createTill, cartLine } from '../helpers/till';
import { openLanClient } from './helpers/bridges';

type Till = Awaited<ReturnType<typeof openLanClient>>;
let ctx: TestContext;
const open: Till[] = [];
beforeEach(async () => { ctx = await createTestContext(); });
afterEach(async () => { await Promise.all(open.splice(0).map((t) => t.close())); ctx.destroy(); });

async function till(options = {}) {
  const client = await openLanClient(ctx.services, { hurry: 20, ...options });
  open.push(client);
  const heard: Array<LiveTopic[] | null> = [];
  const stop = client.api.connection.onChanges((topics) => heard.push(topics));
  await client.api.auth.login('admin', 'admin123');
  await until(() => ctx.services.live.devices.length === open.length);
  return { ...client, heard, stop };
}
const until = async (condition: () => boolean) => { for (let i = 0; i < 250 && !condition(); i++) await new Promise((r) => { setTimeout(r, 20); }); expect(condition()).toBe(true); };

it('tells all tills about a sale, a price and a setting', async () => {
  const [one, two] = [await till(), await till()];
  const cashier = createTill(ctx);
  const { product } = await cashier.stock({ price: 1000 });
  await until(() => two.heard.length === 1);
  expect(two.heard).toEqual([['products', 'stock']]);
  expect(one.heard).toEqual(two.heard);

  await cashier.sell([cartLine(product.id)]);
  await until(() => two.heard.length === 2);
  expect(two.heard[1]).toEqual(['stock']);
  await one.api.settings.set('business_name', 'Al-Shifa');
  await until(() => two.heard.length === 3);
  expect(two.heard[2]).toEqual(['settings']);
});

it('does not speak before everything is saved', async () => {
  const { heard } = await till();
  let finish!: () => void;
  const long = ctx.repos.base.inTransaction(async () => {
    await ctx.services.category.create('Drops', ADMIN);
    await new Promise<void>((resolve) => { finish = resolve; });
  });
  await new Promise((r) => { setTimeout(r, 500); });
  expect(heard).toEqual([]);
  finish();
  await long;
  await until(() => heard.length === 1);
});

it('says that something may have been missed when the line was cut', async () => {
  let network: typeof fetch = fetch;
  const line = new AbortController();
  const { heard, api, stop } = await till({
    fetch: (url: string, init: RequestInit) => network(url, String(url).includes('/live?') ? { ...init, signal: AbortSignal.any([init.signal!, line.signal]) } : init),
  });
  network = async () => { throw new TypeError('Failed to fetch'); };
  line.abort();
  await until(() => ctx.services.live.devices.length === 0);
  network = fetch;
  network = (url, init) => fetch(url, String(url).includes('/live?') ? { ...init, signal: undefined } : init);
  await until(() => heard.includes(null));

  const [device] = await api.connection.getDevices();
  expect(device).toMatchObject({ user: 'System Administrator', address: '127.0.0.1' });
  await api.auth.logout();
  stop();
});

it('notices by itself that the login has ended', async () => {
  let isKnown = true;
  const line = new AbortController();
  const { api, stop } = await till({
    fetch: async (url: string, init: RequestInit) => {
      if (!String(url).includes('/live?')) return fetch(url, init);
      if (isKnown) return fetch(url, { ...init, signal: AbortSignal.any([init.signal!, line.signal]) });
      return Response.json({ error: 'Your session has ended. Please log in again.', code: 'SESSION_EXPIRED' }, { status: 401 });
    },
  });
  const ended = jest.fn();
  api.auth.onSessionExpired(ended);
  isKnown = false; // another computer is the main one now
  line.abort();
  await until(() => ended.mock.calls.length > 0);
  await new Promise((r) => { setTimeout(r, 200); });
  expect(ended).toHaveBeenCalledTimes(1);
  stop();
});

it('is for those who are logged in, and the list of devices for administrators', async () => {
  const client = await openLanClient(ctx.services);
  open.push(client);
  expect((await fetch(`${client.serverUrl}/api/v1/live`)).status).toBe(401);
  await client.api.auth.login('cashier', 'cashier123');
  await expect(client.api.connection.getDevices()).rejects.toMatchObject({ statusCode: 403 });
});
