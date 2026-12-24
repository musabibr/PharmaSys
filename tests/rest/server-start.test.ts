/** Starting and stopping the server that the other computers connect to. */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { createServer, type Server } from 'http';
import type { AddressInfo } from 'net';
import { LanServer } from '@platform/electron/lan-server';
import { startRestServer } from '@transport/rest/index';
import { createTestContext } from '../helpers/test-db';

let ctx: Awaited<ReturnType<typeof createTestContext>>;
const open: Server[] = [];

beforeAll(async () => { ctx = await createTestContext(); });
afterEach(() => { for (const server of open.splice(0)) { server.closeAllConnections(); server.close(); } });

/** A port nobody uses. */
async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((done) => probe.listen(0, '127.0.0.1', done));
  const { port } = probe.address() as AddressInfo;
  await new Promise((done) => probe.close(done));
  return port;
}

const answers = (port: number) =>
  fetch(`http://127.0.0.1:${port}/health`).then(async (res) => ((await res.json()) as { status: string }).status === 'ok', () => false);

describe('startRestServer', () => {
  it('is ready once it returns', async () => {
    const port = await freePort();
    open.push(await startRestServer(ctx.services, port));
    expect(await answers(port)).toBe(true);
  });

  it('says so if another program has the port', async () => {
    const other = createServer();
    const port = await freePort();
    await new Promise<void>((done) => other.listen(port, '127.0.0.1', done));
    open.push(other);

    await expect(startRestServer(ctx.services, port)).rejects.toMatchObject({ code: 'EADDRINUSE' });
  });
});

describe('LanServer', () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'lan-server-'));
  const lan = new LanServer(folder);
  afterAll(() => fs.rmSync(folder, { recursive: true, force: true }));
  afterEach(() => lan.stop());

  it('stops serving when the device is no longer the server', async () => {
    const port = await freePort();
    await lan.start(ctx.services, port);
    expect(await answers(port)).toBe(true); // leaves a connection open

    await lan.stop();
    expect(await answers(port)).toBe(false);
  });

  it('moves to another port', async () => {
    const [first, second] = [await freePort(), await freePort()];
    await lan.start(ctx.services, first);
    await lan.start(ctx.services, second);
    expect([await answers(first), await answers(second)]).toEqual([false, true]);
  });

  it('keeps running when started again on the same port', async () => {
    const port = await freePort();
    await lan.start(ctx.services, port);
    await lan.start(ctx.services, port);
    expect(await answers(port)).toBe(true);
  });

  it('can start after a port that was taken', async () => {
    const other = createServer();
    const taken = await freePort();
    await new Promise<void>((done) => other.listen(taken, '0.0.0.0', done));
    open.push(other);

    await expect(lan.start(ctx.services, taken)).rejects.toMatchObject({ code: 'EADDRINUSE' });
    const port = await freePort();
    await lan.start(ctx.services, port);
    expect(await answers(port)).toBe(true);
  });
});
