/**
 * Writes records the way the app did until December 2026, mistakes included:
 * the formulas of TransactionService and RecurringExpenseService as of commit
 * c1ce85c. Used to test the one-time correction of past records.
 */
import type { TestContext } from './test-db';

export interface OldLine {
  product_id: number;
  unit_type: 'parent' | 'child';
  unit_price: number;
  discount_percent: number;
  cf: number;
  cost: number;
  /** Units taken from each batch. */
  from: Array<{ batch_id: number; take: number }>;
}
export interface OldPayment {
  method?: 'cash' | 'bank_transfer';
  /** Cash handed over; left out = the exact amount. */
  received?: number;
  extra?: number;
  /** Until this was introduced, only the extra discount was sent along. */
  lineDiscountsTwice?: boolean;
  at?: string;
}

const percent = (amount: number, pct: number) => Math.floor((Math.trunc(amount) * pct) / 100);
const total = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
let number = 0;

export function createOldVersion(ctx: TestContext) {
  const db = ctx.repos.base.db;
  const insert = (table: string, row: Record<string, unknown>) => Number(db.prepare(
    `INSERT INTO ${table} (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map(() => '?').join(', ')})`,
  ).run(...Object.values(row)).lastInsertRowid);

  return {
    /** Returns what the customer saw and paid, and the sale's id; null if the old version refused it. */
    sale(lines: OldLine[], payment: OldPayment = {}): { id: number; paid: number } | null {
      const { method = 'cash', extra = 0, lineDiscountsTwice = true, at = '2026-10-05 10:00:00' } = payment;
      const items = lines.flatMap((line) => {
        const effective = percent(line.unit_price, 100 - line.discount_percent);
        const units = total(line.from.map((f) => f.take));
        let left = Math.round((effective * units) / line.cf);
        return line.from.map(({ batch_id, take }, i) => {
          let line_total = line.unit_type === 'child' ? Math.round(effective * take) : Math.round((effective * take) / line.cf);
          if (line.unit_type === 'parent' && line.from.length > 1) {
            if (i === line.from.length - 1) line_total = left;
            else left -= line_total;
          }
          const cost = line.unit_type === 'child'
            ? Math.round(Math.trunc(line.cost) * take) : Math.round((line.cost * take) / line.cf);
          return {
            product_id: line.product_id, batch_id, quantity_base: take, unit_type: line.unit_type, unit_price: line.unit_price,
            cost_price: line.cost, discount_percent: line.discount_percent, line_total, gross_profit: line_total - cost,
            conversion_factor_snapshot: line.cf,
          };
        });
      });
      const quantity = (l: OldLine) => total(l.from.map((f) => f.take)) / (l.unit_type === 'parent' ? l.cf : 1);
      const gross = lines.map((l) => Math.round(l.unit_price * quantity(l)));
      const lineDiscounts = total(lines.map((l, i) => Math.floor((gross[i] * l.discount_percent) / 100)));

      const subtotal = total(items.map((i) => i.line_total));
      const discount = lineDiscountsTwice ? lineDiscounts + extra : extra;
      const stored = subtotal - discount;
      const paid = lineDiscountsTwice ? total(gross) - lineDiscounts - extra : stored;
      if (stored < 0 || paid <= 0) return null;
      const received = method === 'cash' ? payment.received ?? paid : null;

      const id = insert('transactions', {
        transaction_number: `OLD-${++number}`, user_id: 1, transaction_type: 'sale', subtotal, discount_amount: discount,
        tax_amount: 0, total_amount: stored, payment_method: method, cash_received: received,
        cash_tendered: received === null ? 0 : Math.min(received, stored), created_at: at,
      });
      let leftover = discount;
      items.forEach((item, i) => {
        const share = i === items.length - 1 ? leftover : Math.round((item.line_total / subtotal) * discount);
        leftover -= share;
        insert('transaction_items', { transaction_id: id, ...item, checkout_discount_allocation: share });
      });
      return { id, paid };
    },

    /** Give back units of one batch. */
    giveBack(saleId: number, batch_id: number, quantity: number, at = '2026-10-06 10:00:00'): number {
      const sale = db.prepare('SELECT * FROM transactions WHERE id = ?').get(saleId) as any;
      const sold = db.prepare('SELECT * FROM transaction_items WHERE transaction_id = ? AND batch_id = ? ORDER BY id').all(saleId, batch_id) as any[];
      let skip = (db.prepare(`SELECT COALESCE(SUM(ti.quantity_base), 0) AS q FROM transaction_items ti JOIN transactions t ON t.id = ti.transaction_id
        WHERE t.parent_transaction_id = ? AND t.is_voided = 0 AND ti.batch_id = ?`).get(saleId, batch_id) as any).q;
      const items: any[] = [];
      for (const src of sold) {
        const here = src.quantity_base - Math.min(skip, src.quantity_base);
        skip = Math.max(0, skip - src.quantity_base);
        const take = Math.min(quantity, here);
        if (take <= 0) continue;
        quantity -= take;
        const cf = src.conversion_factor_snapshot;
        const keep = 100 - src.discount_percent;
        let line_total: number, cost: number, unit_price = src.unit_price, cost_price = src.cost_price;
        if (src.unit_type === 'parent' && cf > 1) {
          const [boxes, strips] = [Math.floor(take / cf), take % cf];
          const [stripPrice, stripCost] = [Math.floor(src.unit_price / cf), Math.floor(Math.trunc(src.cost_price) / cf)];
          line_total = percent(src.unit_price, keep) * boxes + percent(stripPrice, keep) * strips;
          cost = Math.trunc(src.cost_price) * boxes + stripCost * strips;
          if (boxes === 0) [unit_price, cost_price] = [stripPrice, stripCost];
        } else {
          line_total = percent(src.unit_price, keep) * take;
          cost = Math.trunc(src.cost_price) * take;
        }
        items.push({
          product_id: src.product_id, batch_id, quantity_base: take, unit_type: src.unit_type, unit_price, cost_price,
          discount_percent: src.discount_percent, line_total, gross_profit: cost - line_total, conversion_factor_snapshot: cf,
          checkout_discount_allocation: Math.round((src.checkout_discount_allocation * take) / src.quantity_base),
        });
      }
      const subtotal = total(items.map((i) => i.line_total));
      const discount = total(items.map((i) => i.checkout_discount_allocation));
      const amount = Math.max(0, subtotal - discount);
      const id = insert('transactions', {
        transaction_number: `OLD-${++number}`, user_id: 1, transaction_type: 'return', parent_transaction_id: saleId, subtotal,
        discount_amount: discount, tax_amount: 0, total_amount: amount, payment_method: sale.payment_method,
        cash_tendered: sale.payment_method === 'cash' ? amount : 0, created_at: at,
      });
      for (const item of items) insert('transaction_items', { transaction_id: id, ...item });
      return id;
    },

    /** A recurring expense, and what the old version booked for it on the days the app was started. */
    recurring(rule: { name: string; amount_type: 'monthly' | 'daily'; day_of_month?: number }, starts: Date[]): number {
      const rule_id = insert('recurring_expenses', {
        name: rule.name, category_id: (db.prepare('SELECT id FROM expense_categories LIMIT 1').get() as any).id,
        amount_type: rule.amount_type, amount: 500, day_of_month: rule.day_of_month ?? 1, created_by: 1,
      });
      const iso = (d: Date) => d.toISOString().slice(0, 10); // the mistake
      const midnight = (day: string) => new Date(day + 'T00:00:00');
      const booked = () => (db.prepare('SELECT expense_date AS d FROM expenses WHERE recurring_expense_id = ?').all(rule_id) as any[]).map((r) => r.d);
      for (const now of starts) {
        const today = iso(now);
        const yesterday = new Date(now); yesterday.setDate(yesterday.getDate() - 1);
        const since = booked().sort().pop() ?? iso(yesterday);
        const dates: string[] = [];
        const end = midnight(today);
        const cursor = midnight(since);
        if (rule.amount_type === 'daily') {
          for (cursor.setDate(cursor.getDate() + 1); cursor <= end && dates.length < 90; cursor.setDate(cursor.getDate() + 1)) dates.push(iso(cursor));
        } else {
          for (let y = cursor.getFullYear(), m = cursor.getMonth(); ; m === 11 ? (m = 0, y++) : m++) {
            const due = new Date(y, m, Math.min(rule.day_of_month ?? 1, new Date(y, m + 1, 0).getDate()));
            if (due > end) break;
            if (due > cursor) dates.push(iso(due));
          }
        }
        const p = (n: number) => String(n).padStart(2, '0');
        const created_at = `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())} ${p(now.getHours())}:${p(now.getMinutes())}:00`;
        const existing = booked();
        for (const expense_date of dates.filter((d) => !existing.includes(d))) {
          insert('expenses', {
            category_id: (db.prepare('SELECT id FROM expense_categories LIMIT 1').get() as any).id, amount: 500, description: `[Auto] ${rule.name}`,
            expense_date, payment_method: 'cash', user_id: 1, is_recurring: 1, recurring_expense_id: rule_id, created_at,
          });
        }
      }
      return rule_id;
    },
  };
}
