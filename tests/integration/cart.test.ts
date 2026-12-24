/** A cart survives a crash and is sold once, however often it is sent. */
const saved = new Map<string, string>();
(globalThis as any).localStorage = { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => { saved.set(k, v); }, removeItem: (k: string) => { saved.delete(k); } };

import { buildSale } from '@/lib/checkout';
import { useCartStore } from '@/stores/cart.store';
import { ADMIN, cartLine, cash, createTill } from '../helpers/till';
import { createTestContext, type TestContext } from '../helpers/test-db';

let ctx: TestContext;
beforeEach(async () => { ctx = await createTestContext(); saved.clear(); });
afterEach(() => ctx.destroy());
const cart = () => useCartStore.getState();
const sell = (input: object) => ctx.services.transaction.createSale(input as any, ADMIN, 'admin');

async function filled() {
  const { product, batchIds } = await createTill(ctx).stock({ price: 1000, batches: [10] });
  cart().openFor(ADMIN);
  cart().addItem(cartLine(product.id, { conversion_factor: 1 }));
  return { left: async () => (await ctx.services.batch.getById(batchIds[0])).quantity_base };
}

it('is sold once', async () => {
  const { left } = await filled();
  const input = buildSale(cart().items, cash, cart().id);
  const [first, second] = await Promise.all([sell(input), sell(input)]);
  expect(second.id).toBe(first.id);
  expect((await sell(input)).id).toBe(first.id);
  expect(await left()).toBe(9);
  expect((await ctx.services.transaction.getByCart(cart().id, ADMIN))?.id).toBe(first.id);
  expect(await ctx.services.transaction.getByCart(cart().id, 2)).toBeNull(); // somebody else's

  await expect(sell({ ...input, subtotal: 2000, total_amount: 2000, cash_tendered: 2000, items: [{ ...input.items[0], quantity: 2 }] }))
    .rejects.toThrow(`This cart was already sold as ${first.transaction_number}. Clear the cart and start a new sale.`);
});

it('is another one after it was sold or cleared, with the same goods too', async () => {
  const { left } = await filled();
  const lines = cart().items;
  await sell(buildSale(lines, cash, cart().id));
  cart().clear();
  lines.forEach((line) => cart().addItem(line));
  await sell(buildSale(cart().items, cash, cart().id));
  expect(await left()).toBe(8);
  expect(await ctx.services.doubledSale.getAll()).toEqual([]); // two carts are two sales
});

it('is back after a crash, for the same user and the same day', async () => {
  await filled();
  const { id, items } = cart();
  const crash = () => useCartStore.setState({ id: 'new', items: [], owner: null });
  crash();
  expect(cart().openFor(2)).toBe(false);
  expect(cart().items).toEqual([]);
  expect(cart().openFor(ADMIN)).toBe(true);
  expect(cart()).toMatchObject({ id, items });

  crash();
  const later = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 13 * 60 * 60 * 1000);
  expect(cart().openFor(ADMIN)).toBe(false);
  later.mockRestore();
  cart().openFor(ADMIN);
  cart().clear();
  crash();
  expect(cart().openFor(ADMIN)).toBe(false);
});
