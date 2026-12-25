/**
 * Drives the till the way a cashier does: the real cart store and the real
 * checkout builder of the UI, sent to the real services.
 */
import type { TestContext } from './test-db';
import { useCartStore, type CartItem } from '@/stores/cart.store';
import { buildSale, type CheckoutForm } from '@/lib/checkout';
import type { Transaction } from '@core/types/models';

export const ADMIN = 1;
export const cash: CheckoutForm = { paymentMethod: 'cash', extraDiscount: 0 };

/** A line of the cart. Its pack size is the product's, unless a test wants an old one. */
export function cartLine(productId: number, over: Partial<CartItem> = {}): CartItem {
  return {
    product_id: productId, product_name: 'x', batch_id: 0, batch_number: null,
    quantity: 1, unit_type: 'parent', unit_price: 1000, cost_price: 1, discount_percent: 0,
    conversion_factor: 0, parent_unit: 'Box', child_unit: 'Strip', ...over,
  };
}

let counter = 0;

/** As if the sale had been on another day. The date of the computer is right all the same: see ClockService. */
export async function putOnDay(ctx: TestContext, saleId: number, at: string): Promise<void> {
  await ctx.repos.base.run('UPDATE transactions SET created_at = ? WHERE id = ?', [at, saleId]);
  await ctx.repos.settings.set('clock_confirmed_sale', String(saleId));
}

/** Products with units on hand that nothing explains, as [product, units]: none, whatever the program does. */
export async function unexplained(ctx: TestContext): Promise<Array<[number, number]>> {
  return (await ctx.repos.stockCheck.getTotals()).filter((p) => p.unexplained !== 0).map((p) => [p.product_id, p.unexplained]);
}

export function createTill(ctx: TestContext) {
  return {
    /** A new product with one batch per entry of `batches` (quantities in small units). */
    async stock(opts: { cf?: number; price: number; cost?: number; batches?: number[] }) {
      const n = ++counter;
      const product = await ctx.services.product.create({
        name: `Till Test ${n}`, parent_unit: 'Box', child_unit: 'Strip',
        conversion_factor: opts.cf ?? 1, min_stock_level: 0,
      } as any, ADMIN);
      const batchIds: number[] = [];
      for (const [i, quantity] of (opts.batches ?? [100_000]).entries()) {
        const batch = await ctx.services.batch.create({
          product_id: product.id, batch_number: `TT-${n}-${i}`, expiry_date: `20${40 + i}-01-31`,
          quantity_base: quantity, cost_per_parent: opts.cost ?? 1, selling_price_parent: opts.price,
        } as any, ADMIN);
        batchIds.push(batch.id);
      }
      return { product, batchIds };
    },

    /** Ring up lines and check out. `shown` is the total on the till's screen. */
    async sell(lines: CartItem[], form: CheckoutForm = cash): Promise<{ sale: Transaction; shown: number }> {
      const cart = useCartStore.getState();
      cart.clear();
      for (const line of lines) {
        const { conversion_factor } = await ctx.services.product.getById(line.product_id);
        cart.addItem({ ...line, conversion_factor: line.conversion_factor || conversion_factor });
      }
      const shown = cart.getTotal() - form.extraDiscount;
      // Through JSON, as it travels to the server.
      const payload = JSON.parse(JSON.stringify(buildSale(useCartStore.getState().items, form)));
      const sale = await ctx.services.transaction.createSale(payload, ADMIN, 'admin');
      return { sale, shown };
    },

    async giveBack(saleId: number, batchId: number, quantity: number, unit_type: 'parent' | 'child' = 'child') {
      return await ctx.services.transaction.createReturn({
        original_transaction_id: saleId, items: [{ batch_id: batchId, quantity, unit_type }],
      }, ADMIN, 'admin');
    },
  };
}
