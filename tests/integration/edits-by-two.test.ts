/** Two people edit the same record on two computers. */
import { createTestContext, type TestContext } from '../helpers/test-db';
import { cartLine, createTill } from '../helpers/till';
import { changesOf } from '@core/common/edits';
import { resolvePermissions } from '@core/common/permissions';

let ctx: TestContext;
beforeEach(async () => { ctx = await createTestContext(); });
afterEach(() => ctx.destroy());

const REFUSED = 'was changed by someone else in the meantime';

describe('a product open on two computers', () => {
  it('keeps both changes when they are about different fields', async () => {
    const opened = (await createTill(ctx).stock({ price: 1000 })).product;
    const { product } = ctx.services;
    await product.update(opened.id, changesOf(opened, { name: 'New name', barcode: opened.barcode })! as object, 1);
    await product.update(opened.id, changesOf(opened, { name: opened.name, barcode: '777' })!, 1);
    expect(await product.getById(opened.id)).toMatchObject({ name: 'New name', barcode: '777' });
  });

  it('refuses the second change of the same field, and says which', async () => {
    const opened = (await createTill(ctx).stock({ price: 1000 })).product;
    const { product } = ctx.services;
    await product.update(opened.id, changesOf(opened, { min_stock_level: 5 })!, 1);
    const second = product.update(opened.id, changesOf(opened, { min_stock_level: 9 })!, 1);
    await expect(second).rejects.toMatchObject({ code: 'CONFLICT', message: expect.stringContaining(`"Min stock level" ${REFUSED}`) });
    await expect(product.update(opened.id, changesOf(opened, { min_stock_level: 5 })!, 1)).resolves.toBeTruthy(); // both meant the same
  });

  it('can have its barcode and texts emptied again', async () => {
    const { product } = (await createTill(ctx).stock({ price: 1000 }));
    const full = await ctx.services.product.update(product.id, { barcode: '777', generic_name: 'x', usage_instructions: 'y' }, 1);
    const change = changesOf(full, { barcode: null, generic_name: null, usage_instructions: null })!;
    expect(await ctx.services.product.update(product.id, change as object, 1))
      .toMatchObject({ barcode: null, generic_name: null, usage_instructions: null });
  });
});

describe('a batch open while others sell', () => {
  it('gets its new price in spite of a sale', async () => {
    const till = createTill(ctx);
    const { product, batchIds } = await till.stock({ price: 1000 });
    const opened = await ctx.services.batch.getById(batchIds[0]);
    await till.sell([cartLine(product.id)]);
    await ctx.services.batch.update(opened.id, changesOf(opened, { selling_price_parent_override: 1500 })!, 1);
    const now = await ctx.services.batch.getById(opened.id);
    expect(now).toMatchObject({ selling_price_parent_override: 1500, quantity_base: opened.quantity_base - 1 });
  });

  it('does not get an old quantity back', async () => {
    const till = createTill(ctx);
    const { product, batchIds } = await till.stock({ price: 1000 });
    const opened = await ctx.services.batch.getById(batchIds[0]);
    await till.sell([cartLine(product.id)]);
    const change = { ...changesOf(opened, { quantity_base: opened.quantity_base + 3 })!, reason: 'Counted again' };
    await expect(ctx.services.batch.update(opened.id, change, 1)).rejects.toThrow(`"Quantity" ${REFUSED}`);
  });
});

it('protects suppliers, users and expenses the same way', async () => {
  const { purchase, user, expense } = ctx.services;
  const supplier = await purchase.createSupplier({ name: 'S', phone: '1' }, 1);
  await purchase.updateSupplier(supplier.id, changesOf(supplier, { phone: '2' })!, 1);
  await expect(purchase.updateSupplier(supplier.id, changesOf(supplier, { phone: '3' })!, 1)).rejects.toThrow(`"Phone" ${REFUSED}`);

  const open = async (id: number) => { const u = await user.getById(id); return { ...u, permissions: [...resolvePermissions(u)] }; };
  const sara = await open((await user.create({ username: 'sara', password: 'secret123', full_name: 'Sara', role: 'cashier', permissions: ['pos.sales'] }, 1)).id);
  await user.update(sara.id, changesOf(sara, { permissions: ['pos.sales', 'pos.discounts'] })! as object, 1);
  await expect(user.update(sara.id, changesOf(sara, { permissions: [] })! as object, 1)).rejects.toThrow(`"Permissions" ${REFUSED}`);
  await user.update(sara.id, changesOf(sara, { full_name: 'Sara A.' })!, 1);
  expect((await open(sara.id)).permissions).toContain('pos.discounts');

  const [category] = await expense.getCategories();
  const spent = await expense.create({ category_id: category.id, amount: 100, expense_date: '2026-12-01', payment_method: 'cash' } as never, 1);
  await expense.update(spent.id, changesOf(spent, { amount: 200 })!, 1);
  await expect(expense.update(spent.id, changesOf(spent, { amount: 300 })!, 1)).rejects.toThrow(`"Amount" ${REFUSED}`);
});

it('sends nothing when nothing was changed', () => {
  expect(changesOf({ name: 'A', phone: null, is_active: 1 }, { name: 'A', phone: '', is_active: true })).toBeNull();
});
