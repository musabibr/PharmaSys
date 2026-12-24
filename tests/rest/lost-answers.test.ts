/**
 * A network loses answers: the server has carried out a request, and the till
 * never hears about it. The till, or the browser inside it, then sends the
 * request again. Earlier versions saved such a sale twice.
 */
import request from 'supertest';
import { createApp } from '@transport/rest/server';
import type { Transaction } from '@core/types/models';
import { createTestContext, type TestContext } from '../helpers/test-db';
import { createTill } from '../helpers/till';
import { openLanClient } from './helpers/bridges';
import { differences, spendWorkday } from './helpers/workday';

const isChange = (init?: RequestInit) => init?.method !== undefined && init.method !== 'GET';
const lost = () => { throw new TypeError('Failed to fetch'); };

describe('with a till', () => {
  let ctx: TestContext;
  let client: Awaited<ReturnType<typeof openLanClient>>;
  let network: typeof fetch;
  let now = 0; // what the till has waited, in ms

  beforeEach(async () => {
    ctx = await createTestContext();
    network = fetch;
    now = 0;
    client = await openLanClient(ctx.services, {
      fetch: (...args) => network(...args), hurry: 100, clock: { now: () => Date.now() + now },
    });
    await client.api.auth.login('admin', 'admin123');
    await client.api.shifts.open(0);
  });
  afterEach(async () => { await client.close(); ctx.destroy(); });

  async function boxOf(price: number) {
    const { product, batchIds } = await createTill(ctx).stock({ price, batches: [20] });
    const sale = {
      transaction_type: 'sale', payment_method: 'cash', subtotal: price, discount_amount: 0, total_amount: price, cash_tendered: price,
      items: [{ product_id: product.id, quantity: 1, unit_type: 'parent', unit_price: price }],
    } as const;
    return {
      sale: () => client.api.transactions.create(sale as never) as Promise<Transaction>,
      stock: async () => (await ctx.services.batch.getById(batchIds[0])).quantity_base,
      sales: async () => (await ctx.services.transaction.getAll({ transaction_type: 'sale' })).total,
    };
  }

  /** The next answers to changes get lost, after the server has done its work. */
  function loseAnswers(times: number) {
    network = async (url, init) => {
      const answer = await fetch(url, init);
      return isChange(init) && times-- > 0 ? lost() : answer;
    };
  }

  it('saves a sale once when its answer gets lost', async () => {
    const box = await boxOf(1000);
    loseAnswers(2);
    const sale = await box.sale();
    expect(sale).toMatchObject({ total_amount: 1000, transaction_type: 'sale' });
    expect(await box.stock()).toBe(19);
    expect(await box.sales()).toBe(1);
    expect((await client.api.shifts.getExpectedCash((await ctx.services.shift.getCurrent(1))!.id)).expected_cash).toBe(1000);
  });

  it('saves two equal sales as two', async () => {
    const box = await boxOf(1000);
    loseAnswers(1);
    const first = await box.sale();
    const second = await box.sale();
    expect(second.id).not.toBe(first.id);
    expect(await box.stock()).toBe(18);
  });

  it('waits for a server that is away, and tells the screens', async () => {
    const box = await boxOf(1000);
    const seen: boolean[] = [];
    const stop = client.api.connection.onChange((connected) => seen.push(connected));
    let away = 6;
    network = async (url, init) => (away-- > 0 ? lost() : fetch(url, init));
    const [sale, products] = await Promise.all([box.sale(), client.api.products.getAll()]);
    expect(sale.total_amount).toBe(1000);
    expect(products.length).toBeGreaterThan(0);
    expect(await box.stock()).toBe(19);
    expect(seen).toEqual([true, false, true]);
    stop();
  });

  it('finds out after a long wait that the sale was saved', async () => {
    const box = await boxOf(1000);
    network = async (url, init) => {
      const answer = await fetch(url, init);
      if (!String(url).endsWith('/sale')) return answer;
      now += 60_000;
      return lost();
    };
    expect(await box.sale()).toMatchObject({ total_amount: 1000 });
    expect(await box.sales()).toBe(1);
  });

  it('says that nothing was saved, and then nothing is, even if the request arrives after all', async () => {
    const box = await boxOf(1000);
    let onItsWay: (() => Promise<Response>) | undefined;
    network = async (url, init) => {
      if (!String(url).endsWith('/sale')) return await fetch(url, init);
      onItsWay = () => fetch(url, { ...init, signal: undefined });
      now += 60_000;
      return lost();
    };
    await expect(box.sale()).rejects.toMatchObject({ code: 'NOT_SAVED' });
    expect((await onItsWay!()).status).toBe(409);
    expect(await box.stock()).toBe(20);
    network = fetch;
    await box.sale(); // done again by the user
    expect(await box.stock()).toBe(19);
  });

  it('passes a refusal on at once', async () => {
    const box = await boxOf(1000);
    let sent = 0;
    network = async (url, init) => { sent += isChange(init) ? 1 : 0; return await fetch(url, init); };
    for (let i = 0; i < 20; i++) await box.sale();
    await expect(box.sale()).rejects.toMatchObject({ code: 'VALIDATION_ERROR', statusCode: 400 });
    expect(sent).toBe(21);
  });

  it('does not send a login again', async () => {
    let sent = 0;
    network = async () => { sent++; return lost(); };
    await expect(client.api.auth.login('admin', 'admin123')).rejects.toThrow(/Cannot reach server/);
    expect(sent).toBe(1);
  });
});

describe('the server', () => {
  let ctx: TestContext;
  let app: ReturnType<typeof createApp>;
  const login = async (username: string, password: string) =>
    (await request(app).post('/api/v1/auth/login').send({ username, password })).body.data.token as string;
  const expense = (token: string, number: string | undefined, amount = 500) => {
    const post = request(app).post('/api/v1/expenses').set('x-session-token', token);
    if (number) post.set('Idempotency-Key', number);
    return post.send({ category_id: 1, amount, description: 'Tea', payment_method: 'cash', expense_date: '2026-01-05' });
  };
  const saved = async () => (await ctx.services.expense.getAll({})).data;

  beforeEach(async () => { ctx = await createTestContext(); app = createApp(ctx.services); });
  afterEach(() => ctx.destroy());

  it('gives the same answer to the same number, also after a restart', async () => {
    const first = await expense(await login('admin', 'admin123'), 'a');
    app = createApp(ctx.services);
    const again = await expense(await login('admin', 'admin123'), 'a');
    expect([again.status, again.body]).toEqual([first.status, first.body]);
    expect(first.status).toBe(201);
    expect(await saved()).toHaveLength(1);
  });

  it('carries out what arrives twice at the same moment once', async () => {
    const token = await login('admin', 'admin123');
    const answers = await Promise.all(Array.from({ length: 5 }, () => expense(token, 'a')));
    expect(new Set(answers.map((a) => a.body.data.id)).size).toBe(1);
    expect(await saved()).toHaveLength(1);
  });

  it('tries again what it refused before', async () => {
    const token = await login('admin', 'admin123');
    expect((await expense(token, 'a', -1)).status).toBe(400);
    expect((await expense(token, 'a')).status).toBe(201);
    expect(await saved()).toHaveLength(1);
  });

  it('saves neither the change nor its number if one of them fails', async () => {
    const token = await login('admin', 'admin123');
    ctx.repos.base.db.exec(`CREATE TRIGGER full BEFORE INSERT ON saved_requests BEGIN SELECT RAISE(ABORT, 'disk full'); END`);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    expect((await expense(token, 'a')).status).toBe(500);
    expect(await saved()).toHaveLength(0);
    expect((await ctx.services.audit.getAll({ action: 'CREATE_EXPENSE' })).total).toBe(0);
  });

  it('works for devices of earlier versions, which send no number', async () => {
    const token = await login('admin', 'admin123');
    await expense(token, undefined);
    await expense(token, undefined);
    expect(await saved()).toHaveLength(2);
  });

  it('shows an answer only to the user who asked', async () => {
    const admin = await login('admin', 'admin123');
    await expense(admin, 'a');
    const other = await login('cashier', 'cashier123');
    const settle = (token: string) => request(app).post('/api/v1/requests/a/settle').set('x-session-token', token).send({});
    expect((await settle(other)).body.data).toEqual({ saved: true });
    expect((await settle(admin)).body.data).toMatchObject({ saved: true, answer: { amount: 500 } });
    expect((await request(app).post('/api/v1/requests/a/settle').send({})).status).toBe(401);
  });

  it('forgets old answers', async () => {
    const token = await login('admin', 'admin123');
    ctx.repos.base.db.exec(`INSERT INTO saved_requests (number, user_id, answer, created_at) VALUES ('old', 1, '{}', datetime('now', 'localtime', '-8 days')), ('new', 1, '{}', datetime('now', 'localtime', '-6 days'))`);
    await expense(token, 'a');
    expect((await ctx.repos.base.getAll<{ number: string }>('SELECT number FROM saved_requests ORDER BY number')).map((r) => r.number)).toEqual(['a', 'new']);
  });
});

it('gets through a whole working day in which every change is answered only the second time', async () => {
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  const good = await spendWorkday((services) => openLanClient(services));
  const seen = new Set<string>();
  const bad = await spendWorkday((services) => openLanClient(services, {
    hurry: 1000,
    fetch: async (url, init) => {
      const answer = await fetch(url, init);
      const number = (init?.headers as Record<string, string> | undefined)?.['Idempotency-Key'];
      if (!number || seen.has(number)) return answer;
      seen.add(number);
      return lost();
    },
  }));
  expect(seen.size).toBeGreaterThan(80);
  expect(differences(good.log, bad.log)).toEqual([]);
}, 60_000);
