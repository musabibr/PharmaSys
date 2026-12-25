import type {
  Drawer, DueDebt, ExpensePaymentMethod, OpenInvoice, OpenPayment, PaginatedResult, PaidFrom, PaySupplierInput, Supplier, SupplierDebt, SupplierPayment, UserRole,
} from '../types/models';
import type { BaseRepository } from '../repositories/sql/base.repository';
import type { SettingsRepository } from '../repositories/sql/settings.repository';
import type { ShiftRepository } from '../repositories/sql/shift.repository';
import type {
  InvoiceState, OpenInvoiceRow, PaidInvoice, SupplierPaymentRepository, SupplierPaymentRow,
} from '../repositories/sql/supplier-payment.repository';
import type { SupplierRepository } from '../repositories/sql/supplier.repository';
import type { EventBus } from '../events/event-bus';
import type { PurchaseService } from './purchase.service';
import { PAGINATION } from '../common/constants';
import { toAsciiDigits, todayLocalISO } from '../common/dates';
import { Money } from '../common/money';
import { debtOf, fitInstalments } from '../common/supplier-debts';
import { Validate } from '../common/validation';
import { BusinessRuleError, ConflictError, NotFoundError, PermissionError, ValidationError } from '../types/errors';

type Payer = { id: number; role: UserRole };

const methodOf = (takenFrom: PaidFrom): ExpensePaymentMethod => (takenFrom === 'bank' ? 'bank_transfer' : 'cash');

/** Without its notes and the like, which a payment doesn't touch. */
const moneyOf = ({ invoice, instalments }: InvoiceState): string =>
  JSON.stringify([invoice.total_amount, invoice.total_paid, invoice.payment_status, instalments]);

/** Paying a supplier: one amount for several invoices, out of a drawer, from the bank or from one's own pocket. */
export class SupplierPaymentService {
  constructor(
    private readonly repo:      SupplierPaymentRepository,
    private readonly suppliers: SupplierRepository,
    private readonly shifts:    ShiftRepository,
    private readonly settings:  SettingsRepository,
    private readonly purchases: PurchaseService,
    private readonly base:      BaseRepository,
    private readonly bus:       EventBus,
  ) {}

  /** What is open at a supplier, or on invoices that name none (null). What is due first comes first. */
  async getOpenInvoices(supplierId: number | null): Promise<OpenInvoice[]> {
    return this._invoices(await this.repo.getOpenInvoices(supplierId));
  }

  /** What is owed to every supplier, also when that is nothing. */
  async getDebts(): Promise<SupplierDebt[]> {
    const invoices = this._invoices(await this.repo.getOpenInvoices());
    const today = todayLocalISO();
    const suppliers: Array<Supplier | null> = await this.suppliers.getAll(true);
    if (invoices.some(({ supplier_id }) => supplier_id === null)) suppliers.push(null);
    return suppliers.map((supplier) => ({
      supplier, ...debtOf(invoices.filter(({ supplier_id }) => supplier_id === (supplier?.id ?? null)), today),
    }));
  }

  /** Every single payment that is still open. What is due first comes first. */
  async getDuePayments(): Promise<OpenPayment[]> {
    const names = new Map((await this.suppliers.getAll(true)).map(({ id, name }) => [id, name]));
    return this._invoices(await this.repo.getOpenInvoices())
      .flatMap(({ id, purchase_number, invoice_reference, supplier_id, alert_days_before, due }) => due.map(({ due_date, amount }) => ({
        purchase_id: id, purchase_number, invoice_reference, supplier_id, supplier: names.get(supplier_id ?? 0) ?? null, due: due_date, amount, alert_days_before,
      })))
      .sort((a, b) => a.due.localeCompare(b.due) || b.amount - a.amount || a.purchase_id - b.purchase_id);
  }

  /** Who has to be paid by this day, with what is late already. Who waits longest comes first. */
  async getDue(until: string): Promise<DueDebt[]> {
    const debts = new Map<number | null, DueDebt>();
    for (const { supplier_id, supplier, due, amount } of (await this.getDuePayments()).filter((payment) => payment.due <= until)) {
      const debt = debts.get(supplier_id) ?? { supplier_id, supplier, due, amount: 0 };
      debts.set(supplier_id, { ...debt, amount: debt.amount + amount });
    }
    return [...debts.values()].sort((a, b) => a.due.localeCompare(b.due) || b.amount - a.amount);
  }

  private _invoices(rows: OpenInvoiceRow[]): OpenInvoice[] {
    const invoices = new Map<number, OpenInvoice>();
    for (const { due_date, amount, ...invoice } of rows) {
      const { due } = invoices.get(invoice.id) ?? invoices.set(invoice.id, { ...invoice, due: [] }).get(invoice.id)!;
      if (due_date !== null) due.push({ due_date, amount: amount! });
    }
    const today = todayLocalISO();
    return [...invoices.values()]
      .map(({ due, ...invoice }) => ({
        ...invoice, due: due.length > 0 ? fitInstalments(due, invoice.open).filter(({ amount }) => amount > 0) : [{ due_date: today, amount: invoice.open }],
      }))
      .sort((a, b) => (a.due[0].due_date < b.due[0].due_date ? -1 : a.due[0].due_date > b.due[0].due_date ? 1 : 0));
  }

  /** The drawers that this person can take money out of, the own one first. */
  async getDrawers(user: Payer): Promise<Drawer[]> {
    const { data } = await this.shifts.getAll({ status: 'open', ...(user.role === 'admin' ? {} : { user_id: user.id }) });
    const drawers: Drawer[] = [];
    for (const { id, user_id, username } of data) {
      drawers.push({ shift_id: id, user_id, username: username!, expected_cash: (await this.shifts.getExpectedCash(id)).expected_cash });
    }
    return drawers.sort((a, b) => Number(b.user_id === user.id) - Number(a.user_id === user.id));
  }

  /** Pays the invoices what was decided on the screen, or nothing at all. */
  async pay(input: PaySupplierInput, user: Payer): Promise<SupplierPayment> {
    const takenFrom = Validate.enum(input.taken_from, ['drawer', 'bank', 'own'] as const, 'Where the money comes from');
    const bankName = takenFrom === 'bank' ? Validate.requiredString(input.bank_name, 'Bank name', 100) : null;
    const reference = takenFrom === 'bank' ? toAsciiDigits(Validate.requiredString(input.reference_number, 'Transfer number', 150)) : null;
    const shares = (Array.isArray(input.invoices) ? input.invoices : []).map(({ id, open, amount }) => ({
      id: Validate.id(id, 'Purchase'), open, amount: Validate.positiveInteger(amount, 'Amount'),
    }));
    if (shares.length === 0 || new Set(shares.map(({ id }) => id)).size < shares.length) throw new ValidationError('Choose the invoices to pay');
    const amount = shares.reduce((sum, share) => sum + share.amount, 0);

    return await this.base.inTransaction(async () => {
      const invoices = [];
      for (const share of shares) invoices.push(await this._look(share));
      const [{ supplier_id }] = invoices;
      if (invoices.some((invoice) => invoice.supplier_id !== supplier_id)) throw new ValidationError('These invoices are from different suppliers');

      const shiftId = takenFrom === 'drawer' ? await this._takeFromDrawer(amount, input.shift_id, user) : null;
      const id = await this.repo.create({
        supplier_id, amount, taken_from: takenFrom, shift_id: shiftId, bank_name: bankName, reference_number: reference, user_id: user.id,
      });
      const paid: PaidInvoice[] = [];
      for (const { before, purchase_number, invoice_reference, ...share } of invoices) {
        for (const instalment of await this.purchases.payInvoice(share.id, share.amount, methodOf(takenFrom), user.id, reference ?? undefined)) {
          await this.repo.link(instalment, id);
        }
        paid.push({ id: share.id, number: purchase_number, reference: invoice_reference, amount: share.amount, before, after: (await this.repo.getState(share.id))! });
      }
      await this.repo.setInvoices(id, paid);
      this.bus.emit('entity:mutated', {
        action: 'PAY_SUPPLIER', table: 'supplier_payments', recordId: id, userId: user.id,
        newValues: {
          supplier_id, amount, taken_from: takenFrom, shift_id: shiftId, bank_name: bankName, reference_number: reference,
          invoices: paid.map((invoice) => invoice.number).join(', '),
        },
      });
      return await this._shown((await this.repo.getById(id))!, user);
    });
  }

  /** The invoice as it is now, if as much is open on it as the person saw. */
  private async _look({ id, open, amount }: PaySupplierInput['invoices'][number]) {
    const before = await this.repo.getState(id);
    const isOpen = before ? before.invoice.total_amount - before.invoice.total_paid : 0;
    if (!before || isOpen !== open) {
      throw new ConflictError('Somebody has just paid or changed one of these invoices. Look at the amounts again.');
    }
    if (amount > isOpen) throw new BusinessRuleError(`That is ${Money.format(amount - isOpen)} more than you owe`);
    const { supplier_id, purchase_number, invoice_reference } = await this.purchases.getById(id);
    return { id, amount, before, supplier_id, purchase_number, invoice_reference };
  }

  /** The shift whose drawer it comes out of. None if the shop works without shifts. */
  private async _takeFromDrawer(amount: number, chosen: number | undefined, user: Payer): Promise<number | null> {
    if ((await this.settings.get('shifts_enabled')) === 'false') return null;
    const own = await this.shifts.findOpenByUser(user.id);
    const shift = chosen === undefined || chosen === own?.id ? own : await this.shifts.getById(Validate.id(chosen, 'Shift'));
    if (!shift) throw new BusinessRuleError('Open a shift to take money out of the drawer, or choose where else it comes from.');
    if (shift.user_id !== user.id && user.role !== 'admin') throw new PermissionError('You can only take money out of your own drawer.');
    if (shift.status !== 'open') throw new ConflictError('This shift was closed meanwhile. Choose where the money comes from again.');
    const { expected_cash } = await this.shifts.getExpectedCash(shift.id);
    if (amount > expected_cash) throw new BusinessRuleError(`There should be only ${Money.format(Math.max(0, expected_cash))} in the drawer`);
    return shift.id;
  }

  /** What was paid to a supplier, the latest first; also what was marked as paid on the invoices themselves. */
  async getPayments(supplierId: number | null, user: Payer, page = 1, limit = 20): Promise<PaginatedResult<SupplierPayment>> {
    const { data, ...rest } = await this.repo.getAll(supplierId, Math.max(1, page), Math.min(PAGINATION.MAX_LIMIT, Math.max(1, limit)));
    const payments: SupplierPayment[] = [];
    for (const { id, invoices, ...row } of data) {
      payments.push(id !== null
        ? await this._shown((await this.repo.getById(id))!, user)
        : {
          ...row, id, supplier_id: supplierId, supplier_name: null, taken_from: null, drawer_of: null, bank_name: null,
          invoices: JSON.parse(invoices), undo_blocked: null,
        });
    }
    return { ...rest, data: payments };
  }

  private async _shown(payment: SupplierPaymentRow, user: Payer): Promise<SupplierPayment> {
    const { id, supplier_id, supplier_name, created_at, amount, taken_from, drawer_of, bank_name, reference_number, username } = payment;
    return {
      id, supplier_id, supplier_name, paid_at: created_at, amount, payment_method: methodOf(taken_from), taken_from, drawer_of,
      bank_name, reference_number, username,
      invoices: payment.invoices.map((invoice) => ({ id: invoice.id, number: invoice.number, reference: invoice.reference, amount: invoice.amount })),
      undo_blocked: await this._checkUndo(payment, user).then(() => null, (error: Error) => error.message),
    };
  }

  private async _checkUndo({ user_id, undone_at, shift_status, invoices }: SupplierPaymentRow, user: Payer): Promise<void> {
    if (user_id !== user.id && user.role !== 'admin') throw new PermissionError('Only the person who paid, or an administrator, can undo this.');
    if (undone_at) throw new BusinessRuleError('This payment was undone already.');
    if (shift_status === 'closed') throw new BusinessRuleError('The shift is closed: its cash was counted without this money.');
    for (const { id, number, reference, after } of invoices) {
      const now = await this.repo.getState(id);
      if (!now || moneyOf(now) !== moneyOf(after)) throw new BusinessRuleError(`Invoice ${reference ?? number} was paid or changed since.`);
    }
  }

  /** Puts back the invoices, the instalments and the drawer, as if it had never been paid. */
  async undo(id: number, user: Payer): Promise<void> {
    await this.base.inTransaction(async () => {
      const payment = await this.repo.getById(Validate.id(id, 'Payment'));
      if (!payment) throw new NotFoundError('Payment', id);
      await this._checkUndo(payment, user);
      for (const { id: purchaseId, before } of payment.invoices) await this.repo.putBack(purchaseId, before);
      await this.repo.setUndone(id, user.id);
      this.bus.emit('entity:mutated', {
        action: 'UNDO_SUPPLIER_PAYMENT', table: 'supplier_payments', recordId: id, userId: user.id,
        oldValues: { supplier_id: payment.supplier_id, amount: payment.amount, taken_from: payment.taken_from, shift_id: payment.shift_id },
      });
    });
  }
}
