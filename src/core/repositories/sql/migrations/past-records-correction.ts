/**
 * One-time correction of records that earlier versions saved wrongly:
 *
 *  - Sales with a line discount were recorded too low. The till sent the line
 *    discounts again as a discount on the whole sale, so a customer who paid
 *    90,000 was saved as 80,000.
 *  - Recurring expenses were booked a day early (local midnight written as a
 *    UTC date), so rent for 1 January landed in December.
 *  - Changing a pack size stored small-unit prices with decimals.
 *
 * It runs once per database, before anything else is written to it. A record is
 * changed only when it shows the mistake itself; whatever doesn't fit is left
 * alone and listed. There is a backup first, everything happens in one
 * transaction, and every change is in the audit log with its old and new values.
 * Closed shifts keep the variance they were closed with.
 *
 * `planCorrections` only reads. `npm run preview:corrections` uses it to show
 * what would change in a copy of a database.
 */

import * as fs from 'fs';
import * as path from 'path';
import type { BaseRepository } from '../base.repository';
import { AuditRepository } from '../audit.repository';
import { BackupRepository } from '../backup.repository';
import { allocateRefund, cashPartOfRefund, lineAmounts, splitAmount } from '../../../common/sale-math';
import { addDaysISO, daysBetweenISO, daysInMonth, todayLocalISO } from '../../../common/dates';
import { CORRECTION_FLAG } from '../../../common/constants';

type Values = Record<string, unknown>;
type Table = 'transactions' | 'expenses' | 'batches';

export interface RecordChange {
  kind: 'sale' | 'return' | 'expense' | 'price';
  table: Table;
  id: number;
  /** What a person knows the record by: receipt number, name of the expense, product. */
  label: string;
  date: string;
  before: Values;
  after: Values;
  /** Lines of a sale or return that change with it. */
  items?: Array<{ id: number; before: Values; after: Values }>;
}

/** Something that may be wrong but can't be told from the record. Nothing is changed. */
export interface OpenQuestion {
  kind: RecordChange['kind'];
  label: string;
  date: string;
  note: string;
}

export interface CorrectionPlan {
  changes: RecordChange[];
  toCheck: OpenQuestion[];
}

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

// ─── Sales ───────────────────────────────────────────────────────────────────

interface TransactionRow {
  id: number;
  transaction_number: string;
  created_at: string;
  subtotal: number;
  discount_amount: number;
  tax_amount: number | null;
  total_amount: number;
  payment_method: string | null;
  cash_tendered: number;
  cash_received: number | null;
  payment: string | null;
}

interface ItemRow {
  id: number;
  transaction_id: number;
  product_id: number;
  /** The batch the units were sold from. A return of a deleted batch is stored on its replacement. */
  batch_id: number;
  quantity_base: number;
  unit_type: 'parent' | 'child';
  unit_price: number;
  cost_price: number;
  discount_percent: number;
  line_total: number;
  gross_profit: number;
  checkout_discount_allocation: number;
  conversion_factor_snapshot: number;
}

const TRANSACTION_COLUMNS = `t.id, t.transaction_number, t.created_at, t.subtotal, t.discount_amount, t.tax_amount,
  t.total_amount, t.payment_method, t.cash_tendered, t.cash_received, t.payment`;
const ITEM_COLUMNS = `ti.id, ti.transaction_id, ti.product_id,
  CASE WHEN b.batch_number LIKE 'RESTORED-%-REVIEW'
       THEN CAST(REPLACE(REPLACE(b.batch_number, 'RESTORED-', ''), '-REVIEW', '') AS INTEGER)
       ELSE ti.batch_id END AS batch_id,
  ti.quantity_base, ti.unit_type, ti.unit_price, ti.cost_price, COALESCE(ti.discount_percent, 0) AS discount_percent,
  ti.line_total, ti.gross_profit, ti.checkout_discount_allocation, ti.conversion_factor_snapshot`;

/** A line as it was rung up. Filled from several batches, it has a row for each. */
interface TillLine {
  rows: ItemRow[];
  gross: number;
  discount: number;
}

/** The lines behind a sale's rows, or null if the rows aren't what the old version stored. */
function tillLines(rows: ItemRow[]): TillLine[] | null {
  const groups = new Map<string, ItemRow[]>();
  for (const row of rows) {
    const key = [row.product_id, row.unit_type, row.unit_price, row.discount_percent, row.conversion_factor_snapshot].join('|');
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  const lines: TillLine[] = [];
  for (const group of groups.values()) {
    const { unit_type, unit_price, discount_percent, conversion_factor_snapshot } = group[0];
    const units = sum(group.map((r) => r.quantity_base));
    const quantity = unit_type === 'parent' ? units / conversion_factor_snapshot : units;
    if (!Number.isInteger(quantity) || !Number.isInteger(unit_price)) return null;
    // It rounded the discounted unit price down and multiplied.
    const stored = Math.floor((unit_price * (100 - discount_percent)) / 100) * quantity;
    if (Math.abs(sum(group.map((r) => r.line_total)) - stored) > group.length) return null;
    const { gross, discount } = lineAmounts(unit_price, quantity, discount_percent);
    lines.push({ rows: group, gross, discount });
  }
  return lines;
}

type Verdict =
  /** The money received shows that the customer paid more than was recorded. */
  | 'proven'
  /** The discount on the sale is exactly its line discounts, once more. */
  | 'evident'
  /** The discount on the sale is larger than its line discounts: they may be part of it. */
  | 'possible'
  | 'correct'
  /** Too small a discount to tell, and to matter. */
  | 'neutral'
  | 'unknown';

interface JudgedSale {
  sale: TransactionRow;
  lines: TillLine[];
  verdict: Verdict;
}

function judge(sale: TransactionRow, rows: ItemRow[]): JudgedSale {
  const lines = tillLines(rows);
  const verdict = ((): Verdict => {
    if (!lines && sale.discount_amount === 0) return 'neutral';
    if (!lines || sale.tax_amount || sum(rows.map((r) => r.line_total)) !== sale.subtotal
        || sale.subtotal - sale.discount_amount !== sale.total_amount) return 'unknown';
    const lineDiscounts = sum(lines.map((l) => l.discount));
    // Two cart lines of one product look like one here, but were rounded one by one.
    if (sale.discount_amount < lineDiscounts - (rows.length - lines.length)) return 'correct';
    // Line discounts that round to nothing leave no trace in the discount.
    const traceless = sale.discount_amount === 0;

    // What the till's screen showed, if it sent the line discounts along.
    const shown = sum(lines.map((l) => l.gross)) - sale.discount_amount;
    if (sale.payment_method === 'cash') {
      // The till doesn't accept less than the total it shows.
      const received = sale.cash_received ?? sale.cash_tendered;
      if (received === shown) return 'proven';
      if (received < shown && !traceless) return sale.cash_received == null ? 'unknown' : 'correct';
    } else if (sale.payment_method === 'mixed') {
      const paid = mixedTotal(sale.payment);
      return paid === shown ? 'proven' : paid === sale.total_amount ? 'correct' : 'unknown';
    }
    if (traceless) return 'neutral';
    return sale.discount_amount <= lineDiscounts ? 'evident' : 'possible';
  })();
  return { sale, lines: lines ?? [], verdict };
}

function mixedTotal(payment: string | null): number | null {
  try {
    const parts = JSON.parse(payment ?? '');
    return Number(parts.cash) + Number(parts.bank);
  } catch {
    return null;
  }
}

/** For each sale, the nearest earlier and later one that settles the question, by `verdicts`. */
function neighbours(sales: JudgedSale[], verdicts: Verdict[]): Verdict[][] {
  const found: Verdict[][] = sales.map(() => []);
  for (const order of [sales.map((_, i) => i), sales.map((_, i) => sales.length - 1 - i)]) {
    let last: Verdict | null = null;
    for (const i of order) {
      if (last) found[i].push(last);
      if (verdicts.includes(sales[i].verdict)) last = sales[i].verdict;
    }
  }
  return found;
}

const costOf = (row: ItemRow) =>
  Math.round((row.cost_price * row.quantity_base) / (row.unit_type === 'parent' ? row.conversion_factor_snapshot : 1));

type Amounts = Pick<ItemRow, 'line_total' | 'gross_profit' | 'checkout_discount_allocation'>;
const amountsOf = ({ line_total, gross_profit, checkout_discount_allocation }: Amounts): Amounts =>
  ({ line_total, gross_profit, checkout_discount_allocation });

/** The sale as it is saved today: each line discount taken off once. Returns its rows with the new amounts. */
function correctSale({ sale, lines }: JudgedSale): { change: RecordChange; rows: ItemRow[] } {
  // Where separate lines look like one, less may have been taken off than calculated.
  let less = Math.max(0, sum(lines.map((l) => l.discount)) - sale.discount_amount);
  const lineTotal = new Map<number, number>();
  let extra = sale.discount_amount;
  for (const line of lines) {
    const kept = Math.min(less, line.rows.length - 1);
    less -= kept;
    extra -= line.discount - kept;
    const parts = splitAmount(line.gross - (line.discount - kept), line.rows.map((r) => r.quantity_base));
    line.rows.forEach((row, i) => lineTotal.set(row.id, parts[i]));
  }

  const old = lines.flatMap((l) => l.rows).sort((a, b) => a.id - b.id);
  const shares = splitAmount(extra, old.map((r) => lineTotal.get(r.id)!));
  const rows = old.map((row, i): ItemRow => {
    const line_total = lineTotal.get(row.id)!;
    return { ...row, line_total, gross_profit: line_total - costOf(row), checkout_discount_allocation: shares[i] };
  });
  const subtotal = sum(rows.map((r) => r.line_total));
  const total_amount = subtotal - extra;
  return {
    rows,
    change: transactionChange('sale', sale, old, rows, {
      subtotal, discount_amount: extra, total_amount,
      cash_tendered: sale.payment_method === 'cash' ? total_amount : sale.cash_tendered,
    }),
  };
}

function transactionChange(
  kind: 'sale' | 'return', txn: TransactionRow, old: ItemRow[], rows: ItemRow[],
  after: { subtotal: number; discount_amount: number; total_amount: number; cash_tendered: number; payment?: string },
): RecordChange {
  const { subtotal, discount_amount, total_amount, cash_tendered, payment } = txn;
  return {
    kind, table: 'transactions', id: txn.id, label: txn.transaction_number, date: txn.created_at.slice(0, 10),
    before: { subtotal, discount_amount, total_amount, cash_tendered, ...(after.payment === undefined ? {} : { payment }) },
    after,
    items: old.map((row, i) => ({ id: row.id, before: amountsOf(row), after: amountsOf(rows[i]) })),
  };
}

/** The returns of a corrected sale, refunded at their share of what was really paid; null if they don't add up. */
async function correctReturns(base: BaseRepository, sale: TransactionRow, saleChange: RecordChange, sold: ItemRow[]): Promise<RecordChange[] | null> {
  const returns = await base.getAll<TransactionRow>(
    `SELECT ${TRANSACTION_COLUMNS} FROM transactions t
     WHERE t.parent_transaction_id = ? AND t.transaction_type = 'return' AND t.is_voided = 0 ORDER BY t.id`,
    [sale.id]
  );
  const changes: RecordChange[] = [];
  const returned = new Map<number, number>();
  const refunded = { total: 0, cash: 0 };
  for (const txn of returns) {
    const old = await base.getAll<ItemRow>(
      `SELECT ${ITEM_COLUMNS} FROM transaction_items ti LEFT JOIN batches b ON b.id = ti.batch_id
       WHERE ti.transaction_id = ? ORDER BY ti.id`,
      [txn.id]
    );
    const rows: ItemRow[] = [];
    for (const row of old) {
      const already = returned.get(row.batch_id) ?? 0;
      const slices = allocateRefund(sold.filter((s) => s.batch_id === row.batch_id), already, row.quantity_base);
      if (sum(slices.map((s) => s.quantityBase)) !== row.quantity_base) return null;
      returned.set(row.batch_id, already + row.quantity_base);
      const line_total = sum(slices.map((s) => s.lineTotal));
      rows.push({
        ...row, line_total,
        gross_profit: sum(slices.map((s) => s.cost)) - line_total,
        checkout_discount_allocation: sum(slices.map((s) => s.discount)),
      });
    }
    const subtotal = sum(rows.map((r) => r.line_total));
    const discount_amount = sum(rows.map((r) => r.checkout_discount_allocation));
    const total_amount = subtotal - discount_amount;
    const cash = txn.payment_method === 'bank_transfer' ? 0
      : txn.payment_method !== 'mixed' ? total_amount
      : cashPartOfRefund(
          { total: Number(saleChange.after.total_amount), cash: Number(saleChange.after.cash_tendered) }, refunded, total_amount);
    refunded.total += total_amount;
    refunded.cash += cash;
    changes.push(transactionChange('return', txn, old, rows, {
      subtotal, discount_amount, total_amount, cash_tendered: cash,
      ...(txn.payment_method === 'mixed' ? { payment: JSON.stringify({ cash, bank: total_amount - cash }) } : {}),
    }));
  }
  return changes;
}

async function planSales(base: BaseRepository, plan: CorrectionPlan): Promise<void> {
  const discounted = `t.transaction_type = 'sale' AND t.is_voided = 0
    AND t.id IN (SELECT transaction_id FROM transaction_items WHERE discount_percent > 0)`;
  const items = new Map<number, ItemRow[]>();
  for (const row of await base.getAll<ItemRow>(
    `SELECT ${ITEM_COLUMNS} FROM transaction_items ti
     JOIN transactions t ON t.id = ti.transaction_id LEFT JOIN batches b ON b.id = ti.batch_id
     WHERE ${discounted} ORDER BY ti.id`
  )) items.set(row.transaction_id, [...(items.get(row.transaction_id) ?? []), row]);

  const sales = (await base.getAll<TransactionRow>(
    `SELECT ${TRANSACTION_COLUMNS} FROM transactions t WHERE ${discounted} ORDER BY t.id`
  )).map((sale) => judge(sale, items.get(sale.id) ?? []));

  // Which version of the app was in use shows from the sales around: a sale that
  // is right for certain speaks against correcting its neighbours on less than proof.
  const nearProof = neighbours(sales, ['proven', 'correct']);
  const nearEvidence = neighbours(sales, ['proven', 'evident', 'correct']);

  for (const [i, judged] of sales.entries()) {
    const { sale, verdict } = judged;
    if (verdict === 'correct' || verdict === 'neutral') continue;
    const ask = (note: string) =>
      plan.toCheck.push({ kind: 'sale', label: sale.transaction_number, date: sale.created_at.slice(0, 10), note });

    const wrong = verdict === 'proven'
      || (verdict === 'evident' && !nearProof[i].includes('correct'))
      || (verdict === 'possible' && nearEvidence[i].length > 0 && !nearEvidence[i].includes('correct'));
    if (!wrong) {
      ask(`Recorded as ${sale.total_amount}. It has line discounts, but it is not certain that they were taken off twice.`);
      continue;
    }

    const { change, rows } = correctSale(judged);
    const returns = await correctReturns(base, sale, change, rows);
    if (!returns) {
      ask(`Recorded as ${sale.total_amount}, should be ${change.after.total_amount}, but its returns do not match what was sold.`);
      continue;
    }
    for (const c of [change, ...returns]) if (isChange(c)) plan.changes.push(c);
  }
}

const isChange = (change: RecordChange) =>
  JSON.stringify([change.before, change.items?.map((i) => i.before)]) !== JSON.stringify([change.after, change.items?.map((i) => i.after)]);

// ─── Recurring expenses ──────────────────────────────────────────────────────

interface EntryRow {
  id: number;
  rule_id: number;
  name: string;
  amount: number;
  amount_type: 'monthly' | 'daily';
  day_of_month: number;
  expense_date: string;
  created_at: string;
}

/** The day it was in UTC when an entry was booked: what the old version took for today. */
function utcDay(localTime: string): string {
  const at = new Date(localTime.replace(' ', 'T'));
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${at.getUTCFullYear()}-${pad(at.getUTCMonth() + 1)}-${pad(at.getUTCDate())}`;
}

const dayOf = (iso: string) => Number(iso.slice(8, 10));

/** The day a monthly rule is due in the month of `iso`. */
function dueDay(rule: EntryRow, iso: string): number {
  return Math.min(rule.day_of_month || 1, daysInMonth(Number(iso.slice(0, 4)), Number(iso.slice(5, 7))));
}

/** Entries of one rule that were booked a day early. */
function bookedEarly(entries: EntryRow[]): EntryRow[] {
  if (entries[0].amount_type === 'monthly') {
    return entries.filter((e) => {
      const next = addDaysISO(e.expense_date, 1);
      return dayOf(e.expense_date) !== dueDay(e, e.expense_date) && dayOf(next) === dueDay(e, next)
        // An entry is never booked before it is due.
        && utcDay(e.created_at) >= next;
    });
  }
  // Each time, a daily rule was booked up to and including the current day. The
  // old version got no further than the day before.
  const newest = new Map<string, string>();
  for (const e of entries) {
    if (e.expense_date > (newest.get(e.created_at) ?? '')) newest.set(e.created_at, e.expense_date);
  }
  const lags = [...newest].map(([createdAt, date]) => daysBetweenISO(date, utcDay(createdAt)));
  return lags.includes(1) && !lags.includes(0) ? entries : [];
}

async function planExpenses(base: BaseRepository, plan: CorrectionPlan): Promise<void> {
  const entries = await base.getAll<EntryRow>(
    `SELECT e.id, re.id AS rule_id, re.name, e.amount, re.amount_type, re.day_of_month, e.expense_date, e.created_at
     FROM expenses e JOIN recurring_expenses re ON re.id = e.recurring_expense_id
     WHERE e.is_recurring = 1 ORDER BY re.id, e.expense_date, e.id`
  );
  const editedByHand = new Set((await base.getAll<{ record_id: number }>(
    `SELECT DISTINCT record_id FROM audit_logs
     WHERE table_name = 'expenses' AND action = 'UPDATE_EXPENSE' AND new_values LIKE '%"expense_date"%'`
  )).map((r) => r.record_id));

  const rules = new Map<number, EntryRow[]>();
  for (const entry of entries) rules.set(entry.rule_id, [...(rules.get(entry.rule_id) ?? []), entry]);

  for (const all of rules.values()) {
    const early = new Set(bookedEarly(all).filter((e) => !editedByHand.has(e.id)));
    const staying = new Set(all.filter((e) => !early.has(e)).map((e) => e.expense_date));
    for (const entry of all) {
      const moved = addDaysISO(entry.expense_date, 1);
      const ask = (note: string) => plan.toCheck.push({ kind: 'expense', label: entry.name, date: entry.expense_date, note });
      if (early.has(entry)) {
        if (staying.has(moved)) {
          ask(`Looks a day early, but there is already an entry for ${moved}.`);
          continue;
        }
        plan.changes.push({
          kind: 'expense', table: 'expenses', id: entry.id, label: `${entry.name} (${entry.amount})`, date: entry.expense_date,
          before: { expense_date: entry.expense_date }, after: { expense_date: moved },
        });
      } else if (entry.amount_type === 'monthly' && !editedByHand.has(entry.id)
          && dayOf(entry.expense_date) !== dueDay(entry, entry.expense_date) && dayOf(moved) === 1) {
        // Only where a day decides which month pays.
        ask(`On the last day of a month, but the rule is due on day ${entry.day_of_month}. It may belong to the next month.`);
      }
    }
  }
}

// ─── Prices ──────────────────────────────────────────────────────────────────

interface PriceRow {
  id: number;
  name: string;
  batch_number: string | null;
  created_at: string;
  selling_price_parent: number | null;
  selling_price_parent_override: number | null;
  selling_price_child: number | null;
  selling_price_child_override: number | null;
}

const PRICES = ['selling_price_parent', 'selling_price_parent_override', 'selling_price_child', 'selling_price_child_override'] as const;

async function planPrices(base: BaseRepository, plan: CorrectionPlan): Promise<void> {
  const select = `SELECT b.id, p.name, b.batch_number, b.created_at, ${PRICES.map((c) => `b.${c}`).join(', ')}
    FROM batches b JOIN products p ON p.id = b.product_id`;
  const describe = (b: PriceRow) => ({
    label: b.batch_number ? `${b.name} (${b.batch_number})` : b.name, date: (b.created_at ?? '').slice(0, 10),
  });

  for (const batch of await base.getAll<PriceRow>(
    `${select} WHERE ${PRICES.map((c) => `b.${c} <> CAST(b.${c} AS INTEGER)`).join(' OR ')} ORDER BY b.id`
  )) {
    const broken = PRICES.filter((c) => batch[c] != null && !Number.isInteger(batch[c]));
    plan.changes.push({
      kind: 'price', table: 'batches', id: batch.id, ...describe(batch),
      before: Object.fromEntries(broken.map((c) => [c, batch[c]])),
      after: Object.fromEntries(broken.map((c) => [c, Math.floor(batch[c]!)])),
    });
  }

  // After a pack-size change the till kept the old box price. A deliberate
  // price looks the same, so these are only listed.
  for (const batch of await base.getAll<PriceRow>(
    `${select} WHERE b.quantity_base > 0 AND b.status IN ('active', 'quarantine')
       AND b.selling_price_parent_override > 0 AND b.selling_price_parent > 0
       AND b.selling_price_parent_override <> b.selling_price_parent ORDER BY p.name, b.id`
  )) {
    plan.toCheck.push({
      kind: 'price', ...describe(batch),
      note: `The till charges ${batch.selling_price_parent_override}, but the batch's own price is ${batch.selling_price_parent}. ` +
        'If its pack size was changed, the till may still have the old price.',
    });
  }
}

// ─── Running it ──────────────────────────────────────────────────────────────

/** What would be corrected in this database. Only reads. */
export async function planCorrections(base: BaseRepository): Promise<CorrectionPlan> {
  const plan: CorrectionPlan = { changes: [], toCheck: [] };
  await planSales(base, plan);
  await planExpenses(base, plan);
  await planPrices(base, plan);
  return plan;
}

const set = (values: Values) => Object.keys(values).map((column) => `${column} = ?`).join(', ');

async function apply(base: BaseRepository, change: RecordChange): Promise<void> {
  const { table, id, before, after, items } = change;
  await base.run(`UPDATE ${table} SET ${set(after)} WHERE id = ?`, [...Object.values(after), id]);
  for (const item of items ?? []) {
    await base.run(`UPDATE transaction_items SET ${set(item.after)} WHERE id = ?`, [...Object.values(item.after), item.id]);
  }
  await new AuditRepository(base).log(null, 'CORRECT_PAST_RECORD', table, id,
    { ...before, ...(items ? { items: items.map((i) => ({ id: i.id, ...i.before })) } : {}) },
    { label: change.label, ...after, ...(items ? { items: items.map((i) => ({ id: i.id, ...i.after })) } : {}) });
}

/**
 * What the correction did, kept in the settings under CORRECTION_FLAG. `seen`
 * is set once the shop has been told.
 */
export interface CorrectionRecord extends ReturnType<typeof summarize> {
  date: string;
  backup: string | null;
  report: string | null;
  seen?: boolean;
}

/** Correct past records if this database hasn't been through it. Returns whether it ran now. */
export async function correctPastRecords(base: BaseRepository, dataPath: string): Promise<CorrectionRecord | null> {
  const done = await base.getOne('SELECT 1 FROM settings WHERE key = ?', [CORRECTION_FLAG]);
  if (done) return null;

  const plan = await planCorrections(base);
  const record: CorrectionRecord = {
    date: todayLocalISO(), ...summarize(plan),
    backup: plan.changes.length > 0 ? (await new BackupRepository(base, dataPath).create('before_correction')).path : null,
    report: null,
  };
  await base.inTransaction(async () => {
    for (const change of plan.changes) await apply(base, change);
    if (plan.changes.length + plan.toCheck.length > 0) record.report = writeReport(plan, dataPath);
    await base.run('INSERT INTO settings (key, value) VALUES (?, ?)', [CORRECTION_FLAG, JSON.stringify(record)]);
  });
  return record;
}

/** The record of the correction, until the shop has been told about it. */
export async function unseenCorrection(base: BaseRepository): Promise<CorrectionRecord | null> {
  const row = await base.getOne<{ value: string }>('SELECT value FROM settings WHERE key = ?', [CORRECTION_FLAG]);
  const record = row ? JSON.parse(row.value) as CorrectionRecord : null;
  return record && !record.seen ? record : null;
}

export async function markCorrectionSeen(base: BaseRepository, record: CorrectionRecord): Promise<void> {
  await base.run('UPDATE settings SET value = ? WHERE key = ?', [JSON.stringify({ ...record, seen: true }), CORRECTION_FLAG]);
}

export function summarize({ changes, toCheck }: CorrectionPlan) {
  const of = (kind: RecordChange['kind']) => changes.filter((c) => c.kind === kind);
  const difference = (kind: 'sale' | 'return') =>
    sum(of(kind).map((c) => Number(c.after.total_amount) - Number(c.before.total_amount)));
  return {
    sales: of('sale').length, sales_difference: difference('sale'),
    returns: of('return').length, returns_difference: difference('return'),
    expenses: of('expense').length,
    prices: of('price').length,
    to_check: toCheck.length,
  };
}

/** Everything changed or left open, as a table that opens in Excel. */
export function reportCsv({ changes, toCheck }: CorrectionPlan): string {
  const main = { sale: 'total_amount', return: 'total_amount', expense: 'expense_date', price: '' } as const;
  const show = (change: RecordChange, values: Values) =>
    main[change.kind] ? values[main[change.kind]] : Object.entries(values).map(([k, v]) => `${k} ${v}`).join('; ');
  const rows: unknown[][] = [
    ['What', 'Record', 'Date', 'Before', 'After', 'Note'],
    ...changes.map((c) => [c.kind, c.label, c.date, show(c, c.before), show(c, c.after), 'Corrected']),
    ...toCheck.map((q) => [q.kind, q.label, q.date, '', '', `Not changed, please check: ${q.note}`]),
  ];
  // A leading "=", "+", "-" or "@" would run as a formula in Excel.
  const cell = (value: unknown) => `"${String(value ?? '').replace(/^(?=[=+\-@])/, "'").replace(/"/g, '""')}"`;
  return '\uFEFF' + rows.map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n';
}

function writeReport(plan: CorrectionPlan, dataPath: string): string {
  const folder = path.join(dataPath, 'backups');
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, `corrected-records-${todayLocalISO()}.csv`);
  fs.writeFileSync(file, reportCsv(plan));
  return file;
}
