import type { BaseRepository } from './base.repository';

const COLUMNS = { transactions: 'transaction_number', purchases: 'purchase_number', purchase_orders: 'po_number' };

/** The number after the last one given that day: nextNumber(base, 'purchases', 'PUR-20261224', 3) → PUR-20261224-007. */
export async function nextNumber(base: BaseRepository, table: keyof typeof COLUMNS, day: string, digits: number): Promise<string> {
  const column = COLUMNS[table];
  // The highest number that starts like this day's: "." comes right after "-",
  // and 10000 after 9999. LIKE would read every number ever given.
  const last = await base.getOne<{ number: string }>(
    `SELECT ${column} AS number FROM ${table}
     WHERE ${column} > ? AND ${column} < ?
     ORDER BY LENGTH(${column}) DESC, ${column} DESC LIMIT 1`,
    [`${day}-`, `${day}.`]
  );
  const next = last ? (parseInt(last.number.slice(day.length + 1), 10) || 0) + 1 : 1;
  return `${day}-${String(next).padStart(digits, '0')}`;
}
