/** Adding, editing, pricing and taking out batches, and taking each of them back with one click. */
import { createTestContext, type TestContext } from '../helpers/test-db';
import { createTill, cartLine } from '../helpers/till';
import { packPrice } from '../../src/core/common/batch-prices';
import { addDaysISO, todayLocalISO } from '../../src/core/common/dates';

let ctx: TestContext;
beforeEach(async () => { ctx = await createTestContext(); });
afterEach(() => ctx.destroy());

const USER = 1;

/** The product's batches without what every write changes. */
const stateOf = async (productId: number) =>
  (await ctx.services.batch.getByProduct(productId)).map(({ version: _v, updated_at: _u, ...rest }) => rest);

async function twoBatches() {
  const till = createTill(ctx);
  const { product, batchIds: [first] } = await till.stock({ price: 1000, cf: 10, batches: [100] });
  const second = await ctx.services.batch.create({
    product_id: product.id, batch_number: 'SECOND', expiry_date: '2041-01-31', quantity_base: 50,
    cost_per_parent: 600, selling_price_parent: 1000,
  }, USER);
  return { till, product, first, second: second.id };
}

describe('undo', () => {
  it('removes a batch that was added by mistake, and gives the others their price back', async () => {
    const { product } = await twoBatches();
    const before = await stateOf(product.id);
    const added = await ctx.services.batch.create({
      product_id: product.id, batch_number: 'OOPS', expiry_date: '2041-05-31', quantity_base: 10,
      cost_per_parent: 900, selling_price_parent: 1500,
    }, USER);
    expect((await ctx.services.batch.getByProduct(product.id)).map(packPrice)).toEqual([1500, 1500, 1500]);
    await ctx.services.batch.undo(added.undo_id, USER);
    expect(await stateOf(product.id)).toEqual(before);
  });

  it('puts back everything an edit changed', async () => {
    const { product, second } = await twoBatches();
    const before = await stateOf(product.id);
    const edited = await ctx.services.batch.update(second, {
      batch_number: 'OTHER', expiry_date: '2030-02-28', quantity_base: 7, reason: 'counted again',
      cost_per_parent: 650.5, selling_price_parent: 1200,
    }, USER);
    expect(edited).toMatchObject({ batch_number: 'OTHER', expiry_date: '2030-02-28', quantity_base: 7 });
    await ctx.services.batch.undo(edited.undo_id, USER);
    expect(await stateOf(product.id)).toEqual(before);
    const { data } = await ctx.services.batch.getAdjustments({ batch_id: second } as never);
    expect(data.map((a) => a.quantity_base).reduce((a, b) => a + b, 0)).toBe(0);
  });

  it('puts back a new price, also prices that were set by hand', async () => {
    const { product, second } = await twoBatches();
    await ctx.services.batch.update(second, { selling_price_parent: 1300, only_this_batch: true }, USER);
    const before = await stateOf(product.id);
    const { updated, undo_id } = await ctx.services.batch.updateSellingPricesByProduct(product.id, 1100, null, USER);
    expect(updated).toBe(2);
    await ctx.services.batch.undo(undo_id, USER);
    expect(await stateOf(product.id)).toEqual(before);
  });

  it('brings back what was taken out, and leaves the sales in between alone', async () => {
    const { till, product, first, second } = await twoBatches();
    const { undo_id } = await ctx.services.batch.takeOut(
      [{ batch_id: first, quantity_base: 100 }, { batch_id: second, quantity_base: 20 }], null, 'damage', USER);
    expect((await ctx.services.batch.getByProduct(product.id)).map((b) => [b.quantity_base, b.status])).toEqual([[0, 'sold_out'], [30, 'active']]);
    await till.sell([cartLine(product.id, { conversion_factor: 10 })]); // one box, off the second batch
    await ctx.services.batch.undo(undo_id, USER);
    expect((await ctx.services.batch.getByProduct(product.id)).map((b) => [b.quantity_base, b.status])).toEqual([[100, 'active'], [40, 'active']]);
  });

  it('refuses when somebody has worked with it since, and changes nothing then', async () => {
    const { till, product, second } = await twoBatches();
    const priced = await ctx.services.batch.updateSellingPricesByProduct(product.id, 1100, null, USER);
    await ctx.services.batch.update(second, { selling_price_parent: 1400, only_this_batch: true }, USER);
    const now = await stateOf(product.id);
    await expect(ctx.services.batch.undo(priced.undo_id, USER)).rejects.toThrow(/changed again since/);
    expect(await stateOf(product.id)).toEqual(now);

    const added = await ctx.services.batch.create({
      product_id: product.id, batch_number: 'SOON', expiry_date: addDaysISO(todayLocalISO(), 40), quantity_base: 10,
      cost_per_parent: 900, selling_price_parent: 1100,
    }, USER);
    await till.sell([cartLine(product.id, { conversion_factor: 10 })]);
    await expect(ctx.services.batch.undo(added.undo_id, USER)).rejects.toThrow(/already sold from/);
  });

  it('works once, and only for the person who made the change', async () => {
    const { first } = await twoBatches();
    const { undo_id } = await ctx.services.batch.reportDamage(first, 10, null, 'damage', USER);
    await expect(ctx.services.batch.undo(undo_id, USER + 1)).rejects.toThrow(/no longer be undone/);
    await ctx.services.batch.undo(undo_id, USER);
    await expect(ctx.services.batch.undo(undo_id, USER)).rejects.toThrow(/no longer be undone/);
  });

  it('sets a batch aside again that was put on sale by mistake', async () => {
    const { product, second } = await twoBatches();
    await ctx.repos.base.run("UPDATE batches SET status = 'quarantine' WHERE id = ?", [second]);
    const before = await stateOf(product.id);
    const out = await ctx.services.batch.takeOut([{ batch_id: second, quantity_base: 50 }], null, 'damage', USER);
    await ctx.services.batch.undo(out.undo_id, USER);
    expect(await stateOf(product.id)).toEqual(before);
    const { undo_id } = await ctx.services.batch.update(second, { status: 'active' }, USER);
    await ctx.services.batch.undo(undo_id, USER);
    expect(await stateOf(product.id)).toEqual(before);
  });
});

describe('a price for one batch only', () => {
  it('leaves the others alone, and follows them again once it is the same', async () => {
    const { product, second } = await twoBatches();
    await ctx.services.batch.update(second, { selling_price_parent: 1300, only_this_batch: true }, USER);
    const prices = async () => (await ctx.services.batch.getByProduct(product.id)).map((b) => [packPrice(b), !!b.price_manually_set_at]);
    expect(await prices()).toEqual([[1000, false], [1300, true]]);
    await ctx.services.batch.update(second, { selling_price_parent: 1000, only_this_batch: true }, USER);
    expect(await prices()).toEqual([[1000, false], [1000, false]]);
  });
});

describe('taking several batches out', () => {
  it('takes all or none', async () => {
    const { product, first, second } = await twoBatches();
    const before = await stateOf(product.id);
    await expect(ctx.services.batch.takeOut(
      [{ batch_id: first, quantity_base: 100 }, { batch_id: second, quantity_base: 51 }], null, 'expiry', USER,
    )).rejects.toThrow(/only 50 available/);
    expect(await stateOf(product.id)).toEqual(before);
    await expect(ctx.services.batch.takeOut([], null, 'expiry', USER)).rejects.toThrow(/Choose/);
    await expect(ctx.services.batch.takeOut(
      [{ batch_id: first, quantity_base: 1 }, { batch_id: first, quantity_base: 1 }], null, 'expiry', USER)).rejects.toThrow(/twice/);
  });
});

describe('the overview', () => {
  it('shows all that lies on the shelf, what expires first, and finds batch numbers', async () => {
    const { product, first } = await twoBatches();
    const old = await ctx.services.batch.create({
      product_id: product.id, batch_number: 'OLD-1', expiry_date: '2020-01-31', quantity_base: 30, cost_per_parent: 500, selling_price_parent: 1000,
    }, USER);
    expect(old.status).toBe('quarantine');
    const row = (await ctx.services.batch.getOverview()).find((p) => p.id === product.id)!;
    expect(row).toMatchObject({ on_shelf: 180, total_stock_base: 150, next_expiry: '2020-01-31', selling_price: 1000 });
    expect(row.batch_numbers!.split('\n')).toEqual(expect.arrayContaining(['SECOND', 'OLD-1']));

    await ctx.services.batch.takeOut([{ batch_id: old.id, quantity_base: 30 }, { batch_id: first, quantity_base: 100 }], null, 'expiry', USER);
    expect((await ctx.services.batch.getOverview()).find((p) => p.id === product.id)).toMatchObject({ on_shelf: 50, next_expiry: '2041-01-31' });
  });
});
