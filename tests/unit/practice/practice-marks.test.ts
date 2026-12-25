/** Whatever leaves practice mode says so: on paper, in a file, in a message. */
import * as fs from 'fs';
import * as path from 'path';
import { html, paperPage } from '@/lib/print';
import { practiceName, practiceText } from '@/lib/practice';
import { receiptHtml, receiptShop, testPageHtml } from '@/lib/receipt';
import { saveSheet } from '@/lib/spreadsheet';
import type { Transaction } from '@/api/types';

const written: Array<{ file: string; rows: unknown[][] }> = [];
jest.mock('xlsx', () => ({
  utils: { aoa_to_sheet: (rows: unknown[][]) => ({ rows }), book_new: () => ({}), book_append_sheet: (book: Record<string, unknown>, sheet: unknown) => { book.sheet = sheet; } },
  writeFile: (book: { sheet: { rows: unknown[][] } }, file: string) => { written.push({ file, rows: book.sheet.rows }); },
}));

const t = (text: string) => text;
const MARK = 'PRACTICE';
const sale = { transaction_number: 'TXN-20261224-0001', transaction_type: 'sale', created_at: '2026-12-24 10:00:00', subtotal: 10, discount_amount: 0, total_amount: 10, payment_method: 'cash', cash_tendered: 10, items: [] } as unknown as Transaction;
const paper = { isRtl: false, paper: 80 as const };
const everything = async () => {
  await saveSheet({ file: 'list.xlsx', sheet: 'Products', headings: ['Name'], rows: [['Panadol']] });
  const { file, rows } = written.pop()!;
  return {
    page: paperPage(html`<p>x</p>`), receipt: receiptHtml(sale, receiptShop({}), t, paper).source, test: testPageHtml('Epson', receiptShop({}), t, paper).source,
    message: practiceText('Hello', t), name: practiceName('list.json'), file, first: String(rows[0][0]),
  };
};

const globals = globalThis as unknown as { window?: unknown; document?: unknown };
const { window: before, document: page } = globals;
beforeEach(() => { globals.document = { documentElement: { dir: 'ltr', dataset: {} } }; });
afterEach(() => { globals.window = before; globals.document = page; });

it('in practice', async () => {
  globals.window = { api: { practice: { isOn: () => true } } };
  const things = await everything();
  for (const [name, text] of Object.entries(things)) expect([name, text.includes(MARK)]).toEqual([name, true]);
  expect(things.receipt.match(/Not a receipt/g)).toHaveLength(2); // above and below
  expect(things.receipt).not.toContain('<svg'); // no till can scan it
});

it('and never in the shop', async () => {
  globals.window = { api: { practice: { isOn: () => false } } };
  const things = await everything();
  for (const [name, text] of Object.entries(things)) expect([name, text.includes(MARK)]).toEqual([name, false]);
  expect(things.receipt).toContain('<svg');
});

it('nothing is printed, saved or copied in another way', () => {
  const root = path.resolve(__dirname, '../../../src/renderer-react');
  const files = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(dir, e.name)] : []));
  for (const file of files(root)) {
    const code = fs.readFileSync(file, 'utf8'), name = path.relative(root, file).replace(/\\/g, '/');
    if (/\.print\(\)/.test(code)) expect(name).toBe('lib/print.ts');
    if (/XLSX\.writeFile/.test(code)) expect(name).toBe('lib/spreadsheet.ts');
    if (/clipboard\.writeText|\.pdf\.save\(|\.download = /.test(code)) expect([name, /practiceText\(|practiceName\(/.test(code)]).toEqual([name, true]);
  }
});
