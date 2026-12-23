import * as XLSX from 'xlsx';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { expiryFromCell, readSheet, saveSheet } from '@/lib/spreadsheet';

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
    const uploaded = { arrayBuffer: async () => fs.readFileSync(file) } as unknown as File;
    expect(await readSheet(uploaded)).toEqual([
      { Name: 'باراسيتامول 500', Barcode: '0012345', Price: 1500, Notes: '' },
      { Name: 'Vitamin C', Barcode: '', Price: 700.5, Notes: '"new"' },
    ]);
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
});
