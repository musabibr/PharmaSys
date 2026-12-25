import type { RecurringExpenseRepository } from '../repositories/sql/recurring-expense.repository';
import type { ExpenseRepository }          from '../repositories/sql/expense.repository';
import type { SettingsRepository }         from '../repositories/sql/settings.repository';
import type { EventBus }                   from '../events/event-bus';
import type { ClockService } from './clock.service';
import type {
  RecurringExpense, CreateRecurringExpenseInput, GenerationPreviewItem,
} from '../types/models';
import { Validate }               from '../common/validation';
import { NotFoundError, BusinessRuleError, ValidationError } from '../types/errors';
import { diffValues }             from '../common/audit-diff';
import { CORRECTION_FLAG }        from '../common/constants';
import { addDaysISO, daysBetweenISO, daysInMonth, isoFromParts, todayLocalISO } from '../common/dates';

// Average days per month (365.25 / 12 ≈ 30.44) gives a more accurate monthly projection
// for daily items than a flat ×30, which under-counts the yearly cost by ~1.5%.
const AVG_DAYS_PER_MONTH = 365.25 / 12;

function enrichItem(item: RecurringExpense): RecurringExpense {
  const daily  = item.amount_type === 'daily'   ? item.amount : null;
  const monthly = item.amount_type === 'monthly'
    ? item.amount
    : Math.round(item.amount * AVG_DAYS_PER_MONTH);
  return { ...item, daily_amount: daily ?? undefined, monthly_amount: monthly };
}

/** Max days of daily backfill to prevent runaway generation */
const MAX_DAILY_BACKFILL_DAYS = 90;

/**
 * The dates an item is due on after `since` and up to `today`. Works on
 * calendar dates only: turning local midnight into a UTC date booked every
 * entry a day early in Sudan, so rent for 1 January landed in December.
 */
function dueDates(item: RecurringExpense, since: string, today: string): { dates: string[]; capped: boolean } {
  const dates: string[] = [];
  if (item.amount_type === 'daily') {
    const missed = Math.max(0, daysBetweenISO(since, today));
    for (let i = 1; i <= Math.min(missed, MAX_DAILY_BACKFILL_DAYS); i++) dates.push(addDaysISO(since, i));
    return { dates, capped: missed > MAX_DAILY_BACKFILL_DAYS };
  }
  // Monthly: on day_of_month, or the last day of a shorter month.
  let [year, month] = since.split('-').map(Number);
  for (;;) {
    const date = isoFromParts(year, month, Math.min(item.day_of_month ?? 1, daysInMonth(year, month)))!;
    if (date > today) return { dates, capped: false };
    if (date > since) dates.push(date);
    if (++month > 12) { month = 1; year++; }
  }
}

export class RecurringExpenseService {
  constructor(
    private readonly repo:         RecurringExpenseRepository,
    private readonly expenseRepo:  ExpenseRepository,
    private readonly settingsRepo: SettingsRepository,
    private readonly bus:          EventBus,
    private readonly clock?:       ClockService,
  ) {}

  async getAll(): Promise<RecurringExpense[]> {
    const items = await this.repo.getAll();
    return items.map(enrichItem);
  }

  async getById(id: number): Promise<RecurringExpense> {
    Validate.id(id);
    const item = await this.repo.getById(id);
    if (!item) throw new NotFoundError('RecurringExpense', id);
    return enrichItem(item);
  }

  async create(data: CreateRecurringExpenseInput, userId: number): Promise<RecurringExpense> {
    const name = Validate.requiredString(data.name, 'Name', 200);
    Validate.positiveInteger(data.amount, 'Amount');
    Validate.id(data.category_id, 'Category');
    Validate.enum(data.amount_type, ['monthly', 'daily'] as const, 'Amount type');
    if (data.payment_method) {
      Validate.enum(data.payment_method, ['cash', 'bank_transfer'] as const, 'Payment method');
    }
    if (data.amount_type === 'monthly' && data.day_of_month !== undefined) {
      if (!Number.isInteger(data.day_of_month) || data.day_of_month < 1 || data.day_of_month > 28) {
        throw new ValidationError('Day of month must be between 1 and 28', 'day_of_month');
      }
    }

    const result = await this.repo.create({ ...data, name }, userId);
    const newId = result.lastInsertRowid as number;

    this.bus.emit('entity:mutated', {
      action: 'CREATE_RECURRING_EXPENSE', table: 'recurring_expenses',
      recordId: newId, userId,
      newValues: { name, amount: data.amount, amount_type: data.amount_type, payment_method: data.payment_method ?? 'cash' },
    });

    return await this.getById(newId);
  }

  async update(id: number, data: CreateRecurringExpenseInput, userId: number): Promise<RecurringExpense> {
    Validate.id(id);
    const existing = await this.repo.getById(id);
    if (!existing) throw new NotFoundError('RecurringExpense', id);

    const name = Validate.requiredString(data.name, 'Name', 200);
    Validate.positiveInteger(data.amount, 'Amount');
    Validate.id(data.category_id, 'Category');
    Validate.enum(data.amount_type, ['monthly', 'daily'] as const, 'Amount type');
    if (data.payment_method) {
      Validate.enum(data.payment_method, ['cash', 'bank_transfer'] as const, 'Payment method');
    }
    if (data.amount_type === 'monthly' && data.day_of_month !== undefined) {
      if (!Number.isInteger(data.day_of_month) || data.day_of_month < 1 || data.day_of_month > 28) {
        throw new ValidationError('Day of month must be between 1 and 28', 'day_of_month');
      }
    }

    await this.repo.update(id, { ...data, name });

    // Diff the full before-state — oldValues used to be hardcoded to just
    // {name, amount}, so an amount_type/payment_method/day_of_month/
    // category_id edit showed a "new" value with no "old" to compare it to.
    const { oldValues, newValues } = diffValues(
      existing as unknown as Record<string, unknown>,
      { ...data, name, payment_method: data.payment_method ?? 'cash' } as Record<string, unknown>,
    );

    this.bus.emit('entity:mutated', {
      action: 'UPDATE_RECURRING_EXPENSE', table: 'recurring_expenses',
      recordId: id, userId,
      oldValues, newValues,
    });

    return await this.getById(id);
  }

  async delete(id: number, userId: number): Promise<void> {
    Validate.id(id);
    const existing = await this.repo.getById(id);
    if (!existing) throw new NotFoundError('RecurringExpense', id);

    const hasExpenses = await this.repo.hasGeneratedExpenses(id);
    if (hasExpenses) {
      throw new BusinessRuleError(
        'Cannot delete a recurring expense that has generated entries. Deactivate it instead.'
      );
    }

    await this.repo.delete(id);
    this.bus.emit('entity:mutated', {
      action: 'DELETE_RECURRING_EXPENSE', table: 'recurring_expenses',
      recordId: id, userId,
    });
  }

  async toggleActive(id: number, userId: number): Promise<RecurringExpense> {
    Validate.id(id);
    const existing = await this.repo.getById(id);
    if (!existing) throw new NotFoundError('RecurringExpense', id);

    // Atomic flip (single UPDATE) avoids a lost update if two toggles race.
    await this.repo.toggleActive(id);
    const updated = await this.getById(id);

    this.bus.emit('entity:mutated', {
      action: 'TOGGLE_RECURRING_EXPENSE', table: 'recurring_expenses',
      recordId: id, userId,
      oldValues: { is_active: existing.is_active },
      newValues: { is_active: updated.is_active },
    });

    return updated;
  }

  /** What an item still has to book: its due dates since the last entry, split by whether one exists. */
  private async _pendingDates(item: RecurringExpense, today: string): Promise<{ pending: string[]; existing: string[]; capped: boolean }> {
    // Never generated → everything due since the item was created. Starting from
    // yesterday skipped the first one if the app wasn't started on that day.
    const since = item.last_generated_date ?? addDaysISO(item.created_at.slice(0, 10), -1);
    const { dates, capped } = dueDates(item, since, today);
    if (dates.length === 0) return { pending: [], existing: [], capped };
    const booked = new Set(await this.repo.getGeneratedDates(item.id, dates[0], dates[dates.length - 1]));
    return {
      pending: dates.filter((d) => !booked.has(d)),
      existing: dates.filter((d) => booked.has(d)),
      capped,
    };
  }

  // ─── Preview ───────────────────────────────────────────────────────────

  /**
   * Preview what would be generated without creating anything.
   * Returns items with their pending dates and already-generated dates.
   */
  async previewGeneration(): Promise<{ items: GenerationPreviewItem[]; capped: boolean }> {
    const today = todayLocalISO();
    const items: GenerationPreviewItem[] = [];
    let capped = false;

    for (const item of await this.repo.getActive()) {
      const { pending, existing, capped: itemCapped } = await this._pendingDates(item, today);
      capped ||= itemCapped;
      items.push({
        itemId: item.id,
        itemName: item.name,
        categoryName: item.category_name ?? '',
        amount: item.amount,
        paymentMethod: item.payment_method ?? 'cash',
        dates: pending,
        alreadyGenerated: existing,
        type: item.amount_type,
      });
    }

    return { items, capped };
  }

  // ─── Generate ──────────────────────────────────────────────────────────

  /**
   * Generate expense entries for active recurring items.
   * - Daily items: one entry per day (capped at 90 days backfill).
   * - Monthly items: one entry per due day that has passed.
   * @param itemIds — optional filter: only generate for these recurring item IDs
   */
  async generateForMissedDays(userId: number, itemIds?: number[]): Promise<number> {
    // Earlier versions booked everything a day early. Until the one-time
    // correction has moved those entries, the next one would be a duplicate.
    if (!await this.settingsRepo.get(CORRECTION_FLAG)) {
      console.warn('[RecurringExpenses] Waiting for the correction of past records; nothing booked.');
      return 0;
    }
    if (await this.clock?.getDoubt()) return 0; // or years of rent would be booked with a clock that is ahead
    const today = todayLocalISO();
    return await this.repo.inTransaction(async () => {
      let count = 0;
      for (const item of await this.repo.getActive()) {
        if (itemIds && itemIds.length > 0 && !itemIds.includes(item.id)) continue;
        for (const date of (await this._pendingDates(item, today)).pending) {
          await this.expenseRepo.create(
            {
              category_id: item.category_id,
              amount: item.amount,
              description: `[Auto] ${item.name}`,
              expense_date: date,
              payment_method: item.payment_method ?? 'cash',
              is_recurring: 1,
              recurring_expense_id: item.id,
            },
            userId,
            null,
          );
          count++;
        }
      }
      return count;
    });
  }
}
