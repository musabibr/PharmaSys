/**
 * Goods come back: the sale is found by whatever the customer has, on any day,
 * and he gets what he paid.
 */
import { createTestContext, type TestContext } from '../helpers/test-db';
import { ADMIN, cartLine, cash, createTill, putOnDay } from '../helpers/till';
import { goodsOfSale, takeBack } from '@core/common/goods-back';
import { cashOfRefund } from '@core/common/sale-math';
import type { PermissionKey } from '@core/common/permissions';
import type { SaleForReturn, UserPublic } from '@core/types/models';
import * as own from '@transport/own-records';

let ctx: TestContext;
let till: ReturnType<typeof createTill>;
let boss: UserPublic;

const user = async (username: string, ...permissions: PermissionKey[]): Promise<UserPublic> => {
  const { id } = await ctx.services.user.create({ username, full_name: username, password: 'password123', role: 'cashier' } as any, ADMIN);
  await ctx.repos.base.run('UPDATE users SET permissions_json = ? WHERE id = ?', [JSON.stringify(permissions), id]);
  return await ctx.services.user.getById(id);
};
/** The same sale, made by somebody else. */
const soldBy = (saleId: number, userId: number, shiftId: number | null = null) =>
  ctx.repos.base.run('UPDATE transactions SET user_id = ?, shift_id = ? WHERE id = ?', [userId, shiftId, saleId]);
const daysAgo = (days: number) => {
  const day = new Date(Date.now() - days * 86_400_000);
  return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')} 11:42:00`;
};
const find = async (text: string, who = boss) => {
  const { sale_id, sales } = await own.findForReturn(ctx.services, who, text);
  return sale_id ?? sales.map((sale) => sale.id);
};
const open = (id: number, who = boss): Promise<SaleForReturn> => own.getForReturn(ctx.services, who, id);
/** As the screen does it: a number of small units of a product. */
async function giveBack(sale: SaleForReturn, quantity: number, line = 0, who = boss) {
  const goods = goodsOfSale(sale.items, sale.returned)[line];
  const { items, refund } = takeBack(goods, quantity);
  const back = await own.createReturn(ctx.services, who, { original_transaction_id: sale.id, items });
  return { shown: refund, shownCash: cashOfRefund(sale, refund), back };
}

beforeAll(async () => {
  ctx = await createTestContext();
  till = createTill(ctx);
  boss = await ctx.services.user.getById(ADMIN);
});
afterAll(() => ctx.destroy());

describe('a sale is found', () => {
  let product: { id: number };
  let older: number;
  let newer: number;

  beforeAll(async () => {
    ({ product } = await till.stock({ price: 1000, cf: 10 }));
    await ctx.repos.base.run("UPDATE products SET name = 'Amoxicillin 500mg Capsules', barcode = '6291100080014' WHERE id = ?", [product.id]);
    older = (await till.sell([cartLine(product.id)], { ...cash, customerName: 'Osman Ali', customerPhone: '0912345678' })).sale.id;
    newer = (await till.sell([cartLine(product.id, { quantity: 2 })])).sale.id;
    await ctx.repos.base.run("UPDATE transactions SET transaction_number = 'TXN-20261120-0014' WHERE id = ?", [older]);
    await ctx.repos.base.run("UPDATE transactions SET transaction_number = 'TXN-20261221-0014' WHERE id = ?", [newer]);
    await putOnDay(ctx, older, daysAgo(30));
    await putOnDay(ctx, newer, daysAgo(3));
  });

  it('by its receipt, scanned or typed, whatever the day', async () => {
    expect(await find('202611200014')).toBe(older);
    expect(await find('TXN-20261221-0014')).toBe(newer);
    expect(await find('202611200099')).toEqual([]);
  });

  it('by the short number, the latest first', async () => {
    expect(await find('14')).toEqual([newer, older]);
    expect(await find('0014')).toEqual([newer, older]);
  });

  it('by what was bought: a name with a mistake, or the barcode of the box', async () => {
    expect(await find('amoxicilin')).toEqual([newer, older]);
    expect(await find('6291100080014')).toEqual([newer, older]);
    const { sales } = await own.findForReturn(ctx.services, boss, 'amoxicillin');
    expect(sales[0]).toMatchObject({ transaction_number: 'TXN-20261221-0014', username: 'admin', total_amount: 2000, is_voided: 0, returned_amount: 0 });
    expect(sales[0].goods).toEqual([expect.objectContaining({ product_name: 'Amoxicillin 500mg Capsules', quantity_base: 20, unit_type: 'parent' })]);
  });

  it('among the last ones, if nothing is typed', async () => {
    const { product: last } = await till.stock({ price: 300 });
    const { sale } = await till.sell([cartLine(last.id, { unit_price: 300 })]);
    expect((await find('') as number[]).slice(0, 3)).toEqual([sale.id, newer, older]);
    await ctx.services.transaction.voidTransaction(sale.id, 'typed twice', ADMIN, false, 'admin');
    expect((await find(' ') as number[])[0]).toBe(newer);
  });

  it('and it is said when nothing is spelled like the text', async () => {
    const how = async (text: string) => (await own.findForReturn(ctx.services, boss, text)).how;
    expect([await how('amoxicillin'), await how('amoxicilin'), await how('amoxicillin 125')]).toEqual(['all', 'similar', 'other']);
  });

  it('by the customer', async () => {
    expect(await find('osman')).toEqual([older]);
    expect(await find('0912345678')).toEqual([older]);
  });

  it('by the customer, not by medicines that only sound like him', async () => {
    const { product: osmolite } = await till.stock({ price: 700 });
    await ctx.repos.base.run("UPDATE products SET name = 'Osmanil 5mg Tablets' WHERE id = ?", [osmolite.id]);
    const { sale } = await till.sell([cartLine(osmolite.id, { unit_price: 700 })]);
    expect(await find('osmann')).toEqual([sale.id]);
    expect(await find('osman a')).toEqual([older]);
  });

  it('by the receipt of what came back earlier', async () => {
    const { back } = await giveBack(await open(newer), 5);
    expect(back.parent_number).toBe('TXN-20261221-0014');
    expect(await find(back.transaction_number)).toBe(newer);
    expect(await find(back.transaction_number.slice(-4).replace(/^0+/, ''))).not.toContain(back.id);
  });

  it('with the product somebody looks for before the others', async () => {
    const { product: other } = await till.stock({ price: 500 });
    const { sale } = await till.sell([cartLine(other.id, { unit_price: 500 }), cartLine(product.id)]);
    const { sales } = await own.findForReturn(ctx.services, boss, 'amoxicillin');
    expect(sales.find((s) => s.id === sale.id)!.goods.map((g) => g.product_id)).toEqual([product.id, other.id]);
  });

  it('not by its goods or customer after it was cancelled, but its number says so', async () => {
    const { sale } = await till.sell([cartLine(product.id)], { ...cash, customerName: 'Khalid' });
    await ctx.services.transaction.voidTransaction(sale.id, 'typed twice', ADMIN, false, 'admin');
    expect(await find('khalid')).toEqual([]);
    expect(await find(sale.transaction_number)).toBe(sale.id);
    expect((await open(sale.id)).problem).toMatch(/was cancelled/);
  });
});

describe('who may take back what', () => {
  let sara: UserPublic;
  let huda: UserPublic;
  let omar: UserPublic;
  let product: { id: number };

  beforeAll(async () => {
    ({ product } = await till.stock({ price: 1000 }));
    sara = await user('sara', 'finance.transactions.return_own');
    huda = await user('huda', 'finance.transactions.return_own');
    omar = await user('omar', 'finance.transactions.return');
    for (const { id } of [sara, huda, omar]) await ctx.services.shift.open(id, 5000);
  });

  it('only their own sales, if that is their right', async () => {
    const { sale } = await till.sell([cartLine(product.id)], { ...cash, customerName: 'Huda sold this' });
    await soldBy(sale.id, huda.id, (await ctx.services.shift.getCurrent(huda.id))!.id);
    expect(await find('huda sold this', sara)).toEqual([]);
    await expect(find(sale.transaction_number, sara)).rejects.toMatchObject({ code: 'PERMISSION_ERROR', message: expect.stringMatching(/Somebody else made this sale/) });
    await expect(open(sale.id, sara)).rejects.toMatchObject({ code: 'PERMISSION_ERROR' });
    expect(await find('huda sold this', huda)).toEqual([sale.id]);
    expect((await open(sale.id, huda)).problem).toBeNull();
    expect((await giveBack(await open(sale.id, huda), 1, 0, huda)).back.total_amount).toBe(1000);
  });

  it('everybody\'s sales with the right to return any of them, for as many days as an administrator', async () => {
    const { sale } = await till.sell([cartLine(product.id, { quantity: 2 })]);
    await soldBy(sale.id, huda.id, (await ctx.services.shift.getCurrent(huda.id))!.id);
    const { back } = await giveBack(await open(sale.id, omar), 1, 0, omar);
    expect(back).toMatchObject({ user_id: omar.id, total_amount: 1000, shift_id: (await ctx.services.shift.getCurrent(omar.id))!.id });

    await putOnDay(ctx, sale.id, daysAgo(8));
    expect((await open(sale.id, omar)).problem).toMatch(/too old: goods can come back for 7 day/);
    await expect(giveBack(await open(sale.id, omar), 1, 0, omar)).rejects.toThrow(/too old/);
  });

  it('nothing without either right', async () => {
    const nobody = await user('nobody', 'finance.transactions.view');
    await expect(find('14', nobody)).rejects.toMatchObject({ code: 'PERMISSION_ERROR' });
    await expect(open(1, nobody)).rejects.toMatchObject({ code: 'PERMISSION_ERROR' });
  });

  it('only from their last shifts, and with a shift that is open', async () => {
    const { sale } = await till.sell([cartLine(product.id)]);
    await soldBy(sale.id, sara.id, (await ctx.services.shift.getCurrent(huda.id))!.id);
    expect((await open(sale.id, sara)).problem).toMatch(/too old for you: you can take back what you sold in your last 2 shift/);

    const zeinab = await user('zeinab', 'finance.transactions.return_own');
    await soldBy(sale.id, zeinab.id);
    expect(await open(sale.id, zeinab)).toMatchObject({ problem: null, needs_shift: true, drawer: null });
    await ctx.services.shift.open(zeinab.id, 700);
    expect(await open(sale.id, zeinab)).toMatchObject({ problem: null, needs_shift: false, drawer: 700 });
  });

  it('without learning what the goods cost', async () => {
    const { sale } = await till.sell([cartLine(product.id)]);
    await soldBy(sale.id, huda.id, (await ctx.services.shift.getCurrent(huda.id))!.id);
    expect(JSON.stringify(await open(sale.id, huda))).not.toMatch(/cost|profit/);
  });
});

describe('the goods', () => {
  it('without a batch number are nothing special', async () => {
    const { product, batchIds } = await till.stock({ price: 1000 });
    await ctx.repos.base.run('UPDATE batches SET batch_number = NULL WHERE id = ?', [batchIds[0]]);
    const { sale } = await till.sell([cartLine(product.id)]);
    const [item] = (await open(sale.id)).items;
    expect(item).toMatchObject({ batch_number: null, batch_missing: 0, batch_status: 'active', expiry_date: '2040-01-31' });
  });

  it('of a batch that was deleted are known as such', async () => {
    const { product, batchIds } = await till.stock({ price: 1000, batches: [1] });
    const { sale } = await till.sell([cartLine(product.id)]);
    await ctx.repos.base.exec(`PRAGMA foreign_keys = OFF; DELETE FROM batches WHERE id = ${batchIds[0]}; PRAGMA foreign_keys = ON;`);
    expect((await open(sale.id)).items[0]).toMatchObject({ batch_missing: 1 });
    await giveBack(await open(sale.id), 1);
    const [restored] = await ctx.services.batch.getByProduct(product.id);
    expect(restored).toMatchObject({ status: 'quarantine', quantity_base: 1 });
    expect(goodsOfSale((await open(sale.id)).items, (await open(sale.id)).returned)[0].left).toBe(0);
  });

  it('of a box of 30 are worth the same as the box, taken back in three parts', async () => {
    const { product } = await till.stock({ price: 10_000, cf: 30 });
    const { sale } = await till.sell([cartLine(product.id, { unit_price: 10_000, discount_percent: 7 })], { ...cash, extraDiscount: 101 });
    let paid = 0;
    for (const part of [7, 11, 12]) {
      const { shown, back } = await giveBack(await open(sale.id), part);
      expect(back.total_amount).toBe(shown);
      paid += shown;
    }
    expect(paid).toBe(sale.total_amount);
    expect(goodsOfSale(sale.items as any, (await open(sale.id)).returned)[0].left).toBe(0);
  });
});

describe('the amount on the screen is the one that is saved', () => {
  it('for sales as they come, with every way to pay', async () => {
    const random = ((seed) => () => (seed = (seed * 16807) % 2147483647) / 2147483647)(20261224);
    const some = (most: number) => 1 + Math.floor(random() * most);
    for (let i = 0; i < 25; i++) {
      const cf = [1, 3, 10][i % 3];
      const price = 100 * some(80) + 7;
      const a = await till.stock({ price, cost: 50, cf, batches: [some(9), some(9), 5000] });
      const b = await till.stock({ price: 350, cf: 1 });
      const lines = [
        cartLine(a.product.id, { unit_price: price, quantity: some(4), discount_percent: [0, 7, 33][i % 3] }),
        cartLine(b.product.id, { unit_price: 350, quantity: some(3) }),
        ...(cf > 1 ? [cartLine(a.product.id, { unit_type: 'child', unit_price: Math.floor(price / cf), quantity: some(5) })] : []),
      ];
      const bank = { bankName: 'Bank of Khartoum', referenceNumber: `G${i}00` };
      const { sale } = await till.sell(lines, i % 4 === 0 ? { ...cash, extraDiscount: some(90) }
        : i % 4 === 1 ? { paymentMethod: 'bank_transfer', extraDiscount: 0, ...bank }
        : { paymentMethod: 'mixed', extraDiscount: some(50), bankAmount: 60 + some(200), ...bank });

      let total = 0;
      let inCash = 0;
      for (;;) {
        const now = await open(sale.id);
        const line = goodsOfSale(now.items, now.returned).findIndex((goods) => goods.left > 0);
        if (line < 0) break;
        const { shown, shownCash, back } = await giveBack(now, some(goodsOfSale(now.items, now.returned)[line].left), line);
        expect([back.total_amount, back.cash_tendered]).toEqual([shown, shownCash]);
        total += shown;
        inCash += shownCash;
      }
      expect([i, total, inCash]).toEqual([i, sale.total_amount, sale.cash_tendered]);
    }
  });
});

describe('undo', () => {
  it('puts stock, drawer and the sale back as they were', async () => {
    const { product, batchIds } = await till.stock({ price: 900, cf: 3, batches: [4, 100] });
    const { id: shiftId } = (await ctx.services.shift.getCurrent(ADMIN)) ?? await ctx.services.shift.open(ADMIN, 10_000);
    const { sale } = await till.sell([cartLine(product.id, { unit_price: 900, quantity: 3 })]);
    const look = async () => ({
      batches: await Promise.all(batchIds.map(async (id) => { const { quantity_base, status } = await ctx.services.batch.getById(id); return { quantity_base, status }; })),
      drawer: (await ctx.services.shift.getExpectedCash(shiftId)).expected_cash,
      sale: await open(sale.id),
    });
    const before = await look();
    expect(before.batches[0]).toEqual({ quantity_base: 0, status: 'sold_out' });

    const { back } = await giveBack(before.sale, 6);
    expect((await look()).batches[0]).toEqual({ quantity_base: 4, status: 'active' });
    await ctx.services.transaction.voidTransaction(back.id, 'Taken back right away', ADMIN, false, 'admin');
    expect(await look()).toEqual(before);
  });
});
