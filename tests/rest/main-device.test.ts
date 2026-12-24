/** A till stays with its main device: at a new address, after a restart, and never with another one. */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import { PROTOCOL, identityOf } from '@transport/identity';
import { createApp } from '@transport/rest/server';
import type { LostReason, PharmaSysApi } from '@/api/types';
import { createTestContext, type TestContext } from '../helpers/test-db';
import { loadBridge } from './helpers/bridges';

let ctx: TestContext;
let folder: string;
const open: Server[] = [];
beforeEach(async () => { ctx = await createTestContext(); folder = fs.mkdtempSync(path.join(os.tmpdir(), 'main-device-')); });
afterEach(async () => { await Promise.all(open.splice(0).map(close)); ctx.destroy(); fs.rmSync(folder, { recursive: true, force: true }); });

async function start(dataPath = folder, port = 0) {
  const server = createApp(ctx.services, dataPath).listen(port, '127.0.0.1');
  await new Promise((resolve) => { server.once('listening', resolve); });
  open.push(server);
  const at = (server.address() as AddressInfo).port;
  return { server, port: at, url: `http://127.0.0.1:${at}` };
}
const close = (server: Server) => new Promise<void>((resolve) => { server.close(() => resolve()); server.closeAllConnections(); });

/** A till with the network search of its main process. `seen`: what its screens are told. */
function till(serverUrl: string, serverId = '', options: Parameters<typeof loadBridge>[1] = {}) {
  const network: Array<{ id: string; ip: string; port: number }> = [];
  const remembered: unknown[] = [];
  const seen: Array<[boolean, LostReason | null]> = [];
  const { api } = loadBridge('preload-rest.js', {
    serverUrl, serverId, hurry: 50, ...options,
    invoke: async (channel, arg) => {
      if (channel === 'discovery:find') return network.find(({ id }) => id === arg) ?? null;
      if (channel === 'device:serverFound') remembered.push(arg);
      return undefined;
    },
  });
  const stop = (api as PharmaSysApi).connection.onChange((connected, reason) => seen.push([connected, reason]));
  return { api, network, remembered, seen, stop };
}
const until = async (condition: () => boolean) => { for (let i = 0; i < 200 && !condition(); i++) await new Promise((r) => { setTimeout(r, 20); }); expect(condition()).toBe(true); };

it('keeps its identity', () => {
  const { id, name } = identityOf(folder);
  expect(identityOf(folder)).toEqual({ id, name });
  expect(fs.readFileSync(path.join(__dirname, '../../src/main/preload-rest.js'), 'utf8')).toContain(`const PROTOCOL = ${PROTOCOL};`);
});

it('is followed to a new address, and everybody is still logged in', async () => {
  const main = await start();
  const { id } = identityOf(folder);
  const { api, network, remembered, seen, stop } = till(main.url, id);
  await api.auth.login('admin', 'admin123');

  await close(main.server);
  const products = api.products.getAll(); // asked while it is away
  await until(() => seen.length > 1);
  const moved = await start();
  network.push({ id: 'another', ip: '127.0.0.1', port: 1 }, { id, ip: '127.0.0.1', port: moved.port });

  expect((await products).length).toBeGreaterThan(0);
  expect(seen).toEqual([[true, null], [false, 'silent'], [true, null]]);
  expect(remembered).toEqual([{ host: '127.0.0.1', port: moved.port, id }]);
  stop();
});

it('is remembered when a till meets it for the first time', async () => {
  const main = await start();
  const { api, remembered, stop } = till(main.url);
  await api.auth.login('admin', 'admin123');
  expect(remembered).toEqual([{ host: '127.0.0.1', port: main.port, id: identityOf(folder).id }]);
  stop();
});

it.each([
  ['another', { id: 'x'.repeat(30), protocol: PROTOCOL }],
  ['server-old', {}],
  ['client-old', { protocol: PROTOCOL + 1 }],
] as const)('says why it does not work with what answers: %s', async (reason, answer) => {
  let gone = true;
  const network: typeof fetch = async (url) => {
    if (String(url).endsWith('/health')) return Response.json({ status: 'ok', ...answer });
    if (gone) throw new TypeError('Failed to fetch');
    return Response.json({ data: [] });
  };
  const { api, seen, stop } = till('http://127.0.0.1:1', identityOf(folder).id, { fetch: network });
  void api.products.getAll().catch(() => {});
  await until(() => seen.length > 1);
  gone = false;
  expect(seen).toEqual([[true, null], [false, reason]]);
  stop();
});

it('forgets a logout and an old login for good', async () => {
  const main = await start();
  const ask = async (url: string, token: string) => (await fetch(`${url}/api/v1/products`, { headers: { 'x-session-token': token } })).status;
  const logIn = async () => (await (await fetch(`${main.url}/api/v1/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin123' }),
  })).json()).data.token as string;
  const [stays, leaves] = [await logIn(), await logIn()];
  await fetch(`${main.url}/api/v1/auth/logout`, { method: 'POST', headers: { 'x-session-token': leaves } });
  const file = path.join(folder, 'sessions.json');
  expect(fs.readFileSync(file, 'utf8')).not.toContain(stays);

  const restarted = await start();
  expect([await ask(restarted.url, stays), await ask(restarted.url, leaves)]).toEqual([200, 401]);

  const sessions = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, JSON.stringify(sessions.map(([key, s]: [string, object]) => [key, { ...s, lastUsed: Date.now() - 9 * 3_600_000 }])));
  expect(await ask((await start()).url, stays)).toBe(401);
  fs.writeFileSync(file, '{ damaged');
  expect(await ask((await start()).url, stays)).toBe(401);
});
