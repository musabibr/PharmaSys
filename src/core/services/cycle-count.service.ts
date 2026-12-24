import type { CountItemRow, CycleCountRepository } from '../repositories/sql/cycle-count.repository';
import type { BatchService } from './batch.service';
import type { EventBus } from '../events/event-bus';
import type {
  CountableProduct, CountEntry, CreateCycleCountInput, CycleCount, CycleCountItem, CycleCountSummary, FinishCount,
} from '../types/models';
import type { MutationAction } from '../types/events';
import { BusinessRuleError, ConflictError, NotFoundError, ValidationError } from '../types/errors';
import { baseUnitCost, stockCost } from '../common/batch-prices';
import { addDaysISO, nowLocal, PAPER_LIST_DAYS, todayLocalISO } from '../common/dates';
import { Money } from '../common/money';
import { Validate } from '../common/validation';

/**
 * Stock counts, one row per product: the shelves are counted in packs and small
 * units, whatever batch they are from. The shop keeps selling meanwhile, so
 * every row is compared with the stock at the moment it was counted. Finishing
 * books the difference; it never sets the stock to the counted number, which
 * would undo every sale and delivery since. A product is in one open count at
 * a time.
 */
export class CycleCountService {
  constructor(
    private readonly repo: CycleCountRepository,
    private readonly batches: BatchService,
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

  /**
   * A new count. With products, or an empty list to add them while counting, it
   * starts at once. Products of another open count are left out.
   */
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
      const [elsewhere] = await this.repo.getOpenElsewhere(ids, id);
      if (elsewhere) {
        throw new ConflictError(`This product is already in the stock count "${elsewhere.count_name}". Count it there, or finish that one first.`);
      }
      const added = await this.repo.addProducts(id, ids);
      const items = await this.repo.getItems(id, ids);
      if (items.length === 0) throw new NotFoundError('Product', ids[0]);
      if (added > 0) this._announce('ADD_CYCLE_COUNT_PRODUCTS', id, userId, { product_ids: ids });
      return items;
    });
  }

  /**
   * Save what is on the shelf, or with `add` what was found in another place.
   * It is compared with the stock at the moment of counting. For a total from
   * several places that is the last of them; what was sold or received between
   * is kept with it, because it may be counted twice, or not at all. So it is
   * when a number replaces an earlier one: it may be a new count, or the
   * earlier one put right from memory.
   */
  async recordCount(itemId: number, quantity: number, userId: number, { add = false, known, at }: CountEntry = {}): Promise<CycleCountItem> {
    this._requireQuantity(quantity);
    const countedAt = this._countedAt(at);
    return await this.repo.inTransaction(async () => {
      const item = await this._openItem(itemId);
      if (!add) this._requireKnown(item, known);
      const before = item.counted_quantity !== null ? item : null;
      const soFar = add && before ? { quantity: before.counted_quantity!, moved: before.moved_between ?? 0 } : { quantity: 0, moved: 0 };
      const isEarlier = add && !!before && !!countedAt && countedAt < before.counted_at!;
      await this.repo.saveCount(itemId, {
        counted_quantity: quantity + soFar.quantity, unit_cost: await this._unitCost(item), counted_by: userId, moved_between: soFar.moved,
      }, isEarlier ? 'kept' : countedAt ? { at: countedAt } : 'entered');
      if (before && !isEarlier && (add || !countedAt)) {
        const { system_quantity: system, variance } = await this._item(itemId);
        const moved = system! - before.system_quantity!;
        await this.repo.saveMovedBetween(itemId, soFar.moved + moved);
        // Counted twice with the same result: there is nothing left to ask.
        if (!add && moved === 0 && quantity === before.counted_quantity) await this.repo.saveConfirmed(itemId, variance);
      }
      const saved = await this._item(itemId);
      this._announceItem('RECORD_CYCLE_COUNT_ITEM', saved, item, userId, countedAt ? { counted_at: countedAt } : {});
      return saved;
    });
  }

  /**
   * Somebody has looked at an entry again: this is what was there when it was
   * counted, whether the number was right or is corrected. The moment of
   * counting stays, unlike for a new entry.
   */
  async confirmCount(itemId: number, quantity: number, userId: number, { known }: Pick<CountEntry, 'known'> = {}): Promise<CycleCountItem> {
    this._requireQuantity(quantity);
    return await this.repo.inTransaction(async () => {
      const item = await this._openItem(itemId);
      this._requireKnown(item, known);
      if (item.status !== 'counted') throw new BusinessRuleError('This product has not been counted yet.');
      await this.repo.saveCount(itemId, { counted_quantity: quantity, unit_cost: item.unit_cost ?? 0, counted_by: userId }, 'kept');
      await this.repo.saveConfirmed(itemId, (await this._item(itemId)).variance);
      const saved = await this._item(itemId);
      this._announceItem('CONFIRM_CYCLE_COUNT_ITEM', saved, item, userId);
      return saved;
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
   * End a count. With `adjust` the stock is changed by what was found, whatever
   * it is now. Rows that can't be booked stay as they are: those the user
   * leaves out, those a later count has counted again, and found goods without
   * a batch to go to. Products nobody has counted keep their stock, or with
   * 'zero' aren't there, unless they were sold or received during the count.
   */
  async complete(id: number, { adjust, uncounted, leave_out = [] }: Partial<FinishCount> = {}, userId: number): Promise<CycleCount> {
    if (typeof adjust !== 'boolean') throw new ValidationError('This device has an older version of the app. Update it, then finish the count.', 'adjust');
    await this.repo.inTransaction(async () => {
      const cc = await this.getById(id);
      this._requireOpen(cc);
      const open = cc.items!.filter((i) => i.status === 'pending');
      if (adjust && open.length > 0 && !uncounted) {
        throw new BusinessRuleError(
          `Cannot apply adjustments: ${open.length} item(s) have not been counted yet. Count all items or complete without adjustments.`
        );
      }
      if (adjust && uncounted === 'zero') await this._recordMissing(open, userId);

      await this.repo.settleItems(id);
      const counted = (await this.repo.getItems(id)).filter((i) => i.status === 'counted');
      const booked = adjust ? await this._book(cc, counted.filter((i) => !leave_out.includes(i.id) && !i.later_count), userId) : [];
      await this.repo.markBooked(booked.map((i) => i.id));
      await this.repo.close(id, 'completed', adjust);
      this._announce('COMPLETE_CYCLE_COUNT', id, userId, {
        status: 'completed', adjusted: adjust, item_count: counted.length,
        differences: (adjust ? booked : counted).filter((i) => i.variance).length,
        ...(adjust && counted.length > booked.length && { left_out: counted.length - booked.length }),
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

  /**
   * Open a finished or cancelled count again, with everything counted so far.
   * What it has changed in stock is taken back; finishing it books it anew.
   */
  async reopen(id: number, userId: number): Promise<CycleCount> {
    await this.repo.inTransaction(async () => {
      const cc = await this.getById(id);
      if (cc.status !== 'completed' && cc.status !== 'cancelled') throw new BusinessRuleError('This stock count is open already.');
      if (cc.items!.some((i) => i.batch_id !== null)) {
        throw new BusinessRuleError('This stock count was made with an earlier version, so it cannot be opened again. Start a new one instead.');
      }
      const [elsewhere] = await this.repo.getOpenElsewhere(cc.items!.map((i) => i.product_id), id);
      if (elsewhere) {
        throw new ConflictError(`Some of its products are in the stock count "${elsewhere.count_name}" now. Finish or cancel that one first.`);
      }
      await this.repo.reopen(id);
      await this.batches.undoCount(id, `Stock count opened again (${cc.name})`, userId);
      this._announce('REOPEN_CYCLE_COUNT', id, userId, { status: 'in_progress' }, { status: cc.status, adjusted: !!cc.adjusted });
    });
    return await this.getById(id);
  }

  private _announce(action: MutationAction, id: number, userId: number, newValues: Record<string, unknown>, oldValues?: Record<string, unknown>): void {
    this.bus.emit('entity:mutated', { action, table: 'cycle_counts', recordId: id, userId, newValues, ...(oldValues && { oldValues }) });
  }

  private _announceItem(action: MutationAction, item: CycleCountItem, before: CycleCountItem, userId: number, more: Record<string, unknown> = {}): void {
    this.bus.emit('entity:mutated', {
      action, table: 'cycle_count_items', recordId: item.id, userId,
      ...(before.counted_quantity !== null && { oldValues: { counted_quantity: before.counted_quantity } }),
      newValues: {
        product_id: item.product_id, counted_quantity: item.counted_quantity, system_quantity: item.system_quantity, variance: item.variance, ...more,
      },
    });
  }

  private _productIds(ids: unknown): number[] {
    if (!Array.isArray(ids)) throw new ValidationError('Product ids are required', 'product_ids');
    return [...new Set(ids.map((id) => Validate.id(id, 'Product')))];
  }

  private async _begin(id: number, productIds: number[]): Promise<number> {
    await this.repo.markStarted(id);
    const elsewhere = new Set((await this.repo.getOpenElsewhere(productIds, id)).map((p) => p.product_id));
    return await this.repo.addProducts(id, productIds.filter((p) => !elsewhere.has(p)));
  }

  private async _head(id: number): Promise<CycleCount> {
    const cc = await this.repo.getHead(id);
    if (!cc) throw new NotFoundError('CycleCount', id);
    return cc;
  }

  private _requireOpen({ status }: { status: CycleCount['status'] }): void {
    if (status === 'pending') throw new BusinessRuleError('Start this stock count first.');
    if (status !== 'in_progress') throw new BusinessRuleError('This stock count is closed. Open it again to change it.');
  }

  private async _item(itemId: number): Promise<CountItemRow> {
    const item = await this.repo.getItemById(itemId);
    if (!item) throw new NotFoundError('CycleCountItem', itemId);
    return item;
  }

  private async _openItem(itemId: number): Promise<CountItemRow> {
    const item = await this._item(itemId);
    this._requireOpen({ status: item.count_status });
    return item;
  }

  private _requireQuantity(quantity: number): void {
    if (!Number.isInteger(quantity) || quantity < 0) {
      throw new BusinessRuleError('Counted quantity must be a non-negative integer');
    }
  }

  private _requireKnown(item: CycleCountItem, known: string | null | undefined): void {
    if (known !== undefined && item.counted_quantity !== null && item.entered_at && item.entered_at > (known ?? '')) {
      throw new ConflictError('Someone else has counted this product meanwhile.');
    }
  }

  /** The time on a paper list, or null for now. */
  private _countedAt(at: string | null | undefined): string | null {
    if (!at) return null;
    const time = `${at}:00`;
    if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(at) || isNaN(new Date(time.replace(' ', 'T')).getTime())) {
      throw new ValidationError('Enter the day and time of counting.', 'at');
    }
    if (time > nowLocal()) throw new ValidationError('The time of counting cannot be in the future.', 'at');
    if (at < addDaysISO(todayLocalISO(), -PAPER_LIST_DAYS)) {
      throw new ValidationError(`These numbers are more than ${PAPER_LIST_DAYS} days old. Please count again.`, 'at');
    }
    return time;
  }

  /** What a base unit of the stock cost on average, or of the latest batch when nothing is left. */
  private async _unitCost({ product_id }: CycleCountItem): Promise<number> {
    const batches = await this.batches.getByProduct(product_id);
    const packSize = batches[0]?.conversion_factor ?? 1;
    const live = batches.filter((b) => b.status !== 'sold_out');
    const quantity = live.reduce((sum, b) => sum + b.quantity_base, 0);
    const last = batches[batches.length - 1];
    return Money.roundCost(quantity > 0
      ? live.reduce((sum, b) => sum + stockCost(b, packSize), 0) / quantity
      : last ? baseUnitCost(last, packSize) : 0);
  }

  /**
   * Record that uncounted products aren't there. Not those whose stock has
   * changed since the count began: somebody sold or received them, so they are
   * on a shelf that was counted before. Nor those that have to be counted
   * again: they were there.
   */
  private async _recordMissing(uncounted: CycleCountItem[], userId: number): Promise<void> {
    for (const item of uncounted) {
      if (item.counted_at || !item.stock_now || item.stock_now !== item.expected_quantity) continue;
      await this.repo.saveCount(item.id, { counted_quantity: 0, unit_cost: await this._unitCost(item), counted_by: userId, entered: false });
    }
  }

  /** Change the stock by what the count found. Returns the rows it could book. */
  private async _book(cc: CycleCount, counted: CycleCountItem[], userId: number): Promise<CycleCountItem[]> {
    const booked: CycleCountItem[] = [];
    for (const item of counted) {
      const change = item.variance ?? 0;
      const note = { reason: `Stock count (${cc.name})`, cycle_count_id: cc.id };
      const noPlace = change === 0 ? 0 : await this.batches.correctStock(item.product_id, change, note, userId);
      if (change <= 0 || noPlace === 0) booked.push(item);
    }
    return booked;
  }
}
