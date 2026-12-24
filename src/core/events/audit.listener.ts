/**
 * Audit listener — writes the audit log from two events: `entity:mutated` and
 * `auth:event`. The others (`transaction:created`, `shift:changed`,
 * `stock:changed`) tell listeners that something happened; the change itself
 * is always in an `entity:mutated` as well, and is not logged a second time.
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
          event.targetUserId ?? event.userId,
          null,
          { username: event.username }
        );
      }, `auth:${event.action}`);
    });
  }
}
