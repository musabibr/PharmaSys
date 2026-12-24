import * as XLSX from 'xlsx';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { expiryFromCell, numberFromCell, readSheet, rowNumber, saveSheet } from '@/lib/spreadsheet';

const upload = (name: string, content: Buffer) => ({ name, arrayBuffer: async () => content }) as unknown as File;

describe('expiryFromCell', () => {
  it('reads an Excel date as the day it shows', () => {
    // In Sudan's time zone the library reads dates 8 seconds early, so the
    // first of a month came out as the last day of the month before.
    const days = ['2027-06-01', '2027-12-31', '2028-02-29', '2030-01-01'];
    const ws: XLSX.WorkSheet = { '!ref': `A1:A${days.length + 1}`, A1: { t: 's', v: 'expiry' } };
    days.forEach((day, i) => {
      ws[`A${i + 2}`] = { t: 'n', v: Date.parse(`${day}T00:00:00Z`) / 86_400_000 + 25_569, z: 'yyyy-mm-dd' };
    });
    const file = XLSX.write({ SheetNames: ['S'], Sheets: { S: ws } }, { type: 'buffer', bookType: 'xlsx' });
    const read = XLSX.read(file, { type: 'buffer', cellDates: true });
    const cells = XLSX.utils.sheet_to_json<{ expiry: unknown }>(read.Sheets.S).map((r) => expiryFromCell(r.expiry));
    expect(cells).toEqual(['2027-06-30', '2027-12-31', '2028-02-29', '2030-01-31']);
  });

  it('is not thrown off by a date that is a few seconds early', () => {
    expect(expiryFromCell(new Date(2027, 4, 31, 23, 59, 52))).toBe('2027-06-30');
  });

  it('reads serial numbers and text', () => {
    expect(expiryFromCell(46539)).toBe('2027-06-30');
    expect(expiryFromCell('46539')).toBe('2027-06-30');
    expect(expiryFromCell('06/27')).toBe('2027-06-30');
    expect(expiryFromCell('15/06/2027')).toBe('2027-06-30');
  });

  it('keeps text it cannot read, so the row is flagged', () => {
    expect(expiryFromCell('13/27')).toBe('13/27');
    expect(expiryFromCell('  ')).toBe('');
    expect(expiryFromCell(null)).toBe('');
  });
});

it('reads back what it wrote', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sheet-'));
  const file = path.join(dir, 'products.xlsx');
  try {
    await saveSheet({
      file, sheet: 'Products', headings: ['Name', 'Barcode', 'Price', 'Notes'],
      rows: [['باراسيتامول 500', '0012345', 1500, null], ['Vitamin C', '', 700.5, '"new"']],
    });
    expect(await readSheet(upload('products.xlsx', fs.readFileSync(file)))).toEqual([
      { Name: 'باراسيتامول 500', Barcode: '0012345', Price: 1500, Notes: '' },
      { Name: 'Vitamin C', Barcode: '', Price: 700.5, Notes: '"new"' },
    ]);
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
});

describe('a CSV file', () => {
  const text = 'Name,Barcode,Price,Expiry\nبنادول,0622001,"1,500",06/27\n';
  const row = { Name: 'بنادول', Barcode: '0622001', Price: '1,500', Expiry: '06/27' };
  // What Excel writes for "CSV" on Arabic Windows: one byte per letter.
  const arabicWindows = Buffer.concat([Buffer.from('Name,Barcode,Price,Expiry\n'), Buffer.from([0xc8, 0xe4, 0xc7, 0xcf, 0xe6, 0xe1]), Buffer.from(',0622001,"1,500",06/27\n')]);

  it.each([
    ['UTF-8', Buffer.from(text)],
    ['UTF-8 with the mark Excel puts first', Buffer.from(`\ufeff${text}`)],
    ['UTF-16', Buffer.from(`\ufeff${text}`, 'utf16le')],
    ['the Arabic encoding of Windows', arabicWindows],
    ['UTF-8 with semicolons', Buffer.from(text.replace('"1,500"', '1500').replace(/,/g, ';'))],
  ])('keeps Arabic names and the zeros of barcodes (%s)', async (name, content) => {
    expect(await readSheet(upload('products.CSV', content))).toEqual([name.includes('semicolons') ? { ...row, Price: '1500' } : row]);
  });
});

it('knows the row numbers Excel shows, whatever is blank', async () => {
  const sheet = XLSX.utils.aoa_to_sheet([['Name'], ['A'], [], [], ['B']]);
  const file = XLSX.write({ SheetNames: ['S'], Sheets: { S: sheet } }, { type: 'buffer', bookType: 'xlsx' });
  const rows = (await readSheet(upload('x.xlsx', file)))!;
  expect(rows.map((row, i) => [row.Name, rowNumber(row, i)])).toEqual([['A', 2], ['B', 5]]);
});

it.each([
  [12, 12], ['12', 12], [' 1,500 ', 1500], ['1,234,567.5', 1234567.5], ['1 500', 1500], ['١٬٥٠٠٫٥', 1500.5], ['٣', 3], ['-4', -4],
  ['', null], ['  ', null], [null, null], [undefined, null],
  ['ten', NaN], ['12 pcs', NaN], ['1,50', NaN], ['1.500.000', NaN], ['12/2027', NaN],
])('reads the number in %p as %p', (cell, number) => {
  expect(numberFromCell(cell)).toBe(number);
});
