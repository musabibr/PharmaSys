/** "Sold out", says the program, with the box in the customer's hand. */
import { createTestContext, type TestContext } from '../helpers/test-db';
import { createTill, cartLine } from '../helpers/till';
import { addDaysISO, todayLocalISO } from '@core/common/dates';

let ctx: TestContext;
let till: ReturnType<typeof createTill>;
let id: number;
const batch = (expiry_date: string, quantity_base = 10) =>
  ctx.services.batch.create({ product_id: id, expiry_date, quantity_base, cost_per_parent: 600, selling_price_parent: 1000 }, 1);
const stock = async () => (await ctx.services.batch.getByProduct(id)).map((b) => [b.expiry_date, b.quantity_base, b.status]);
const sell = (quantity: number) => till.sell([cartLine(id, { quantity, unit_price: 1000, cost_price: 600, conversion_factor: 10 })]);

beforeEach(async () => {
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  ctx = await createTestContext();
  till = createTill(ctx);
  id = (await ctx.services.product.create({ name: 'Coartem', child_unit: 'Strip', conversion_factor: 10 }, 1)).id;
});
afterEach(() => { ctx.destroy(); jest.restoreAllMocks(); });

it('goes to the batch that lasts longest, is sold, and stays explained', async () => {
  await batch('2098-01-31');
  await batch('2098-06-30');
  await sell(2);
  await ctx.services.batch.addFound(id, 10, null, 1);
  expect(await stock()).toEqual([['2098-01-31', 0, 'sold_out'], ['2098-06-30', 10, 'active']]);

  const { sale } = await sell(1);
  expect(sale.total_amount).toBe(1000);
  expect(await stock()).toEqual([['2098-01-31', 0, 'sold_out'], ['2098-06-30', 0, 'sold_out']]);
  const { data: [entry] } = await ctx.services.batch.getAdjustments({ product_id: id } as never);
  expect(entry).toMatchObject({ quantity_base: -10, type: 'correction', reason: 'Found at the till', user_id: 1 });
  const [log] = await ctx.repos.base.getAll<{ new_values: string }>("SELECT * FROM audit_logs WHERE action = 'FOUND_STOCK'");
  expect(JSON.parse(log.new_values)).toMatchObject({ product_name: 'Coartem', quantity: 10, expiry: '2098-06-30' });
});

it('is taken back with one click, also with a new expiry', async () => {
  await batch('2098-01-31');
  await sell(1);
  const before = await stock();
  for (const expiry of [null, '06/98']) {
    const { undo_id } = await ctx.services.batch.addFound(id, 10, expiry, 1);
    expect(await stock()).not.toEqual(before);
    await ctx.services.batch.undo(undo_id, 1);
    expect(await stock()).toEqual(before);
  }
});

it('asks for the date on the box when it could be one that has expired', async () => {
  const past = addDaysISO(todayLocalISO(), -40);
  await batch(past, 20); // still on the shelf
  await batch('2098-01-31');
  await sell(1);
  await expect(ctx.services.batch.addFound(id, 10, null, 1)).rejects.toMatchObject({ code: 'EXPIRY_NEEDED' });
  await expect(ctx.services.batch.addFound(id, 10, '01/20', 1)).rejects.toThrow('"Coartem" has expired. Do not sell it.');
  await ctx.services.batch.addFound(id, 10, '01/98', 1);
  expect((await stock())[1]).toEqual(['2098-01-31', 10, 'active']);
});

it('asks for it when only expired batches are known, and makes a batch at the price of now', async () => {
  await batch(addDaysISO(todayLocalISO(), -40), 0 + 10);
  await ctx.repos.base.run("UPDATE batches SET quantity_base = 0, status = 'sold_out' WHERE product_id = ?", [id]);
  await expect(ctx.services.batch.addFound(id, 10, '', 1)).rejects.toMatchObject({ code: 'EXPIRY_NEEDED' });
  const found = await ctx.services.batch.addFound(id, 10, '12/98', 1);
  expect(found).toMatchObject({ expiry_date: '2098-12-31', quantity_base: 10, status: 'active', cost_per_parent: 600, selling_price_parent: 1000, selling_price_child: 100 });
});

it('leaves alone what was put aside', async () => {
  const aside = await batch('2098-01-31');
  await ctx.services.batch.update(aside.id, { status: 'quarantine' }, 1);
  await expect(ctx.services.batch.addFound(id, 10, null, 1)).rejects.toMatchObject({ code: 'EXPIRY_NEEDED' });
  await expect(ctx.services.batch.addFound(id, 10, '01/98', 1)).rejects.toThrow('was put aside');
  await ctx.services.batch.addFound(id, 10, '02/98', 1);
  expect(await stock()).toEqual([['2098-01-31', 10, 'quarantine'], ['2098-02-28', 10, 'active']]);
});

it('refuses what makes no sense', async () => {
  await expect(ctx.services.batch.addFound(id, 1, null, 1)).rejects.toThrow('no price yet');
  await batch('2098-01-31');
  for (const units of [0, -1, 1.5, NaN]) await expect(ctx.services.batch.addFound(id, units, null, 1)).rejects.toThrow('Quantity');
  await expect(ctx.services.batch.addFound(id, 1, '13/98', 1)).rejects.toThrow('Cannot read the expiry date');
});
