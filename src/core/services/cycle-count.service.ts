import type { CountItemRow, CycleCountRepository } from '../repositories/sql/cycle-count.repository';
import type { CountRoundRepository } from '../repositories/sql/count-round.repository';
import type { SettingsRepository } from '../repositories/sql/settings.repository';
import type { BatchService } from './batch.service';
import type { EventBus } from '../events/event-bus';
import type {
  CorrectedCount, CountableProduct, CountEntry, CreateCycleCountInput, CycleCount, CycleCountItem, CycleCountSummary, FinishCount, UserRole,
} from '../types/models';
import type { MutationAction } from '../types/events';
import { BusinessRuleError, ConflictError, NotFoundError, PermissionError, ValidationError } from '../types/errors';
import { baseUnitCost, stockCost } from '../common/batch-prices';
import { inTwoPlaces } from '../common/count-parts';
import { addDaysISO, nowLocal, PAPER_LIST_DAYS, todayLocalISO } from '../common/dates';
import { Money } from '../common/money';
import { numberSetting } from '../common/number-settings';
import { REASONS } from '../common/stock-check';
import { Validate } from '../common/validation';

/**
 * Stock counts, one row per product: the shelves are counted in packs and small
 * units, whatever batch they are from. The shop keeps selling meanwhile, so
 * every row is compared with the stock at the moment it was counted. Finishing
 * books the difference; it never sets the stock to the counted number, which
 * would undo every sale and delivery since. A product is in one open count at
 * a time, except that people who count together may both come across it.
 */
export class CycleCountService {
  constructor(
    private readonly repo: CycleCountRepository,
    private readonly rounds: CountRoundRepository,
    private readonly batches: BatchService,
    private readonly settings: SettingsRepository,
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
   * starts at once. Products of another open count are left out. During a full
   * count it is part of that: what it counts needn't be counted again.
   */
  async create(data: CreateCycleCountInput, userId: number): Promise<CycleCount> {
    const name = Validate.requiredString(data.name, 'Name', 200);
    const notes = Validate.optionalString(data.notes, 'Notes', 500);
    const productIds = data.product_ids && this._productIds(data.product_ids);

    const id = await this.repo.inTransaction(async () => {
      const newId = await this.repo.create({
        name, notes, assigned_to: data.assigned_to, created_by: userId, round_id: (await this.rounds.getOpen())?.id,
      });
      const products = productIds && await this._begin(newId, productIds);
      this._announce('CREATE_CYCLE_COUNT', newId, userId, {
        name, notes, ...(data.assigned_to && { assigned_to: data.assigned_to }), ...(productIds && { status: 'in_progress', item_count: products }),
      });
      return newId;
    });
    return await this.getById(id);
  }

  /**
   * The few products of today, those first that were not counted for the
   * longest time, and next to each other on the shelf where that is the same.
   * Counting some every day makes a full count unnecessary.
   */
  async startDaily(name: string, userId: number): Promise<CycleCount> {
    const wanted = numberSetting('daily_count_products', await this.settings.get('daily_count_products'));
    if (wanted === 0) throw new BusinessRuleError('Counting some products every day is not turned on.');
    const id = await this.repo.inTransaction(async () => {
      const today = await this.repo.getDaily(todayLocalISO());
      if (today) return today.id;
      const counted = (p: CountableProduct) => p.last_counted_at?.slice(0, 10) ?? '';
      const products = (await this.getProducts()).filter((p) => p.on_hand > 0 && !p.open_count_id)
        .sort((a, b) => counted(a).localeCompare(counted(b)) || (a.category_name ?? '').localeCompare(b.category_name ?? '')) // and by name, as they come
        .slice(0, wanted);
      if (products.length === 0) throw new BusinessRuleError('There is nothing to count.');
      const newId = await this.repo.create({
        name: Validate.requiredString(name, 'Name', 200), created_by: userId, kind: 'daily', round_id: (await this.rounds.getOpen())?.id,
      });
      const added = await this._begin(newId, products.map((p) => p.id));
      this._announce('CREATE_CYCLE_COUNT', newId, userId, { name, status: 'in_progress', item_count: added });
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

  /**
   * Add products to an open count, such as one that turned up on the shelf.
   * Returns their rows, also of those it already had. A product that waits in
   * another count of the same full count comes from there. If it was counted
   * there, the new entry is one of its own, and is asked about.
   */
  async addProducts(id: number, productIds: number[], userId: number): Promise<CycleCountItem[]> {
    const given = this._productIds(productIds);
    return await this.repo.inTransaction(async () => {
      const cc = await this._head(id);
      this._requireOpen(cc);
      const ids = await this.repo.current(given);
      const elsewhere = await this.repo.getOpenElsewhere(ids, id);
      const stranger = elsewhere.find((row) => !cc.round_id || row.round_id !== cc.round_id);
      if (stranger) {
        throw new ConflictError(`This product is already in the stock count "${stranger.count_name}". Count it there, or finish that one first.`);
      }
      await this.repo.moveItems(elsewhere.map((row) => row.id), id);
      const added = await this.repo.addProducts(id, ids);
      const items = await this.repo.getItems(id, ids);
      if (items.length === 0) throw new NotFoundError('Product', given[0]);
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
        // Counted twice with the same result: there is nothing left to ask, unless it was counted elsewhere too.
        if (!add && moved === 0 && quantity === before.counted_quantity && !item.before) await this.repo.saveConfirmed(itemId, variance);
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

  /**
   * What was counted for a product comes on top of what the same full count
   * found of it in another place. That entry gets the total, and this one goes.
   */
  async addToEarlier(itemId: number, userId: number): Promise<CorrectedCount> {
    return await this.repo.inTransaction(async () => {
      const item = await this._openItem(itemId);
      if (!item.before || !item.counted_quantity) throw new BusinessRuleError('This product has not been counted anywhere else.');
      if (item.before.received_since > 0) {
        throw new BusinessRuleError('This product has come in since it was counted. Count everything there is of it now, in every place.');
      }
      await this.repo.removeItem(itemId);
      return await this._correct(await this._item(item.before.id), inTwoPlaces(item.before, item.counted_quantity), userId);
    });
  }

  /**
   * Put a number right that somebody else entered, in an open count or in a
   * finished one: then the stock changes by the difference. The first number
   * stays on record.
   */
  async correct(itemId: number, quantity: number, userId: number): Promise<CorrectedCount> {
    this._requireQuantity(quantity);
    return await this.repo.inTransaction(async () => await this._correct(await this._item(itemId), quantity, userId));
  }

  /** Take a product off the list of an open count. */
  async removeItem(itemId: number, userId: number): Promise<void> {
    await this.repo.inTransaction(async () => {
      const item = await this._openItem(itemId);
      await this.repo.removeItem(itemId);
      this.bus.emit('entity:mutated', {
        action: 'REMOVE_CYCLE_COUNT_ITEM', table: 'cycle_count_items', recordId: itemId, userId,
        oldValues: { product_id: item.product_id, counted_quantity: item.counted_quantity },
      });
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
   * With 'missing' somebody has searched the shelf of this part of a full count
   * for them, and what becomes of them is decided at the end of that.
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
      const wanted = counted.filter((i) => !leave_out.includes(i.id) && !i.later_count && i.outdated !== 1);
      const booked = adjust ? await this._book(cc, wanted, userId) : [];
      await this.repo.markBooked(booked.map((i) => i.id));
      if (cc.part_id && uncounted === 'missing') {
        const seen = new Set(counted.map((i) => i.product_id));
        const missed = (await this.rounds.getProducts(cc.round_id!)).filter((p) => p.part_id === cc.part_id && !p.item_id && !seen.has(p.product_id));
        await this.rounds.setNotFound(cc.round_id!, missed.map((p) => p.product_id));
      }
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

  /** Who counts it from now on. Without anybody it is free: whoever opens it goes on where the last one stopped. */
  async assign(id: number, to: number | null, userId: number): Promise<CycleCount> {
    await this.repo.inTransaction(async () => {
      const cc = await this._head(id);
      this._requireOpen(cc);
      await this.repo.assign(id, to === null ? null : Validate.id(to, 'User'));
      this._announce('ASSIGN_CYCLE_COUNT', id, userId, { assigned_to: to }, { assigned_to: cc.assigned_to });
    });
    return await this.getById(id);
  }

  /**
   * Open a finished or cancelled count again, with everything counted so far.
   * What it has changed in stock is taken back; finishing it books it anew. A
   * part of a full count is opened by an administrator, or on the same day by
   * whoever counted it.
   */
  async reopen(id: number, userId: number, role?: UserRole): Promise<CycleCount> {
    await this.repo.inTransaction(async () => {
      const cc = await this.getById(id);
      if (cc.status !== 'completed' && cc.status !== 'cancelled') throw new BusinessRuleError('This stock count is open already.');
      const isOwn = cc.assigned_to === userId && cc.completed_at! >= todayLocalISO();
      if (cc.part_id && role !== 'admin' && !isOwn) {
        throw new PermissionError('This part is finished. If a number is wrong, tell an administrator.');
      }
      if (cc.round_status === 'finished') {
        throw new BusinessRuleError(`This belongs to the full count "${cc.round_name}", which is finished. Open that one again first.`);
      }
      if (cc.items!.some((i) => i.batch_id !== null)) {
        throw new BusinessRuleError('This stock count was made with an earlier version, so it cannot be opened again. Start a new one instead.');
      }
      const merged = await this.repo.getMergedSince(id);
      if (merged) {
        throw new BusinessRuleError(`"${merged}" was merged with another product after this count, so it cannot be opened again. You can still correct single numbers.`);
      }
      const [elsewhere] = await this.repo.getOpenElsewhere(cc.items!.map((i) => i.product_id), id);
      if (elsewhere) {
        throw new ConflictError(`Some of its products are in the stock count "${elsewhere.count_name}" now. Finish or cancel that one first.`);
      }
      if (cc.round_id) await this.rounds.setNotFound(cc.round_id, cc.items!.map((i) => i.product_id), true);
      await this.repo.reopen(id);
      await this.batches.undoCount(id, REASONS.reopened(cc.name), userId);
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

  private async _correct(item: CountItemRow, quantity: number, userId: number): Promise<CorrectedCount> {
    if (item.counted_quantity === null) throw new BusinessRuleError('This product has not been counted yet.');
    if (item.count_status === 'cancelled') throw new BusinessRuleError('This stock count was cancelled.');
    if (quantity === item.counted_quantity && !item.left_out) return { item, stock_change: 0 };
    if (item.count_status === 'in_progress') {
      await this.repo.saveCorrection(item.id, quantity, userId, item.status);
      await this.repo.saveConfirmed(item.id, (await this._item(item.id)).variance);
    } else {
      const cc = await this._head(item.cycle_count_id);
      const sets = !!cc.adjusted && !(await this.repo.getLaterCount(item.id));
      // What was left out when the count was finished has changed nothing so far.
      const change = !sets ? 0 : item.left_out ? quantity - (item.system_quantity ?? 0) : quantity - item.counted_quantity;
      const noPlace = change === 0 ? 0
        : await this.batches.correctStock(item.stock_product_id, change, { reason: `Stock count corrected (${cc.name})`, cycle_count_id: cc.id }, userId);
      if (change > 0 && noPlace > 0) {
        throw new BusinessRuleError('The system has never had this product in stock. Add a batch first, so that what was found can go there.');
      }
      await this.repo.saveCorrection(item.id, quantity, userId, sets ? 'verified' : item.status);
    }
    const saved = await this._item(item.id);
    this._announceItem('CORRECT_CYCLE_COUNT_ITEM', saved, item, userId);
    return { item: saved, stock_change: saved.stock_now - item.stock_now };
  }

  private _productIds(ids: unknown): number[] {
    if (!Array.isArray(ids)) throw new ValidationError('Product ids are required', 'product_ids');
    return [...new Set(ids.map((id) => Validate.id(id, 'Product')))];
  }

  private async _begin(id: number, productIds: number[]): Promise<number> {
    await this.repo.markStarted(id);
    const ids = await this.repo.current(productIds);
    const elsewhere = new Set((await this.repo.getOpenElsewhere(ids, id)).map((row) => row.product_id));
    return await this.repo.addProducts(id, ids.filter((p) => !elsewhere.has(p)));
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
    await this.repo.insertUnexplained(counted.map((item) => item.product_id));
    for (const item of counted) {
      const change = item.variance ?? 0;
      const note = { reason: `Stock count (${cc.name})`, cycle_count_id: cc.id };
      const noPlace = change === 0 ? 0 : await this.batches.correctStock(item.product_id, change, note, userId);
      if (change <= 0 || noPlace === 0) booked.push(item);
    }
    return booked;
  }
}
