/** A second computer keeps a copy of the data, and goes on from it when the main computer breaks. */
import * as fs from 'fs';
import * as http from 'http';
import * as os from 'os';
import * as path from 'path';
import type { AddressInfo } from 'net';
import { CopyKeeper, readTookOver } from '../../src/platform/electron/copy-keeper';
import { nowLocal } from '@core/common/dates';
import { listBackupFiles } from '@core/repositories/sql/database-file';
import { identityOf } from '@transport/identity';
import { createApp } from '@transport/rest/server';
import { createTestContext, type TestContext } from '../helpers/test-db';
import { cartLine, createTill } from '../helpers/till';

let folder: string, main: TestContext, server: http.Server, url: string, till: CopyKeeper, tillData: string;
let sell: () => Promise<unknown>;

beforeEach(async () => {
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'copies-'));
  fs.mkdirSync(path.join(folder, 'main'));
  tillData = path.join(folder, 'till');
  main = await createTestContext(path.join(folder, 'main', 'pharmasys.db'));
  const { product } = await createTill(main).stock({ price: 1000 });
  sell = () => createTill(main).sell([cartLine(product.id, { unit_price: 1000 })]);
  await sell();
  server = createApp(main.services, path.join(folder, 'main')).listen(0, '127.0.0.1');
  await new Promise((resolve) => { server.once('listening', resolve); });
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  till = new CopyKeeper(tillData, () => url);
});
afterEach(async () => {
  till.pause();
  server.closeAllConnections();
  await new Promise((resolve) => { server.close(resolve); });
  main.destroy();
  fs.rmSync(folder, { recursive: true, force: true });
  jest.restoreAllMocks();
  jest.useRealTimers();
});

async function switchOn() {
  const { name, keyHash } = till.prepare();
  const { id } = await main.services.copies.add(name, keyHash, 1);
  return { id, here: await till.start(id) };
}
const copies = () => listBackupFiles(path.join(tillData, 'copies'));
const salesIn = async (file: string) => {
  const ctx = await createTestContext(file);
  const { n } = (await ctx.repos.base.getOne<{ n: number }>('SELECT COUNT(*) AS n FROM transactions'))!;
  ctx.destroy();
  return n;
};

it('has a copy right away, and the main computer knows of it', async () => {
  const { here } = await switchOn();
  expect(here).toMatchObject({ problem: null, from: expect.stringContaining(nowLocal().slice(0, 15)) });
  expect(copies()).toHaveLength(1);
  expect(await main.services.copies.getPlaces()).toMatchObject({ keepers: [{ name: os.hostname(), last: here.from }], due: false });

  await till.refresh(); // nothing was sold since
  expect(copies()).toHaveLength(1);
});

it('gets a new one when something was sold and some minutes have passed', async () => {
  await switchOn();
  await sell();
  const later = Date.now() + 11 * 60_000;
  jest.spyOn(Date, 'now').mockReturnValue(later);
  await till.refresh();
  expect(copies()).toHaveLength(2);
  expect(await salesIn(path.join(tillData, 'copies', copies()[0]))).toBe(2);
});

it('gives nothing to anybody without the key', async () => {
  const cashier = await main.services.user.create({ username: 'sara', password: 'Sara-1234', full_name: 'Sara', role: 'cashier' }, 1);
  expect(cashier.role).toBe('cashier');
  const login = await (await fetch(`${url}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'sara', password: 'Sara-1234' }) })).json();
  const asCashier = { authorization: `Bearer ${(login.data ?? login).sessionToken ?? (login.data ?? login).token}` };
  expect((await fetch(`${url}/api/v1/copies/newest`, { headers: asCashier })).status).toBe(403);
  expect((await fetch(`${url}/api/v1/copies`, { headers: asCashier })).status).toBe(403);
  expect((await fetch(`${url}/api/v1/copies/newest`)).status).toBe(403);

  const { id } = await switchOn();
  await main.services.copies.remove(id, 1); // the owner doesn't want it there any more
  await sell();
  await till.refresh();
  expect(till.here()).toMatchObject({ problem: 'The main computer does not know this copy. Switch it on again.' });
  expect(copies()).toHaveLength(1); // what is there may be all that is left one day
  await till.stop();
  expect(fs.existsSync(path.join(tillData, 'copies'))).toBe(false);
});

it('keeps the good copy when a damaged one arrives, or another main computer answers', async () => {
  await switchOn();
  const [good] = copies();
  const { id } = identityOf(path.join(folder, 'main'));
  let answersAs = id;
  const wrong = http.createServer((req, res) => {
    if (req.url === '/health') { res.end(JSON.stringify({ id: answersAs, name: 'x', turn: 0 })); return; }
    res.writeHead(200, { 'x-copy-name': good.replace(/T\d\d/, 'T23'), 'x-copy-sha256': '00' });
    res.end('half a file');
  }).listen(0, '127.0.0.1');
  await new Promise((resolve) => { wrong.once('listening', resolve); });
  const right = url;
  url = `http://127.0.0.1:${(wrong.address() as AddressInfo).port}`;
  await till.refresh();
  expect(till.here().problem).toBe('The copy arrived damaged.');
  answersAs = 'another';
  await till.refresh();
  expect(till.here().problem).toMatch(/different main computer/);
  expect(copies()).toEqual([good]);
  url = right;
  await new Promise((resolve) => { wrong.close(resolve); });
});

it('goes on where the broken computer stopped, with the password of an administrator', async () => {
  fs.mkdirSync(tillData);
  fs.writeFileSync(path.join(tillData, 'pharmasys.db'), 'data of its own, from before');
  await switchOn();
  await main.services.user.create({ username: 'omar', password: 'Omar-1234', full_name: 'Omar', role: 'pharmacist' }, 1);

  await expect(till.takeOver('admin', 'wrong')).rejects.toMatchObject({ code: 'AUTHENTICATION_ERROR' });
  await expect(till.takeOver('omar', 'Omar-1234')).rejects.toMatchObject({ code: 'AUTHENTICATION_ERROR' });
  expect(fs.readFileSync(path.join(tillData, 'pharmasys.db'), 'utf8')).toBe('data of its own, from before');

  const { from } = till.here();
  await till.takeOver('admin', 'admin123');
  expect(await salesIn(path.join(tillData, 'pharmasys.db'))).toBe(1);
  expect(fs.readdirSync(tillData).some((f) => f.startsWith('pharmasys.db.before-'))).toBe(true);
  // The others look for the same ID, and the broken one sees that it was replaced
  expect(identityOf(tillData)).toMatchObject({ id: identityOf(path.join(folder, 'main')).id, turn: 1 });
  expect(listBackupFiles(path.join(tillData, 'backups'))).toHaveLength(1);
  expect(till.here()).toEqual({ id: null, from: null, problem: null });
  expect(readTookOver(tillData)).toEqual({ user_id: 1, from, main: os.hostname() });
  expect(readTookOver(tillData)).toBeNull();
}, 20_000);

it('uses the copy before if the newest is damaged', async () => {
  await switchOn();
  await sell();
  jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 11 * 60_000);
  await till.refresh();
  fs.writeFileSync(path.join(tillData, 'copies', copies()[0]), 'damaged on the disk');
  await till.takeOver('admin', 'admin123');
  expect(await salesIn(path.join(tillData, 'pharmasys.db'))).toBe(1);
}, 20_000);

it('reminds of a copy when much could be lost', async () => {
  const { copies: service } = main.services;
  expect((await service.getPlaces()).due).toBe(false); // the shop has just begun
  await main.repos.base.run("UPDATE sqlite_sequence SET seq = 80 WHERE name = 'transactions'");
  await sell();
  expect((await service.getPlaces()).due).toBe(true);
  await service.savedOutside('E:\\', 1);
  expect(await service.getPlaces()).toMatchObject({ due: false, outside: { folder: 'E:\\' } });
  jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 8 * 86_400_000);
  expect((await service.getPlaces()).due).toBe(true);
});
