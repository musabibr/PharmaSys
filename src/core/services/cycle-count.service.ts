import type { CycleCountRepository } from '../repositories/sql/cycle-count.repository';
import type { BatchRepository } from '../repositories/sql/batch.repository';
import type { EventBus } from '../events/event-bus';
import type { Batch, BatchStatus, CycleCount, CycleCountItem } from '../types/models';
import { NotFoundError, BusinessRuleError } from '../types/errors';
import { isExpired } from '../common/expiry';
import { Validate } from '../common/validation';

export class CycleCountService {
  constructor(
    private readonly repo: CycleCountRepository,
    private readonly batchRepo: BatchRepository,
    private readonly bus: EventBus
  ) {}

  async getAll(): Promise<CycleCount[]> {
    return await this.repo.getAll();
  }

  async getById(id: number): Promise<CycleCount> {
    const cc = await this.repo.getById(id);
    if (!cc) throw new NotFoundError('CycleCount', id);
    return cc;
  }

  async create(data: { name: string; assigned_to?: number; notes?: string }, userId: number): Promise<CycleCount> {
    const name = Validate.requiredString(data.name, 'Name', 200);
    const id = await this.repo.create({ ...data, name, created_by: userId });
    this.bus.emit('entity:mutated', {
      action: 'CREATE_CYCLE_COUNT', table: 'cycle_counts',
      recordId: id, userId, newValues: data
    });
    return await this.getById(id);
  }

  async start(id: number, userId: number, productIds?: number[]): Promise<CycleCount> {
    const cc = await this.getById(id);
    if (cc.status !== 'pending') throw new BusinessRuleError('Only pending cycle counts can be started');

    // Resolve which products to count.
    let productIdList: number[];
    if (productIds && productIds.length > 0) {
      productIdList = [...new Set(productIds)];
    } else {
      // No scope → every product that currently has active, non-expired, in-stock batches.
      productIdList = await this.batchRepo.getProductIdsInStock();
    }

    // PRODUCT-LEVEL: one count row per product, expected = sum of its live batch quantities.
    // The stock count is total-based (e.g. "3 boxes + 2 strips"); the per-batch distribution
    // of any variance happens at apply time in complete(). It only shows what to expect; the
    // variance is measured when the item is counted. A selected product always gets a
    // row even if it has no batches (expected 0), so nothing the user picks goes missing.
    const batches = await this.batchRepo.getBatchesForProducts(productIdList);
    const totals = new Map<number, number>();
    for (const pid of productIdList) totals.set(pid, 0);
    for (const b of batches) totals.set(b.product_id, (totals.get(b.product_id) ?? 0) + b.quantity_base);

    const items = productIdList.map(pid => ({
      cycle_count_id: id,
      product_id: pid,
      batch_id: null,
      expected_quantity: totals.get(pid) ?? 0,
    }));

    await this.repo.inTransaction(async () => {
      await this.repo.addItems(items);
      await this.repo.updateStatus(id, 'in_progress', 'started_at');
    });

    this.bus.emit('entity:mutated', {
      action: 'START_CYCLE_COUNT', table: 'cycle_counts',
      recordId: id, userId, newValues: { status: 'in_progress' }
    });

    return await this.getById(id);
  }

  async recordCount(itemId: number, counted_quantity: number, userId: number): Promise<void> {
    if (!Number.isInteger(counted_quantity) || counted_quantity < 0) {
      throw new BusinessRuleError('Counted quantity must be a non-negative integer');
    }

    const item = await this.repo.getItemById(itemId);
    if (!item) throw new NotFoundError('CycleCountItem', itemId);
    if (item.count_status !== 'in_progress') {
      throw new BusinessRuleError('This stock count is completed, so its quantities can no longer be changed.');
    }

    // The shop keeps selling while the shelves are counted, so the count is
    // compared with the stock at this moment. Measured against the stock at the
    // start, earlier sales look like a loss; at the end, later sales look like
    // stock that was found, and completing the count would add it.
    const system_quantity = await this._liveStock(item.product_id);
    const variance = counted_quantity - system_quantity;

    await this.repo.updateItemCount(itemId, counted_quantity, system_quantity, variance);

    this.bus.emit('entity:mutated', {
      action: 'RECORD_CYCLE_COUNT_ITEM', table: 'cycle_count_items',
      recordId: itemId, userId, newValues: { counted_quantity, system_quantity, variance }
    });
  }

  async complete(id: number, applyAdjustments: boolean, userId: number): Promise<CycleCount> {
    await this.repo.inTransaction(async () => {
      // Read inside the transaction: of two people ending it at once, only the first may book it.
      const cc = await this.getById(id);
      if (cc.status !== 'in_progress') throw new BusinessRuleError('Only in_progress cycle counts can be completed');
      await this.repo.updateStatus(id, 'completed', 'completed_at');

      if (applyAdjustments && cc.items) {
        // Guard: ensure all items have been counted before applying adjustments
        const uncounted = cc.items.filter(i => i.status === 'pending');
        if (uncounted.length > 0) {
          throw new BusinessRuleError(
            `Cannot apply adjustments: ${uncounted.length} item(s) have not been counted yet. Count all items or complete without adjustments.`
          );
        }

        for (const item of cc.items) {
          if (item.status !== 'counted' || item.counted_quantity == null) continue;
          // Items counted before system_quantity was recorded are compared with
          // today's stock, as they always were.
          const system = item.system_quantity ?? await this._liveStock(item.product_id);
          await this._applyVariance(item, item.counted_quantity - system, cc.name, userId);
        }
      }
    });

    this.bus.emit('entity:mutated', {
      action: 'COMPLETE_CYCLE_COUNT', table: 'cycle_counts',
      recordId: id, userId, newValues: { status: 'completed' }
    });

    return await this.getById(id);
  }

  /** What the system says is on the shelf: everything not sold out, quarantined stock included. */
  private async _liveStock(productId: number): Promise<number> {
    const batches = await this.batchRepo.getBatchesForProducts([productId]);
    return batches.reduce((sum, b) => sum + b.quantity_base, 0);
  }

  /**
   * Book the difference a count found, as a change to whatever the stock is now: sales made
   * since the count don't alter it. Shortages come off the oldest-expiry batch first (FIFO).
   * Each per-batch change is recorded as a correction adjustment, so the reconciliation ledger
   * stays in sync.
   */
  private async _applyVariance(item: CycleCountItem, delta: number, ccName: string, userId: number): Promise<void> {
    const productId = item.product_id;
    const change = async (batch: Batch, removed: number, status: BatchStatus) => {
      const ok = await this.batchRepo.updateQuantityOptimistic(batch.id, batch.quantity_base - removed, status, batch.version);
      if (!ok) throw new BusinessRuleError(`Batch ${batch.id} was modified concurrently. Please retry the count.`);
      await this.batchRepo.insertAdjustment({
        product_id: productId, batch_id: batch.id, quantity_base: removed,
        reason: `Stock count (${ccName})`, type: 'correction', user_id: userId,
      });
    };

    if (delta < 0) {
      let toRemove = -delta;
      for (const batch of await this.batchRepo.getBatchesForProducts([productId])) { // oldest expiry first
        const take = Math.min(batch.quantity_base, toRemove);
        if (take <= 0) continue;
        await change(batch, take, take === batch.quantity_base ? 'sold_out' : batch.status);
        toRemove -= take;
      }
    } else if (delta > 0) {
      const target = await this._batchForFoundStock(productId);
      if (!target) {
        throw new BusinessRuleError(
          `Counted ${item.counted_quantity} of "${item.product_name}", but it has no batch to add them to. ` +
          'Add a batch for it, then count it again.'
        );
      }
      await change(target, -delta, target.status === 'sold_out' ? (isExpired(target.expiry_date) ? 'quarantine' : 'active') : target.status);
    }
  }

  /** Found stock goes to the longest-dated batch on sale, else a quarantined one, else one that was sold out. */
  private async _batchForFoundStock(productId: number): Promise<Batch | undefined> {
    const batches = await this.batchRepo.getByProduct(productId); // oldest expiry first
    const last = (status: BatchStatus) => batches.filter((b) => b.status === status).pop();
    return last('active') ?? last('quarantine') ?? last('sold_out');
  }
}
