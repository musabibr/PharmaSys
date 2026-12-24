/**
 * Orders of earlier versions, which went to one supplier each: what was still
 * expected from them moves onto the order list, and they can be looked up.
 */
import { createTestContext, type TestContext } from '../helpers/test-db';
import { applyNeededItemsSchema, MOVED_REASON } from '@core/repositories/sql/migrations/needed-items-schema';
import { NotFoundError } from '@core/types/errors';

let ctx: TestContext;
let adminId: number;
let supplierId: number;
beforeEach(async () => {
  ctx = await createTestContext();
  adminId = (await ctx.services.auth.login('admin', 'admin123')).user.id;
  supplierId = (await ctx.services.purchase.createSupplier({ name: 'Order Supplier' }, adminId)).id;
});
afterEach(() => ctx.destroy());

const insert = (sql: string, ...params: unknown[]) => Number(ctx.repos.base.db.prepare(sql).run(...params).lastInsertRowid);
const makeProduct = (name: string) =>
  insert(`INSERT INTO products (name, parent_unit, child_unit, conversion_factor, is_active) VALUES (?, 'Box', 'Strip', 10, 1)`, name);
function makeOrder(number: string, status: string, lines: Array<[product: number, quantity: number]>) {
  const id = insert(`INSERT INTO purchase_orders (po_number, supplier_id, status, order_date, user_id) VALUES (?, ?, ?, '2026-11-02', ?)`, number, supplierId, status, adminId);
  const items = lines.map(([product, quantity]) =>
    insert('INSERT INTO purchase_order_items (po_id, product_id, quantity, expected_cost_parent) VALUES (?, ?, ?, 100)', id, product, quantity));
  return { id, items };
}
const invoice = (productId: number, boxes: number, extra: Record<string, unknown> = {}) => ctx.services.purchase.createPurchase({
  supplier_id: supplierId, purchase_date: '2026-11-05', total_amount: boxes * 100, payment_plan: { type: 'full', payment_method: 'cash' },
  items: [{ product_id: productId, quantity: boxes, cost_per_parent: 100, selling_price_parent: 200, expiry_date: '2030-06-30' }], ...extra,
}, adminId);

/** An order with 5 of its 12 Amox delivered, and none of its Para. */
async function partlyDelivered() {
  const [amox, para] = [makeProduct('Amox'), makeProduct('Para')];
  const order = makeOrder('PO-1', 'sent', [[amox, 12], [para, 20]]);
  const purchase = await invoice(amox, 5);
  await ctx.repos.purchaseOrder.linkPurchase(purchase.id, order.id);
  return { amox, para, order, purchase };
}

it('moves what is still expected onto the list, once, and closes the orders', async () => {
  const { amox, para, order } = await partlyDelivered();
  const gauze = makeProduct('Gauze');
  const draft = makeOrder('PO-2', 'draft', [[amox, 3], [gauze, 2]]);
  const old = makeOrder('PO-3', 'cancelled', [[gauze, 50]]);

  await applyNeededItemsSchema(ctx.repos.base);
  const list = await ctx.services.orderList.getAll();
  expect(list.map((n) => [n.product_id, n.quantity, n.unit, n.source, n.created_at])).toEqual([
    [amox, 10, 'parent', 'order', '2026-11-02 00:00:00'], [gauze, 2, 'parent', 'order', '2026-11-02 00:00:00'], [para, 20, 'parent', 'order', '2026-11-02 00:00:00'],
  ]);
  expect(await ctx.services.purchaseOrder.getById(order.id)).toMatchObject({ status: 'closed', close_reason: MOVED_REASON });
  expect(await ctx.services.purchaseOrder.getById(draft.id)).toMatchObject({ status: 'cancelled', close_reason: MOVED_REASON });
  expect((await ctx.services.purchaseOrder.getById(old.id)).close_reason).toBeNull();

  await applyNeededItemsSchema(ctx.repos.base);
  expect(await ctx.services.orderList.getAll()).toHaveLength(3);
});

it('leaves alone what is on the list already', async () => {
  const amox = makeProduct('Amox');
  await ctx.services.orderList.add({ product_id: amox, quantity: 1 }, adminId);
  makeOrder('PO-1', 'sent', [[amox, 12]]);
  await applyNeededItemsSchema(ctx.repos.base);
  expect((await ctx.services.orderList.getAll()).map((n) => n.quantity)).toEqual([1]);
});

it('still shows an order with its deliveries and what was different', async () => {
  const { amox, para, order, purchase } = await partlyDelivered();
  const detail = await ctx.services.purchaseOrder.getById(order.id);
  expect(detail).toMatchObject({ display_status: 'partially_received', receipt_status: 'partial', received_units: 5, invoices: 1 });
  expect(detail.discrepancies.map((d) => [d.product_id, d.kind])).toEqual([[amox, 'short']]);

  // Lines added to its invoice later belong to it as well
  await ctx.services.purchase.addItemsToPurchase(purchase.id, [
    { product_id: para, quantity: 22, cost_per_parent: 100, selling_price_parent: 200, expiry_date: '2030-06-30' }], adminId);
  expect((await ctx.services.purchaseOrder.getById(order.id)).items.find((i) => i.product_id === para)).toMatchObject({ received_quantity: 22 });
  await expect(ctx.services.purchase.updatePurchase(purchase.id, { supplier_id: null as never }, adminId)).rejects.toThrow(/supplier cannot change/);

  expect((await ctx.services.purchaseOrder.list({ search: 'Para' })).data.map((o) => o.id)).toEqual([order.id]);
  expect((await ctx.services.purchaseOrder.list({ status: 'closed' })).data).toEqual([]);
  await expect(ctx.services.purchaseOrder.getById(999)).rejects.toThrow(NotFoundError);
});

it('keeps merged invoices on their order and refuses to mix orders', async () => {
  const [a, b] = [makeProduct('A'), makeProduct('B')];
  const [first, second] = [makeOrder('PO-1', 'closed', [[a, 4], [b, 4]]), makeOrder('PO-2', 'closed', [[a, 1]])];
  const unpaid = (amount: number) => ({ payment_plan: { type: 'installments' as const, installments: [{ due_date: '2026-12-31', amount }] } });
  const onOrder = await invoice(a, 4, unpaid(400));
  const loose = await invoice(b, 4, unpaid(400));
  const other = await invoice(a, 1, unpaid(100));
  await ctx.repos.purchaseOrder.linkPurchase(onOrder.id, first.id);
  await ctx.repos.purchaseOrder.linkPurchase(other.id, second.id);

  await expect(ctx.services.purchase.mergePurchases(onOrder.id, [other.id], adminId)).rejects.toThrow(/different purchase orders/);
  await ctx.services.purchase.mergePurchases(loose.id, [onOrder.id], adminId);
  expect(await ctx.services.purchaseOrder.getById(first.id)).toMatchObject({ received_units: 8, receipt_status: 'complete', invoices: 1 });
});
