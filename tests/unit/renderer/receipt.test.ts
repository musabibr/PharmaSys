import { receiptHtml, testPageHtml, receiptLines, receiptShop, soldQuantity } from '@/lib/receipt';
import { barcodeSvg } from '@/lib/barcode';
import type { Transaction, TransactionItem } from '@/api/types';

const t = (key: string, values: Record<string, unknown> = {}) => key.replace(/{{(\w+)}}/g, (_, name) => String(values[name]).replace(/[\u2066-\u2069]/g, ''));

const item = (over: Partial<TransactionItem>): TransactionItem => ({
  id: 1, transaction_id: 1, product_id: 1, batch_id: 1, quantity_base: 10, unit_type: 'parent',
  unit_price: 1000, cost_price: 1, discount_percent: 0, line_total: 1000, gross_profit: 0,
  conversion_factor_snapshot: 10, conversion_factor: 10, parent_unit: 'Box', child_unit: 'Strip', ...over,
} as TransactionItem);

describe('soldQuantity', () => {
  it('shows boxes as boxes and strips as strips', () => {
    expect(soldQuantity(item({}))).toBe('1 Box');
    expect(soldQuantity(item({ unit_type: 'child', quantity_base: 12 }))).toBe('12 Strip');
  });

  it('never rounds part of a box away', () => {
    expect(soldQuantity(item({ quantity_base: 3 }))).toBe('3 Strip');
    expect(soldQuantity(item({ quantity_base: 13 }))).toBe('1 Box + 3 Strip');
  });

  it('uses the pack size at the time of the sale', () => {
    expect(soldQuantity(item({ conversion_factor: 5 }))).toBe('1 Box');
  });

  it('falls back to the generic unit names', () => {
    expect(soldQuantity(item({ parent_unit: undefined }))).toBe('1 Base Unit');
  });
});

describe('receiptLines', () => {
  it('joins a line that was filled from two batches', () => {
    const lines = receiptLines([
      item({ id: 1, batch_id: 1, quantity_base: 3, line_total: 300 }),
      item({ id: 2, batch_id: 2, quantity_base: 7, line_total: 700 }),
    ]);
    expect(lines).toHaveLength(1);
    expect(lines[0].line_total).toBe(1000);
    expect(soldQuantity(lines[0])).toBe('1 Box');
  });

  it('keeps lines with another unit, price or discount apart', () => {
    const items = [
      item({}), item({ unit_type: 'child', unit_price: 100 }), item({ unit_price: 900 }),
      item({ discount_percent: 5 }), item({ product_id: 2 }),
    ];
    expect(receiptLines(items)).toHaveLength(5);
  });

  it('leaves the original rows alone', () => {
    const rows = [item({ quantity_base: 3 }), item({ quantity_base: 7 })];
    receiptLines(rows);
    expect(rows.map((r) => r.quantity_base)).toEqual([3, 7]);
  });
});

describe('receiptHtml', () => {
  const sale = {
    id: 1, transaction_number: 'TXN-20261201-0014', transaction_type: 'sale', created_at: '2026-12-01 14:05:09', payment_method: 'cash',
    subtotal: 12000, discount_amount: 500, total_amount: 11500, cash_tendered: 11500, cash_received: 11500, items: [item({ product_name: 'A & B', line_total: 12000 })],
  } as unknown as Transaction;
  const page = (over: Partial<Transaction> = {}, settings: Record<string, string> = {}, paper: 80 | 58 = 80, isRtl = false) =>
    receiptHtml({ ...sale, ...over }, receiptShop(settings), t, { isRtl, paper }).source;
  /** What can be read on the paper, one part after the other. */
  const read = (over: Partial<Transaction> = {}) =>
    page(over).replace(/<style>[^]*?<\/style>|<title>.*?<\/title>/g, '').replace(/\s*<[^>]+>\s*/g, '|').split('|').map((part) => part.trim()).filter(Boolean);

  it('prints what is filled in under Settings', () => {
    const { source } = { source: page({}, {
      business_name: 'Nile Pharmacy', business_address: 'Block 4\nOmdurman', business_phone: '+249 1',
      receipt_header: 'Tax no. <7>', receipt_footer: 'No refunds\nafter 3 days',
    }) };
    expect(source).toContain('<h1>Nile Pharmacy</h1>');
    expect(source.match(/<p class="lines">[^<]*<\/p>/g)).toEqual([
      '<p class="lines">Block 4\nOmdurman</p>', '<p class="lines">+249 1</p>', '<p class="lines">Tax no. &lt;7&gt;</p>', '<p class="lines">No refunds\nafter 3 days</p>',
    ]);
    expect(source).not.toContain('Thank you!');
  });

  it('leaves out what is not', () => {
    const source = page({}, { receipt_header: '  ' });
    expect(source).toContain('<h1>PharmaSys</h1>');
    expect(source.match(/class="lines"/g)).toHaveLength(1);
    expect(source).toContain('Thank you!');
  });

  it('says which sale it is, when it was, what was bought and what it cost', () => {
    expect(read()).toEqual([
      'PharmaSys', 'Receipt 0014', '01/12/2026 14:05', 'A &amp; B', '1 Box × 1,000', '12,000',
      'Subtotal', '12,000', 'Discount', '−500', 'Total', '11,500 SDG', 'Cash', '11,500', 'Thank you!', 'TXN-20261201-0014',
    ]);
  });

  it('leaves out the subtotal where there is no discount', () => {
    expect(read({ subtotal: 11500, discount_amount: 0 })).not.toContain('Subtotal');
  });

  it('shows what the customer gave, and the change', () => {
    expect(read({ cash_received: 20000 }).slice(-6)).toEqual(['Cash', '20,000', 'Change', '8,500', 'Thank you!', 'TXN-20261201-0014']);
    // Sales from before this was saved, and transfers that paid out cash.
    expect(read({ cash_received: null })).toEqual(expect.arrayContaining(['Cash', '11,500']));
    const cash_exchange = { cash_amount: 3000 } as Transaction['cash_exchange'];
    expect(read({ payment_method: 'bank_transfer', bank_name: 'BoK', cash_tendered: 0, cash_received: null, cash_exchange }).slice(-6, -2)).toEqual(['BoK', '14,500', 'Change', '3,000']);
  });

  it('shows both parts of a mixed payment', () => {
    expect(read({ payment_method: 'mixed', bank_name: 'Fawry', cash_tendered: 1500, cash_received: null }).slice(-6, -2)).toEqual(['Cash', '1,500', 'Fawry', '10,000']);
  });

  it('gives the discount of a line, and no price per box for a part of one', () => {
    const items = [
      item({ product_name: 'Whole', quantity_base: 20, discount_percent: 10, line_total: 1800 }),
      item({ product_id: 2, product_name: 'Part', quantity_base: 13, line_total: 1300 }),
      item({ product_id: 3, product_name: 'Strips', unit_type: 'child', unit_price: 100, quantity_base: 13, line_total: 1300 }),
    ];
    expect(read({ items })).toEqual(expect.arrayContaining(['2 Box × 1,000', '−10%', '1,800', '1 Box + 3 Strip', '13 Strip × 100']));
  });

  it('ends with the barcode of the sale, if its number has the usual form', () => {
    expect(page()).toContain(barcodeSvg('202612010014').source);
    const old = page({ transaction_number: 'S-14' });
    expect(old).not.toContain('<svg');
    expect(old).toContain('S-14');
  });

  it('of returned goods is no receipt of a sale, and its barcode finds the sale', () => {
    const over = { transaction_number: 'RTN-20261203-0002', transaction_type: 'return', parent_number: 'TXN-20261201-0014', subtotal: 1000, discount_amount: 0, total_amount: 1000, cash_tendered: 1000, cash_received: 1000, items: [item({ product_name: 'A' })] } as Partial<Transaction>;
    expect(read(over)).toEqual([
      'PharmaSys', 'Goods came back 0002', '01/12/2026 14:05', 'Bought with receipt 0014 of 01/12/2026', 'A', '1 Box × 1,000', '1,000',
      'Given back', '1,000 SDG', 'Cash', '1,000', 'Thank you!', 'RTN-20261203-0002',
    ]);
    expect(page(over)).toContain(barcodeSvg('202612010014').source);
  });

  it('of a cancelled sale says so', () => {
    expect(read()).not.toContain('Cancelled');
    expect(read({ is_voided: 1 })[1]).toBe('Cancelled');
  });

  it('is as wide as the paper, and no line is cut in two', () => {
    expect(page({}, {}, 80)).toContain('width: 80mm');
    expect(page({}, {}, 58)).toContain('width: 58mm');
    expect(page()).toContain('break-inside: avoid');
    expect(page({}, {}, 80, true)).toContain('<html dir="rtl" lang="ar">');
  });
});

it('a test page shows whether the paper is right', () => {
  const { source } = testPageHtml('POS-80', receiptShop({ business_name: 'Nile Pharmacy' }), t, { isRtl: false, paper: 58 });
  expect(source).toContain('width: 58mm');
  expect(source).toContain('<h1>Nile Pharmacy</h1>');
  expect(source).toContain('POS-80');
  expect(source).toContain('Test page');
  expect(source.match(/■/g)).toHaveLength(2);
});
