import i18n from '@/i18n';
import { inPractice, practiceName } from '@/lib/practice';
import { toAsciiDigits } from '../../core/common/dates';
import { endOfMonthISO, normalizeExpiry } from '../../core/common/expiry';

/** The Excel library: a third of the app's code, so it is loaded when someone imports or exports. */
const loadXLSX = () => import('xlsx');

/** Save rows of cells below their headings as an Excel file. `above` goes on top of the headings. */
export async function saveSheet({ file, sheet, headings, rows, above = [] }: {
  file: string; sheet: string; headings: string[]; rows: unknown[][]; above?: unknown[][];
}): Promise<void> {
  const XLSX = await loadXLSX();
  const cells = XLSX.utils.aoa_to_sheet([...(inPractice() ? [[i18n.t('PRACTICE. Nothing here is real.')]] : []), ...above, headings, ...rows]);
  cells['!cols'] = headings.map((heading) => ({ wch: Math.max(heading.length + 2, 14) }));
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, cells, sheet);
  XLSX.writeFile(book, practiceName(file));
}

/** A text file as text: Unicode, or the encoding Excel saves CSV files in on Arabic Windows. */
function decodeText(buffer: ArrayBuffer): string {
  const [first, second] = new Uint8Array(buffer);
  if (first === 0xff && second === 0xfe) return new TextDecoder('utf-16le').decode(buffer);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    return new TextDecoder('windows-1256').decode(buffer);
  }
}

/** The rows of a file's first sheet, by heading; null if it has no sheet. Blank cells are ''. */
export async function readSheet(file: File): Promise<Array<Record<string, unknown>> | null> {
  const [XLSX, buffer] = await Promise.all([loadXLSX(), file.arrayBuffer()]);
  // The cells of a CSV file stay text (raw): as numbers, barcodes would lose their leading zeros.
  const book = /\.csv$/i.test(file.name)
    ? XLSX.read(decodeText(buffer), { type: 'string', raw: true })
    : XLSX.read(buffer, { type: 'array', cellDates: true });
  const cells = book.Sheets[book.SheetNames[0]];
  return cells ? XLSX.utils.sheet_to_json<Record<string, unknown>>(cells, { defval: '' }) : null;
}

/** The number Excel shows beside a row of readSheet, which leaves out blank rows. */
export function rowNumber(row: Record<string, unknown>, index: number): number {
  return ((row as { __rowNum__?: number }).__rowNum__ ?? index + 1) + 1;
}

/** The number in a cell, also when it was typed as "1,500" or "١٬٥٠٠٫٥". null when blank, NaN when it is no number. */
export function numberFromCell(value: unknown): number | null {
  if (typeof value === 'number') return value;
  const text = toAsciiDigits(String(value ?? '')).trim();
  if (!text) return null;
  if (!/^[+-]?(\d+|\d{1,3}([,٬\s]\d{3})+)([.٫]\d+)?$/.test(text)) return NaN;
  return Number(text.replace(/[,٬\s]/g, '').replace('٫', '.'));
}

/**
 * An expiry cell as it is stored (last day of the month), '' when blank, or the
 * text itself when it can't be read, so the row gets flagged.
 */
export function expiryFromCell(value: unknown): string {
  if (value instanceof Date) {
    // xlsx reads dates a few seconds early in time zones whose offset had
    // seconds in it in 1900 (Khartoum: 8 s), which turned 1 June into 31 May.
    return normalizeExpiry(new Date(Math.round(value.getTime() / 60_000) * 60_000));
  }
  const text = String(value ?? '').trim();
  if (/^\d{5}$/.test(text)) {
    const day = new Date((Number(text) - 25_569) * 86_400_000); // Excel's day number
    return endOfMonthISO(day.getUTCFullYear(), day.getUTCMonth() + 1);
  }
  return normalizeExpiry(text) || text;
}
