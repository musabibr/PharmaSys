/**
 * Is the stock right? Everything that comes in and goes explains the stock on
 * hand, and what is still different is really missing: a false alarm sends
 * people looking for goods that were never gone.
 */
import { createTestContext, type TestContext } from '../helpers/test-db';
import { ADMIN, cartLine, createTill } from '../helpers/till';
import { addDaysISO, todayLocalISO } from '@core/common/dates';
import type { StockMovementKind, UserPublic } from '@core/types/models';

let ctx: TestContext;
let till: ReturnType<typeof createTill>;
beforeEach(async () => {
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  ctx = await createTestContext();
  till = createTill(ctx);
});
afterEach(() => { ctx.destroy(); jest.restoreAllMocks(); });

const today = todayLocalISO();
const ago = (days: number) => `${addDaysISO(today, -days)} 10:00:00`;
const boss = { id: ADMIN, role: 'admin', permissions_json: null } as UserPublic;
const cashier = { id: 2, role: 'cashier', permissions_json: '["inventory.stock_ledger"]' } as UserPublic;
const PRICE = 1000;
const COST = 600;

const sql = (text: string) => ctx.repos.base.db.exec(text);
const s = () => ctx.services;
const all = (days = 90, user = boss) => s().stockCheck.getAll(days, user);
const details = (id: number, days = 90, user = boss) => s().stockCheck.getOne(id, days, user);
/** What the opened row says: the movements, what there should be, and what is different. The row in the list says the same. */
const check = async (id: number, days = 90) => {
  const one = await details(id, days);
  const row = (await all(days)).find((r) => r.product_id === id);
  if (row) expect(one).toMatchObject(row);
  const expected = one.on_hand - one.difference - one.unexplained;
  expect(one.movements.reduce((sum, m) => sum + m.units, 0)).toBe(expected);
  return { expected, difference: one.difference, unexplained: one.unexplained, moved: Object.fromEntries(one.movements.map((m) => [m.kind, m.units])) };
};
const RIGHT = { difference: 0, unexplained: 0 };
const records = async (id: number, kind: StockMovementKind) => (await s().stockCheck.getRecords(id, kind)).data;

const stock = async (batches: number[], cf = 1) => {
  const { product, batchIds } = await till.stock({ price: PRICE, cost: COST, cf, batches });
  return { id: product.id, batchIds };
};
const buy = async (id: number, quantity: number) => {
  const purchase = await s().purchase.createPurchase({
    purchase_date: today, total_amount: quantity * COST, payment_plan: { type: 'full', payment_method: 'cash' },
    items: [{ product_id: id, quantity, cost_per_parent: COST, selling_price_parent: PRICE, expiry_date: '2040-05-31' }],
  } as any, ADMIN);
  return { purchase, line: (await s().purchase.getItems(purchase.id))[0] };
};
const sell = async (id: number, quantity: number) => (await till.sell([cartLine(id, { quantity, unit_type: 'child', unit_price: PRICE })])).sale;
/** A finished stock count of one product. Its records are moved to `days` ago. */
const count = async (id: number, quantity: number, { days = 0, adjust = true, name = 'Shelf A', notes }: { days?: number; adjust?: boolean; name?: string; notes?: string } = {}) => {
  const { id: countId } = await s().cycleCount.create({ name, notes } as any, ADMIN);
  const { items } = await s().cycleCount.start(countId, ADMIN, [id]);
  await s().cycleCount.recordCount(items![0].id, quantity, 2);
  await s().cycleCount.complete(countId, { adjust, uncounted: 'keep' }, ADMIN);
  if (days) {
    sql(`UPDATE cycle_counts SET completed_at = '${ago(days)}' WHERE id = ${countId};
      UPDATE cycle_count_items SET counted_at = '${ago(days)}' WHERE cycle_count_id = ${countId};
      UPDATE inventory_adjustments SET created_at = '${ago(days)}' WHERE cycle_count_id = ${countId}`);
  }
  return countId;
};

describe('stock that is right', () => {
  it('is explained by what came in, with and without an invoice, and what went', async () => {
    const { id, batchIds: [first] } = await stock([60]);
    await buy(id, 20);
    const sale = await sell(id, 30);
    await till.giveBack(sale.id, first, 2);
    const cancelled = await sell(id, 5);
    await s().transaction.voidTransaction(cancelled.id, 'x', ADMIN, false, 'admin');
    await s().batch.reportDamage(first, 3, 'Broken', 'damage', ADMIN);
    await s().batch.takeOut([{ batch_id: first, quantity_base: 1 }], null, 'expiry', ADMIN);
    expect(await check(id)).toEqual({ ...RIGHT, expected: 48, moved: { entered: 60, bought: 20, sold: -30, returned: 2, damaged: -3, expired: -1 } });
  });

  it('forgets a report that was taken back', async () => {
    const { id, batchIds: [first] } = await stock([10]);
    await s().batch.reportDamage(first, 3, 'Broken', 'damage', ADMIN);
    const [report] = (await s().batch.getAdjustments({ product_id: id })).data;
    await s().batch.reverseAdjustment(report.id, ADMIN);
    expect(await check(id)).toEqual({ ...RIGHT, expected: 10, moved: { entered: 10 } });
    expect(await records(id, 'damaged')).toEqual([]);
  });

  it('is in the list with every product that is sold, also without stock', async () => {
    const { id } = await stock([]);
    const { id: deleted } = await stock([4]);
    await sell(deleted, 4);
    await s().product.delete(deleted, ADMIN);
    const rows = await all();
    expect(rows.find((r) => r.product_id === id)).toMatchObject({ on_hand: 0, ...RIGHT, worth: 0 });
    expect(rows.find((r) => r.product_id === deleted)).toBeUndefined();
    expect(rows.every((r) => r.difference === 0 && r.unexplained === 0)).toBe(true); // the demo products too
  });

  it('shows corrections by hand, with who and why, but not as a difference', async () => {
    const { id, batchIds: [first] } = await stock([10]);
    const batch = await s().batch.getById(first);
    await s().batch.update(first, { quantity_base: 7, reason: 'Given to the clinic', version: batch.version } as any, ADMIN);
    expect(await check(id)).toEqual({ ...RIGHT, expected: 7, moved: { entered: 10, corrected: -3 } });
    expect(await records(id, 'corrected')).toMatchObject([{ units: -3, note: 'Given to the clinic', username: 'admin' }]);
  });
});

describe('what a stock count finds', () => {
  it('is missing, with who counted, when, and what it cost', async () => {
    const { id } = await stock([10], 5);
    const countId = await count(id, 7, { notes: 'After the holidays' });
    expect(await check(id)).toEqual({ expected: 10, difference: -3, unexplained: 0, moved: { entered: 10 } });
    expect((await details(id)).differences).toEqual([{
      units: -3, at: expect.stringContaining(today), count_id: countId, count_name: 'Shelf A', note: 'After the holidays', username: 'pharmacist', worth: 360,
    }]);
  });

  it('says what it cost only to those who may see costs', async () => {
    const { id } = await stock([10]);
    await count(id, 7);
    expect((await all()).find((r) => r.product_id === id)).toHaveProperty('worth', 1800);
    expect((await all(90, cashier)).some((r) => 'worth' in r)).toBe(false);
    const seen = await details(id, 90, cashier);
    expect(seen).not.toHaveProperty('worth');
    expect(seen.differences[0]).not.toHaveProperty('worth');
    expect(await details(id, 90, { ...cashier, permissions_json: '["inventory.stock_ledger","inventory.view_costs"]' })).toHaveProperty('worth', 1800);
  });

  it('can be too many', async () => {
    const { id } = await stock([10]);
    await count(id, 11);
    expect(await check(id)).toMatchObject({ expected: 10, difference: 1, moved: { entered: 10 } });
  });

  it('is right again when the next count finds it, or when the count was wrong', async () => {
    const { id } = await stock([10]);
    await count(id, 7);
    await count(id, 10);
    expect(await check(id)).toEqual({ ...RIGHT, expected: 10, moved: { entered: 10, counted: 0 } });
    expect(await records(id, 'counted')).toMatchObject([{ units: 3, number: 'Shelf A' }, { units: -3 }]);
  });

  it('is what the count says after it was opened again', async () => {
    const { id } = await stock([10]);
    const countId = await count(id, 5);
    await s().cycleCount.reopen(countId, ADMIN, 'admin');
    expect(await check(id)).toMatchObject(RIGHT);
    const [item] = (await s().cycleCount.getById(countId)).items!;
    await s().cycleCount.recordCount(item.id, 9, ADMIN);
    await s().cycleCount.complete(countId, { adjust: true }, ADMIN);
    expect(await check(id)).toMatchObject({ expected: 10, difference: -1 });
  });

  it('stays right through reopening a count that had found more, when some of it is sold', async () => {
    const { id } = await stock([5, 10]);
    const countId = await count(id, 20);
    await sell(id, 13);
    await s().cycleCount.reopen(countId, ADMIN, 'admin');
    expect(await check(id)).toMatchObject({ ...RIGHT, expected: 2 });
    await s().cycleCount.complete(countId, { adjust: true }, ADMIN);
    expect(await check(id)).toMatchObject({ expected: 2, difference: 5 });
  });

  it('is over when somebody corrects the stock by hand', async () => {
    const { id, batchIds: [first] } = await stock([10]);
    await count(id, 7);
    const batch = await s().batch.getById(first);
    await s().batch.update(first, { quantity_base: 10, reason: 'Were behind the shelf', version: batch.version } as any, ADMIN);
    expect(await check(id)).toEqual({ ...RIGHT, expected: 10, moved: { entered: 10, corrected: 3, counted: -3 } });
  });

  it('is asked for the last months: what was missing before that is an earlier count', async () => {
    const { id } = await stock([10]);
    await count(id, 7, { days: 100 });
    await count(id, 6, { days: 20 });
    expect(await check(id, 365)).toEqual({ expected: 10, difference: -4, unexplained: 0, moved: { entered: 10 } });
    expect(await check(id, 90)).toEqual({ expected: 7, difference: -1, unexplained: 0, moved: { entered: 10, counted: -3 } });
    expect(await check(id, 10)).toEqual({ expected: 6, ...RIGHT, moved: { entered: 10, counted: -4 } });
  });

  it('is told, but is no difference, when the stock was left as it was', async () => {
    const { id } = await stock([10]);
    await count(id, 7, { adjust: false });
    expect(await check(id)).toEqual({ ...RIGHT, expected: 10, moved: { entered: 10 } });
    expect((await details(id)).not_booked).toMatchObject([{ units: -3, count_name: 'Shelf A', username: 'pharmacist' }]);
    await count(id, 10);
    expect((await details(id)).not_booked).toEqual([]);
  });

  it('follows the units of the product', async () => {
    const { id } = await stock([10], 2);
    await count(id, 8);
    await s().product.update(id, { conversion_factor: 20, rescaleStock: 'keep_packs' } as any, ADMIN);
    expect(await check(id)).toEqual({ expected: 100, difference: -20, unexplained: 0, moved: { entered: 100 } });
  });

  it('stays with a product that is deleted', async () => {
    const { id } = await stock([10]);
    await count(id, 0);
    await s().product.delete(id, ADMIN);
    expect((await all()).find((r) => r.product_id === id)).toMatchObject({ is_active: 0, difference: -10 });
  });

  it('goes along with a product that is merged, and with whoever counted it', async () => {
    const [kept, gone] = [await stock([10]), await stock([8])];
    await count(gone.id, 6);
    const merge = await s().productMerge.merge(kept.id, gone.id, {}, ADMIN);
    expect(await check(kept.id)).toEqual({ expected: 18, difference: -2, unexplained: 0, moved: { entered: 18 } });
    expect((await details(kept.id)).differences).toMatchObject([{ units: -2, username: 'pharmacist' }]);
    expect((await all()).find((r) => r.product_id === gone.id)).toBeUndefined();
    await s().productMerge.undo(merge.id, ADMIN);
    expect(await check(kept.id)).toMatchObject({ ...RIGHT, expected: 10 });
    expect(await check(gone.id)).toMatchObject({ expected: 8, difference: -2 });
  });
});

describe('goods that are sold before their invoice is entered', () => {
  it('are no loss when the next count misses them', async () => {
    const { id } = await stock([1]);
    await sell(id, 1);
    await s().batch.addFound(id, 3, '2041-05-31', ADMIN); // the till takes them as found
    await sell(id, 3);
    sql(`UPDATE stock_entries SET created_at = '${ago(5)}' WHERE product_id = ${id}`);
    await buy(id, 10); // the invoice says ten, but three are sold already
    await count(id, 7);
    expect(await check(id)).toEqual({ ...RIGHT, expected: 7, moved: { entered: 1, bought: 10, sold: -4, found: 3, counted: -3 } });
  });

  it('are a loss when no invoice has come since', async () => {
    const { id } = await stock([10]);
    await s().batch.addFound(id, 3, null, ADMIN);
    await count(id, 10);
    expect(await check(id)).toMatchObject({ expected: 13, difference: -3, moved: { entered: 10, found: 3 } });
  });
});

describe('a difference that nobody can explain', () => {
  it('is not called missing, and is over when the product is counted', async () => {
    const { id, batchIds: [first] } = await stock([10]);
    sql(`UPDATE batches SET quantity_base = 8 WHERE id = ${first}`);
    expect(await check(id)).toEqual({ expected: 10, difference: 0, unexplained: -2, moved: { entered: 10 } });
    await count(id, 8);
    expect(await check(id)).toEqual({ ...RIGHT, expected: 8, moved: { entered: 10, unknown: -2 } });
  });

  it('is what the count finds, when it finds that', async () => {
    const { id, batchIds: [first] } = await stock([10]);
    sql(`UPDATE batches SET quantity_base = 12 WHERE id = ${first}`);
    await count(id, 10);
    expect(await check(id)).toEqual({ ...RIGHT, expected: 10, moved: { entered: 10, counted: -2, unknown: 2 } });
  });
});

describe('the records behind a movement', () => {
  it('lead to the invoice and the sale', async () => {
    const { id, batchIds: [first] } = await stock([60]);
    const { purchase } = await buy(id, 20);
    const sale = await sell(id, 65); // from two batches
    const back = await till.giveBack(sale.id, first, 2);
    expect(await records(id, 'entered')).toMatchObject([{ units: 60, username: 'admin', note: 'entered' }]);
    expect(await records(id, 'bought')).toMatchObject([{ units: 20, at: today, number: purchase.purchase_number, purchase_id: purchase.id, transaction_id: null }]);
    expect(await records(id, 'sold')).toMatchObject([{ units: -65, number: sale.transaction_number, transaction_id: sale.id, purchase_id: null }]);
    expect(await records(id, 'returned')).toMatchObject([{ units: 2, transaction_id: back.id }]);
    expect((await details(id)).movements.map(({ kind, records: n }) => [kind, n])).toEqual([['entered', 1], ['bought', 1], ['sold', 1], ['returned', 1]]);
  });

  it('come in pages, the latest first', async () => {
    const { id } = await stock([60]);
    const sales = [];
    for (let i = 0; i < 23; i++) sales.push(await sell(id, 1));
    const { data, total } = await s().stockCheck.getRecords(id, 'sold', 2);
    expect(total).toBe(23);
    expect(data.map((r) => r.transaction_id)).toEqual([sales[2].id, sales[1].id, sales[0].id]);
  });

  it('refuses what there isn’t', async () => {
    await expect(details(999999)).rejects.toMatchObject({ statusCode: 404 });
    await expect(s().stockCheck.getRecords(1, 'stolen' as any)).rejects.toMatchObject({ statusCode: 400 });
    await expect(all(0)).rejects.toMatchObject({ statusCode: 400 });
  });
});
