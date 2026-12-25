import type { BaseRepository } from './base.repository';
import type { ExpensePaymentMethod, PaginatedResult, PaidFrom, PurchasePaymentStatus } from '../../types/models';

/** An open invoice and one of its unpaid instalments; without any, the last two are null. */
export interface OpenInvoiceRow {
  id: number;
  purchase_number: string;
  invoice_reference: string | null;
  supplier_id: number | null;
  purchase_date: string;
  alert_days_before: number;
  total_amount: number;
  open: number;
  due_date: string | null;
  amount: number | null;
}

type InstalmentRow = Record<string, string | number | null> & {
  id: number; due_date: string; amount: number; is_paid: number; paid_amount: number | null;
};

/** Everything of an invoice that a payment changes. */
export interface InvoiceState {
  invoice: { total_amount: number; total_paid: number; payment_status: PurchasePaymentStatus; updated_at: string };
  instalments: InstalmentRow[];
}

/** An invoice of a payment: how it was before, and how the payment left it. */
export interface PaidInvoice {
  id: number;
  number: string;
  reference: string | null;
  amount: number;
  before: InvoiceState;
  after: InvoiceState;
}

export interface SupplierPaymentRow {
  id: number;
  supplier_id: number | null;
  supplier_name: string | null;
  amount: number;
  taken_from: PaidFrom;
  shift_id: number | null;
  shift_status: 'open' | 'closed' | null;
  drawer_of: string | null;
  bank_name: string | null;
  reference_number: string | null;
  invoices: PaidInvoice[];
  user_id: number;
  username: string;
  created_at: string;
  undone_at: string | null;
}

/** A line of the list: a payment, or an instalment that was marked as paid on its invoice. */
interface ListedRow {
  id: number | null;
  paid_at: string;
  amount: number;
  payment_method: ExpensePaymentMethod;
  reference_number: string | null;
  username: string | null;
  invoices: string;
}

const PAYMENT_SQL = `
  SELECT sp.*, s.name AS supplier_name, u.username, sh.status AS shift_status, owner.username AS drawer_of
  FROM supplier_payments sp
  JOIN users u ON u.id = sp.user_id
  LEFT JOIN suppliers s ON s.id = sp.supplier_id
  LEFT JOIN shifts sh ON sh.id = sp.shift_id
  LEFT JOIN users owner ON owner.id = sh.user_id`;

export class SupplierPaymentRepository {
  constructor(private readonly base: BaseRepository) {}

  /** Of one supplier, of invoices without one (null), or all. */
  async getOpenInvoices(supplierId?: number | null): Promise<OpenInvoiceRow[]> {
    return await this.base.getAll<OpenInvoiceRow>(
      `SELECT p.id, p.purchase_number, p.invoice_reference, p.supplier_id, p.purchase_date, p.alert_days_before,
              p.total_amount, p.total_amount - p.total_paid AS open, pp.due_date, pp.amount
       FROM purchases p
       LEFT JOIN purchase_payments pp ON pp.purchase_id = p.id AND pp.is_paid = 0
       WHERE p.payment_status != 'paid' AND p.total_amount > p.total_paid
         ${supplierId === undefined ? '' : 'AND p.supplier_id IS ?'}
       ORDER BY p.purchase_date, p.id, pp.due_date, pp.id`,
      supplierId === undefined ? [] : [supplierId]
    );
  }

  async create(data: {
    supplier_id: number | null; amount: number; taken_from: PaidFrom; shift_id: number | null;
    bank_name: string | null; reference_number: string | null; user_id: number;
  }): Promise<number> {
    return await this.base.runReturningId(
      `INSERT INTO supplier_payments (supplier_id, amount, taken_from, shift_id, bank_name, reference_number, invoices, user_id)
       VALUES (?, ?, ?, ?, ?, ?, '[]', ?)`,
      [data.supplier_id, data.amount, data.taken_from, data.shift_id, data.bank_name, data.reference_number, data.user_id]
    );
  }

  /** Which invoices a payment was for, and the instalments that it covered. */
  async setInvoices(id: number, invoices: PaidInvoice[]): Promise<void> {
    await this.base.run('UPDATE supplier_payments SET invoices = ? WHERE id = ?', [JSON.stringify(invoices), id]);
  }

  async link(instalmentId: number, paymentId: number): Promise<void> {
    await this.base.run('UPDATE purchase_payments SET supplier_payment_id = ? WHERE id = ?', [paymentId, instalmentId]);
  }

  async getById(id: number): Promise<SupplierPaymentRow | undefined> {
    const row = await this.base.getOne<SupplierPaymentRow & { invoices: string }>(`${PAYMENT_SQL} WHERE sp.id = ?`, [id]);
    return row && { ...row, invoices: JSON.parse(row.invoices) as PaidInvoice[] };
  }

  /** What was paid to a supplier, the latest first; also what was marked as paid on the invoice itself. */
  async getAll(supplierId: number | null, page: number, limit: number): Promise<PaginatedResult<ListedRow>> {
    const paid = `
      SELECT sp.id, sp.created_at AS paid_at, sp.amount, CASE sp.taken_from WHEN 'bank' THEN 'bank_transfer' ELSE 'cash' END AS payment_method,
             sp.reference_number, u.username, sp.invoices, sp.id AS row_id
      FROM supplier_payments sp JOIN users u ON u.id = sp.user_id
      WHERE sp.supplier_id IS ? AND sp.undone_at IS NULL
      UNION ALL
      SELECT NULL, pp.paid_date, COALESCE(pp.paid_amount, pp.amount), COALESCE(pp.payment_method, 'cash'), pp.reference_number, u.username,
             json_array(json_object('id', p.id, 'number', p.purchase_number, 'reference', p.invoice_reference, 'amount', COALESCE(pp.paid_amount, pp.amount))), pp.id
      FROM purchase_payments pp JOIN purchases p ON p.id = pp.purchase_id
      LEFT JOIN users u ON u.id = pp.paid_by_user_id
      WHERE p.supplier_id IS ? AND pp.is_paid = 1 AND pp.supplier_payment_id IS NULL AND COALESCE(pp.paid_amount, pp.amount) > 0`;
    const total = (await this.base.getOne<{ total: number }>(`SELECT COUNT(*) AS total FROM (${paid})`, [supplierId, supplierId]))?.total ?? 0;
    const data = await this.base.getAll<ListedRow>(
      `SELECT * FROM (${paid}) ORDER BY paid_at DESC, id IS NULL, row_id DESC LIMIT ? OFFSET ?`,
      [supplierId, supplierId, limit, (page - 1) * limit]
    );
    return { data, total, page, limit, totalPages: Math.ceil(total / limit) };
  }

  async getState(purchaseId: number): Promise<InvoiceState | undefined> {
    const invoice = await this.base.getOne<InvoiceState['invoice']>(
      'SELECT total_amount, total_paid, payment_status, updated_at FROM purchases WHERE id = ?', [purchaseId]
    );
    if (!invoice) return undefined;
    return {
      invoice,
      instalments: await this.base.getAll<InstalmentRow>('SELECT * FROM purchase_payments WHERE purchase_id = ? ORDER BY id', [purchaseId]),
    };
  }

  async putBack(purchaseId: number, { invoice, instalments }: InvoiceState): Promise<void> {
    await this.base.run('DELETE FROM purchase_payments WHERE purchase_id = ?', [purchaseId]);
    for (const row of instalments) {
      const columns = Object.keys(row);
      await this.base.run(
        `INSERT INTO purchase_payments (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`, Object.values(row)
      );
    }
    await this.base.run(
      'UPDATE purchases SET total_paid = ?, payment_status = ?, updated_at = ? WHERE id = ?',
      [invoice.total_paid, invoice.payment_status, invoice.updated_at, purchaseId]
    );
  }

  /**
   * An instalment was corrected on its invoice: its part of the payment is back
   * where it came from, unless the shift was closed without that money.
   * Returns what is left of the payment, or null if nothing changed.
   */
  async takeOut(id: number, purchaseId: number, amount: number, userId: number): Promise<{ before: number; after: number } | null> {
    const payment = await this.getById(id);
    if (!payment || payment.undone_at || payment.shift_status === 'closed') return null;
    const invoices = payment.invoices
      .map((invoice) => (invoice.id === purchaseId ? { ...invoice, amount: invoice.amount - amount } : invoice))
      .filter((invoice) => invoice.amount > 0);
    if (invoices.length === 0) await this.setUndone(id, userId);
    else {
      await this.setInvoices(id, invoices);
      await this.base.run('UPDATE supplier_payments SET amount = amount - ? WHERE id = ?', [amount, id]);
    }
    return { before: payment.amount, after: payment.amount - amount };
  }

  async setUndone(id: number, userId: number): Promise<void> {
    await this.base.run(`UPDATE supplier_payments SET undone_by = ?, undone_at = datetime('now', 'localtime') WHERE id = ?`, [userId, id]);
  }
}
