/**
 * Three tills sell the same goods at the same time over a bad network, while
 * the main computer changes prices. Afterwards the books have to be exact.
 */
import type { AddressInfo } from 'net';
import { createApp } from '@transport/rest/server';
import { createTestContext, type TestContext } from '../helpers/test-db';
import { loadBridge } from './helpers/bridges';

const TILLS = ['sara', 'huda', 'omar'];
const SALES = 25;
const STOCK = 1000;

let ctx: TestContext;
let server: import('http').Server;
let url: string;

beforeEach(async () => {
  ctx = await createTestContext();
  server = createApp(ctx.services).listen(0);
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(async () => {
  server.closeAllConnections();
  await new Promise((done) => server.close(done));
  ctx.destroy();
});

/** The same failures in every run. */
function dice(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
}

/** Loses one request in seven on its way, and as many answers. */
function badNetwork(seed: number): typeof fetch {
  const next = dice(seed);
  return async (input, init) => {
    const luck = String(input).includes('/health') ? 1 : next();
    if (luck < 0.14) throw new TypeError('fetch failed');
    const answer = await fetch(input, init);
    if (luck < 0.28) { await answer.arrayBuffer(); throw new TypeError('fetch failed'); }
    return answer;
  };
}

it('records every sale once, with the right stock and the right money in each drawer', async () => {
  const { services } = ctx;
  const product = await services.product.create({ name: 'Paracetamol', conversion_factor: 1, parent_unit: 'Box' }, 1);
  const batch = await services.batch.create({
    product_id: product.id, quantity_base: STOCK, expiry_date: '2099-12-31', cost_per_parent: 60, selling_price_parent: 100,
  }, 1);

  const sellAt = async (username: string, i: number) => {
    await services.user.create({ username, password: 'secret123', full_name: username, role: 'pharmacist', permissions: ['pos.sales'] }, 1);
    const { api } = loadBridge('preload-rest.js', { serverUrl: url, fetch: badNetwork(i + 7), hurry: 100 });
    // Somebody who can't get in tries again.
    while (!await api.auth.login(username, 'secret123').catch(() => null)) { /* the bad network */ }
    await api.shifts.open(1000);
    const receipts: string[] = [];
    for (let n = 0; n < SALES; n++) {
      const quantity = 1 + ((n + i) % 3);
      const sale = await api.transactions.create({
        cart_id: `${username}-${n}`,
        transaction_type: 'sale',
        items: [{ product_id: product.id, quantity, unit_type: 'parent', unit_price: 100, cost_price: 0, discount_percent: 0 }],
        subtotal: 100 * quantity, discount_amount: 0, tax_amount: 0, total_amount: 100 * quantity,
        payment_method: 'cash', cash_tendered: 100 * quantity,
      } as never);
      receipts.push(sale.transaction_number);
    }
    return { username, receipts };
  };
  const relabel = async () => {
    for (let n = 0; n < 10; n++) {
      await services.batch.update(batch.id, { batch_number: `B${n}` }, 1);
      await new Promise((done) => setTimeout(done, 5));
    }
  };
  const [tills] = await Promise.all([Promise.all(TILLS.map(sellAt)), relabel()]);

  const receipts = tills.flatMap((till) => till.receipts);
  expect(new Set(receipts).size).toBe(TILLS.length * SALES);

  const sold = await ctx.repos.base.getAll<{ username: string; sales: number; money: number }>(
    `SELECT u.username, COUNT(*) AS sales, SUM(t.total_amount) AS money
     FROM transactions t JOIN users u ON u.id = t.user_id GROUP BY u.id ORDER BY u.id`);
  expect(sold.map(({ username, sales }) => [username, sales])).toEqual(TILLS.map((username) => [username, SALES]));

  const total = sold.reduce((sum, { money }) => sum + money, 0);
  expect((await services.batch.getById(batch.id)).quantity_base).toBe(STOCK - total / 100);
  for (const { username, money } of sold) {
    const user = (await services.user.getAll()).find((u) => u.username === username)!;
    const shift = (await services.shift.getCurrent(user.id))!;
    expect((await services.shift.getExpectedCash(shift.id)).expected_cash).toBe(1000 + money);
  }
}, 60_000);
