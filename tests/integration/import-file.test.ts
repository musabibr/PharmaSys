/** A file of products from its cells to the database, the way the import dialog does it. */
import { createTestContext, type TestContext } from '../helpers/test-db';
import { invoiceLine, planImport, readRows, reportOf, sendRows, type ImportAction, type ImportRow } from '@/components/inventory/import-rows';
import { PRODUCT_IE_COLUMNS } from '@/components/inventory/productIeSchema';
import { lineTotal } from '@core/common/purchase-lines';
import { packPrice } from '@core/common/batch-prices';

const ADMIN = 1;
let ctx: TestContext;
beforeEach(async () => { ctx = await createTestContext(); });
afterEach(() => ctx.destroy());

const t = (text: string) => text;
const read = async (cells: Array<Record<string, unknown>>, action: ImportAction): Promise<ImportRow[]> =>
  readRows(cells, await ctx.services.product.getAll() as never, action, t)!;
const send = async (plan: ReturnType<typeof planImport>) =>
  reportOf(plan, await sendRows(plan.items.map((i) => i.item), (part) => ctx.services.product.bulkCreate(part, ADMIN)));
const stockOf = async (name: string) => {
  const [product] = (await ctx.services.product.getAll()).filter((p) => p.name === name);
  const batches = await ctx.services.batch.getByProduct(product.id);
  return batches.sort((a, b) => a.id - b.id).map((b) => [b.batch_number, b.quantity_base, b.cost_per_parent, packPrice(b)]);
};
const cells = (over: Record<string, unknown>) => ({
  Name: 'Zinc', 'Generic Name': '', 'Base Unit': 'Box', 'Small Unit': 'Strip', 'Conv Factor': 10, Batch: '', Expiry: '2090-06-30', Quantity: 2, 'Qty (Small': '', Cost: 1000, 'Selling Price': '', ...over,
});

it('saves new products and more stock of existing ones', async () => {
  await send(planImport(await read([cells({ Batch: 'A', 'Selling Price': 1500 })], 'stock'), false));
  const report = await send(planImport(await read([
    cells({ Batch: 'B', 'Selling Price': 1700, 'Generic Name': 'Zn' }), cells({ Name: 'Iron', Batch: 'I' }), cells({ Name: 'Iron', Batch: 'J' }), cells({ Name: 'Zinc', Quantity: '' }),
  ], 'stock'), false));
  expect(report).toEqual({ created: 1, updated: 0, batches: 3, unchanged: 1, failed: [] });
  expect([await stockOf('Zinc'), await stockOf('Iron')]).toEqual([
    [['A', 20, 1000, 1500], ['B', 20, 1000, 1700]],
    [['I', 20, 1000, 1200], ['J', 20, 1000, 1200]],
  ]);
});

it('with an invoice puts all stock on it, in any pack size, and changes details besides', async () => {
  await send(planImport(await read([cells({ 'Conv Factor': 3, Batch: 'A', 'Selling Price': 450, Cost: 300 })], 'stock'), false));
  const rows = await read([
    cells({ Batch: 'B', 'Generic Name': 'Zn', Quantity: 7, 'Qty (Small': 4, Cost: 1001.5, 'Selling Price': 1600 }), // boxes of 10 of a product kept in boxes of 3
    cells({ Name: 'Iron', Batch: 'I', Quantity: 3 }), cells({ Name: 'Copper', Quantity: '' }),
  ], 'both');
  const plan = planImport(rows, true);
  const items = plan.invoiced.map(invoiceLine);
  const invoice = {
    purchase_date: '2026-12-01', total_amount: items.reduce((sum, i) => sum + lineTotal(i.quantity, i.cost_per_parent), 0),
    items: items as never, payment_plan: { type: 'full' as const }, idempotency_key: 'one-file',
  };
  const { id } = await ctx.services.purchase.createPurchase(invoice, ADMIN);
  // The answer was lost, and the button pressed again.
  expect((await ctx.services.purchase.createPurchase(invoice, ADMIN)).id).toBe(id);

  expect(await send(plan)).toEqual({ created: 2, updated: 1, batches: 2, unchanged: 0, failed: [] });
  expect(await stockOf('Zinc')).toEqual([['A', 6, 300, 480], ['B', 74, 300.45, 480]]);
  expect(await stockOf('Iron')).toEqual([['I', 30, 1000, 1200]]);
  expect((await ctx.services.product.getAll()).find((p) => p.name === 'Zinc')).toMatchObject({ generic_name: 'Zn', conversion_factor: 3 });
  const saved = await ctx.services.purchase.getById(id);
  expect([saved.total_amount, saved.items!.length]).toEqual([Math.round(7.4 * 1001.5) + 3000, 2]);
});

it('takes back an exported file that was edited, without adding its stock again', async () => {
  await send(planImport(await read([
    cells({ Batch: 'A', 'Selling Price': 1500, 'Generic Name': 'Zn' }), cells({ Batch: 'B', 'Selling Price': 1500 }), cells({ Name: 'Iron' }),
  ], 'stock'), false));
  const exportFile = async () => {
    const products = await ctx.services.product.getAll();
    return (await ctx.services.batch.getAllAvailable()).map((batch) => Object.fromEntries(
      PRODUCT_IE_COLUMNS.map((c) => [c.header, c.exportValue(products.find((p) => p.id === batch.product_id) as never, batch as never)]),
    ));
  };
  const file = await exportFile();
  const everything = async () => [
    await ctx.repos.base.getAll('SELECT * FROM products ORDER BY id'), await ctx.repos.base.getAll('SELECT * FROM batches ORDER BY id'),
  ];
  const before = await everything();

  // Nothing edited, nothing changed.
  const names = new Set(file.map((row) => row['Product Name']));
  expect(await send(planImport(await read(file, 'update'), false))).toEqual({ created: 0, updated: names.size, batches: 0, unchanged: 0, failed: [] });
  expect(await everything()).toEqual(before);

  const edited = file.map((row) => (row['Product Name'] === 'Zinc' ? { ...row, 'Generic Name': 'Zinc sulphate', 'Sell Price per Parent Unit (SDG)': 1800, 'Sell Price per Small Unit (SDG)': '' } : row));
  await send(planImport(await read(edited, 'update'), false));
  expect(await stockOf('Zinc')).toEqual([['A', 20, 1000, 1800], ['B', 20, 1000, 1800]]);
  const zinc = (await exportFile()).filter((row) => row['Product Name'] === 'Zinc');
  expect(zinc.map((row) => [row['Generic Name'], row['Sell Price per Small Unit (SDG)']])).toEqual([['Zinc sulphate', 180], ['Zinc sulphate', 180]]);
});
