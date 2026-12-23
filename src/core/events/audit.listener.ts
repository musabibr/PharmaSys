/**
 * Audit listener — subscribes to entity:mutated and auth:event events
 * and auto-writes audit log entries. This replaces the 40+ manual
 * logAudit() calls scattered throughout the original database.js.
 *
 * Services usually emit inside a transaction. With `base` the entry is then
 * written as the last step of that transaction (atCommit): what happened and
 * the record of it are saved together, and neither is if it fails. An entry
 * that can't be written is reported and never holds up the work itself.
 */

import type { EventBus } from './event-bus';
import type { IAuditRepository, IBaseRepository } from '../types/repositories';

export class AuditListener {
  private _failureCount = 0;

  constructor(
    private readonly eventBus: EventBus,
    private readonly auditRepo: IAuditRepository,
    private readonly base?: IBaseRepository
  ) {
    this._subscribe();
  }

  private _logSafe(fn: () => Promise<void>, eventType: string): void {
    const write = async () => {
      try {
        await fn();
        this._failureCount = 0;
      } catch (error) {
        this._failureCount++;
        console.error('[AuditListener] Failed to log event', {
          type: eventType,
          failure: this._failureCount,
          reason: error instanceof Error ? error.message : String(error),
        });
      }
    };

    if (this.base) this.base.atCommit(write);
    else void write();
  }

  private _subscribe(): void {
    this.eventBus.on('entity:mutated', (event) => {
      this._logSafe(() => {
        return this.auditRepo.log(
          event.userId,
          event.action,
          event.table,
          event.recordId,
          event.oldValues ?? null,
          event.newValues ?? null
        );
      }, event.action);
    });

    this.eventBus.on('auth:event', (event) => {
      this._logSafe(() => {
        return this.auditRepo.log(
          event.userId,
          event.action.toUpperCase(),
          'users',
          event.userId,
          null,
          { username: event.username, ...(event.metadata ?? {}) }
        );
      }, `auth:${event.action}`);
    });

    this.eventBus.on('transaction:created', (event) => {
      this._logSafe(() => {
        return this.auditRepo.log(
          event.userId,
          `${event.transactionType.toUpperCase()}_CREATED`,
          'transactions',
          event.transactionId,
          null,
          {
            total_amount: event.totalAmount,
            shift_id: event.shiftId,
            item_count: event.itemCount,
          }
        );
      }, `transaction:${event.transactionType}`);
    });

    this.eventBus.on('shift:changed', (event) => {
      this._logSafe(() => {
        return this.auditRepo.log(
          event.userId,
          `SHIFT_${event.action.toUpperCase()}`,
          'shifts',
          event.shiftId,
          null,
          {
            opening_amount: event.openingAmount,
            expected_cash: event.expectedCash,
            actual_cash: event.actualCash,
            variance: event.variance,
          }
        );
      }, `shift:${event.action}`);
    });
  }
}
