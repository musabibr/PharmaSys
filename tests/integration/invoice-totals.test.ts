/** An invoice's total against the lines it is entered with. */
import { createTestContext, type TestContext } from '../helpers/test-db';
import { ADMIN } from '../helpers/till';

let ctx: TestContext;
beforeEach(async () => { ctx = await createTestContext(); });
afterEach(() => ctx.destroy());

const line = (over = {}) => ({
  new_product: { name: 'Panadol', parent_unit: 'Box', child_unit: 'Strip', conversion_factor: 3 },
  quantity: 3, cost_per_parent: 1000, selling_price_parent: 1500, expiry_date: '2028-05-31', ...over,
});
const parked = (quantity: number, costPerParent: number) => ({ raw_data: JSON.stringify({ name: 'Later', quantity, costPerParent }) });
const create = (over: object) => ctx.services.purchase.createPurchase({
  purchase_date: '2026-12-01', items: [line()], total_amount: 3000,
  payment_plan: { type: 'full', payment_method: 'cash' }, ...over,
} as never, ADMIN);

it('asks before saving a total far from the lines', async () => {
  await expect(create({ total_amount: 9000 })).rejects.toMatchObject({ code: 'TOTAL_MISMATCH', statusCode: 400 });
  expect((await create({ total_amount: 9000, force_confirm_mismatch: true })).total_amount).toBe(9000);
});

it('counts parked lines, which are on the invoice as well', async () => {
  const saved = await create({ total_amount: 7800, pending_items: [parked(4, 1200)] });
  expect(saved.total_amount).toBe(7800);
  await expect(create({ total_amount: 3000, pending_items: [parked(4, 1200)] })).rejects.toMatchObject({ code: 'TOTAL_MISMATCH' });
});

it('adds up lines with a decimal cost to whole pounds', async () => {
  const items = [line({ cost_per_parent: 1200.5 })];
  const saved = await create({ items, total_amount: undefined, payment_plan: { type: 'installments', installments: [{ due_date: '2027-01-31', amount: 3602 }] } });
  expect(saved.total_amount).toBe(3602);
});
