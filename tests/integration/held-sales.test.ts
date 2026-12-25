/** A held cart comes back as it was, and nothing is sold or held twice. */
import { createTestContext, type TestContext } from '../helpers/test-db';
import { ADMIN, cartLine, cash, createTill } from '../helpers/till';
import { buildSale } from '@/lib/checkout';

let ctx: TestContext;
beforeEach(async () => { ctx = await createTestContext(); });
afterEach(() => ctx.destroy());

const held = async () => await ctx.services.heldSale.getAll(ADMIN, 'admin');

it('comes back with its discount and its notes', async () => {
  await ctx.services.heldSale.save(ADMIN, [cartLine(1, { quantity: 2, unit_price: 1000 })], 'red shirt', { id: 'a', discount: 150, customer: 'Ahmed', phone: '091', notes: 'comes at five' });
  expect(await held()).toEqual([expect.objectContaining({
    customer_note: 'red shirt', total_amount: 1850, username: 'admin',
    cart: { id: 'a', discount: 150, customer: 'Ahmed', phone: '091', notes: 'comes at five' },
    items: [expect.objectContaining({ product_id: 1, quantity: 2 })],
  })]);
  expect((await held())[0]).not.toHaveProperty('cart_json');
});

it('is held once, however often it is put aside', async () => {
  for (const quantity of [1, 2]) await ctx.services.heldSale.save(ADMIN, [cartLine(1, { quantity })], undefined, { id: 'a' });
  await ctx.services.heldSale.save(ADMIN, [cartLine(1)], undefined, { id: 'b' });
  expect((await held()).map((sale) => [sale.cart?.id, sale.total_amount])).toEqual([['b', 1000], ['a', 2000]]);
});

it('is gone once it was sold, also when it couldn’t be deleted', async () => {
  const { product } = await createTill(ctx).stock({ price: 1000 });
  const items = [cartLine(product.id, { conversion_factor: 1 })];
  await ctx.services.heldSale.save(ADMIN, items, undefined, { id: 'a' });
  await ctx.services.heldSale.save(ADMIN, items); // from a till with an earlier version
  await ctx.services.transaction.createSale(buildSale(items, cash, 'a'), ADMIN, 'admin');
  expect((await held()).map((sale) => sale.cart)).toEqual([null]);
});
