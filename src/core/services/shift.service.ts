import type { ShiftRepository }   from '../repositories/sql/shift.repository';
import type { BaseRepository }    from '../repositories/sql/base.repository';
import type { EventBus }           from '../events/event-bus';
import type {
  Shift, ShiftFilters, ShiftExpectedCash, ShiftReport,
  PaginatedResult, VarianceType, UserRole,
} from '../types/models';
import { Validate }                from '../common/validation';
import { NotFoundError, ValidationError, InternalError, ConflictError } from '../types/errors';
import { Money }                   from '../common/money';

export class ShiftService {
  constructor(
    private readonly repo: ShiftRepository,
    private readonly bus:  EventBus,
    private readonly base?: BaseRepository
  ) {}

  /**
   * A5: expected_cash is read across several queries and then written by a
   * separate UPDATE. A sale committing between any of them is absent from
   * expected_cash but present in the drawer, so the shift closes short by
   * exactly that sale with nothing on screen explaining it. Running the read
   * and the write as one unit removes the window. `base` is optional so
   * existing constructions keep working; without it this degrades to the old
   * (still status-guarded) behaviour rather than failing.
   */
  private async _atomically<T>(fn: () => Promise<T>): Promise<T> {
    return this.base ? await this.base.inTransaction(fn) : await fn();
  }

  async getCurrent(userId: number): Promise<Shift | undefined> {
    Validate.id(userId, 'User');
    return await this.repo.getCurrent(userId);
  }

  async getById(id: number): Promise<Shift> {
    Validate.id(id);
    const shift = await this.repo.getById(id);
    if (!shift) throw new NotFoundError('Shift', id);
    return shift;
  }

  async getAll(filters: ShiftFilters = {}): Promise<PaginatedResult<Shift>> {
    return await this.repo.getAll(filters);
  }

  async open(userId: number, openingAmount: number): Promise<Shift> {
    Validate.id(userId, 'User');

    const existing = await this.repo.findOpenByUser(userId);
    if (existing) {
      throw new ValidationError(
        'You already have an open shift. Please close it before opening a new one.',
        'shift'
      );
    }

    const amount = Money.round(Validate.nonNegativeNumber(openingAmount, 'Opening amount'));
    const result = await this.repo.open(userId, amount);

    const newShiftId = result.lastInsertRowid as number;
    this.bus.emit('shift:changed', {
      action: 'opened', shiftId: newShiftId, userId, openingAmount: amount,
    });
    this.bus.emit('entity:mutated', {
      action: 'OPEN_SHIFT', table: 'shifts',
      recordId: newShiftId, userId,
      newValues: { opening_amount: amount },
    });

    const shift = await this.repo.getById(newShiftId);
    if (!shift) throw new InternalError('Failed to retrieve opened shift');
    return shift;
  }

  async updateOpeningAmount(shiftId: number, newAmount: number, userId: number, userRole?: string, reason?: string): Promise<Shift> {
    Validate.id(shiftId);
    const shift = await this.repo.getById(shiftId);
    if (!shift) throw new NotFoundError('Shift', shiftId);

    if (userRole !== 'admin') {
      // Non-admin: own shift only, today only, reason required
      if (shift.user_id !== userId) {
        throw new ValidationError('You can only edit your own shift', 'shift');
      }
      const n = new Date();
      const today = `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`;
      const shiftDate = shift.opened_at?.slice(0, 10);
      if (shiftDate !== today) {
        throw new ValidationError("You can only edit today's shift", 'shift');
      }
      if (!reason || reason.trim().length === 0) {
        throw new ValidationError('A reason is required when editing shift opening amount', 'reason');
      }
    }

    const amount = Money.round(Validate.nonNegativeNumber(newAmount, 'Opening amount'));
    const oldAmount = shift.opening_amount;

    await this.repo.updateOpeningAmount(shiftId, amount);

    this.bus.emit('entity:mutated', {
      action: 'UPDATE_OPENING_AMOUNT',
      table: 'shifts',
      recordId: shiftId,
      userId,
      oldValues: { opening_amount: oldAmount },
      newValues: { opening_amount: amount, reason: reason ?? null },
    });

    const updated = await this.repo.getById(shiftId);
    if (!updated) throw new InternalError('Failed to retrieve updated shift');
    return updated;
  }

  async close(
    shiftId: number,
    actualCash: number,
    notes: string | null,
    userId: number,
    userRole?: UserRole
  ): Promise<Shift> {
    Validate.id(shiftId);

    const shift = await this.repo.getById(shiftId);
    if (!shift) throw new NotFoundError('Shift', shiftId);
    if (shift.status !== 'open') {
      throw new ValidationError('Shift is already closed', 'shift');
    }
    // Owners can close their own shift; admins may close any shift (otherwise an admin
    // hitting the normal close endpoint is wrongly rejected and must know about forceClose).
    if (shift.user_id !== userId && userRole !== 'admin') {
      throw new ValidationError('You can only close your own shift', 'shift');
    }

    const actual   = Money.round(Validate.nonNegativeNumber(actualCash, 'Actual cash'));

    const { expected, variance, varianceType } = await this._atomically(async () => {
      const expected = await this.repo.getExpectedCash(shiftId);
      const variance = Money.subtract(actual, expected.expected_cash);
      const varianceType: VarianceType =
        variance > 0 ? 'overage'
        : variance < 0 ? 'shortage'
        : 'balanced';

      const changed = await this.repo.close(shiftId, {
        expected_cash: expected.expected_cash,
        actual_cash:   actual,
        variance:      variance,
        variance_type: varianceType,
        notes:         notes ?? null,
      });
      if (changed === 0) {
        throw new ConflictError('This shift was closed by someone else while you were counting. Reload and check the figures.');
      }
      return { expected, variance, varianceType };
    });

    this.bus.emit('shift:changed', {
      action: 'closed', shiftId, userId,
      actualCash: actual,
      expectedCash: expected.expected_cash,
      variance,
    });
    this.bus.emit('entity:mutated', {
      action: 'CLOSE_SHIFT', table: 'shifts',
      recordId: shiftId, userId,
      newValues: { expected_cash: expected.expected_cash, actual_cash: actual, variance, variance_type: varianceType },
    });

    const closed = await this.repo.getById(shiftId);
    if (!closed) throw new InternalError('Failed to retrieve closed shift');
    return closed;
  }

  async getExpectedCash(shiftId: number): Promise<ShiftExpectedCash> {
    Validate.id(shiftId);
    if (!await this.repo.getById(shiftId)) throw new NotFoundError('Shift', shiftId);
    return await this.repo.getExpectedCash(shiftId);
  }

  async getReport(shiftId: number): Promise<ShiftReport> {
    Validate.id(shiftId);
    const report = await this.repo.getReport(shiftId);
    if (!report) throw new NotFoundError('Shift', shiftId);
    return report;
  }

  async getLastClosedCash(): Promise<number> {
    return await this.repo.getLastClosedCash();
  }

  /**
   * Get real-time expected cash for a shift (current drawer balance).
   * This calculates the theoretical cash that should be in the drawer right now.
   */
  async getCurrentExpectedCash(shiftId: number): Promise<number> {
    Validate.id(shiftId);
    const shift = await this.repo.getById(shiftId);
    if (!shift) throw new NotFoundError('Shift', shiftId);
    if (shift.status !== 'open') {
      throw new ValidationError('Shift is not open', 'shift');
    }
    const expected = await this.repo.getExpectedCash(shiftId);
    return expected.expected_cash;
  }

  /**
   * Admin-only: force-close any user's shift (e.g. stale or orphaned shifts).
   */
  async forceClose(
    shiftId: number,
    actualCash: number,
    notes: string | null,
    adminUserId: number
  ): Promise<Shift> {
    Validate.id(shiftId);

    const shift = await this.repo.getById(shiftId);
    if (!shift) throw new NotFoundError('Shift', shiftId);
    if (shift.status !== 'open') {
      throw new ValidationError('Shift is already closed', 'shift');
    }

    const actual   = Money.round(Validate.nonNegativeNumber(actualCash, 'Actual cash'));

    const { expected, variance, varianceType } = await this._atomically(async () => {
      const expected = await this.repo.getExpectedCash(shiftId);
      const variance = Money.subtract(actual, expected.expected_cash);
      const varianceType: VarianceType =
        variance > 0 ? 'overage'
        : variance < 0 ? 'shortage'
        : 'balanced';

      const changed = await this.repo.close(shiftId, {
        expected_cash: expected.expected_cash,
        actual_cash:   actual,
        variance:      variance,
        variance_type: varianceType,
        notes:         notes ?? 'Force-closed by admin',
      });
      if (changed === 0) {
        throw new ConflictError('This shift was closed by someone else. Reload and check the figures.');
      }
      return { expected, variance, varianceType };
    });

    this.bus.emit('shift:changed', {
      action: 'closed', shiftId, userId: adminUserId,
      actualCash: actual,
      expectedCash: expected.expected_cash,
      variance,
    });
    this.bus.emit('entity:mutated', {
      action: 'FORCE_CLOSE_SHIFT', table: 'shifts',
      recordId: shiftId, userId: adminUserId,
      newValues: { expected_cash: expected.expected_cash, actual_cash: actual, variance, variance_type: varianceType, original_user_id: shift.user_id },
    });

    const closed = await this.repo.getById(shiftId);
    if (!closed) throw new InternalError('Failed to retrieve closed shift');
    return closed;
  }

  /**
   * Auto-close shifts that have been open longer than maxAgeHours.
   * Closes with actual_cash = expected_cash (balanced variance).
   * Returns count of shifts closed.
   */
  async autoCloseStale(maxAgeHours: number = 24): Promise<number> {
    const staleShifts = await this.repo.findStaleShifts(maxAgeHours);
    let count = 0;

    for (const shift of staleShifts) {
      try {
        const expected = await this._atomically(async () => {
          const expected = await this.repo.getExpectedCash(shift.id);

          // Auto-close with actual=expected, variance=0.
          // Using NULL breaks SUM() aggregations in reports.
          // Notes flag it as requiring manual audit.
          const changed = await this.repo.close(shift.id, {
            expected_cash: expected.expected_cash,
            actual_cash:   expected.expected_cash,
            variance:      0,
            variance_type: 'balanced',
            notes:         'Auto-closed: shift exceeded ' + maxAgeHours + ' hours. Cash was not counted — manual audit required.',
          });
          // Someone closed it manually between the scan and now — that close
          // is the authoritative one; skip rather than overwrite it.
          if (changed === 0) throw new ConflictError('Shift already closed');
          return expected;
        });

        this.bus.emit('shift:changed', {
          action: 'closed', shiftId: shift.id, userId: shift.user_id,
          // Auto-close persists actual_cash = expected_cash; emit the same value so
          // listeners (audit/reporting) record what was actually written.
          actualCash: expected.expected_cash,
          expectedCash: expected.expected_cash,
          variance: 0,
        });
        // Nobody closed it, and nobody counted.
        this.bus.emit('entity:mutated', {
          action: 'AUTO_CLOSE_SHIFT', table: 'shifts',
          recordId: shift.id, userId: null,
          newValues: { expected_cash: expected.expected_cash, original_user_id: shift.user_id },
        });

        count++;
      } catch {
        // Log but don't fail — other stale shifts should still be processed
      }
    }

    return count;
  }
}
