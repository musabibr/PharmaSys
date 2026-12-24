import { randomUUID }       from 'crypto';
import type { BatchRepository } from '../repositories/sql/batch.repository';
import type { EventBus }    from '../events/event-bus';
import type { Batch }       from '../types/models';
import { diffValues }       from '../common/audit-diff';
import { BusinessRuleError, NotFoundError } from '../types/errors';

/** How long a change can be taken back with one click. Later it is corrected by hand. */
const KEPT_MS = 60 * 60_000;
const KEPT = 500;

interface Change {
  userId: number;
  at: number;
  /** What each batch was and became; one without `before` was added. */
  batches: Array<{ before?: Batch; after: Batch }>;
  adjustments: number[];
}

/** Columns that aren't put back by themselves: the quantity goes through its adjustment. */
const LEFT_OUT = ['quantity_base', 'status', 'version', 'updated_at', 'created_at', 'product_name', 'parent_unit', 'child_unit', 'conversion_factor'];

const name = (batch: Batch) => batch.batch_number || `#${batch.id}`;

/**
 * Takes back what one click did to a product's batches: added, edited, priced
 * or taken out. It compares the batches before and after, so prices that went
 * on to other batches come back too. Sales in between stay: only what the
 * change itself did is undone, and nothing that somebody has changed since.
 * Kept in memory, because "Undo" is only offered right after saving.
 */
export class BatchUndo {
  private readonly changes = new Map<string, Change>();

  constructor(
    private readonly repo: BatchRepository,
    private readonly bus: EventBus,
    private readonly reverseAdjustment: (id: number, userId: number) => Promise<void>,
  ) {}

  /** Runs `work` on batches of these products and remembers how to take it back. */
  async record<T>(productIds: number[], userId: number, work: () => Promise<T>): Promise<{ result: T; undo_id: string }> {
    const undoId = randomUUID();
    return await this.repo.inTransaction(async () => {
      const ids = [...new Set(productIds)];
      const before = new Map((await this._batchesOf(ids)).map((b) => [b.id, b]));
      const last = await this.repo.getLastAdjustmentId();
      const result = await work();
      const batches = (await this._batchesOf(ids))
        .filter((after) => after.version !== before.get(after.id)?.version)
        .map((after) => ({ before: before.get(after.id), after }));
      const adjustments = await this.repo.getAdjustmentIdsAfter(last, batches.map((b) => b.after.id));

      this.changes.set(undoId, { userId, at: Date.now(), batches, adjustments });
      if (this.changes.size > KEPT) this.changes.delete(this.changes.keys().next().value as string);
      return { result, undo_id: undoId };
    });
  }

  async undo(undoId: string, userId: number): Promise<void> {
    const change = this.changes.get(undoId);
    if (!change || change.userId !== userId || Date.now() - change.at > KEPT_MS) {
      throw new BusinessRuleError('This change can no longer be undone. Edit the batch instead.');
    }
    await this.repo.inTransaction(async () => {
      for (const id of [...change.adjustments].reverse()) await this.reverseAdjustment(id, userId);
      for (const { before, after } of change.batches) {
        if (before) await this._putBack(before, after, userId);
        else await this._remove(after, userId);
      }
    });
    this.changes.delete(undoId);
  }

  private async _batchesOf(productIds: number[]): Promise<Batch[]> {
    const lists: Batch[][] = [];
    for (const id of productIds) lists.push(await this.repo.getByProduct(id));
    return lists.flat();
  }

  private async _now(batch: Batch): Promise<Batch> {
    const now = await this.repo.getById(batch.id);
    if (!now) throw new NotFoundError('Batch', batch.id);
    return now;
  }

  private async _putBack(before: Batch, after: Batch, userId: number): Promise<void> {
    const now = await this._now(after);
    const { newValues: columns } = diffValues(
      after as unknown as Record<string, unknown>, before as unknown as Record<string, unknown>, LEFT_OUT,
    );
    for (const column of Object.keys(columns)) {
      if (now[column as keyof Batch] !== after[column as keyof Batch]) {
        throw new BusinessRuleError(`Batch "${name(now)}" was changed again since, so this can no longer be undone. Edit the batch instead.`);
      }
    }
    // Put on sale by the change, or marked sold out while it was set aside.
    if (before.status === 'quarantine' && now.status !== 'quarantine') columns.status = 'quarantine';
    if (Object.keys(columns).length === 0) return;

    await this.repo.putBack(before.id, columns);
    const { oldValues, newValues } = diffValues(now as unknown as Record<string, unknown>, columns);
    this.bus.emit('entity:mutated', { action: 'UPDATE_BATCH', table: 'batches', recordId: before.id, userId, oldValues, newValues });
  }

  private async _remove(added: Batch, userId: number): Promise<void> {
    const now = await this._now(added);
    const used = await this.repo.getBatchDeleteInfo(added.id);
    if (now.quantity_base !== added.quantity_base || used?.txn_count || used?.adj_count || await this.repo.isCountedOrInvoiced(added.id)) {
      throw new BusinessRuleError(`Batch "${name(now)}" was already sold from, counted or changed, so it can no longer be undone. Edit the batch or take it out of stock instead.`);
    }
    await this.repo.deleteBatch(added.id);
    this.bus.emit('entity:mutated', {
      action: 'DELETE_BATCH', table: 'batches', recordId: added.id, userId,
      oldValues: {
        product_name: now.product_name, batch_number: now.batch_number,
        expiry_date: now.expiry_date, quantity_base: now.quantity_base,
      },
    });
  }
}
