import { checkUnchanged, type Edited } from '../common/edits';
import type { ExpenseRepository } from '../repositories/sql/expense.repository';
import type { ShiftRepository }   from '../repositories/sql/shift.repository';
import type { SettingsRepository } from '../repositories/sql/settings.repository';
import type { EventBus }          from '../events/event-bus';
import type { Expense, ExpenseCategory, CashDrop, ExpenseFilters, CreateExpenseInput, CreateCashDropInput, PaginatedResult } from '../types/models';
import { Validate }               from '../common/validation';
import { NotFoundError, BusinessRuleError, ValidationError, InternalError } from '../types/errors';
import { Money }                  from '../common/money';
import { diffValues }             from '../common/audit-diff';
import { todayLocalISO } from '../common/dates';

export class ExpenseService {
  constructor(
    private readonly repo:      ExpenseRepository,
    private readonly shiftRepo: ShiftRepository,
    private readonly bus:       EventBus,
    private readonly settingsRepo?: SettingsRepository
  ) {}

  async getCategories(): Promise<ExpenseCategory[]> {
    return await this.repo.getCategories();
  }

  async createCategory(name: string, userId: number): Promise<ExpenseCategory> {
    const cleaned = Validate.requiredString(name, 'Category name', 100);
    const result  = await this.repo.createCategory(cleaned);
    this.bus.emit('entity:mutated', {
      action: 'CREATE_EXPENSE_CATEGORY', table: 'expense_categories',
      recordId: result.lastInsertRowid, userId,
      newValues: { name: cleaned },
    });
    return (await this.repo.getCategoryById(result.lastInsertRowid))!;
  }

  async updateCategory(id: number, name: string, userId: number): Promise<ExpenseCategory> {
    Validate.id(id);
    const cleaned = Validate.requiredString(name, 'Category name', 100);
    const existing = await this.repo.getCategoryById(id);
    if (!existing) throw new NotFoundError('Expense category', id);
    await this.repo.updateCategory(id, cleaned);
    this.bus.emit('entity:mutated', {
      action: 'UPDATE_CATEGORY', table: 'expense_categories',
      recordId: id, userId,
      oldValues: { name: existing.name }, newValues: { name: cleaned },
    });
    return (await this.repo.getCategoryById(id))!;
  }

  async deleteCategory(id: number, userId: number): Promise<void> {
    Validate.id(id);
    const existing = await this.repo.getCategoryById(id);
    if (!existing) throw new NotFoundError('Expense category', id);
    const usage = await this.repo.getCategoryUsageCount(id);
    if (usage > 0) {
      throw new BusinessRuleError(`Cannot delete category "${existing.name}" — it is used by ${usage} expense(s).`);
    }
    await this.repo.deleteCategory(id);
    this.bus.emit('entity:mutated', {
      action: 'DELETE_EXPENSE', table: 'expense_categories',
      recordId: id, userId,
      oldValues: { name: existing.name },
    });
  }

  async update(id: number, { before, ...data }: Partial<CreateExpenseInput> & Edited, userId: number, userRole?: string): Promise<Expense> {
    Validate.id(id);
    const existing = await this.repo.getById(id);
    if (!existing) throw new NotFoundError('Expense', id);
    checkUnchanged(existing, before, data);

    if (data.amount !== undefined) {
      data.amount = Money.round(Validate.positiveNumber(data.amount, 'Amount'));
    }
    if (data.expense_date !== undefined) {
      data.expense_date = Validate.dateString(data.expense_date, 'Expense date');
    }
    if (data.category_id !== undefined) {
      const cat = await this.repo.getCategoryById(data.category_id);
      if (!cat) throw new NotFoundError('Expense category', data.category_id);
    }

    // What the drawer paid, from where and when is part of the shift's count.
    const countChanged = (['amount', 'payment_method', 'expense_date'] as const)
      .some((field) => data[field] !== undefined && data[field] !== existing[field]);
    const closedShiftOverride = countChanged && await this._checkClosedShift(existing, 'edit', userRole);

    await this.repo.update(id, data);

    // Diff against the full before-state — oldValues used to be hardcoded to
    // just {amount}, so a category/date/description edit showed a "new"
    // value with no "old" to compare it to.
    const { oldValues, newValues } = diffValues(
      existing as unknown as Record<string, unknown>,
      data as Record<string, unknown>,
    );

    this.bus.emit('entity:mutated', {
      action: 'UPDATE_EXPENSE', table: 'expenses',
      recordId: id, userId,
      oldValues, newValues: { ...newValues, ...(closedShiftOverride ? { closedShiftOverride: true } : {}) },
    });

    const updated = await this.repo.getById(id);
    if (!updated) throw new InternalError('Failed to retrieve updated expense');
    return updated;
  }

  async getAll(filters: ExpenseFilters): Promise<PaginatedResult<Expense>> {
    return await this.repo.getAll(filters);
  }

  async create(data: CreateExpenseInput, userId: number): Promise<Expense> {
    Validate.id(data.category_id, 'Category');
    const amount = Money.round(Validate.positiveNumber(data.amount, 'Amount'));
    const expenseDate = Validate.dateString(data.expense_date, 'Expense date');

    const allowedMethods = ['cash', 'bank_transfer'];
    const paymentMethod = data.payment_method ?? 'cash';
    if (!allowedMethods.includes(paymentMethod)) {
      throw new ValidationError(`Invalid payment method: ${paymentMethod}. Must be one of: ${allowedMethods.join(', ')}`, 'payment_method');
    }

    const cat = await this.repo.getCategoryById(data.category_id);
    if (!cat) throw new NotFoundError('Expense category', data.category_id);

    // A3: only attach the current open shift when the expense is actually
    // dated today. expense_date is user-supplied and freely backdated (e.g.
    // recording a forgotten expense from last week) — attaching it to
    // TODAY's shift regardless deducted it from today's drawer while the
    // report (keyed on expense_date) books it against a different day, so
    // reconciliation and the printed report permanently disagreed.
    const shift = await this.shiftRepo.findOpenByUser(userId);
    const shiftIdForExpense = shift && expenseDate === todayLocalISO() ? shift.id : null;

    const result = await this.repo.create(
      { ...data, amount, expense_date: expenseDate, payment_method: paymentMethod },
      userId,
      shiftIdForExpense
    );

    const newId = result.lastInsertRowid as number;

    this.bus.emit('entity:mutated', {
      action: 'CREATE_EXPENSE', table: 'expenses',
      recordId: newId, userId,
      newValues: {
        amount, category: cat.name, date: expenseDate,
        ...(shift && !shiftIdForExpense ? { backdated: true } : {}),
      },
    });

    const created = await this.repo.getById(newId);
    if (!created) throw new InternalError('Failed to retrieve created expense');
    return created;
  }

  async delete(id: number, userId: number, userRole?: string, reason?: string): Promise<void> {
    Validate.id(id);
    const expense = await this.repo.getById(id);
    if (!expense) throw new NotFoundError('Expense', id);

    // A hard-deleted expense leaves no row behind — the reason it was
    // removed only survives if it's captured on the audit event itself.
    // Required (like a void reason) so an admin reviewing the audit trail
    // later can actually see WHY, not just that a deletion happened.
    const cleanReason = Validate.requiredString(reason, 'Delete reason', 500);

    const closedShiftOverride = await this._checkClosedShift(expense, 'delete', userRole);

    if (expense.is_recurring) {
      // Soft-revoke: keeps the row so generation logic won't recreate this date
      await this.repo.revoke(id);
    } else {
      await this.repo.delete(id);
    }
    this.bus.emit('entity:mutated', {
      action: 'DELETE_EXPENSE', table: 'expenses',
      recordId: id, userId,
      oldValues: { amount: expense.amount, expense_date: expense.expense_date, shift_id: expense.shift_id },
      newValues: {
        delete_reason: cleanReason,
        ...(closedShiftOverride ? { closedShiftOverride: true } : {}),
      },
    });
  }

  /**
   * A4: once a shift closes, its expected_cash/variance are a frozen
   * snapshot — but the expenses that fed that snapshot stayed freely
   * editable, so changing one after close made the stored variance permanently
   * unreproducible with no trace of why. Non-admins are blocked outright;
   * an admin can still override (e.g. correcting a genuine mistake). Returns
   * true then, for the audit event to record that it happened.
   */
  private async _checkClosedShift(expense: Expense, action: 'edit' | 'delete', userRole?: string): Promise<boolean> {
    if (!expense.shift_id) return false;
    const shift = await this.shiftRepo.getById(expense.shift_id);
    if (shift?.status !== 'closed') return false;
    if (userRole !== 'admin') {
      throw new BusinessRuleError(
        `Cannot ${action} an expense from a closed shift. Ask an admin to make this correction.`
      );
    }
    return true;
  }

  async createCashDrop(data: CreateCashDropInput, userId: number): Promise<CashDrop> {
    // Cash drops require shifts — they track cash leaving the drawer during a shift
    const shiftsEnabled = this.settingsRepo
      ? (await this.settingsRepo.get('shifts_enabled')) !== 'false'
      : true;
    if (!shiftsEnabled) {
      throw new BusinessRuleError('Cash drops are only available when shifts are enabled.');
    }

    const amount = Money.round(Validate.positiveNumber(data.amount, 'Amount'));
    const shift  = await this.shiftRepo.findOpenByUser(userId);
    if (!shift) throw new BusinessRuleError('No open shift. Open a shift before creating a cash drop.');

    const result = await this.repo.createCashDrop({ ...data, amount }, userId, shift.id);

    const newId = result.lastInsertRowid as number;

    this.bus.emit('entity:mutated', {
      action: 'CREATE_CASH_DROP', table: 'cash_drops',
      recordId: newId, userId,
      newValues: { amount, shift_id: shift.id },
    });

    const created = await this.repo.getCashDropById(newId);
    if (!created) throw new InternalError('Failed to retrieve created cash drop');
    return created;
  }

  async getCashDrops(shiftId: number): Promise<CashDrop[]> {
    return await this.repo.getCashDrops(shiftId);
  }
}
