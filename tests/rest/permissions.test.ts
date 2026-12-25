/**
 * The same permission opens the same doors in the server's own window and on
 * a LAN client. Hiding a button is not enough: a request can be sent without it.
 */
import { createTestContext, type TestContext } from '../helpers/test-db';
import { ALL_PERMISSION_KEYS, PERMISSION_REGISTRY, type PermissionKey } from '@core/common/permissions';
import type { PharmaSysApi } from '@/api/types';
import { methodsOf, openDesktop, openLanClient, OUTSIDE } from './helpers/bridges';

jest.setTimeout(30_000); // a few thousand requests

type Till = { api: PharmaSysApi; close: () => Promise<void> };
let ctx: TestContext;
let office: Till;
let till: Till;
let sara: number;

const mayDo = (...permissions: PermissionKey[]) =>
  ctx.repos.base.run('UPDATE users SET permissions_json = ? WHERE id = ?', [JSON.stringify(permissions), sara]);

beforeAll(async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {}); // calls that make no sense
  ctx = await createTestContext();
  sara = (await ctx.services.user.create({ username: 'sara', full_name: 'Sara', password: 'password123', role: 'cashier' } as any, 1)).id;
  office = openDesktop(ctx.services);
  till = await openLanClient(ctx.services);
  await office.api.auth.login('sara', 'password123');
  await till.api.auth.login('sara', 'password123');
});
afterAll(async () => { await till.close(); ctx.destroy(); jest.restoreAllMocks(); });

describe('every method', () => {
  /** Whether the user gets past the permission check. The arguments make no sense, so nothing happens after it. */
  async function allowed(api: PharmaSysApi, method: string): Promise<boolean> {
    const [ns, name] = method.split('.');
    try {
      await (api as any)[ns][name]({}, {}, {}, {});
      return true;
    } catch (err) {
      const { code, message } = err as Error & { code?: string };
      if (!code) throw new Error(`${method} was never sent: ${message}`);
      return code !== 'PERMISSION_ERROR';
    }
  }

  /** Method → the permissions that open it, "nothing special", or "administrators". */
  async function doors(api: PharmaSysApi): Promise<Record<string, string>> {
    const methods = methodsOf(api).filter((m) => !OUTSIDE.includes(m) && !m.startsWith('auth.')).sort();
    const open = async (candidates: string[], permissions: PermissionKey[]) => {
      await mayDo(...permissions);
      const answers = await Promise.all(candidates.map((m) => allowed(api, m)));
      return candidates.filter((_, i) => answers[i]);
    };
    const everybody = await open(methods, []);
    const found: Record<string, string[]> = {};
    for (const group of PERMISSION_REGISTRY) {
      const keys = group.permissions.map((p) => p.key);
      const some = (await open(methods, keys)).filter((m) => !everybody.includes(m));
      for (const key of keys) {
        for (const m of await open(some, [key])) (found[m] ??= []).push(key);
      }
    }
    return Object.fromEntries(methods.map((m) =>
      [m, everybody.includes(m) ? 'nothing special' : found[m]?.join(', ') ?? 'administrators']));
  }

  it('needs the same permission on both', async () => {
    const [onServer, onLan] = [await doors(office.api), await doors(till.api)];
    const different = Object.keys(onServer).filter((m) => onServer[m] !== onLan[m])
      .map((m) => `${m}\n    server: ${onServer[m]}\n    LAN:    ${onLan[m]}`);
    expect(different).toEqual([]);

    // Open to everyone who works here: selling needs it, and whoever finds a shelf empty writes it down.
    expect(Object.keys(onServer).filter((m) => onServer[m] === 'nothing special')).toEqual([
      'app.info', 'categories.getAll', 'connection.getClockDoubt', 'orderList.add', 'orderList.addMany', 'orderList.getAll', 'orderList.getLow', 'orderList.remove',
      'orderList.restore', 'orderList.update', 'products.findByBarcode', 'products.getAll', 'products.getById', 'products.getList',
      'products.getReplacements', 'products.search', 'settings.get', 'settings.getAll', 'shifts.getCurrent', 'shifts.getLastCash',
    ]);
    expect(onServer).toMatchObject({
      'settings.set': 'administrators',
      'transactions.getSalesByProduct': 'inventory.batches.view',
      // The owner decides who may sell what the records say is not there.
      'batches.addFound': 'pos.found',
      // The checkout asks before it hands back cash.
      'cashExchanges.validateCashAvailability': expect.stringContaining('pos.bank_transfer'),
      // The screens that these permissions open.
      'reports.stockCheck': expect.stringContaining('inventory.stock_ledger'),
      'reports.stockRecords': expect.stringContaining('inventory.stock_ledger'),
      'reports.productMovements': expect.stringContaining('inventory.stock_ledger'),
      'inventory.getAdjustments': expect.stringContaining('inventory.batches.view'),
      'inventory.reportDamage': 'inventory.batches.damage, inventory.batches.adjust',
      'purchases.getAll': 'purchases.view, purchases.manage',
      'suppliers.getAll': 'purchases.view, purchases.manage',
      'suppliers.getDebts': 'purchases.view, purchases.manage',
      'suppliers.getDuePayments': 'purchases.view, purchases.manage',
      'suppliers.pay': 'purchases.pay',
      'suppliers.undoPayment': 'purchases.pay',
      'suppliers.getDrawers': 'purchases.pay',
    });
  });

  it('is of no use only for these permissions, which hide figures on a screen', async () => {
    const used = new Set(Object.values(await doors(office.api)).flatMap((d) => d.split(', ')));
    expect(ALL_PERMISSION_KEYS.filter((key) => !used.has(key))).toEqual([
      'inventory.categories.view', 'inventory.view_costs', 'finance.view_totals', 'pos.discounts',
    ]);
  });
});

describe.each([['the server\'s window', () => office], ['a LAN client', () => till]])('at %s', (_name, device) => {
  const ask = () => device().api;
  const refused = (promise: Promise<unknown>) => expect(promise.then(() => 'allowed', (e) => e)).resolves;
  let product: number;
  let sale: (over?: object, line?: object) => any;

  beforeAll(async () => {
    product = (await ctx.services.product.create({ name: `Syrup ${_name}`, parent_unit: 'Box', child_unit: 'Bottle', conversion_factor: 1 } as any, 1)).id;
    await ctx.services.batch.create({ product_id: product, expiry_date: '2040-01-31', quantity_base: 100, cost_per_parent: 500, selling_price_parent: 1000 } as any, 1);
    sale = (over = {}, line = {}) => ({
      items: [{ product_id: product, quantity: 1, unit_type: 'parent', unit_price: 1000, discount_percent: 0, ...line }],
      transaction_type: 'sale', subtotal: 1000, discount_amount: 0, total_amount: 1000, payment_method: 'cash', cash_tendered: 1000, ...over,
    });
    if (!await ctx.services.shift.getCurrent(sara)) await ctx.services.shift.open(sara, 5000);
  });

  it('sells for the shelf price in cash with nothing but the right to sell', async () => {
    await mayDo('pos.sales');
    await expect(ask().transactions.create(sale())).resolves.toMatchObject({ total_amount: 1000 });
  });

  it('gives discounts only with that permission', async () => {
    const onLine = sale({ subtotal: 900, total_amount: 900 }, { discount_percent: 10 });
    const onSale = sale({ discount_amount: 100, total_amount: 900 });
    // The till sends the price itself, so a low price would be a way around it.
    const lowPrice = sale({ subtotal: 900, total_amount: 900 }, { unit_price: 900 });
    await mayDo('pos.sales');
    await refused(ask().transactions.create(onLine)).toMatchObject({ code: 'PERMISSION_ERROR' });
    await refused(ask().transactions.create(onSale)).toMatchObject({ code: 'PERMISSION_ERROR' });
    await refused(ask().transactions.create(lowPrice)).toMatchObject({ message: expect.stringContaining('price') });
    await mayDo('pos.sales', 'pos.discounts');
    for (const discounted of [onLine, onSale, lowPrice]) {
      await expect(ask().transactions.create(discounted)).resolves.toMatchObject({ total_amount: 900 });
    }
  });

  it('takes bank transfers only with that permission', async () => {
    const bank = sale({ payment_method: 'bank_transfer', cash_tendered: undefined, bank_name: '12', reference_number: '1' });
    const mixed = sale({ payment_method: 'mixed', cash_tendered: 400, payment: { cash: 400, bank: 600 }, bank_name: '12', reference_number: '1' });
    await mayDo('pos.sales');
    await refused(ask().transactions.create(bank)).toMatchObject({ code: 'PERMISSION_ERROR' });
    await refused(ask().transactions.create(mixed)).toMatchObject({ code: 'PERMISSION_ERROR' });
    await mayDo('pos.sales', 'pos.bank_transfer');
    await expect(ask().transactions.create(bank)).resolves.toMatchObject({ payment_method: 'bank_transfer' });
    await expect(ask().transactions.create(mixed)).resolves.toMatchObject({ payment_method: 'mixed' });
  });

  it('pays a supplier only with that permission, and only out of one\'s own drawer', async () => {
    const { id } = await ctx.services.purchase.createPurchase({
      purchase_date: '2026-01-31', total_amount: 900, payment_plan: { type: 'installments', installments: [{ due_date: '2040-01-31', amount: 900 }] },
      items: [{ product_id: product, quantity: 1, cost_per_parent: 900, selling_price_parent: 1000, expiry_date: '2040-01-31' }],
    } as any, 1);
    const pay = (open: number, over = {}) => ask().suppliers.pay({ invoices: [{ id, open, amount: 300 }], taken_from: 'drawer', ...over });
    const theirs = await ctx.services.shift.getCurrent(1) ?? await ctx.services.shift.open(1, 5000);
    await mayDo('pos.sales', 'purchases.view', 'purchases.manage', 'purchases.edit');
    await refused(pay(900)).toMatchObject({ code: 'PERMISSION_ERROR' });
    await mayDo('pos.sales', 'purchases.view', 'purchases.pay');
    await refused(pay(900, { shift_id: theirs.id })).toMatchObject({ code: 'PERMISSION_ERROR' });
    const payment = await pay(900);
    expect(payment).toMatchObject({ amount: 300, drawer_of: 'sara', undo_blocked: null });
    await mayDo('pos.sales', 'purchases.view');
    await refused(ask().suppliers.undoPayment(payment.id!)).toMatchObject({ code: 'PERMISSION_ERROR' });
    await mayDo('purchases.pay');
    await expect(ask().suppliers.undoPayment(payment.id!)).resolves.toEqual({ success: true });
  });

  it('says what a product has cost only with that permission', async () => {
    await ctx.services.purchase.createPurchase({
      purchase_date: '2026-01-31', total_amount: 500, payment_plan: { type: 'full', payment_method: 'cash' },
      items: [{ product_id: product, quantity: 1, cost_per_parent: 500, selling_price_parent: 1000, expiry_date: '2040-01-31' }],
    } as any, 1);
    const cost = { cost_per_parent: 500, line_total: 500 };
    await mayDo('inventory.valuation', 'inventory.view_costs');
    expect((await ask().reports.productMovements(product)).purchases[0]).toMatchObject({ quantity_received: 1, ...cost });
    await mayDo('inventory.valuation');
    const { purchases, sales } = await ask().reports.productMovements(product);
    expect(purchases[0]).toMatchObject({ quantity_received: 1 });
    for (const key of Object.keys(cost)) expect(purchases[0]).not.toHaveProperty(key);
    expect(sales[0]).toHaveProperty('line_total');
  });

  it('changes a product\'s units with an invoice only with the right to manage products', async () => {
    const line = {
      product_id: product, quantity: 1, cost_per_parent: 500, selling_price_parent: 1000, expiry_date: '2040-01-31',
      product_units: { parent_unit: 'Box', child_unit: 'Bottle', conversion_factor: 6 },
    };
    const invoice = { purchase_date: '2026-12-01', total_amount: 500, payment_plan: { type: 'full', payment_method: 'cash' }, pending_items: [{ raw_data: '{"quantity":1,"costPerParent":500}' }] };
    await mayDo('purchases.view', 'purchases.manage');
    const { id } = await ask().purchases.create(invoice as any);
    const [parked] = await ask().purchases.getPendingItems(id);
    await refused(ask().purchases.create({ ...invoice, items: [line], pending_items: [] } as any)).toMatchObject({ code: 'PERMISSION_ERROR' });
    await refused(ask().purchases.addItems(id, { items: [line] } as any)).toMatchObject({ code: 'PERMISSION_ERROR' });
    await refused(ask().purchases.completePendingItem(parked.id, line as any)).toMatchObject({ code: 'PERMISSION_ERROR' });
    await mayDo('purchases.view', 'purchases.manage', 'inventory.products.manage');
    await expect(ask().purchases.completePendingItem(parked.id, line as any)).resolves.toMatchObject({ id });
  });

  it('updates existing products from a file only with the rights to edit and price them', async () => {
    const row = { product_id: product, name: 'x', quantity_base: 0, generic_name: `Generic ${_name}`, selling_price_parent: 1000 };
    const rows = [row, { ...row, update: true }];
    await mayDo('inventory.products.bulk_import');
    await expect(ask().products.bulkCreate([row] as any)).resolves.toMatchObject([{ success: true, created: false }]);
    await refused(ask().products.bulkCreate(rows as any)).toMatchObject({ code: 'PERMISSION_ERROR' });
    await mayDo('inventory.products.bulk_import', 'inventory.products.manage');
    await refused(ask().products.bulkCreate(rows as any)).toMatchObject({ code: 'PERMISSION_ERROR' });
    await mayDo('inventory.products.bulk_import', 'inventory.products.manage', 'inventory.batches.manage');
    await expect(ask().products.bulkCreate(rows as any)).resolves.toMatchObject([{ success: true }, { success: true }]);
  });

  it('keeps "own" to the user\'s own sales and shifts', async () => {
    if (!await ctx.services.shift.getCurrent(1)) await ctx.services.shift.open(1, 7000);
    const mine = (await ctx.services.shift.getCurrent(sara))!.id;
    const others = (await ctx.services.shift.getCurrent(1))!.id;
    const mySale = await ctx.services.transaction.createSale(sale(), sara, 'cashier');
    const otherSale = await ctx.services.transaction.createSale(sale(), 1, 'admin');
    const lines = (t: any) => ({ original_transaction_id: t.id, items: [{ batch_id: t.items[0].batch_id, quantity: 1, unit_type: 'parent' }] });

    await mayDo('pos.sales', 'pos.bank_transfer', 'finance.transactions.view_own', 'finance.transactions.return_own', 'finance.shifts.view_own', 'finance.cash_exchanges.view_own');
    for (const [saleId, shiftId, ok] of [[mySale.id, mine, true], [otherSale.id, others, false]] as const) {
      for (const call of [
        () => ask().transactions.getById(saleId),
        () => ask().transactions.getForReturn(saleId),
        () => ask().shifts.getExpectedCash(shiftId),
        () => ask().shifts.getReport(shiftId),
        () => ask().cashExchanges.validateCashAvailability({ amount: 0, shiftId }),
      ]) {
        const answer = await call().then(() => true, (e: any) => (e.code === 'PERMISSION_ERROR' ? false : e));
        expect([String(call), answer]).toEqual([String(call), ok]);
      }
    }
    await refused(ask().transactions.createReturn(lines(otherSale) as any)).toMatchObject({ code: 'PERMISSION_ERROR' });
    await expect(ask().transactions.createReturn(lines(mySale) as any)).resolves.toMatchObject({ transaction_type: 'return' });
    await refused(ask().transactions.findForReturn(otherSale.transaction_number)).toMatchObject({ code: 'PERMISSION_ERROR' });
    await expect(ask().transactions.findForReturn(mySale.transaction_number)).resolves.toMatchObject({ sale_id: mySale.id });
    // Asking for somebody else's list gives the user's own.
    expect((await ask().transactions.getAll({ user_id: 1 } as any)).data.every((t) => t.user_id === sara)).toBe(true);
    expect((await ask().shifts.getAll({ user_id: 1 } as any)).data.every((t) => t.user_id === sara)).toBe(true);

    await mayDo('finance.transactions.view', 'finance.shifts.view');
    await expect(ask().transactions.getById(otherSale.id)).resolves.toBeTruthy();
    await expect(ask().shifts.getExpectedCash(others)).resolves.toBeTruthy();
    await expect(ask().shifts.getReport(others)).resolves.toBeTruthy();
  });
});
