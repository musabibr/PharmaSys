/** Import files: which column is which, what the rows mean, and what is sent for them. */
import {
  answerRow, baseQuantity, errorsOf, groupErrors, importItem, invoiceLine, isImported, isOpen, planImport, priceConflicts, readRows, reportOf, sellingPrice, sendRows,
  type ImportAction, type ImportRow,
} from '@/components/inventory/import-rows';
import { matchColumns, TEMPLATE_EXAMPLE_ROW, TEMPLATE_HEADERS } from '@/components/inventory/productIeSchema';
import type { BulkCreateProductInput, ImportedRow, Product } from '@/api/types';

const t = (text: string, values: Record<string, unknown> = {}) => text.replace(/{{(\w+)}}/g, (_, key) => String(values[key]));
const product = (over: Partial<Product> = {}) => ({
  id: 7, name: 'Panadol', barcode: '622', parent_unit: 'Box', child_unit: 'Strip', conversion_factor: 3, selling_price: 1500, selling_price_child: 500, total_stock_base: 9, ...over,
}) as Product;
const read = (rows: Array<Record<string, unknown>>, products: Product[] = [product()], action: ImportAction = 'stock') => readRows(rows, products, action, t)!;
const stock = { Name: 'New', 'Base Unit': 'Box', 'Small Unit': 'Strip', 'Conv Factor': 10, Quantity: 2, Cost: 1000, Expiry: '2090-06-30' };
const row = (over: Record<string, unknown> = {}, products?: Product[]): ImportRow => read([{ 'Product Name': 'x', ...stock, ...over }], products)[0];

describe('the columns of a file', () => {
  it('are all found in the template', () => {
    const columns = matchColumns(TEMPLATE_HEADERS);
    expect(Object.values(columns).sort()).toEqual([...TEMPLATE_HEADERS].sort());
    const [example] = read([Object.fromEntries(TEMPLATE_HEADERS.map((h, i) => [h, TEMPLATE_EXAMPLE_ROW[i]]))]);
    expect(example).toMatchObject({ name: 'Paracetamol 500mg', packs: 50, smallUnits: 5, cost: 1200, sellPrice: 1500, sellPriceChild: 150, instructions: 'Take as directed', errors: [], stockErrors: [] });
  });

  it.each([
    ['English', ['Item', 'Product', 'Small Unit Price', 'Small Unit', 'Selling Price', 'Cost', 'Qty', 'Exp'],
      { name: 'Product', selling_price_child: 'Small Unit Price', child_unit: 'Small Unit', selling_price_parent: 'Selling Price', cost_per_parent: 'Cost', quantity: 'Qty', expiry_date: 'Exp' }],
    ['Arabic', ['الاسم العلمي', 'الاسم', 'الباركود', 'الكمية', 'سعر الشراء', 'سعر البيع', 'تاريخ الانتهاء'],
      { generic_name: 'الاسم العلمي', name: 'الاسم', barcode: 'الباركود', quantity: 'الكمية', cost_per_parent: 'سعر الشراء', selling_price_parent: 'سعر البيع', expiry_date: 'تاريخ الانتهاء' }],
  ])('are found by what they are called (%s)', (_, headings, expected) => {
    expect(matchColumns(headings)).toEqual(expected);
  });

  it.each([['Product Code', 'Name'], ['Item Code', 'Item Name'], ['رقم الصنف', 'اسم الصنف'], ['Supplier Name', 'Item']])('take "%s" for less of a name than "%s"', (other, name) => {
    expect(matchColumns([other, name])).toEqual({ name });
  });

  it('must include the product names', () => {
    expect(readRows([{ Barcode: '1', Quantity: 2 }], [], 'stock', t)).toBeNull();
    expect(readRows([], [], 'stock', t)).toBeNull();
  });
});

describe('a row', () => {
  it('has the number Excel shows for it, also after blank rows', () => {
    expect(read([{ Name: 'A' }, { Name: ' ' }, { Name: 'B' }]).map((r) => [r.number, r.name])).toEqual([[2, 'A'], [4, 'B']]);
  });

  it('is imported when nothing is wrong with it, unless it was left out', () => {
    const rows = read([{ Name: 'A', 'Conv Factor': '' }, { Name: 'A', 'Conv Factor': 0 }]);
    expect(rows.map(isImported)).toEqual([true, false]);
    expect(isImported({ ...rows[0], selected: false })).toBe(false);
  });

  it('reads numbers as people type them', () => {
    expect(row({ Quantity: '1,200', Cost: '١٬٥٠٠٫٥', 'Selling Price': ' 2000 ' })).toMatchObject({ packs: 1200, cost: 1500.5, sellPrice: 2000, errors: [], stockErrors: [] });
  });

  it('says which cell it could not read', () => {
    expect(row({ Quantity: 'ten', Cost: -5 }).errors).toEqual(['"ten" in "Quantity" is not a number', '"Cost" cannot be negative']);
  });

  it('without a quantity is only a product, whatever its other stock columns hold', () => {
    expect(errorsOf(row({ Quantity: '', Expiry: '', Cost: '' }))).toEqual([]);
  });

  it.each([
    ['an expiry date', { Expiry: '' }, 'Expiry date is required for stock'],
    ['a readable expiry date', { Expiry: '13/27' }, 'Invalid date format (use YYYY-MM-DD)'],
    ['stock that has not expired', { Expiry: '2020-01-31' }, 'Expiry date is in the past'],
    ['a cost', { Cost: '' }, 'Cost is required for stock'],
    ['a whole pack size', { 'Conv Factor': 2.5 }, 'Conversion factor must be a whole number of at least 1'],
    ['the name of the small unit', { 'Small Unit': '' }, 'Small unit is required when conversion factor > 1'],
    ['whole small units', { Quantity: 0.55 }, 'Quantity must come to a whole number of units'],
    ['a pack size for small units', { 'Conv Factor': '', 'Qty (Small': 3 }, 'Conversion factor is required for a quantity in small units'],
    ['a name', { 'Product Name': '' }, 'Product name is required'],
  ])('with stock needs %s', (_, over, error) => {
    expect(errorsOf(row(over))).toContain(error);
  });

  it('adds up packs and small units', () => {
    expect(baseQuantity(row({ Quantity: 2, 'Qty (Small': 5 }))).toBe(25);
    expect(baseQuantity(row({ Quantity: 0.5 }))).toBe(5);
  });
});

describe('a row of an existing product', () => {
  it('is found by its barcode, then by its name in any case', () => {
    expect(row({ 'Product Name': 'Something else', Barcode: '622' }).product?.id).toBe(7);
    expect(row({ 'Product Name': ' PANADOL ' }).product?.id).toBe(7);
    expect(row({ 'Product Name': 'Panadol Extra' }).product).toBeNull();
  });

  it.each([
    ['the file has no units', { 'Base Unit': '', 'Small Unit': '', 'Conv Factor': '' }, { parentUnit: 'Box', childUnit: 'Strip', convFactor: 3 }],
    ['the file has only the unit name', { 'Base Unit': 'boxes', 'Small Unit': '', 'Conv Factor': '' }, { parentUnit: 'Box', childUnit: 'Strip', convFactor: 3 }],
    ['the file has another pack size', {}, { parentUnit: 'Box', childUnit: 'Strip', convFactor: 10 }],
    ['the file counts something else', { 'Base Unit': 'Strip', 'Small Unit': '', 'Conv Factor': '' }, { parentUnit: 'Strip', childUnit: '', convFactor: 1 }],
  ])('takes its units from the product where %s', (_, over, units) => {
    expect(row({ 'Product Name': 'Panadol', ...over }).units).toEqual(units);
  });

  it('shows the price it will really get', () => {
    const at = (over: Record<string, unknown>, change: Partial<ImportRow> = {}) => sellingPrice({ ...row({ 'Product Name': 'Panadol', 'Conv Factor': 3, ...over }), ...change }, 20);
    expect([at({ 'Selling Price': 1700 }), at({}), at({ Cost: 1400 })]).toEqual([1700, 1500, 1680]);
    expect(at({ 'Conv Factor': 6, Cost: 2000 })).toBe(3000); // a box twice as big costs twice as much
    expect(sellingPrice(row(), 20)).toBe(1200);
    // Without stock of its own there must be some to price, and the row must update its product.
    const priceOnly = { Quantity: '', 'Selling Price': 1700 };
    expect([at(priceOnly), at(priceOnly, { action: 'both' }), at(priceOnly, { action: 'both', product: product({ total_stock_base: 0 }) })]).toEqual([0, 1700, 0]);
    expect(at({ 'Selling Price': 1700 }, { action: 'update' })).toBe(1700);
  });

  it('that is only updated may have expired or have no cost, as its stock is not added', () => {
    const old = row({ 'Product Name': 'Panadol', Expiry: '2020-01-31', Cost: '' });
    expect([errorsOf(old).length, errorsOf({ ...old, action: 'update' }).length, errorsOf({ ...old, action: 'both' }).length]).toEqual([2, 0, 2]);
    expect(importItem({ ...old, action: 'update' })).not.toHaveProperty('quantity_base');
  });

  it('says when other rows have another price for its product', () => {
    const prices = (...rows: Array<Record<string, unknown>>) =>
      [...priceConflicts(read(rows.map((r) => ({ 'Product Name': 'Panadol', Barcode: '', ...stock, Name: '', 'Selling Price': 1500, ...r })), undefined, 'both'))];
    expect(prices({}, { 'Selling Price': 1700 }, { 'Product Name': 'x', 'Selling Price': 9 })).toEqual([2, 3]);
    expect(prices({}, {}, { 'Selling Price': '' })).toEqual([]);
    const kept = read([{ 'Product Name': 'Panadol', 'Selling Price': 1 }, { 'Product Name': 'Panadol', 'Selling Price': 2 }]);
    expect([...priceConflicts(kept)]).toEqual([]); // only their stock is added, each batch at its own price
  });
});

describe('what is sent', () => {
  const known = (over: Partial<ImportRow> = {}) => ({
    ...row({ 'Product Name': 'Panadol', Barcode: '622', 'Selling Price': 1700, Batch: 'B1', 'Generic Name': 'Paracetamol', 'Min Stock': '' }), ...over,
  });

  it('leaves the details and prices of an existing product alone, unless it is to be updated', () => {
    expect(importItem(known())).toEqual({
      name: 'Panadol', generic_name: 'Paracetamol', barcode: '622', product_id: 7,
      parent_unit: 'Box', child_unit: 'Strip', conversion_factor: 10,
      batch_number: 'B1', expiry_date: '2090-06-30', quantity_base: 20, cost_per_parent: 1000, selling_price_parent: 1700,
      keep_other_prices: true,
    });
    expect(importItem(known({ action: 'both' }))).toMatchObject({ update: true });
    expect(importItem(known({ action: 'both' }))).not.toHaveProperty('keep_other_prices');
  });

  it('sends no batch for a row without stock', () => {
    const item = importItem(row({ Quantity: '', Expiry: '' }));
    expect(['quantity_base', 'expiry_date', 'cost_per_parent'].filter((key) => key in item)).toEqual([]);
  });

  it('as a line of an invoice counts in packs of the file', () => {
    expect(invoiceLine(row({ 'Product Name': 'Panadol', 'Qty (Small': 5 }))).toMatchObject({
      product_id: 7, quantity: 2.5, line_units: { parent_unit: 'Box', child_unit: 'Strip', conversion_factor: 10 }, keep_other_prices: true,
    });
    const added = invoiceLine(row({ Category: 'Pain' }));
    expect(added).toMatchObject({ quantity: 2, new_product: { name: 'x', category_name: 'Pain', conversion_factor: 10 } });
    expect(added.product_id).toBeUndefined();
    expect(invoiceLine(known({ action: 'both' }))).toMatchObject({ keep_other_prices: false });
  });

  it('with an invoice puts stock on it once, and leaves the rest to the import', () => {
    const rows = [row(), row({ Quantity: '' }), known(), known({ action: 'both' })];
    const plan = planImport(rows, true);
    expect(plan.invoiced).toEqual([rows[0], rows[2], rows[3]]);
    expect(plan.items.map((i) => i.row)).toEqual([rows[1], rows[3]]);
    expect(plan.items[1].item).toEqual({
      name: 'Panadol', generic_name: 'Paracetamol', barcode: '622', product_id: 7,
      parent_unit: 'Box', child_unit: 'Strip', conversion_factor: 10, update: true,
    });
    expect(planImport(rows, false)).toMatchObject({ invoiced: [], items: rows.map((r) => ({ row: r })) });
  });

  it('is reported by what became of it', () => {
    const known2 = known({ action: 'both', number: 9 });
    const rows = [row({ Barcode: '8' }), row({ 'Product Name': 'X (new pack)', Barcode: '8' }), known(), known2, row({ 'Product Name': 'Panadol', Quantity: '' }), row({ Quantity: '' })];
    const saved = (created: boolean, id = 7): ImportedRow => ({ success: true, name: '', id, created });
    const failed = { success: false, name: '', error: 'No' };
    // As lines of an invoice: two batches of the new x, and two of Panadol, whose new details fail.
    expect(reportOf(planImport(rows, true), [failed, saved(false), saved(false, 8)]))
      .toEqual({ created: 1, updated: 0, batches: 4, unchanged: 2, failed: [{ row: 9, message: 'No' }] });
    expect(reportOf(planImport(rows, false), [saved(true, 8), saved(false, 8), saved(false), saved(false), saved(false), failed]))
      .toEqual({ created: 1, updated: 1, batches: 4, unchanged: 1, failed: [{ row: 2, message: 'No' }] });
  });
});

describe('sending the rows', () => {
  const items = Array.from({ length: 250 }, (_, i) => ({ name: `P${i}` })) as BulkCreateProductInput[];

  it('goes in parts and reports the progress', async () => {
    const parts: number[] = [], progress: number[] = [];
    const results = await sendRows(items, async (part) => { parts.push(part.length); return part.map(({ name }) => ({ success: true, name })); }, (n) => progress.push(n));
    expect([parts, progress, results.map((r) => r.name)]).toEqual([[100, 100, 50], [100, 200, 250], items.map((i) => i.name)]);
  });

  it('keeps what was saved when the connection breaks, and says which rows were not', async () => {
    let calls = 0;
    const results = await sendRows(items, async (part) => {
      if (++calls === 2) throw new Error('No connection');
      return part.map(({ name }) => ({ success: true, name }));
    });
    expect([results.filter((r) => r.success).length, results.length, results[100], calls]).toEqual([100, 250, { success: false, name: 'P100', error: 'No connection' }, 2]);
  });
});

it('lists each error once, with its rows', () => {
  const errors = [3, 4, 5, 9].map((n) => ({ row: n, message: 'No cost' })).concat({ row: 7, message: 'No name' });
  expect(groupErrors(errors)).toEqual([{ rows: '3–5, 9', message: 'No cost' }, { rows: '7', message: 'No name' }]);
});

describe('a row that looks like a product under another name', () => {
  const amox = product({ id: 9, name: 'Amoxicillin 500mg Capsules Hikma', barcode: null, conversion_factor: 5 });
  const typo = { ...stock, Name: 'Amoxicilin 500 mg caps Hikma', 'Conv Factor': '', Quantity: 2 };
  const [asked] = read([typo], [amox]);

  it('is not taken for a new one: somebody has to say which', () => {
    expect(asked).toMatchObject({ product: null, alike: { product: { id: 9 }, reason: 'letter' }, isAlike: null });
    expect(isOpen(asked)).toBe(true);
    expect(isOpen(read([{ ...stock, Name: 'Zinc' }], [amox])[0])).toBe(false);
    expect(isOpen(read([{ ...stock, Name: 'amoxicillin 500MG capsules hikma' }], [amox])[0])).toBe(false); // the same name needs no question
  });

  it('becomes a row of that product, in its units and under its name', () => {
    const same = answerRow({ ...asked, action: 'both', selected: false }, true);
    expect(same).toMatchObject({ product: { id: 9 }, isAlike: true, selected: false, action: 'both', units: { convFactor: 5 } });
    expect(isOpen(same)).toBe(false);
    expect(importItem({ ...same, selected: true })).toMatchObject({ product_id: 9, name: 'Amoxicillin 500mg Capsules Hikma', quantity_base: 10, update: true });
    expect(invoiceLine(same)).toMatchObject({ product_id: 9 });
  });

  it('or stays a new product, and either answer can be changed', () => {
    const other = answerRow(asked, false);
    expect(other).toMatchObject({ product: null, isAlike: false, alike: { product: { id: 9 } } });
    expect(isOpen(other)).toBe(false);
    expect(importItem(other)).toMatchObject({ product_id: undefined, name: 'Amoxicilin 500 mg caps Hikma' });
    expect(isOpen(answerRow(answerRow(other, true), null))).toBe(true);
    expect(answerRow(answerRow(other, true), null).product).toBeNull();
  });
});
