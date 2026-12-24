/**
 * Searching for "5%" or "0.9%" has to find exactly that. "%" and "_" are
 * wildcards in SQL, so the text is escaped, and the query has to say so.
 */
import { createTestContext, type TestContext } from '../helpers/test-db';
import { ADMIN, cartLine, createTill } from '../helpers/till';
import { toLocalISODate } from '@core/common/dates';

let ctx: TestContext;

// The first holds the text literally; the second only matches if "%" and "_"
// are treated as wildcards.
const FOUND = 'Glucose 5%_w/v';
const DECOY = 'Glucose 50 xw/v';
const TEXT = '5%_w';

beforeAll(async () => {
  ctx = await createTestContext();
  const today = toLocalISODate(new Date());
  const till = createTill(ctx);
  const supplierOf: Record<string, number> = {};
  await ctx.services.shift.open(ADMIN, 10_000);

  for (const name of [FOUND, DECOY]) {
    supplierOf[name] = (await ctx.services.purchase.createSupplier({ name } as any, ADMIN)).id;
    const purchase = await ctx.services.purchase.createPurchase({
      supplier_id: supplierOf[name], purchase_date: today, total_amount: 1000,
      payment_plan: { type: 'full', payment_method: 'cash' },
      items: [{
        new_product: { name, parent_unit: 'Box' }, quantity: 5, cost_per_parent: 200, selling_price_parent: 300,
        expiry_date: '06/31', batch_number: name,
      }],
      pending_items: [{ raw_data: JSON.stringify({ name }) }],
    } as any, ADMIN);
    const [line] = await ctx.services.purchase.getItems(purchase.id);
    await ctx.services.batch.reportDamage(line.batch_id!, 1, name, 'damage', ADMIN);

    const { sale } = await till.sell([cartLine(line.product_id, { unit_price: 300 })], {
      paymentMethod: 'bank_transfer', extraDiscount: 0, bankName: name, referenceNumber: name, customerName: name,
      bankReceived: 400,
    });
    expect(sale.customer_name).toBe(name);

    await ctx.services.cashExchange.create({
      bank_name: name, reference_number: `${name} 2`, bank_amount: 50, cash_amount: 50, customer_name: name,
    }, ADMIN, 'admin');

    const category = await ctx.services.expense.createCategory(name, ADMIN);
    await ctx.services.expense.create({ category_id: category.id, amount: 100, description: name, expense_date: today, payment_method: 'cash' } as any, ADMIN);
    await ctx.services.purchaseOrder.create({
      supplier_id: supplierOf[name], order_date: today, items: [{ product_id: line.product_id, quantity: 1, expected_cost: 200 }],
    } as any, ADMIN);
  }
  await new Promise((resolve) => setTimeout(resolve, 20)); // audit rows are written after each commit
});
afterAll(() => ctx.destroy());

type Rows = Array<Record<string, any>> | { data: Array<Record<string, any>> };

const searches: Array<[string, () => Promise<Rows>, string]> = [
  ['products, as at the till', () => ctx.services.product.search(TEXT), 'name'],
  ['the product list', () => ctx.services.product.getList({ search: TEXT }), 'name'],
  ['batches available for sale', () => ctx.services.batch.getAllAvailable({ search: TEXT }), 'product_name'],
  ['all batches', () => ctx.services.batch.getAll({ search: TEXT }), 'product_name'],
  ['stock adjustments', () => ctx.services.batch.getAdjustments({ search: TEXT }), 'product_name'],
  ['the stock ledger', () => ctx.services.report.getProductStockLedger({ page: 1, limit: 50, search: TEXT }), 'name'],
  ['the inventory valuation', () => ctx.services.report.getInventoryValuation({ search: TEXT }), 'name'],
  ['transactions', () => ctx.services.transaction.getAll({ search: TEXT }), 'customer_name'],
  ['expenses', () => ctx.services.expense.getAll({ search: TEXT }), 'description'],
  ['cash exchanges', () => ctx.services.cashExchange.getAll({ search: TEXT }), 'bank_name'],
  ['cash exchanges by customer', () => ctx.services.cashExchange.getAll({ customer_name: TEXT } as any), 'bank_name'],
  ['purchases', () => ctx.services.purchase.getAll({ search: TEXT }), 'supplier_name'],
  ['parked invoice lines', () => ctx.services.purchase.getAllPendingItems({ search: TEXT }), 'supplier_name'],
  ['purchase orders', () => ctx.services.purchaseOrder.list({ search: TEXT }), 'supplier_name'],
];

describe('searching for text with a percent sign or an underscore', () => {
  it.each(searches)('finds it in %s', async (_name, run, field) => {
    const result = await run();
    const rows = Array.isArray(result) ? result : result.data;
    expect([...new Set(rows.map((r) => r[field]))]).toEqual([FOUND]);
  });

  it('finds it in the audit log', async () => {
    const { data } = await ctx.services.audit.getAll({ search: TEXT } as any);
    expect(data.length).toBeGreaterThan(0);
    for (const row of data) expect(`${row.old_values} ${row.new_values}`).toContain(FOUND);
  });

  it('copes with a backslash', async () => {
    expect(await ctx.services.product.search('\\')).toEqual([]);
  });
});

it('a scanned barcode is found by its index, not by reading every product', async () => {
  const queries: Array<[string, unknown[]]> = [];
  const { base } = ctx.repos;
  const getOne = jest.spyOn(base, 'getOne').mockImplementation(async (sql, params = []) => { queries.push([sql, params]); return undefined; });
  await ctx.services.product.findByBarcode('622');
  getOne.mockRestore();
  const plans = queries.map(([sql, params]) => (base.db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params) as Array<{ detail: string }>)[0].detail);
  expect(plans).toEqual([expect.stringContaining('idx_products_barcode'), expect.stringContaining('idx_products_merged')]); // the second for merged products
});
