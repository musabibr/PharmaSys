import { endOfMonthISO, normalizeExpiry } from '../../core/common/expiry';

/** The Excel library: a third of the app's code, so it is loaded when someone imports or exports. */
const loadXLSX = () => import('xlsx');

/** Save rows of cells below their headings as an Excel file. `above` goes on top of the headings. */
export async function saveSheet({ file, sheet, headings, rows, above = [] }: {
  file: string; sheet: string; headings: string[]; rows: unknown[][]; above?: unknown[][];
}): Promise<void> {
  const XLSX = await loadXLSX();
  const cells = XLSX.utils.aoa_to_sheet([...above, headings, ...rows]);
  cells['!cols'] = headings.map((heading) => ({ wch: Math.max(heading.length + 2, 14) }));
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, cells, sheet);
  XLSX.writeFile(book, file);
}

/** The rows of a file's first sheet, by heading; null if it has no sheet. Blank cells are ''. */
export async function readSheet(file: File): Promise<Array<Record<string, unknown>> | null> {
  const [XLSX, buffer] = await Promise.all([loadXLSX(), file.arrayBuffer()]);
  const book = XLSX.read(buffer, { type: 'array', cellDates: true });
  const cells = book.Sheets[book.SheetNames[0]];
  return cells ? XLSX.utils.sheet_to_json<Record<string, unknown>>(cells, { defval: '' }) : null;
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
