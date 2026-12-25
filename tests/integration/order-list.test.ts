/** The list of what is needed: written by anybody, ticked off by whatever invoice brings it. */
import { createTestContext, type TestContext } from '../helpers/test-db';
import { createTill, cartLine } from '../helpers/till';
import type { CreatePurchaseItemInput, UserPublic } from '@core/types/models';

let ctx: TestContext;
let admin: UserPublic;
let cashier: UserPublic;
beforeEach(async () => {
  ctx = await createTestContext();
  admin = (await ctx.services.auth.login('admin', 'admin123')).user;
  cashier = await ctx.services.user.create({ username: 'till', password: 'password1', full_name: 'Till', role: 'cashier' }, admin.id) as UserPublic;
});
afterEach(() => ctx.destroy());

const list = () => ctx.services.orderList;
const names = async () => (await list().getAll()).map((n) => n.name);
const makeProduct = (name: string) => Number(ctx.repos.base.db.prepare(
  `INSERT INTO products (name, parent_unit, child_unit, conversion_factor, is_active) VALUES (?, 'Box', 'Strip', 10, 1)`).run(name).lastInsertRowid);
const line = (item: Partial<CreatePurchaseItemInput>): CreatePurchaseItemInput =>
  ({ quantity: 2, cost_per_parent: 100, selling_price_parent: 200, expiry_date: '2030-06-30', ...item });
const invoice = (items: CreatePurchaseItemInput[], supplierId?: number) => ctx.services.purchase.createPurchase({
  supplier_id: supplierId, purchase_date: '2026-12-01', total_amount: items.reduce((sum, i) => sum + i.quantity * i.cost_per_parent, 0),
  payment_plan: { type: 'installments', installments: [{ due_date: '2026-12-31', amount: items.reduce((sum, i) => sum + i.quantity * i.cost_per_parent, 0) }] }, items,
}, admin.id);

describe('writing on it', () => {
  it('takes products and things the shop never had, each once', async () => {
    const amox = makeProduct('Amoxil 500');
    expect(await list().add({ product_id: amox, source: 'till' }, cashier.id)).toMatchObject({
      already: false, item: { product_id: amox, name: 'Amoxil 500', quantity: null, unit: 'parent', parent_unit: 'Box', username: 'till', source: 'till' },
    });
    expect(await list().add({ name: ' amoxil 500 ', quantity: 9 }, admin.id)).toMatchObject({ already: true, item: { product_id: amox, quantity: null } });
    expect(await list().add({ name: 'Thermometer', quantity: 3, unit_name: 'Piece' }, admin.id)).toMatchObject({
      already: false, item: { product_id: null, quantity: 3, parent_unit: 'Piece', child_unit: '', conversion_factor: 1 },
    });
    expect((await list().add({ name: 'THERMOMETER' }, admin.id)).already).toBe(true);
    expect(await names()).toEqual(['Amoxil 500', 'Thermometer']);
    for (const wrong of [{}, { name: '  ' }, { product_id: 999 }, { name: 'x', quantity: 0 }, { name: 'x', quantity: 1.5 }]) {
      await expect(list().add(wrong, admin.id)).rejects.toThrow();
    }
  });

  it('shows the stock that can be sold and how fast it goes', async () => {
    const till = createTill(ctx);
    const { product } = await till.stock({ price: 1000, cf: 10, batches: [100] });
    await till.sell([cartLine(product.id, { conversion_factor: 10, quantity: 2 })]);
    await list().add({ product_id: product.id }, admin.id);
    expect((await list().getAll())[0]).toMatchObject({ stock_base: 80, daily: 20 / 7 });
  });

  it('lets people change what they wrote, and those who purchase everything', async () => {
    const { item: own } = await list().add({ name: 'Gauze' }, cashier.id);
    const { item: other } = await list().add({ name: 'Cotton' }, admin.id);
    expect(await list().update(own.id, { quantity: 4 }, cashier)).toMatchObject({ quantity: 4 });
    expect(await list().update(own.id, { quantity: 6 }, admin)).toMatchObject({ quantity: 6 });
    expect(await list().update(own.id, { quantity: null }, cashier)).toMatchObject({ quantity: null });
    await expect(list().update(other.id, { quantity: 4 }, cashier)).rejects.toThrow(/Somebody else/);
    await expect(list().remove(other.id, cashier)).rejects.toThrow(/Somebody else/);
  });

  it('takes a removal back, also when the thing was written again meanwhile', async () => {
    const { item } = await list().add({ name: 'Gauze', quantity: 4 }, admin.id);
    await list().remove(item.id, admin);
    expect(await names()).toEqual([]);
    expect(await list().restore(item.id, admin)).toMatchObject({ id: item.id, quantity: 4 });
    await list().remove(item.id, admin);
    const { item: again } = await list().add({ name: 'gauze' }, admin.id);
    expect((await list().restore(item.id, admin)).id).toBe(again.id);
    expect(await names()).toHaveLength(1);
  });

  it('knows what runs low, and adds many at once', async () => {
    const till = createTill(ctx);
    const { product } = await till.stock({ price: 1000, cf: 10, batches: [20] });
    makeProduct('Never sold');
    await till.sell([cartLine(product.id, { conversion_factor: 10, quantity: 1 })]);
    expect((await list().getLow()).map((p) => p.product_id)).toEqual([product.id]);
    expect((await list().addMany([{ product_id: product.id }, { product_id: product.id }], admin.id)).ids).toHaveLength(1);
    expect((await list().addMany([{ product_id: product.id }], admin.id)).ids).toEqual([]);
    expect(await list().getLow()).toEqual([]);
  });
});

describe('goods arrive', () => {
  it('ticks them off with the invoice that brings them', async () => {
    const [amox, para] = [makeProduct('Amoxil'), makeProduct('Paracetamol')];
    await list().addMany([{ product_id: amox }, { product_id: para }], admin.id);
    const { id: supplierId } = await ctx.services.purchase.createSupplier({ name: 'Blue Nile' }, admin.id);
    const purchase = await invoice([line({ product_id: amox, quantity: 3.5 })], supplierId);
    expect(await names()).toEqual(['Paracetamol']);
    expect((await list().getArrived()).data).toMatchObject([{ name: 'Amoxil', quantity_base: 35, purchase_id: purchase.id, supplier_name: 'Blue Nile' }]);
  });

  it('ticks off a thing that becomes a product, by its entry or its name', async () => {
    const { item } = await list().add({ name: 'Themometer' }, admin.id);
    await list().add({ name: 'Gauze' }, admin.id);
    await invoice([
      line({ needed_id: item.id, new_product: { name: 'Thermometer', parent_unit: 'Piece' } }),
      line({ new_product: { name: 'gauze', parent_unit: 'Pack' } }),
    ]);
    expect(await names()).toEqual([]);
    expect((await list().getArrived()).data.map((a) => a.name).sort()).toEqual(['Thermometer', 'gauze']);
  });

  it('keeps the rest only when asked to, as the same person wrote it', async () => {
    const amox = makeProduct('Amoxil');
    const { item } = await list().add({ product_id: amox, quantity: 10 }, cashier.id);
    const purchase = await invoice([line({ product_id: amox, quantity: 4, needed_id: item.id, keep_needed: { quantity: 6 } })]);
    expect(await list().getAll()).toMatchObject([{ quantity: 6, username: 'till', created_at: item.created_at }]);
    // Without the invoice the 10 are needed again, not 10 and 6
    await ctx.services.purchase.deletePurchase(purchase.id, admin.id);
    expect(await list().getAll()).toMatchObject([{ id: item.id, quantity: 10 }]);
  });

  it('puts back what a deleted line brought', async () => {
    const [amox, para] = [makeProduct('Amoxil'), makeProduct('Paracetamol')];
    await list().addMany([{ product_id: amox }, { product_id: para }], admin.id);
    const { id } = await invoice([line({ product_id: amox }), line({ product_id: amox, expiry_date: '2031-01-31' }), line({ product_id: para })]);
    const [first, second] = (await ctx.services.purchase.getById(id)).items!.filter((i) => i.product_id === amox);
    await ctx.services.purchase.deletePurchaseItem(first.id, admin.id);
    expect(await names()).toEqual([]);
    await ctx.services.purchase.deletePurchaseItem(second.id, admin.id);
    expect(await names()).toEqual(['Amoxil']);
  });

  it('leaves the list as it was when the invoice is refused', async () => {
    const amox = makeProduct('Amoxil');
    await list().add({ product_id: amox }, admin.id);
    await expect(invoice([line({ product_id: amox }), line({ product_id: 999 })])).rejects.toThrow();
    expect(await names()).toEqual(['Amoxil']);
  });

  it('follows merged invoices and merged products', async () => {
    const [amox, twin] = [makeProduct('Amoxil'), makeProduct('Amoxyl')];
    await list().add({ product_id: twin }, admin.id);
    await ctx.services.productMerge.merge(amox, twin, {}, admin.id);
    expect((await list().getAll())[0]).toMatchObject({ product_id: amox, name: 'Amoxil' });
    const [target, source] = [await invoice([line({ new_product: { name: 'Gauze' } })]), await invoice([line({ product_id: amox })])];
    await ctx.services.purchase.mergePurchases(target.id, [source.id], admin.id);
    expect((await list().getArrived()).data).toMatchObject([{ name: 'Amoxil', purchase_id: target.id }]);
  });

  it('gives the last price of this supplier before that of others', async () => {
    const amox = makeProduct('Amoxil');
    const [a, b] = [await ctx.services.purchase.createSupplier({ name: 'A' }, admin.id), await ctx.services.purchase.createSupplier({ name: 'B' }, admin.id)];
    await invoice([line({ product_id: amox, cost_per_parent: 100 })], a.id);
    await invoice([line({ product_id: amox, cost_per_parent: 150 })], b.id);
    const cost = async (supplier?: number) => (await ctx.services.purchase.getMatchContext([amox], supplier))[0];
    expect(await cost()).toMatchObject({ last_cost_parent: 150, last_cost_supplier: 'B' });
    expect(await cost(a.id)).toMatchObject({ last_cost_parent: 100, last_cost_supplier: 'A' });
    expect(await cost(999)).toMatchObject({ last_cost_parent: 150 });
  });
});

it('writes who did what in the audit log', async () => {
  const { item } = await list().add({ name: 'Gauze' }, cashier.id);
  await list().update(item.id, { quantity: 2 }, admin);
  await list().remove(item.id, admin);
  const log = ctx.repos.base.db.prepare(`SELECT action, user_id FROM audit_logs WHERE table_name = 'needed_items' ORDER BY id`).all();
  expect(log).toEqual([
    { action: 'ADD_TO_ORDER_LIST', user_id: cashier.id }, { action: 'UPDATE_ORDER_LIST', user_id: admin.id }, { action: 'REMOVE_FROM_ORDER_LIST', user_id: admin.id },
  ]);
});
