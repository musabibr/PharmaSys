import type { CountItemRow, CycleCountRepository } from '../repositories/sql/cycle-count.repository';
import type { BatchRepository } from '../repositories/sql/batch.repository';
import type { EventBus } from '../events/event-bus';
import type {
  Batch, BatchStatus, CountableProduct, CountEntry, CreateCycleCountInput, CycleCount, CycleCountItem, CycleCountSummary,
} from '../types/models';
import type { MutationAction } from '../types/events';
import { BusinessRuleError, ConflictError, NotFoundError, ValidationError } from '../types/errors';
import { baseUnitCost, stockCost } from '../common/batch-prices';
import { isExpired } from '../common/expiry';
import { Money } from '../common/money';
import { Validate } from '../common/validation';

/** Product names a message lists before it stops with "…". */
const NAMES_SHOWN = 10;

/**
 * Stock counts, one row per product: the shelves are counted in packs and small
 * units, whatever batch they are from. The shop keeps selling meanwhile, so
 * every row is compared with the stock at the moment it is counted.
 */
export class CycleCountService {
  constructor(
    private readonly repo: CycleCountRepository,
    private readonly batchRepo: BatchRepository,
    private readonly bus: EventBus
  ) {}

  async getAll(): Promise<CycleCountSummary[]> {
    return await this.repo.getAll();
  }

  async getById(id: number): Promise<CycleCount> {
    const cc = await this.repo.getById(id);
    if (!cc) throw new NotFoundError('CycleCount', id);
    return cc;
  }

  /** What there is to count, to choose from when a count is started. */
  async getProducts(): Promise<CountableProduct[]> {
    return await this.repo.getCountableProducts();
  }

  /** A new count. With products, or an empty list to add them while counting, it starts at once. */
  async create(data: CreateCycleCountInput, userId: number): Promise<CycleCount> {
    const name = Validate.requiredString(data.name, 'Name', 200);
    const notes = Validate.optionalString(data.notes, 'Notes', 500);
    const productIds = data.product_ids && this._productIds(data.product_ids);

    const id = await this.repo.inTransaction(async () => {
      const newId = await this.repo.create({ name, notes, assigned_to: data.assigned_to, created_by: userId });
      const products = productIds && await this._begin(newId, productIds);
      this._announce('CREATE_CYCLE_COUNT', newId, userId, {
        name, notes, ...(data.assigned_to && { assigned_to: data.assigned_to }), ...(productIds && { status: 'in_progress', item_count: products }),
      });
      return newId;
    });
    return await this.getById(id);
  }

  /** Start a count that was created without products. Without a list it covers everything in stock. */
  async start(id: number, userId: number, productIds?: number[]): Promise<CycleCount> {
    const chosen = productIds?.length ? this._productIds(productIds) : null;
    await this.repo.inTransaction(async () => {
      const cc = await this._head(id);
      if (cc.status !== 'pending') throw new BusinessRuleError('This stock count has already been started.');
      const products = await this._begin(id, chosen ?? (await this.getProducts()).filter((p) => p.on_hand > 0).map((p) => p.id));
      this._announce('START_CYCLE_COUNT', id, userId, { status: 'in_progress', item_count: products });
    });
    return await this.getById(id);
  }

  /** Add products to an open count, such as one that turned up on the shelf. Returns their rows, also of those it already had. */
  async addProducts(id: number, productIds: number[], userId: number): Promise<CycleCountItem[]> {
    const ids = this._productIds(productIds);
    return await this.repo.inTransaction(async () => {
      this._requireOpen(await this._head(id));
      const added = await this.repo.addProducts(id, ids);
      const items = await this.repo.getItems(id, ids);
      if (items.length === 0) throw new NotFoundError('Product', ids[0]);
      if (added > 0) this._announce('ADD_CYCLE_COUNT_PRODUCTS', id, userId, { product_ids: ids });
      return items;
    });
  }

  /**
   * Save what is on the shelf, or with `add` what was found in another place.
   * Compared with the stock at this moment: measured against the stock at the
   * start, earlier sales look like a loss; at the end, later sales look like
   * stock that was found, and completing the count would add it.
   */
  async recordCount(itemId: number, quantity: number, userId: number, { add = false, known }: CountEntry = {}): Promise<CycleCountItem> {
    if (!Number.isInteger(quantity) || quantity < 0) {
      throw new BusinessRuleError('Counted quantity must be a non-negative integer');
    }
    return await this.repo.inTransaction(async () => {
      const item = await this._openItem(itemId);
      if (!add && known !== undefined && item.counted_at && item.counted_at > (known ?? '')) {
        throw new ConflictError('Someone else has counted this product meanwhile.');
      }
      const counted_quantity = quantity + (add ? item.counted_quantity ?? 0 : 0);
      const { quantity: system_quantity, unit_cost } = await this._onHand(item);
      await this.repo.saveCount(itemId, { counted_quantity, system_quantity, unit_cost, counted_by: userId });
      this.bus.emit('entity:mutated', {
        action: 'RECORD_CYCLE_COUNT_ITEM', table: 'cycle_count_items', recordId: itemId, userId,
        ...(item.counted_quantity !== null && { oldValues: { counted_quantity: item.counted_quantity } }),
        newValues: { product_id: item.product_id, counted_quantity, system_quantity, variance: counted_quantity - system_quantity },
      });
      return (await this.repo.getItemById(itemId))!;
    });
  }

  /** Take back what was entered for a product: it still has to be counted. */
  async clearCount(itemId: number, userId: number): Promise<CycleCountItem> {
    return await this.repo.inTransaction(async () => {
      const item = await this._openItem(itemId);
      await this.repo.clearCount(itemId);
      this.bus.emit('entity:mutated', {
        action: 'CLEAR_CYCLE_COUNT_ITEM', table: 'cycle_count_items', recordId: itemId, userId,
        oldValues: { product_id: item.product_id, counted_quantity: item.counted_quantity },
      });
      return (await this.repo.getItemById(itemId))!;
    });
  }

  /**
   * End a count. `applyAdjustments` books the differences it found; products
   * nobody counted keep their stock, and only pass with `skipUncounted`.
   */
  async complete(id: number, applyAdjustments: boolean, userId: number, skipUncounted = false): Promise<CycleCount> {
    await this.repo.inTransaction(async () => {
      const cc = await this.getById(id);
      this._requireOpen(cc);
      const items = cc.items ?? [];
      const counted = items.filter((i) => i.status === 'counted' && i.counted_quantity !== null);

      if (applyAdjustments) {
        const uncounted = items.length - counted.length;
        if (uncounted > 0 && !skipUncounted) {
          throw new BusinessRuleError(
            `Cannot apply adjustments: ${uncounted} item(s) have not been counted yet. Count all items or complete without adjustments.`
          );
        }
        await this._book(counted, cc.name, userId);
      }
      await this.repo.close(id, 'completed', applyAdjustments);
      this._announce('COMPLETE_CYCLE_COUNT', id, userId, {
        status: 'completed', adjusted: applyAdjustments, item_count: counted.length,
        differences: counted.filter((i) => i.variance).length,
      });
    });
    return await this.getById(id);
  }

  /** End a count that isn't wanted after all. The stock stays as it is. */
  async cancel(id: number, userId: number): Promise<CycleCount> {
    await this.repo.inTransaction(async () => {
      const cc = await this._head(id);
      if (cc.status !== 'pending') this._requireOpen(cc);
      await this.repo.close(id, 'cancelled', false);
      this._announce('CANCEL_CYCLE_COUNT', id, userId, { status: 'cancelled' });
    });
    return await this.getById(id);
  }

  private _announce(action: MutationAction, id: number, userId: number, newValues: Record<string, unknown>): void {
    this.bus.emit('entity:mutated', { action, table: 'cycle_counts', recordId: id, userId, newValues });
  }

  private _productIds(ids: unknown): number[] {
    if (!Array.isArray(ids)) throw new ValidationError('Product ids are required', 'product_ids');
    return [...new Set(ids.map((id) => Validate.id(id, 'Product')))];
  }

  private async _begin(id: number, productIds: number[]): Promise<number> {
    await this.repo.markStarted(id);
    return await this.repo.addProducts(id, productIds);
  }

  private async _head(id: number): Promise<CycleCount> {
    const cc = await this.repo.getHead(id);
    if (!cc) throw new NotFoundError('CycleCount', id);
    return cc;
  }

  private _requireOpen({ status }: { status: CycleCount['status'] }): void {
    if (status === 'pending') throw new BusinessRuleError('Start this stock count first.');
    if (status !== 'in_progress') throw new BusinessRuleError('This stock count is closed, so it can no longer be changed.');
  }

  private async _openItem(itemId: number): Promise<CountItemRow> {
    const item = await this.repo.getItemById(itemId);
    if (!item) throw new NotFoundError('CycleCountItem', itemId);
    this._requireOpen({ status: item.count_status });
    return item;
  }

  /**
   * What the system says is on the shelf, quarantined stock included, and what a
   * base unit of it cost: the average, or the latest batch's when nothing is left.
   */
  private async _onHand(item: { product_id: number }): Promise<{ quantity: number; unit_cost: number }> {
    const batches = await this.batchRepo.getByProduct(item.product_id);
    const packSize = batches[0]?.conversion_factor ?? 1;
    const live = batches.filter((b) => b.status !== 'sold_out');
    const quantity = live.reduce((sum, b) => sum + b.quantity_base, 0);
    const last = batches[batches.length - 1];
    const unit_cost = quantity > 0
      ? live.reduce((sum, b) => sum + stockCost(b, packSize), 0) / quantity
      : last ? baseUnitCost(last, packSize) : 0;
    return { quantity, unit_cost: Money.roundCost(unit_cost) };
  }

  /** Book what the count found, as changes to whatever the stock is now: sales made since don't alter them. */
  private async _book(counted: CycleCountItem[], ccName: string, userId: number): Promise<void> {
    const withoutBatch: string[] = [];
    for (const item of counted) {
      // Rows counted before system_quantity was recorded are compared with today's stock, as they always were.
      const system = item.system_quantity ?? (await this._onHand(item)).quantity;
      const booked = await this._applyVariance(item.product_id, item.counted_quantity! - system, ccName, userId);
      if (!booked) withoutBatch.push(item.product_name ?? `#${item.product_id}`);
    }
    if (withoutBatch.length > 0) {
      const names = withoutBatch.slice(0, NAMES_SHOWN).join(', ') + (withoutBatch.length > NAMES_SHOWN ? ' …' : '');
      throw new BusinessRuleError(
        `The stock you counted has no batch to go to: ${names}. Add a batch for each of these products, then count them again.`
      );
    }
  }

  /**
   * Shortages come off the oldest-expiry batch first (FIFO). Each change of a batch is
   * recorded as a correction, so the reconciliation ledger stays in step with the stock.
   * False when stock was found but there is no batch to add it to.
   */
  private async _applyVariance(productId: number, delta: number, ccName: string, userId: number): Promise<boolean> {
    if (delta === 0) return true;
    const change = async (batch: Batch, removed: number, status: BatchStatus) => {
      const ok = await this.batchRepo.updateQuantityOptimistic(batch.id, batch.quantity_base - removed, status, batch.version);
      if (!ok) throw new BusinessRuleError(`Batch ${batch.id} was modified concurrently. Please retry the count.`);
      await this.batchRepo.insertAdjustment({
        product_id: productId, batch_id: batch.id, quantity_base: removed,
        reason: `Stock count (${ccName})`, type: 'correction', user_id: userId,
      });
    };

    const batches = await this.batchRepo.getByProduct(productId); // oldest expiry first
    if (delta < 0) {
      let toRemove = -delta;
      for (const batch of batches) {
        const take = batch.status === 'sold_out' ? 0 : Math.min(batch.quantity_base, toRemove);
        if (take <= 0) continue;
        await change(batch, take, take === batch.quantity_base ? 'sold_out' : batch.status);
        toRemove -= take;
      }
      return true;
    }
    // Found stock goes to the longest-dated batch on sale, else a quarantined one, else one that was sold out.
    const last = (status: BatchStatus) => batches.filter((b) => b.status === status).pop();
    const target = last('active') ?? last('quarantine') ?? last('sold_out');
    if (!target) return false;
    await change(target, -delta, target.status === 'sold_out' ? (isExpired(target.expiry_date) ? 'quarantine' : 'active') : target.status);
    return true;
  }
}
