/** A product can't have the same batch number twice. An invoice says which of its lines is refused. */
import { createTestContext, type TestContext } from '../helpers/test-db';
import { ValidationError } from '@core/types/errors';

const ADMIN = 1;

describe('batch numbers of an invoice', () => {
  let ctx: TestContext;
  beforeEach(async () => { ctx = await createTestContext(); });
  afterEach(() => ctx.destroy());

  const line = (name: string, batch_number?: string) => ({
    new_product: { name, parent_unit: 'Box', conversion_factor: 1 },
    quantity: 1, cost_per_parent: 100, selling_price_parent: 120, expiry_date: '2099-05-31', batch_number,
  });
  const receive = (...items: ReturnType<typeof line>[]) => ctx.services.purchase.createPurchase({
    purchase_date: '2026-12-01', total_amount: items.length * 100, items,
    payment_plan: { type: 'full', payment_method: 'bank_transfer', reference_number: 'R' },
  }, ADMIN);

  it('names the product and the number', async () => {
    await receive(line('Amoxicillin', 'LOT-1'));
    const again = receive(line('Paracetamol', 'LOT-1'), line('Amoxicillin', ' lot-1 '));
    await expect(again).rejects.toThrow(ValidationError);
    await expect(again).rejects.toMatchObject({ message: 'Amoxicillin: batch number "lot-1" already exists. Give this line another number.', field: 'batch_number' });
    expect((await ctx.services.purchase.getAll({})).data).toHaveLength(1);
  });

  it('allows the same number for other products, and lines without one', async () => {
    await receive(line('Amoxicillin', 'LOT-1'), line('Paracetamol', 'LOT-1'), line('Amoxicillin'), line('Amoxicillin', '  '));
    expect((await ctx.services.purchase.getAll({})).data).toHaveLength(1);
  });
});
