/**
 * Full counts: thousands of products are counted in parts, by several people
 * and over several days, while the shop goes on selling.
 */
import { createTestContext, type TestContext } from '../helpers/test-db';
import { ADMIN, cartLine, createTill } from '../helpers/till';
import type { CycleCount, UserRole } from '@core/types/models';

let ctx: TestContext;
let till: ReturnType<typeof createTill>;
let sara: { id: number; username: string; role: UserRole };
let omar: typeof sara;
const boss = { id: ADMIN, username: 'admin', role: 'admin' as const };

const rounds = () => ctx.services.countRound;
const counts = () => ctx.services.cycleCount;
const sql = (text: string) => ctx.repos.base.db.exec(text);

beforeEach(async () => {
  ctx = await createTestContext();
  till = createTill(ctx);
  sql(`UPDATE batches SET status = 'sold_out', quantity_base = 0`); // only what a test puts there is in stock
  const user = async (username: string) => {
    const { id } = await ctx.services.user.create({ username, password: 'secret-123', full_name: username, role: 'cashier' } as any, ADMIN);
    return { id, username, role: 'cashier' as const };
  };
  [sara, omar] = [await user('Sara'), await user('Omar')];
});
afterEach(() => ctx.destroy());

/** Products with a stock of 10 each, by name and category. */
async function shelf(names: Record<string, string[]>): Promise<Record<string, number>> {
  const ids: Record<string, number> = {};
  for (const [category, products] of Object.entries(names)) {
    const { id } = await ctx.services.category.create(category, ADMIN);
    for (const name of products) {
      const { product } = await till.stock({ price: 100, cost: 60, batches: [10] });
      await ctx.services.product.update(product.id, { name, category_id: id } as any, ADMIN);
      ids[name] = product.id;
    }
  }
  return ids;
}
const stockOf = async (productId: number) => (await ctx.services.batch.getByProduct(productId)).reduce((sum, b) => sum + b.quantity_base, 0);
const start = (part_size = 2) => rounds().create({ name: 'Full count', order_by: 'category', part_size }, boss);
const names = (count: CycleCount) => count.items!.map((i) => i.product_name);
/** Enter numbers in a count, by product name. */
async function enter(count: CycleCount, numbers: Record<string, number>, userId: number) {
  for (const [name, quantity] of Object.entries(numbers)) {
    await counts().recordCount(count.items!.find((i) => i.product_name === name)!.id, quantity, userId);
  }
}
const sell = (productId: number, quantity: number) => till.sell([cartLine(productId, { unit_price: 100, quantity })]);
const SHELVES = { Pain: ['Aspirin', 'Ibuprofen', 'Paracetamol'], Stomach: ['Omeprazole', 'Ranitidine'] };

describe('cutting a full count into parts', () => {
  it('follows the categories and splits the big ones', async () => {
    await shelf(SHELVES);
    const { parts, products, to_count } = await start();
    expect([products, to_count]).toEqual([5, 5]);
    expect(parts.map((p) => [p.title, p.first, p.last, p.products])).toEqual([
      ['Pain', 'Aspirin', 'Ibuprofen', 2], ['Pain', 'Paracetamol', 'Paracetamol', 1], ['Stomach', 'Omeprazole', 'Ranitidine', 2],
    ]);
  });

  it('can begin with the most valuable goods', async () => {
    const { Aspirin, Omeprazole } = await shelf(SHELVES);
    sql(`UPDATE batches SET cost_per_parent = 9000 WHERE product_id = ${Omeprazole}; UPDATE batches SET cost_per_parent = 8000 WHERE product_id = ${Aspirin}`);
    const { parts } = await rounds().create({ name: 'Full count', order_by: 'value', part_size: 2 }, boss);
    expect([parts[0].title, parts[0].first, parts[0].last]).toEqual([null, 'Omeprazole', 'Aspirin']);
  });

  it('can follow the way people went along the shelves the last time', async () => {
    const ids = await shelf(SHELVES);
    const walk = await rounds().walk((await start()).id, sara);
    for (const name of ['Ranitidine', 'Aspirin', 'Omeprazole', 'Paracetamol', 'Ibuprofen']) {
      const [row] = await counts().addProducts(walk.id, [ids[name]], sara.id);
      await counts().recordCount(row.id, 10, sara.id);
    }
    await counts().complete(walk.id, { adjust: true, uncounted: 'keep' }, sara.id);
    await rounds().finish(walk.round_id!, sara);
    const next = await rounds().create({ name: 'Next', order_by: 'last', part_size: 5 }, boss);
    const part = await rounds().openPart(next.id, null, sara);
    expect(names(part)).toEqual(['Ranitidine', 'Aspirin', 'Omeprazole', 'Paracetamol', 'Ibuprofen']);
  });

  it('cuts only what nobody has begun when it is changed later', async () => {
    await shelf(SHELVES);
    const { id } = await start();
    const part = await rounds().openPart(id, null, sara);
    await enter(part, { Aspirin: 10 }, sara.id);
    await counts().complete(part.id, { adjust: true, uncounted: 'keep' }, sara.id);
    const { parts, products } = await rounds().change(id, { name: 'Full count', order_by: 'name', part_size: 10 }, boss);
    expect(products).toBe(5);
    expect(parts.map((p) => [p.title, p.first, p.last, p.products, p.to_count])).toEqual([
      ['Pain', 'Aspirin', 'Aspirin', 1, 0], [null, 'Ibuprofen', 'Ranitidine', 4, 4],
    ]);
  });

  it('is only done once at a time', async () => {
    await shelf(SHELVES);
    await start();
    await expect(start()).rejects.toThrow('There is a full count already');
  });

  it('takes over what was counted in a count that is going on already', async () => {
    const ids = await shelf(SHELVES);
    const before = await counts().create({ name: 'Yesterday', product_ids: Object.values(ids) }, sara.id);
    await enter(before, { Aspirin: 10 }, sara.id);
    const { id, to_count, counts: open } = await start();
    expect(to_count).toBe(4);
    expect(open.map((c) => [c.name, c.counted])).toEqual([['Yesterday', 1]]);
    // What waits there in vain can be counted in its part.
    expect(names(await rounds().openPart(id, null, omar))).toEqual(['Ibuprofen']);
  });

  it('leaves a count that somebody is at today its products, as long as there are others', async () => {
    const ids = await shelf(SHELVES);
    const mine = await counts().create({ name: 'On my list', product_ids: [ids.Aspirin, ids.Ibuprofen] }, sara.id);
    const { id, parts } = await start();
    expect(names(await rounds().openPart(id, null, omar))).toEqual(['Paracetamol']);
    expect(names(await counts().getById(mine.id))).toEqual(['Aspirin', 'Ibuprofen']);
    // Whoever clicks on that very part wants to count it.
    expect(names(await rounds().openPart(id, parts[0].id, omar))).toEqual(['Aspirin', 'Ibuprofen']);
  });
});

describe('counting part by part', () => {
  it('books every part on its own, while the shop goes on selling', async () => {
    const ids = await shelf(SHELVES);
    const { id } = await start();
    const part = await rounds().openPart(id, null, sara);
    await enter(part, { Aspirin: 10, Ibuprofen: 8 }, sara.id);
    await sell(ids.Ibuprofen, 1);
    await counts().complete(part.id, { adjust: true, uncounted: 'missing' }, sara.id);
    expect(await stockOf(ids.Ibuprofen)).toBe(7);
    const { to_count, parts, right, less, more } = await rounds().getById(id);
    expect([to_count, parts[0].to_count, right, less, more]).toEqual([3, 0, 1, 1, 0]);
    expect(names(await rounds().openPart(id, null, sara))).toEqual(['Paracetamol']);
  });

  it('keeps what was counted when someone stops, and leaves the rest to be counted', async () => {
    const ids = await shelf(SHELVES);
    const { id } = await start();
    const part = await rounds().openPart(id, null, sara);
    await enter(part, { Aspirin: 9 }, sara.id);
    await counts().complete(part.id, { adjust: true, uncounted: 'keep' }, sara.id);
    expect(await stockOf(ids.Aspirin)).toBe(9);
    expect((await rounds().getById(id)).missing).toEqual([]);
    expect(names(await rounds().openPart(id, null, omar))).toEqual(['Ibuprofen']);
  });

  it('gives two people different parts', async () => {
    await shelf(SHELVES);
    const { id } = await start();
    const hers = await rounds().openPart(id, null, sara);
    expect(names(await rounds().openPart(id, null, omar))).toEqual(['Paracetamol']);
    expect((await rounds().openPart(id, null, sara)).id).toBe(hers.id); // her own again
    await expect(rounds().openPart(id, hers.part_id, omar)).rejects.toThrow('Sara is counting this part. Take another one.');
  });

  it('lets others go on with a part that was left on another day', async () => {
    await shelf(SHELVES);
    const { id } = await start();
    const part = await rounds().openPart(id, null, sara);
    await enter(part, { Aspirin: 10 }, sara.id);
    sql(`UPDATE cycle_counts SET assigned_at = datetime(assigned_at, '-1 day'); UPDATE cycle_count_items SET entered_at = datetime(entered_at, '-1 day')`);
    const taken = await rounds().openPart(id, null, omar);
    expect([taken.id, taken.assigned_to]).toEqual([part.id, omar.id]);
    expect(taken.items!.find((i) => i.product_name === 'Aspirin')).toMatchObject({ counted_quantity: 10, counted_by_username: 'Sara' });
    await expect(rounds().openPart(id, part.part_id, sara)).rejects.toThrow('Omar is counting this part');
  });

  it('needs no counting for what was sold out before anybody came to it', async () => {
    const ids = await shelf(SHELVES);
    const { id } = await start();
    await sell(ids.Aspirin, 10);
    expect((await rounds().getById(id)).to_count).toBe(4);
    const part = await rounds().openPart(id, null, sara);
    expect(names(part)).toEqual(['Ibuprofen']);
    await enter(part, { Ibuprofen: 10 }, sara.id);
    await counts().complete(part.id, { adjust: true, uncounted: 'missing' }, sara.id);
    // Delivered after its shelf was counted: nobody has to go back for it.
    await ctx.services.batch.create({ product_id: ids.Aspirin, batch_number: 'NEW', expiry_date: '2045-01-31', quantity_base: 5, cost_per_parent: 60, selling_price_parent: 100 } as any, ADMIN);
    expect((await rounds().getById(id)).parts[0].to_count).toBe(0);
  });

  it('opens a part again for its counter on the same day, later only for an administrator', async () => {
    const ids = await shelf(SHELVES);
    const { id } = await start();
    const part = await rounds().openPart(id, null, sara);
    await enter(part, { Aspirin: 9 }, sara.id);
    await counts().complete(part.id, { adjust: true, uncounted: 'missing' }, sara.id);
    expect((await rounds().getById(id)).missing.map((p) => p.name)).toEqual(['Ibuprofen']);
    await expect(counts().reopen(part.id, omar.id, omar.role)).rejects.toThrow('This part is finished');
    await counts().reopen(part.id, sara.id, sara.role);
    expect(await stockOf(ids.Aspirin)).toBe(10);
    expect(await rounds().getById(id)).toMatchObject({ missing: [], to_count: 4 });

    await counts().complete(part.id, { adjust: true, uncounted: 'keep' }, sara.id);
    sql(`UPDATE cycle_counts SET completed_at = datetime(completed_at, '-1 day')`);
    await expect(counts().reopen(part.id, sara.id, sara.role)).rejects.toThrow('tell an administrator');
    expect((await counts().reopen(part.id, ADMIN, 'admin')).status).toBe('in_progress');
  });

  it('has a product counted again when nobody has confirmed a doubtful number', async () => {
    const ids = await shelf(SHELVES);
    const { id } = await start();
    const part = await rounds().openPart(id, null, sara);
    await enter(part, { Aspirin: 100, Ibuprofen: 10 }, sara.id);
    const doubtful = part.items!.find((i) => i.product_id === ids.Aspirin)!.id;
    await counts().complete(part.id, { adjust: true, uncounted: 'missing', leave_out: [doubtful] }, sara.id);
    expect(await stockOf(ids.Aspirin)).toBe(10);
    expect(await rounds().getById(id)).toMatchObject({ missing: [], to_count: 4 });
    expect((await rounds().getPart(part.part_id!)).items).toMatchObject([{ counted_quantity: 100, left_out: 1 }, { counted_quantity: 10, left_out: 0 }]);
    // An administrator knows it was right, or the next one counts it.
    const again = await rounds().openPart(id, null, omar);
    expect(again.items).toMatchObject([{ product_id: ids.Aspirin, before: null }]);
    await counts().cancel(again.id, omar.id);
    expect(await counts().correct(doubtful, 100, ADMIN)).toMatchObject({ stock_change: 90 });
    expect((await rounds().getById(id)).to_count).toBe(3);
  });

  it('counts a normal stock count that is made meanwhile', async () => {
    const ids = await shelf(SHELVES);
    const { id } = await start();
    const extra = await counts().create({ name: 'Cream shelf', product_ids: [ids.Omeprazole] }, omar.id);
    await enter(extra, { Omeprazole: 10 }, omar.id);
    expect((await rounds().getById(id)).to_count).toBe(4);
    await counts().cancel(extra.id, omar.id);
    expect((await rounds().getById(id)).to_count).toBe(5);
  });
});

describe('scanning along the shelves', () => {
  const scan = async (walk: CycleCount, productId: number, quantity: number, userId = omar.id) => {
    const [row] = await counts().addProducts(walk.id, [productId], userId);
    return await counts().recordCount(row.id, quantity, userId);
  };

  it('ticks products off in their parts', async () => {
    const ids = await shelf(SHELVES);
    const { id } = await start();
    const walk = await rounds().walk(id, omar);
    expect(await scan(walk, ids.Omeprazole, 10)).toMatchObject({ part_title: 'Stomach' });
    expect((await rounds().getById(id)).parts.map((p) => p.to_count)).toEqual([2, 1, 1]);
    expect((await rounds().walk(id, omar)).id).toBe(walk.id);
    expect((await rounds().walk(id, sara)).id).not.toBe(walk.id);
  });

  it('takes a product over that waits in the list of someone else', async () => {
    const ids = await shelf(SHELVES);
    const { id } = await start();
    const hers = await rounds().openPart(id, null, sara);
    const walk = await rounds().walk(id, omar);
    await scan(walk, ids.Ibuprofen, 10);
    expect(names(await counts().getById(hers.id))).toEqual(['Aspirin']);
    expect((await rounds().getById(id)).parts[0].to_count).toBe(1);
  });

  it('asks about a product that was counted before, and adds what is extra', async () => {
    const ids = await shelf(SHELVES);
    const { id } = await start();
    const part = await rounds().openPart(id, null, sara);
    await enter(part, { Aspirin: 5, Ibuprofen: 10 }, sara.id);
    await counts().complete(part.id, { adjust: true, uncounted: 'keep' }, sara.id);
    await sell(ids.Aspirin, 1);

    const walk = await rounds().walk(id, omar);
    const found = await scan(walk, ids.Aspirin, 5);
    expect(found.before).toMatchObject({ quantity: 5, username: 'Sara', received_since: 0 });
    const { item, stock_change } = await counts().addToEarlier(found.id, omar.id);
    expect([item.counted_quantity, item.first_quantity, item.corrected_by_username, stock_change]).toEqual([10, 5, 'Omar', 5]);
    expect(await stockOf(ids.Aspirin)).toBe(9); // 10 less the one sold
    expect((await counts().getById(walk.id)).items).toEqual([]);
  });

  it('does not miss what went from there to the first place and was sold', async () => {
    const ids = await shelf(SHELVES);
    const { id } = await start();
    const part = await rounds().openPart(id, null, sara);
    await enter(part, { Aspirin: 4 }, sara.id); // the other six are in the storeroom
    await counts().complete(part.id, { adjust: true, uncounted: 'keep' }, sara.id);
    await sell(ids.Aspirin, 3); // and two of them are put on the shelf
    const found = await scan(await rounds().walk(id, omar), ids.Aspirin, 4);
    expect(found.before).toMatchObject({ quantity: 4, system_quantity: 10, sold_between: 3 });
    const { item, stock_change } = await counts().addToEarlier(found.id, omar.id);
    expect([item.counted_quantity, item.variance, stock_change, await stockOf(ids.Aspirin)]).toEqual([10, 0, 6, 7]);
  });

  it('or takes the new number when that is all there is', async () => {
    const ids = await shelf(SHELVES);
    const { id } = await start();
    const part = await rounds().openPart(id, null, sara);
    await enter(part, { Aspirin: 5 }, sara.id);
    const walk = await rounds().walk(id, omar);
    const found = await scan(walk, ids.Aspirin, 3);
    expect(found.before).toMatchObject({ quantity: 5 });
    await counts().confirmCount(found.id, 3, omar.id);
    await counts().complete(walk.id, { adjust: true, uncounted: 'keep' }, omar.id);
    expect(await stockOf(ids.Aspirin)).toBe(3);
    // Hers is older, whenever she finishes.
    await counts().complete(part.id, { adjust: true, uncounted: 'keep' }, sara.id);
    expect(await stockOf(ids.Aspirin)).toBe(3);
  });

  it('does not add up what may have come in since', async () => {
    const ids = await shelf(SHELVES);
    const { id } = await start();
    const part = await rounds().openPart(id, null, sara);
    await enter(part, { Aspirin: 10 }, sara.id);
    await counts().complete(part.id, { adjust: true, uncounted: 'keep' }, sara.id);
    await ctx.services.batch.create({ product_id: ids.Aspirin, batch_number: 'NEW', expiry_date: '2045-01-31', quantity_base: 3, cost_per_parent: 60, selling_price_parent: 100 } as any, ADMIN);
    const found = await scan(await rounds().walk(id, omar), ids.Aspirin, 3);
    expect(found.before).toMatchObject({ received_since: 3 });
    await expect(counts().addToEarlier(found.id, omar.id)).rejects.toThrow('has come in since');
  });

  it('forgets what was scanned by mistake', async () => {
    const ids = await shelf(SHELVES);
    const { id } = await start();
    const walk = await rounds().walk(id, omar);
    await counts().removeItem((await scan(walk, ids.Aspirin, 3)).id, omar.id);
    expect((await counts().getById(walk.id)).items).toEqual([]);
    expect((await rounds().getById(id)).to_count).toBe(5);
  });
});

describe('the administrator', () => {
  it('sees and corrects every part, and the stock follows', async () => {
    const ids = await shelf(SHELVES);
    const { id, parts: [first] } = await start();
    const part = await rounds().openPart(id, null, sara);
    await enter(part, { Aspirin: 6 }, sara.id);

    // While she is counting: it counts when the part is finished.
    const aspirin = () => rounds().getPart(first.id).then((p) => p.items.find((i) => i.product_name === 'Aspirin')!);
    expect(await counts().correct((await aspirin()).id, 7, ADMIN)).toMatchObject({ stock_change: 0 });
    expect(await aspirin()).toMatchObject({ counted_quantity: 7, first_quantity: 6, counted_by_username: 'Sara', corrected_by_username: 'admin', variance: -3 });
    await counts().complete(part.id, { adjust: true, uncounted: 'keep' }, sara.id);
    expect(await stockOf(ids.Aspirin)).toBe(7);

    // In the finished part, after more was sold.
    await sell(ids.Aspirin, 2);
    expect(await counts().correct((await aspirin()).id, 10, ADMIN)).toMatchObject({ stock_change: 3 });
    expect(await stockOf(ids.Aspirin)).toBe(8);
    expect(await aspirin()).toMatchObject({ counted_quantity: 10, first_quantity: 6, variance: 0, left_out: 0 });

    // Back to the first number, it was never corrected.
    await counts().correct((await aspirin()).id, 6, ADMIN);
    expect(await aspirin()).toMatchObject({ counted_quantity: 6, first_quantity: null, corrected_by_username: null });
    expect(await stockOf(ids.Aspirin)).toBe(4);
  });

  it('leaves the stock alone where a later count has set it', async () => {
    const ids = await shelf(SHELVES);
    const { id } = await start();
    const part = await rounds().openPart(id, null, sara);
    await enter(part, { Aspirin: 6 }, sara.id);
    await counts().complete(part.id, { adjust: true, uncounted: 'keep' }, sara.id);
    sql(`UPDATE cycle_count_items SET counted_at = datetime(counted_at, '-1 hour')`);
    const later = await counts().create({ name: 'Later', product_ids: [ids.Aspirin] }, omar.id);
    await enter(later, { Aspirin: 10 }, omar.id);
    await counts().complete(later.id, { adjust: true }, omar.id);
    const { item, stock_change } = await counts().correct(part.items![0].id, 9, ADMIN);
    expect([item.counted_quantity, stock_change, await stockOf(ids.Aspirin)]).toEqual([9, 0, 10]);
  });

  it('takes a part over, or gives it to whoever comes next', async () => {
    await shelf(SHELVES);
    const { id } = await start();
    const part = await rounds().openPart(id, null, sara);
    await enter(part, { Aspirin: 10 }, sara.id);
    expect((await rounds().openPart(id, part.part_id, boss)).assigned_to).toBe(ADMIN);
    await counts().assign(part.id, null, ADMIN);
    const taken = await rounds().openPart(id, null, omar);
    expect([taken.id, taken.assigned_to, taken.items!.length]).toEqual([part.id, omar.id, 2]);
  });

  it('has a finished part counted again, and takes that back', async () => {
    const ids = await shelf(SHELVES);
    const { id } = await start();
    const part = await rounds().openPart(id, null, sara);
    await enter(part, { Aspirin: 9, Ibuprofen: 10 }, sara.id);
    await counts().complete(part.id, { adjust: true, uncounted: 'missing' }, sara.id);
    await rounds().countAgain(part.part_id!, true, boss);
    expect((await rounds().getById(id)).parts[0].to_count).toBe(2);
    await rounds().countAgain(part.part_id!, false, boss);
    expect((await rounds().getById(id)).parts[0].to_count).toBe(0);

    await rounds().countAgain(part.part_id!, true, boss);
    const again = await rounds().openPart(id, null, omar);
    expect(again.items!.every((i) => i.before === null)).toBe(true);
    await enter(again, { Aspirin: 10, Ibuprofen: 10 }, omar.id);
    await counts().complete(again.id, { adjust: true, uncounted: 'missing' }, omar.id);
    expect(await stockOf(ids.Aspirin)).toBe(10);
    expect((await rounds().getItems(id)).filter((i) => i.product_id === ids.Aspirin).map((i) => [i.counted_quantity, i.outdated]).sort()).toEqual([[10, 0], [9, 1]]);
  });
});

describe('what nobody found', () => {
  /** Everything counted but Ibuprofen, which was not on its shelf. */
  async function almostDone() {
    const ids = await shelf(SHELVES);
    const { id } = await start(10);
    for (const found of [['Aspirin', 'Paracetamol'], ['Omeprazole', 'Ranitidine']]) {
      const part = await rounds().openPart(id, null, sara);
      await enter(part, Object.fromEntries(found.map((name) => [name, 10])), sara.id);
      await counts().complete(part.id, { adjust: true, uncounted: 'missing' }, sara.id);
    }
    return { id, ids };
  }

  it('is asked about at the end, and written off with the full count', async () => {
    const { id, ids } = await almostDone();
    expect(await rounds().getById(id)).toMatchObject({ to_count: 0, missing: [{ name: 'Ibuprofen', not_found: 10, stock_now: 10, is_absent: false }] });
    await expect(rounds().finish(id, sara)).rejects.toThrow('1 products are not counted yet');

    expect((await rounds().setAbsent(id, [ids.Ibuprofen], true, sara)).missing).toMatchObject([{ is_absent: true }]);
    expect((await rounds().setAbsent(id, [ids.Ibuprofen], false, sara)).missing).toMatchObject([{ is_absent: false }]);
    await rounds().setAbsent(id, [ids.Ibuprofen], true, sara);
    expect(await stockOf(ids.Ibuprofen)).toBe(10);

    expect(await rounds().finish(id, sara)).toMatchObject({ status: 'finished', right: 4, less: 1, more: 0 });
    expect(await stockOf(ids.Ibuprofen)).toBe(0);
    expect(await rounds().getAll()).toMatchObject([{ status: 'finished', counted: 5, differences: 1, shortage_value: 600, overage_value: 0 }]);

    // Opened again, the decision can be taken anew.
    expect((await rounds().reopen(id, boss)).missing).toMatchObject([{ name: 'Ibuprofen', is_absent: true }]);
    expect(await stockOf(ids.Ibuprofen)).toBe(10);
  });

  it('can be looked for once more', async () => {
    const { id, ids } = await almostDone();
    expect(await rounds().lookAgain(id, [ids.Ibuprofen], true, sara)).toMatchObject({ to_count: 1, missing: [] });
    expect(names(await rounds().openPart(id, null, omar))).toEqual(['Ibuprofen']);
  });

  it('turns up when it is scanned after all', async () => {
    const { id, ids } = await almostDone();
    await rounds().setAbsent(id, [ids.Ibuprofen], true, sara);
    const walk = await rounds().walk(id, omar);
    const [row] = await counts().addProducts(walk.id, [ids.Ibuprofen], omar.id);
    expect(row.before).toBeNull();
    sql(`UPDATE cycle_count_items SET counted_at = datetime(counted_at, '-1 minute')`);
    await counts().recordCount(row.id, 10, omar.id);
    await counts().complete(walk.id, { adjust: true, uncounted: 'keep' }, omar.id);
    await rounds().finish(id, sara);
    expect(await stockOf(ids.Ibuprofen)).toBe(10);
  });

  it('keeps its stock when an administrator ends the count early', async () => {
    const { id, ids } = await almostDone();
    await rounds().finish(id, boss);
    expect(await stockOf(ids.Ibuprofen)).toBe(10);
    await expect(rounds().openPart(id, null, sara)).rejects.toThrow('This full count is finished');
  });

  it('waits for everybody who is still counting', async () => {
    const { id, ids } = await almostDone();
    const walk = await rounds().walk(id, omar);
    const [row] = await counts().addProducts(walk.id, [ids.Ibuprofen], omar.id);
    await counts().recordCount(row.id, 10, omar.id);
    await expect(rounds().finish(id, boss)).rejects.toThrow('"Full count · Omar" is not finished yet');
  });
});

describe('a few products every day', () => {
  it('takes those first that were not counted for the longest time', async () => {
    const ids = await shelf(SHELVES);
    await expect(counts().startDaily('Today', sara.id)).rejects.toThrow('not turned on');
    await ctx.services.settings.set('daily_count_products', '2', ADMIN);
    const old = await counts().create({ name: 'Old', product_ids: [ids.Aspirin] }, sara.id);
    await enter(old, { Aspirin: 10 }, sara.id);
    await counts().complete(old.id, { adjust: true }, sara.id);

    const today = await counts().startDaily('Today', sara.id);
    expect(names(today)).toEqual(['Ibuprofen', 'Paracetamol']);
    expect((await counts().startDaily('Today', omar.id)).id).toBe(today.id);
    sql(`UPDATE cycle_counts SET started_at = datetime(started_at, '-1 day')`);
    expect(names(await counts().startDaily('Tomorrow', omar.id))).toEqual(['Omeprazole', 'Ranitidine']);
  });

  it('remembers what nobody found when a part is not to be counted again after all', async () => {
    await shelf(SHELVES);
    const { id } = await start();
    const part = await rounds().openPart(id, null, sara);
    await enter(part, { Aspirin: 10 }, sara.id);
    await counts().complete(part.id, { adjust: true, uncounted: 'missing' }, sara.id);
    const missing = async () => (await rounds().getById(id)).missing.map((m) => [m.name, m.not_found]);
    expect(await missing()).toEqual([['Ibuprofen', 10]]);
    await rounds().countAgain(part.part_id!, true, boss);
    expect(await missing()).toEqual([]);
    expect((await rounds().getById(id)).parts[0].to_count).toBe(2);
    await rounds().countAgain(part.part_id!, false, boss);
    expect(await missing()).toEqual([['Ibuprofen', 10]]);
    expect((await rounds().getById(id)).parts[0].to_count).toBe(0);
  });

  it('does not give up a product whose part is to be counted again', async () => {
    const ids = await shelf(SHELVES);
    const { id } = await start();
    const part = await rounds().openPart(id, null, sara);
    await enter(part, { Aspirin: 10 }, sara.id);
    await counts().complete(part.id, { adjust: true, uncounted: 'missing' }, sara.id);
    await rounds().setAbsent(id, [ids.Ibuprofen], true, sara);
    await rounds().countAgain(part.part_id!, true, boss);
    await rounds().finish(id, boss);
    expect(await stockOf(ids.Ibuprofen)).toBe(10);
  });

  it('does not start a part anew while somebody is counting it', async () => {
    await shelf(SHELVES);
    const { id } = await start();
    const part = await rounds().openPart(id, null, sara);
    await enter(part, { Aspirin: 9 }, sara.id);
    await expect(rounds().countAgain(part.part_id!, true, boss)).rejects.toThrow('is not finished yet');
  });
});
