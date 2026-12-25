/** Practising beside a shop: its files stay as they are, to the last byte. */
import { createHash } from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { todayLocalISO } from '@core/common/dates';
import { PRACTICE_USERS } from '@core/practice/practice-data';
import { practiceFiles, type Made } from '@core/practice/practice-files';
import { PracticeProgress } from '@core/practice/practice-progress';
import { openPractice, type PracticeRoom } from '@core/practice/practice-room';
import { createTestContext } from '../helpers/test-db';
import { createTill, cartLine } from '../helpers/till';

const now: Made = { day: todayLocalISO(), version: '1.0.0', language: 'ar' };
let program: string;
const open: PracticeRoom[] = [];
const enter = async (made = now, anew = false) => { const room = await openPractice(practiceFiles(program), made, anew); open.push(room); return room; };
const leave = (room: PracticeRoom) => { room.repos.base.close(); open.splice(open.indexOf(room), 1); };

/** Every file of the shop with what is in it, and when it was written. */
function shop(): Record<string, string> {
  const files = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : [path.join(dir, e.name)]));
  return Object.fromEntries(files(path.join(program, 'data')).map((file) => [
    file, `${createHash('sha256').update(fs.readFileSync(file)).digest('hex')} ${fs.statSync(file).mtimeMs}`,
  ]));
}

beforeEach(async () => {
  program = fs.mkdtempSync(path.join(os.tmpdir(), 'pharmasys-'));
  fs.mkdirSync(path.join(program, 'data', 'backups'), { recursive: true });
  fs.writeFileSync(path.join(program, 'data', 'backups', 'old.bak'), 'a backup');
  fs.writeFileSync(path.join(program, 'data', 'device-config.json'), '{"mode":"server"}');
  const real = await createTestContext(path.join(program, 'data', 'pharmasys.db'));
  real.destroy();
});
afterEach(() => {
  open.splice(0).forEach((room) => room.repos.base.close());
  fs.rmSync(program, { recursive: true, force: true });
});

it('changes nothing of the shop, whatever is done in it', async () => {
  const before = shop();
  expect(Object.keys(before).length).toBeGreaterThanOrEqual(3);
  const room = await enter();
  const { services } = room;
  await services.shift.open(1, 0);
  const [product] = await services.product.getAll();
  const till = createTill({ ...room, destroy: () => {} });
  const { sale } = await till.sell([cartLine(product.id, { conversion_factor: product.conversion_factor ?? 1 })]);
  await till.giveBack(sale.id, (await services.transaction.getById(sale.id)).items![0].batch_id!, 1, 'parent');
  await services.category.create('Mine', 1);
  await services.backup.create(1); // refused in the window; and even so it would be in the folder of practice
  expect(fs.existsSync(path.join(practiceFiles(program).data, 'backups'))).toBe(true);
  leave(room);
  await enter(now, true);
  expect(shop()).toEqual(before);
});

it('is as it was left on the same day, and new on the next', async () => {
  const first = await enter();
  expect(first.isNew).toBe(true);
  await first.services.category.create('Mine', 1);
  leave(first);
  const again = await enter();
  expect(again.isNew).toBe(false);
  expect((await again.services.category.getAll()).some(({ name }) => name === 'Mine')).toBe(true);
  leave(again);
  const next = await enter({ ...now, day: '2099-01-01' });
  expect(next.isNew).toBe(true);
  expect((await next.services.category.getAll()).some(({ name }) => name === 'Mine')).toBe(false);
});

it('is made anew if the program was ended while it was made, or if it can not be read', async () => {
  const files = practiceFiles(program);
  leave(await enter());
  fs.rmSync(files.made);
  const second = await enter();
  expect(second.isNew).toBe(true);
  leave(second);
  for (const name of fs.readdirSync(files.data)) if (name.startsWith('practice.db')) fs.writeFileSync(path.join(files.data, name), 'not a database at all, but long enough to be looked at'.repeat(40));
  jest.spyOn(console, 'error').mockImplementationOnce(() => {});
  const third = await enter();
  expect(third.isNew).toBe(true);
  expect(await third.services.product.getAll()).toHaveLength(50);
});

it('ticks off what somebody has done, and remembers it for the day', async () => {
  const room = await enter();
  const { services, bus } = room;
  const cashier = (await services.user.getAll()).find(({ username }) => username === PRACTICE_USERS.cashier)!.id;
  const { done } = practiceFiles(program);
  const told: string[] = [];
  const progress = new PracticeProgress(bus, services, done, (task) => told.push(task));
  const shift = await services.shift.open(cashier, 0);
  const product = async (name: string) => (await services.product.getAll()).find((p) => p.name.startsWith(name))!.id;
  const line = (id: number, quantity: number, unit_type: 'parent' | 'child', unit_price: number, conversion_factor: number, discount_percent = 0) => ({ product_id: id, quantity, unit_type, unit_price, conversion_factor, discount_percent });
  const sell = async (item: ReturnType<typeof line>, total: number, rest = {}) => await services.transaction.createSale({
    transaction_type: 'sale', subtotal: total, total_amount: total, payment_method: 'cash', cash_tendered: total, items: [item], ...rest,
  }, cashier, 'cashier');

  const brufen = await sell(line(await product('Brufen'), 1, 'child', 2000, 3), 2000);
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(progress.of(cashier)).toEqual(['one-strip']);
  await sell(line(await product('Panadol 500mg'), 2, 'parent', 10_000, 10), 20_000);
  await sell(line(await product('Augmentin 1g'), 1, 'parent', 19_000, 2), 19_000, { payment_method: 'bank_transfer', cash_tendered: 0, bank_name: 'Fawry', reference_number: '12345678', bank_received_amount: 19_000 });
  await sell(line(await product('Nexium'), 1, 'parent', 16_600, 2, 5), 15_770);
  await services.transaction.createReturn({ original_transaction_id: brufen.id, items: [{ batch_id: brufen.items![0].batch_id!, unit_type: 'child', quantity: 1 }] }, cashier, 'cashier');
  await services.shift.close(shift.id, 0, null, cashier, 'cashier');
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(progress.of(cashier)).toEqual(['two-boxes', 'one-strip', 'transfer', 'discount', 'goods-back', 'close-shift']);
  expect(told).toHaveLength(6); // each once
  expect(progress.of(1)).toEqual([]);
  progress.tick(cashier, 'take-out', true);
  progress.tick(cashier, 'one-strip', false);
  progress.tick(cashier, 'nonsense' as never, true);
  expect(new PracticeProgress(bus, services, done, () => {}).of(cashier)).toEqual(['two-boxes', 'take-out', 'transfer', 'discount', 'goods-back', 'close-shift']);
});
