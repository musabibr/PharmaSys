import { checkUnchanged, type Edited } from '../common/edits';
import type { BatchRepository }   from '../repositories/sql/batch.repository';
import type { ProductRepository } from '../repositories/sql/product.repository';
import type { SettingsRepository } from '../repositories/sql/settings.repository';
import type { EventBus }          from '../events/event-bus';
import type {
  Batch, CreateBatchInput, UpdateBatchInput, Product,
  InventoryAdjustment, AdjustmentFilters, AdjustmentType, BatchFilters,
  LatestBatchPricing, BulkPriceUpdateOptions, BulkPriceUpdatePreviewRow, BulkPriceUpdateResult,
  ManualPriceUpdateItem, PaginatedResult, BatchStatus, PurchaseItem, StockOverviewRow,
  BatchDelivery, SupplierReturns, UserPublic,
} from '../types/models';
import { Validate }               from '../common/validation';
import { diffValues }             from '../common/audit-diff';
import { NotFoundError, ValidationError, ConflictError, BusinessRuleError, ExpiryNeededError, PermissionError } from '../types/errors';
import { translateSqlError }     from '../common/sql-errors';
import { Money }                  from '../common/money';
import { editedPrices, packPrice, priceColumns, stockCost, unitCost, unitPrice } from '../common/batch-prices';
import { usualPrices }            from '../common/purchase-match';
import { daysBetweenISO, nowLocal, todayLocalISO } from '../common/dates';
import { addMonths, leftOf }      from '../common/give-back';
import { hasAnyPermission, hasPermission, resolvePermissions } from '../common/permissions';
import { numberSetting }          from '../common/number-settings';
import { REASONS }                from '../common/stock-check';
import { batchExpiry, isExpired } from '../common/expiry';
import { BatchUndo }              from './batch-undo';

/** A saved record, with the number that takes the change back. */
export type Undoable<T> = T & { undo_id: string };

/** What comes in, in the product's units. A price or cost left out is worked out. */
export interface ReceivedGoods {
  batch_number?: string | null;
  expiry_date: string;
  quantity_base: number;
  cost_per_parent: number;
  cost_per_child?: number | null;
  selling_price_parent?: number | null;
  selling_price_child?: number | null;
}

/** What expires later is not worth a question to the supplier. */
const MOST_MONTHS = 24;

/** What a correction of the stock says about itself. */
interface CorrectionNote {
  reason: string;
  cycle_count_id?: number;
  corrects_batch_id?: number;
}

export class BatchService {
  private readonly undoing: BatchUndo;

  constructor(
    private readonly repo:        BatchRepository,
    private readonly productRepo: ProductRepository,
    private readonly bus:         EventBus,
    private readonly settingsRepo?: SettingsRepository
  ) {
    this.undoing = new BatchUndo(repo, bus, (id, userId) => this.reverseAdjustment(id, userId));
  }

  /** Take back a change by the same user: a batch added, edited or taken out, or a new price. */
  async undo(undoId: string, userId: number): Promise<void> {
    await this.undoing.undo(String(undoId), userId);
  }

  async getByProduct(productId: number): Promise<Batch[]> {
    Validate.id(productId, 'Product');
    return await this.repo.getByProduct(productId);
  }

  async getById(id: number): Promise<Batch> {
    const b = await this.repo.getById(id);
    if (!b) throw new NotFoundError('Batch', id);
    return b;
  }

  async getAvailable(productId: number): Promise<Batch[]> {
    Validate.id(productId, 'Product');
    return await this.repo.getAvailableByProduct(productId) as unknown as Batch[];
  }

  async getAllAvailable(filters: { categoryId?: number; search?: string } = {}): Promise<Batch[]> {
    return await this.repo.getAllAvailable(filters);
  }

  async getAll(filters: BatchFilters = {}): Promise<Batch[]> {
    return await this.repo.getAll(filters);
  }

  async create(data: CreateBatchInput, userId: number): Promise<Undoable<Batch>> {
    Validate.id(data.product_id, 'Product');
    const product = await this.productRepo.getCurrent(data.product_id);
    if (!product) throw new NotFoundError('Product', data.product_id);
    const { result, undo_id } = await this.undoing.record([product.id], userId, () => this._create(product, data, userId));
    return { ...result, undo_id };
  }

  private async _create(product: Product, data: CreateBatchInput, userId: number): Promise<Batch> {
    const batch = await this.receive(product, {
      ...data,
      cost_per_child: data.cost_per_child_override ?? data.cost_per_child,
      selling_price_child: data.selling_price_child_override ?? data.selling_price_child,
    }, userId);
    if (data.replace_own_prices) {
      await this._setPrices(product.id, packPrice(batch), unitPrice(batch), userId);
    }

    this.bus.emit('entity:mutated', {
      action: 'CREATE_BATCH', table: 'batches',
      recordId: batch.id, userId,
      newValues: {
        product_id: product.id,
        quantity: data.quantity_base,
        expiry: data.expiry_date,
      },
    });

    return batch;
  }

  /**
   * Goods coming in, however they were entered: batch form, invoice, quick
   * entry or file. Makes the batch and gives the rest of the product's stock
   * its price. Goods without one sell for as much as the product does now, or
   * for the cost plus the usual markup when that is more (usualPrices). Without
   * an invoice line, which says it `onInvoice`, it is written down as an entry.
   * Part of the caller's transaction.
   */
  async receive(
    product: Pick<Product, 'id' | 'name' | 'conversion_factor'>,
    goods: ReceivedGoods,
    userId: number,
    { keepOtherPrices = false, onInvoice = false }: { keepOtherPrices?: boolean; onInvoice?: boolean } = {},
  ): Promise<Batch> {
    const number = Validate.optionalString(goods.batch_number, 'Batch number', 60);
    const expiryDate = batchExpiry(goods.expiry_date, product.name);
    const quantity = Validate.positiveInteger(goods.quantity_base, 'Quantity');
    // Cost may be fractional (up to 3 dp); selling prices stay whole SDG.
    const cost = Validate.positiveNumber(goods.cost_per_parent, 'Cost per base unit');
    const price = Money.round(Validate.nonNegativeNumber(goods.selling_price_parent ?? 0, 'Selling price'));
    const usual = price ? { pack: price, unit: null } : await this._usualPrices(product.id, cost);
    const prices = priceColumns({
      cost, costPerUnit: goods.cost_per_child,
      price: usual.pack, pricePerUnit: goods.selling_price_child || usual.unit,
    }, product.conversion_factor || 1);

    let id: number;
    try {
      id = (await this.repo.create({
        product_id: product.id,
        batch_number: number || undefined,
        expiry_date: expiryDate,
        quantity_base: quantity,
        ...prices,
        // B7: goods that have expired already are recorded, but never on sale.
        status: isExpired(expiryDate) ? 'quarantine' : 'active',
      })).lastInsertRowid;
    } catch (err) {
      throw this._saveError(err, number, product.name);
    }
    if (!onInvoice) await this.repo.insertEntry({ product_id: product.id, batch_id: id, quantity_base: quantity, kind: 'entered', user_id: userId });

    const batch = await this.getById(id);
    if (!keepOtherPrices) await this.passOnPrice(batch, userId);
    return batch;
  }

  /**
   * An invoice line was corrected, and with it the batch it brought in. A new
   * price also goes to the rest of the stock while this is the latest delivery,
   * as if it had been entered like that. Part of the caller's transaction.
   * False when the stock stays as it is: it was counted since.
   */
  async correctReceived(
    id: number,
    change: { received?: { from: number; to: number }; cost_per_parent?: number; selling_price_parent?: number },
    userId: number,
  ): Promise<boolean> {
    const batch = await this.getById(id);
    const { received, ...prices } = change;
    const { columns, newPrice } = editedPrices(batch, prices, batch.conversion_factor || 1);
    if (Object.values(columns).some((value) => value !== undefined) && !(await this.repo.update(id, batch.version, columns))) {
      throw new ConflictError('Batch was modified by another operation. Please refresh and try again.');
    }
    if (newPrice && await this.repo.getLatestBatchId(batch.product_id) === id) {
      await this.passOnPrice(await this.getById(id), userId);
    }
    return !received || await this._changeReceived(id, received.from, received.to, 'Invoice line corrected', userId);
  }

  /**
   * An invoice line was deleted: the goods it brought in were never delivered,
   * so they go out of stock again. Call after the line itself is deleted. Part
   * of the caller's transaction. False when the stock stays as it is: it was
   * counted since.
   */
  async takeBack(line: PurchaseItem, reason: string, userId: number): Promise<boolean> {
    if (line.batch_id == null || !(await this.repo.getById(line.batch_id))) return true;
    const received = Math.round(line.quantity_received * (line.conversion_factor_snapshot || 1));
    const changed = await this._changeReceived(line.batch_id, received, 0, reason, userId);
    const left = await this.repo.getBatchDeleteInfo(line.batch_id);
    if (changed && left && left.quantity_base === 0 && left.txn_count + left.adj_count === 0) await this.repo.deleteBatch(line.batch_id);
    return changed;
  }

  /**
   * More or fewer goods came in with a batch than was entered. What was sold or
   * lost of it beyond that must have been other stock of the product, and comes
   * off there. Goods that were counted since stay as they are: the count has
   * put the stock right, and correcting it once more would make it wrong.
   */
  private async _changeReceived(id: number, from: number, to: number, reason: string, userId: number): Promise<boolean> {
    const change = to - from;
    if (change === 0) return true;
    const batch = await this.getById(id);
    const explain = async (units: number, note: CorrectionNote) => await this.repo.insertAdjustment({
      product_id: batch.product_id, batch_id: id, quantity_base: units, type: 'correction', user_id: userId, ...note,
    });
    const count = await this.repo.getCountSince(id, null);
    if (count) {
      await explain(change, { reason: `${reason}, stock stays as counted`, cycle_count_id: count, corrects_batch_id: id });
      return false;
    }

    const quantity = batch.quantity_base + change;
    await this._setQuantity(batch, Math.max(0, quantity));
    if (quantity < 0) {
      const note = { reason, corrects_batch_id: id };
      await explain(quantity, note);
      const missing = await this.correctStock(batch.product_id, quantity, note, userId);
      if (missing > 0) {
        const gone = Math.ceil((to + missing) / (batch.conversion_factor || 1));
        throw new BusinessRuleError(
          `${gone} of "${batch.product_name}" on this invoice are already sold or removed from stock. ` +
          `Set the quantity to at least ${gone}, or enter the correct invoice before you delete this one.`
        );
      }
    }
    return true;
  }

  private async _setQuantity(batch: Batch, quantity: number): Promise<void> {
    const status: BatchStatus = quantity === 0 ? 'sold_out'
      : batch.status !== 'sold_out' ? batch.status : isExpired(batch.expiry_date) ? 'quarantine' : 'active';
    if (!(await this.repo.updateQuantityOptimistic(batch.id, quantity, status, batch.version))) {
      throw new ConflictError('Batch was modified concurrently. Please retry.');
    }
  }

  /**
   * Take units off a product's stock, those that expire first, or add found
   * ones to the batch that lasts longest. Each change of a batch gets its
   * adjustment, so that the stock check explains it. Returns the units that
   * had no place: more than there are to take, or no batch to add them to.
   * Part of the caller's transaction.
   */
  async correctStock(productId: number, change: number, note: CorrectionNote, userId: number): Promise<number> {
    const batches = await this.repo.getByProduct(productId); // earliest expiry first
    const move = async (batch: Batch, units: number) => {
      await this._setQuantity(batch, batch.quantity_base + units);
      await this.repo.insertAdjustment({ product_id: productId, batch_id: batch.id, quantity_base: -units, type: 'correction', user_id: userId, ...note });
    };
    if (change < 0) {
      let missing = -change;
      for (const batch of batches) {
        const units = batch.status === 'sold_out' ? 0 : Math.min(batch.quantity_base, missing);
        if (units > 0) await move(batch, -units);
        missing -= units;
      }
      return missing;
    }
    const last = (status: BatchStatus) => batches.filter((b) => b.status === status).pop();
    const batch = last('active') ?? last('quarantine') ?? last('sold_out');
    if (!batch) return change;
    if (change > 0) await move(batch, change);
    return 0;
  }

  /**
   * The till has a box in the hand although the records say that there is none.
   * It goes to the batch with the expiry printed on it, or without a date to the
   * one that lasts longest. The date is asked for when the box could be one that
   * has expired or was put aside.
   */
  async addFound(productId: number, units: number, expiry: string | null, userId: number): Promise<Undoable<Batch>> {
    const quantity = Validate.positiveInteger(units, 'Quantity');
    const product = await this.productRepo.getCurrent(Validate.id(productId, 'Product'));
    if (!product?.is_active) throw new NotFoundError('Product', productId);
    const { result, undo_id } = await this.undoing.record([product.id], userId, () => this._addFound(product, quantity, expiry, userId));
    return { ...result, undo_id };
  }

  private async _addFound(product: Product, units: number, typed: string | null, userId: number): Promise<Batch> {
    const batches = await this.repo.getByProduct(product.id); // earliest expiry first
    if (batches.length === 0) throw new BusinessRuleError(`"${product.name}" has no price yet. Add its first batch in Inventory.`);
    const expiry = typed?.trim() ? batchExpiry(typed, product.name) : null;
    if (isExpired(expiry)) throw new BusinessRuleError(`"${product.name}" has expired. Do not sell it.`);

    const isGood = (b: Batch) => b.status !== 'quarantine' && !isExpired(b.expiry_date);
    const aside = batches.filter((b) => b.quantity_base > 0 && !isGood(b));
    if (expiry && aside.some((b) => b.expiry_date === expiry)) {
      throw new BusinessRuleError(`The stock of "${product.name}" with this expiry date was put aside. Ask why before you sell it.`);
    }
    const known = batches.filter((b) => isGood(b) && (!expiry || b.expiry_date === expiry)).pop();
    if (!expiry && (aside.length > 0 || !known)) {
      throw new ExpiryNeededError('Type the expiry date that is printed on it. There is stock that must not be sold.');
    }

    if (known) {
      await this._setQuantity(known, known.quantity_base + units);
      await this.repo.insertAdjustment({
        product_id: product.id, batch_id: known.id, quantity_base: -units, reason: REASONS.found, type: 'correction', user_id: userId,
      });
    }
    const batch = await this.getById(known?.id ?? await this._addLike(product, batches, units, expiry!, userId));
    this.bus.emit('entity:mutated', {
      action: 'FOUND_STOCK', table: 'batches', recordId: batch.id, userId,
      newValues: { product_name: product.name, quantity: units, expiry: batch.expiry_date },
    });
    return batch;
  }

  /** A batch with another expiry, at the price of now and the cost of the last one. */
  private async _addLike(product: Product, batches: Batch[], units: number, expiry: string, userId: number): Promise<number> {
    const last = batches.reduce((a, b) => (b.id > a.id ? b : a));
    const prices = priceColumns({
      cost: last.cost_per_parent, costPerUnit: unitCost(last),
      price: product.selling_price ?? packPrice(last), pricePerUnit: product.selling_price_child ?? unitPrice(last),
    }, product.conversion_factor || 1);
    const { lastInsertRowid: id } = await this.repo.create({ product_id: product.id, expiry_date: expiry, quantity_base: units, ...prices, status: 'active' });
    await this.repo.insertEntry({ product_id: product.id, batch_id: id, quantity_base: units, kind: 'found', user_id: userId });
    return id;
  }

  /**
   * Take back what a stock count has booked, each batch its own units; what was
   * sold of them since comes off other batches, as far as there is stock.
   * Products that a later count has counted again stay as they are. Part of the
   * caller's transaction.
   */
  async undoCount(countId: number, reason: string, userId: number): Promise<void> {
    for (const booked of await this.repo.getAdjustmentsOfCount(countId)) {
      if (await this.repo.getCountSince(booked.batch_id, { adjustment: booked.id })) continue;
      const batch = await this.getById(booked.batch_id);
      const units = Math.max(booked.quantity_base, -batch.quantity_base);
      await this._setQuantity(batch, batch.quantity_base + units);
      await this.repo.insertAdjustment({
        product_id: booked.product_id, batch_id: batch.id, quantity_base: -units, reason, type: 'correction',
        user_id: userId, reverses_adjustment_id: booked.id, cycle_count_id: countId,
      });
      if (units !== booked.quantity_base) await this.correctStock(booked.product_id, booked.quantity_base - units, { reason }, userId);
    }
  }

  /** Whether a batch now has the price of the product's other stock, leaving out prices set by hand. */
  private async _isUsualPrice(before: Batch, batch: Batch): Promise<boolean> {
    const others = (await this.repo.getByProduct(before.product_id))
      .filter((b) => b.id !== before.id && b.status === 'active' && b.quantity_base > 0 && !b.price_manually_set_at);
    return others.length > 0 && others.every((b) => packPrice(b) === packPrice(batch) && unitPrice(b) === unitPrice(batch));
  }

  private async _usualPrices(productId: number, cost: number) {
    const markup = numberSetting('default_markup_percent', await this.settingsRepo?.get('default_markup_percent'));
    const product = await this.productRepo.getById(productId);
    return usualPrices({ pack: product?.selling_price, unit: product?.selling_price_child }, cost, markup);
  }

  async update(id: number, { before, ...data }: Partial<UpdateBatchInput> & Edited, userId: number): Promise<Undoable<Batch>> {
    Validate.id(id);
    return await this.repo.inTransaction(async () => {
      const existing = await this.getById(id);
      checkUnchanged(existing, before, data);
      const { result, undo_id } = await this.undoing.record([existing.product_id], userId, () => this._update(existing, data, userId));
      return { ...result, undo_id };
    });
  }

  private async _update(existing: Batch, { only_this_batch: onlyThis, ...data }: Partial<UpdateBatchInput>, userId: number): Promise<Batch> {
    const { id } = existing;
    if (data.version !== undefined && data.version !== existing.version) {
      throw new ConflictError('Batch was modified by another operation. Please refresh and try again.');
    }

    if (data.status && existing.status !== data.status) {
      if (existing.status === 'sold_out' && data.status === 'active' && (data.quantity_base ?? existing.quantity_base) <= 0) {
        throw new ValidationError('Cannot mark a batch active with zero quantity. Please adjust quantity first.', 'status');
      }
      if (data.status === 'sold_out' && (data.quantity_base ?? existing.quantity_base) > 0) {
        throw new ValidationError('Cannot mark a batch sold out when it still has quantity.', 'status');
      }
    }

    // Validate quantity_base is non-negative if provided
    if (data.quantity_base !== undefined && data.quantity_base < 0) {
      throw new ValidationError('Quantity cannot be negative', 'quantity_base');
    }

    // B5: a manual quantity edit is the one batch operation that most needs
    // an explanation — anyone with inventory.batches.manage could otherwise
    // set any batch to any quantity with zero record of why. Require it
    // whenever the edit actually changes the quantity (not on a no-op
    // resubmit of the same value).
    let quantityChangeReason: string | undefined;
    if (data.quantity_base !== undefined && data.quantity_base !== existing.quantity_base) {
      quantityChangeReason = Validate.requiredString(data.reason, 'Reason for quantity change', 500);
    }

    // Auto-derive status from the new quantity for the sold_out <-> active transition.
    // Without this, re-stocking a sold_out batch (quantity 0 -> N) leaves status='sold_out',
    // so POS (which requires status='active' AND quantity_base>0) keeps showing out-of-stock.
    // Only the caller can move a batch into/out of 'quarantine'; we never touch that here.
    if (data.quantity_base !== undefined && data.status === undefined) {
      if (data.quantity_base > 0 && existing.status === 'sold_out') {
        data.status = 'active';
      } else if (data.quantity_base === 0 && existing.status === 'active') {
        data.status = 'sold_out';
      }
    }

    // Validate selling prices are non-negative
    if ((data.selling_price_parent_override ?? data.selling_price_parent ?? 0) < 0) {
      throw new ValidationError('Selling price cannot be negative', 'selling_price_parent');
    }
    if (data.cost_per_parent !== undefined && data.cost_per_parent < 0) {
      throw new ValidationError('Cost price cannot be negative', 'cost_per_parent');
    }

    if (data.expiry_date !== undefined) data.expiry_date = batchExpiry(data.expiry_date);
    if (data.batch_number !== undefined) {
      data.batch_number = Validate.optionalString(data.batch_number, 'Batch number', 60) || undefined;
    }

    // NOTE: cost edits are allowed even after sales. Past sales snapshot their own
    // cost_price into transaction_items, so editing the batch cost only affects future
    // COGS/margin — it does not rewrite already-recorded sales.
    const { columns, newPrice } = editedPrices(existing, data, existing.conversion_factor ?? 1);
    const change: Partial<UpdateBatchInput> = { ...data, ...columns };

    // D2: a selling price set through this form is deliberate, so later
    // deliveries leave it alone until the whole product gets a new price.
    if (newPrice) change.price_manually_set_at = nowLocal();
    const backToUsual = newPrice && !!onlyThis && await this._isUsualPrice(existing, { ...existing, ...columns } as Batch);

    let success = false;
    try {
      success = await this.repo.update(id, existing.version, change);
    } catch (err) {
      throw this._saveError(err, change.batch_number ?? existing.batch_number, existing.product_name);
    }

    if (!success) {
      throw new ConflictError('Batch was modified by another operation. Please refresh and try again.');
    }

    // The price of the other batches again: from now on it changes with theirs.
    if (backToUsual) await this.repo.putBack(id, { price_manually_set_at: null });

    // Audit a manual stock-quantity edit as a correction adjustment. This makes batch-tab
    // edits appear in the Adjustments list AND keeps the reconciliation ledger in sync with
    // actual stock (a silent quantity edit would otherwise create system-vs-actual variance).
    // Convention: quantity_base > 0 = stock removed, < 0 = stock added.
    if (data.quantity_base !== undefined && data.quantity_base !== existing.quantity_base) {
      await this.repo.insertAdjustment({
        product_id:    existing.product_id!,
        batch_id:      id,
        quantity_base: existing.quantity_base - data.quantity_base,
        reason:        quantityChangeReason!,
        type:          'correction',
        user_id:       userId,
      });
    }

    const updated = await this.getById(id);
    if (newPrice && !onlyThis && await this.repo.getLatestBatchId(existing.product_id) === id) {
      await this.passOnPrice(updated, userId);
    }

    // Record the PREVIOUS value of every field the patch actually changed — the
    // audit trail otherwise only shows what a batch became, never what it was.
    const { oldValues, newValues } = diffValues(
      existing as unknown as Record<string, unknown>,
      change as Record<string, unknown>,
    );

    this.bus.emit('entity:mutated', {
      action: 'UPDATE_BATCH', table: 'batches',
      recordId: id, userId, oldValues, newValues,
    });

    return updated;
  }

  /**
   * Give the product's other batches the price of this one, except those with
   * a price set by hand. The till sells the oldest stock first, so a new price
   * would otherwise only count once that is gone. Costs stay: every batch keeps
   * its own.
   */
  async passOnPrice(source: Batch, userId: number): Promise<void> {
    const price = packPrice(source);
    if (price <= 0) return;
    const before = await this.repo.passOnPrices(source.product_id, source.id, priceColumns(
      { cost: source.cost_per_parent, price, pricePerUnit: unitPrice(source) }, source.conversion_factor ?? 1,
    ));
    if (before.length === 0) return;
    // About a product, not one batch: with table 'batches' it would show up in
    // the history of whichever batch has the product's number (I1/I2).
    this.bus.emit('entity:mutated', {
      action: 'PROPAGATE_SELLING_PRICE', table: 'products',
      recordId: source.product_id, userId,
      oldValues: { batches: before },
      newValues: {
        selling_price_parent: price,
        selling_price_child: unitPrice(source),
        source_batch_id: source.id,
        batches_updated: before.length,
      },
    });
  }

  /** A failed save as the user should see it. */
  private _saveError(err: unknown, batchNumber: string | null | undefined, productName: string | undefined): unknown {
    const known = translateSqlError(err);
    if (known instanceof ValidationError && known.field === 'batch_number') {
      return new ValidationError(`Batch number "${batchNumber}" already exists for "${productName}". Use another number.`, 'batch_number');
    }
    return known;
  }

  /** Take part of a batch, or all of it, out of stock. */
  async reportDamage(
    batchId: number,
    quantityBase: number,
    reason: string | null,
    type: AdjustmentType,
    userId: number
  ): Promise<{ undo_id: string }> {
    return await this.takeOut([{ batch_id: batchId, quantity_base: quantityBase }], reason, type, userId);
  }

  /** Take several batches out of stock at once, such as everything that has expired. All or nothing. */
  async takeOut(
    items: Array<{ batch_id: number; quantity_base: number }>,
    reason: string | null,
    type: AdjustmentType,
    userId: number
  ): Promise<{ undo_id: string }> {
    if (!Array.isArray(items) || items.length === 0) throw new ValidationError('Choose what to take out of stock', 'items');
    if (new Set(items.map((i) => i.batch_id)).size < items.length) throw new ValidationError('The same batch is in the list twice', 'items');
    const why = Validate.optionalString(reason, 'Reason', 500) || null;
    const products: number[] = [];
    for (const item of items) products.push((await this.getById(Validate.id(item.batch_id, 'Batch'))).product_id);
    const { undo_id } = await this.undoing.record(products, userId, async () => {
      for (const item of items) await this._takeOut(item.batch_id, item.quantity_base, why, type, userId);
    });
    return { undo_id };
  }

  private async _takeOut(batchId: number, quantityBase: number, reason: string | null, type: AdjustmentType, userId: number): Promise<void> {
    Validate.id(batchId, 'Batch');
    Validate.positiveInteger(quantityBase, 'Quantity');
    Validate.enum(type, ['damage', 'expiry', 'correction'] as const, 'Adjustment type');

    return await this.repo.inTransaction(async () => {
      const batch = await this.repo.getById(batchId);
      if (!batch) throw new NotFoundError('Batch', batchId);
      if (batch.quantity_base < quantityBase) {
        throw new ValidationError(
          `Cannot adjust ${quantityBase} units — only ${batch.quantity_base} available`, 'quantity'
        );
      }

      const newQty = batch.quantity_base - quantityBase;
      const newStatus = newQty === 0 ? 'sold_out' : batch.status;

      const success = await this.repo.updateQuantityOptimistic(batchId, newQty, newStatus, batch.version);
      if (!success) throw new ConflictError('Batch was modified concurrently. Please retry.');

      await this.repo.insertAdjustment({
        product_id:   batch.product_id!,
        batch_id:     batchId,
        quantity_base: quantityBase,
        reason,
        type,
        user_id:      userId,
      });

      this.bus.emit('entity:mutated', {
        action: 'REPORT_DAMAGE', table: 'batches',
        recordId: batchId, userId,
        oldValues: { quantity_base: batch.quantity_base, status: batch.status },
        newValues: { quantity_base: newQty, status: newStatus, type, reason },
      });
      this.bus.emit('stock:changed', {
        batchId,
        productId:        batch.product_id!,
        previousQuantity: batch.quantity_base,
        newQuantity:      newQty,
        changeReason:     type === 'correction' ? 'correction' : type === 'expiry' ? 'expiry' : 'damage',
        userId,
      });
    });
  }

  async reverseAdjustment(id: number, userId: number): Promise<void> {
    return await this.repo.inTransaction(async () => {
      const adj = await this.repo.getAdjustmentById(id);
      if (!adj) throw new NotFoundError('Adjustment', id);

      // B6: the sign convention ("positive = stock removed") isn't a
      // reliable signal that a row IS a reversal — a cycle-count overage
      // (counted MORE than the system had) is also legitimately stored
      // negative, and the old check permanently blocked it from ever being
      // reversed. reverses_adjustment_id is unambiguous: only a row that
      // was itself created BY a reversal has it set.
      if (adj.reverses_adjustment_id != null) {
        throw new BusinessRuleError('Cannot reverse a reversal adjustment');
      }

      // B6: "already reversed" used to be detected by matching the free-text
      // reason string 'Reversal of adjustment #<id>' — any edit to that
      // literal (translation, a user typing the same text elsewhere)
      // silently broke this guard. A partial UNIQUE index on
      // reverses_adjustment_id makes a double-reverse impossible at the DB
      // level; this check just gives a clean error instead of a raw
      // constraint-violation message.
      const existingReversal = await this.repo.getReversalOf(id);
      if (existingReversal) {
        throw new BusinessRuleError('This adjustment has already been reversed');
      }

      if (await this.repo.getCountSince(adj.batch_id, { adjustment: id })) {
        throw new BusinessRuleError(
          `"${adj.product_name}" was counted after this adjustment, so its stock is right already and undoing the adjustment would change it again. ` +
          'If the stock is wrong, count the product once more.'
        );
      }

      const batch = await this.repo.getById(adj.batch_id);
      if (!batch) throw new NotFoundError('Batch', adj.batch_id);

      const newQty = batch.quantity_base + adj.quantity_base;
      if (newQty < 0) {
        throw new BusinessRuleError(
          `This adjustment added ${-adj.quantity_base} units, but only ${batch.quantity_base} are left in the batch. ` +
          'The others were already sold or removed, so it cannot be reversed.'
        );
      }
      const newStatus = newQty > 0 && batch.status === 'sold_out' ? 'active'
        : newQty === 0 && batch.status === 'active' ? 'sold_out'
        : batch.status;

      const success = await this.repo.updateQuantityOptimistic(batch.id, newQty, newStatus, batch.version);
      if (!success) throw new ConflictError('Batch was modified concurrently. Please retry.');

      await this.repo.insertAdjustment({
        product_id:   batch.product_id!,
        batch_id:     batch.id,
        quantity_base: -adj.quantity_base, // represents adding stock back
        reason: `Reversal of adjustment #${adj.id}`,
        type: 'correction',
        user_id:      userId,
        reverses_adjustment_id: adj.id,
        cycle_count_id: adj.cycle_count_id,
      });
      if (adj.cycle_count_id != null) await this.repo.dropCounted(adj.cycle_count_id, adj.batch_id);

      this.bus.emit('entity:mutated', {
        action: 'REVERSE_ADJUSTMENT', table: 'batches',
        recordId: batch.id, userId,
        oldValues: { quantity_base: batch.quantity_base, status: batch.status },
        newValues: { quantity_base: newQty, status: newStatus },
      });
      this.bus.emit('stock:changed', {
        batchId: batch.id,
        productId: batch.product_id!,
        previousQuantity: batch.quantity_base,
        newQuantity: newQty,
        changeReason: 'correction',
        userId,
      });
    });
  }

  /** What expires within so many days, as many as the setting for it allows. */
  async getExpiring(days: number): Promise<Batch[]> {
    return await this.repo.getExpiring(numberSetting('expiry_warning_days', String(days)));
  }

  /** What expires within so many months, by the supplier it came from, to ask him whether he takes it back. */
  async getReturns(months: number, user: UserPublic): Promise<SupplierReturns[]> {
    const may = resolvePermissions(user);
    if (!hasAnyPermission(user.role, may, ['purchases.view', 'purchases.manage'])) throw new PermissionError();
    const today = todayLocalISO();
    const within = Math.min(MOST_MONTHS, Validate.positiveInteger(months, 'Months'));
    const batches = await this.repo.getExpiring(daysBetweenISO(today, addMonths(today, within)));
    const deliveries = await this.repo.getDeliveries(batches.map((b) => b.id));
    const maySeeCosts = hasPermission(user.role, may, 'inventory.view_costs');

    const suppliers = new Map<number | null, SupplierReturns>();
    for (const b of batches) {
      const { parts, rest } = leftOf(b.quantity_base, deliveries.filter((d) => d.batch_id === b.id));
      const pieces: Array<{ delivery: BatchDelivery | null; units: number }> = rest > 0 ? [...parts, { delivery: null, units: rest }] : parts;
      const packSize = b.conversion_factor || 1;
      for (const { delivery, units } of pieces) {
        const id = delivery?.supplier_id ?? null;
        const supplier = suppliers.get(id) ?? { supplier_id: id, supplier_name: delivery?.supplier_name ?? null, items: [] };
        suppliers.set(id, supplier);
        const before = supplier.items.find((item) => item.batch_id === b.id && item.purchase_id === (delivery?.purchase_id ?? null));
        if (before) before.quantity_base += units; // two lines of the same invoice
        else {
          supplier.items.push({
            batch_id: b.id, batch_number: b.batch_number, product_id: b.product_id, product_name: b.product_name ?? '',
            parent_unit: b.parent_unit ?? '', child_unit: b.child_unit ?? '', conversion_factor: packSize, expiry_date: b.expiry_date, quantity_base: units,
            purchase_id: delivery?.purchase_id ?? null, purchase_number: delivery?.purchase_number ?? null,
            invoice_reference: delivery?.invoice_reference ?? null, purchase_date: delivery?.purchase_date ?? null,
          });
        }
      }
    }
    if (maySeeCosts) {
      const batchOf = new Map(batches.map((b) => [b.id, b]));
      for (const { items } of suppliers.values()) {
        for (const item of items) item.cost = stockCost({ ...batchOf.get(item.batch_id)!, quantity_base: item.quantity_base }, item.conversion_factor);
      }
    }
    // Goods that nobody can be asked about come last.
    return [...suppliers.values()].sort((a, b) =>
      Number(a.supplier_id === null) - Number(b.supplier_id === null) || b.items.length - a.items.length || (a.supplier_name ?? '').localeCompare(b.supplier_name ?? ''));
  }

  /** Every product with what lies on its shelf, for the batches screen. */
  async getOverview(): Promise<StockOverviewRow[]> {
    return await this.productRepo.getStockOverview();
  }

  async getExpired(): Promise<Batch[]> {
    return await this.repo.getExpired();
  }

  async getAdjustments(filters: AdjustmentFilters = {}): Promise<PaginatedResult<InventoryAdjustment>> {
    return await this.repo.getAdjustments(filters);
  }

  async getBatchDeleteInfo(id: number): Promise<{ quantity_base: number; txn_count: number; adj_count: number } | undefined> {
    return await this.repo.getBatchDeleteInfo(id);
  }

  /** One price for all of a product's stock on sale, set by hand. Returns how many batches changed. */
  async updateSellingPricesByProduct(
    productId: number,
    sellingPriceParent: number,
    sellingPriceChild: number | null,
    userId: number
  ): Promise<{ updated: number; undo_id: string }> {
    Validate.id(productId, 'Product');
    const { result: updated, undo_id } = await this.undoing.record([productId], userId, () =>
      this._setPrices(productId, sellingPriceParent, sellingPriceChild, userId));
    return { updated, undo_id };
  }

  private async _setPrices(productId: number, sellingPriceParent: number, sellingPriceChild: number | null, userId: number): Promise<number> {
    const { pack, unit } = BatchService._typedPrices(sellingPriceParent, sellingPriceChild);
    const product = await this.productRepo.getById(productId);
    if (!product) throw new NotFoundError('Product', productId);
    const fromPack = Money.divideToChild(pack, product.conversion_factor || 1);
    const count = await this.repo.bulkUpdateSellingPrices(productId, pack, fromPack, unit);
    if (count > 0) {
      // table/recordId identify a PRODUCT (this re-prices every active batch
      // of that product), not a single batch row — recording table:'batches'
      // here would let this event attach itself to whichever batch happens to
      // share the numeric id with the product once history is filtered by
      // record_id (I1/I2).
      this.bus.emit('entity:mutated', {
        action: 'BULK_UPDATE_BATCH_PRICES', table: 'products',
        recordId: productId, userId,
        oldValues: { selling_price_parent: product.selling_price ?? null, selling_price_child: product.selling_price_child ?? null },
        newValues: { selling_price_parent: pack, selling_price_child: unit ?? fromPack, updated_count: count },
      });
    }
    return count;
  }

  /** Prices typed for a product: whole SDG, the pack's above 0. `unit` is null when it follows from the pack's. */
  private static _typedPrices(packPrice: number, unitPrice: number | null | undefined): { pack: number; unit: number | null } {
    const pack = Validate.positiveNumber(Money.round(packPrice), 'Selling price');
    const unit = Money.round(unitPrice ?? 0);
    if (!(unit >= 0)) throw new ValidationError('Small-unit price cannot be negative', 'selling_price_child');
    return { pack, unit: unit || null };
  }

  // ─── Bulk margin price update ───────────────────────────────────────────────

  private _validateBulkPriceOpts(opts: BulkPriceUpdateOptions): void {
    if (opts.mode !== 'markup_over_cost' && opts.mode !== 'increase_current') {
      throw new ValidationError('Invalid price update mode', 'mode');
    }
    const pct = Number(opts.percent);
    if (!Number.isFinite(pct) || pct < -90 || pct > 500) {
      throw new ValidationError('Percent must be between -90 and 500', 'percent');
    }
    if (opts.rounding !== 1 && opts.rounding !== 50 && opts.rounding !== 100) {
      throw new ValidationError('Rounding must be 1, 50, or 100', 'rounding');
    }
  }

  /** Turn a latest-pricing row into a preview row using the chosen mode/percent/rounding. */
  private _computeBulkPriceRow(p: LatestBatchPricing, opts: BulkPriceUpdateOptions): BulkPriceUpdatePreviewRow {
    const cf = p.conversion_factor > 0 ? p.conversion_factor : 1;
    const basis = opts.mode === 'markup_over_cost' ? p.latest_cost : p.current_sell;
    const raw = (basis * (100 + opts.percent)) / 100;
    // Round to the nearest step, but never below one rounding step.
    const newParent = Math.max(opts.rounding, Math.round(raw / opts.rounding) * opts.rounding);
    const newChild = Money.divideToChild(newParent, cf);
    const changePct = p.current_sell > 0
      ? Math.round(((newParent - p.current_sell) / p.current_sell) * 1000) / 10
      : 0;
    return {
      product_id: p.product_id,
      product_name: p.product_name,
      category_name: p.category_name,
      conversion_factor: cf,
      basis_cost: basis,
      current_sell: p.current_sell,
      current_sell_child: p.current_sell_child,
      new_sell_parent: newParent,
      new_sell_child: newChild,
      change_pct: changePct,
    };
  }

  /** Fetch latest pricing, drop excluded products/categories, compute new prices. No writes. */
  private async _buildBulkPriceRows(opts: BulkPriceUpdateOptions): Promise<BulkPriceUpdatePreviewRow[]> {
    const excludeProducts = new Set(opts.exclude_product_ids ?? []);
    const excludeCategories = new Set(opts.exclude_category_ids ?? []);
    const all = await this.repo.getLatestBatchPricingPerProduct();
    return all
      .filter((p) => !excludeProducts.has(p.product_id))
      .filter((p) => p.category_id == null || !excludeCategories.has(p.category_id))
      .map((p) => this._computeBulkPriceRow(p, opts));
  }

  async previewBulkPriceUpdate(opts: BulkPriceUpdateOptions): Promise<BulkPriceUpdatePreviewRow[]> {
    this._validateBulkPriceOpts(opts);
    return await this._buildBulkPriceRows(opts);
  }

  async applyBulkPriceUpdate(opts: BulkPriceUpdateOptions, userId: number): Promise<BulkPriceUpdateResult> {
    this._validateBulkPriceOpts(opts);
    return await this.repo.inTransaction(async () => {
      const rows = await this._buildBulkPriceRows(opts);
      let updatedBatches = 0;
      for (const r of rows) {
        updatedBatches += await this.repo.bulkUpdateSellingPrices(
          r.product_id, r.new_sell_parent, r.new_sell_child, r.new_sell_child
        );
      }
      // No single record_id applies to a catalogue-wide re-price — mark it
      // explicitly as a bulk event and list the affected products, so a
      // record_id-filtered history (I1) doesn't silently miss it.
      // D4: rows already carries each product's price BEFORE this update
      // (current_sell, computed by the same preview path previewBulkPriceUpdate
      // uses) — capturing it here is what makes "undo last price update"
      // possible from the audit log; previously only the new prices and the
      // options were recorded, so a mistaken catalogue-wide run had nothing
      // to roll back to but a database backup.
      this.bus.emit('entity:mutated', {
        action: 'BULK_MARGIN_PRICE_UPDATE', table: 'batches',
        recordId: null, userId,
        oldValues: {
          products: rows.map((r) => ({ product_id: r.product_id, selling_price_parent: r.current_sell })),
        },
        newValues: {
          scope: 'bulk', updatedProducts: rows.length, updatedBatches, options: opts,
          product_ids: rows.map((r) => r.product_id),
          products: rows.map((r) => ({ product_id: r.product_id, selling_price_parent: r.new_sell_parent, selling_price_child: r.new_sell_child })),
        },
      });
      return { updatedProducts: rows.length, updatedBatches };
    });
  }

  /**
   * New prices for these products, typed or filled in on the price page. A price
   * that somebody else has changed since it was shown there (`before`) isn't
   * overwritten: then nothing is saved, and the user looks at it again.
   */
  async applyManualPriceUpdate(items: ManualPriceUpdateItem[], userId: number): Promise<Undoable<BulkPriceUpdateResult>> {
    if (!Array.isArray(items) || items.length === 0) {
      throw new ValidationError('At least one product is required', 'items');
    }
    for (const item of items) {
      Validate.id(item.product_id, 'Product');
      BatchService._typedPrices(item.selling_price_parent, item.selling_price_child);
    }
    const { result, undo_id } = await this.undoing.record(items.map((i) => i.product_id), userId, () => this._applyPrices(items, userId));
    return { ...result, undo_id };
  }

  private async _applyPrices(items: ManualPriceUpdateItem[], userId: number): Promise<BulkPriceUpdateResult> {
    const now = new Map((await this.repo.getLatestBatchPricingPerProduct()).map((p) => [p.product_id, p]));
    const changed = items.map((i) => now.get(i.product_id)).filter((p, i) => p && items[i].before !== undefined && items[i].before !== p.current_sell);
    if (changed[0]) {
      const { product_name: name, current_sell: price } = changed[0];
      throw new ConflictError(changed.length > 1
        ? `The price of "${name}" was changed to ${price} by somebody else in the meantime. Changed like this: ${changed.length} products.`
        : `The price of "${name}" was changed to ${price} by somebody else in the meantime.`);
    }

    let updatedBatches = 0;
    for (const item of items) {
      const product = await this.productRepo.getById(item.product_id);
      if (!product) throw new NotFoundError('Product', item.product_id);
      const { pack, unit } = BatchService._typedPrices(item.selling_price_parent, item.selling_price_child);
      const fromPack = Money.divideToChild(pack, product.conversion_factor || 1);
      updatedBatches += await this.repo.bulkUpdateSellingPrices(item.product_id, pack, fromPack, unit ?? fromPack);
    }
    this.bus.emit('entity:mutated', {
      action: 'BULK_MANUAL_PRICE_UPDATE', table: 'batches', recordId: null, userId,
      oldValues: { products: items.map((i) => ({ product_id: i.product_id, selling_price_parent: now.get(i.product_id)?.current_sell ?? 0 })) },
      newValues: {
        scope: 'bulk', updatedProducts: items.length, updatedBatches,
        product_ids: items.map((i) => i.product_id),
        products: items.map((i) => ({ product_id: i.product_id, selling_price_parent: i.selling_price_parent, selling_price_child: i.selling_price_child ?? null })),
      },
    });
    return { updatedProducts: items.length, updatedBatches };
  }

  async deleteBatch(id: number, userId: number): Promise<void> {
    Validate.id(id);
    const batch = await this.repo.getById(id);
    if (!batch) throw new NotFoundError('Batch', id);

    const info = await this.repo.getBatchDeleteInfo(id);
    if (info && (info.txn_count > 0 || info.adj_count > 0)) {
      throw new ValidationError(
        'Cannot delete batch with transaction history. Soft-delete (status=sold_out, quantity=0) instead.',
        'id'
      );
    }

    // A hard-delete of a batch that still holds stock destroys inventory with
    // no adjustment record and no quantity captured anywhere — the loss
    // can't even be quantified after the fact. Require the batch to be
    // zeroed first (via reportDamage, which already writes a correction/
    // damage adjustment) so every unit of stock leaves through a path that
    // is recorded and reconcilable.
    if (batch.quantity_base > 0) {
      throw new ValidationError(
        `Cannot delete batch with ${batch.quantity_base} units of stock remaining. ` +
        'Report damage/expiry to zero the quantity first, then delete.',
        'id'
      );
    }

    await this.repo.deleteBatch(id);
    this.bus.emit('entity:mutated', {
      action: 'DELETE_BATCH', table: 'batches',
      recordId: id, userId,
      oldValues: {
        product_name: (batch as any).product_name,
        batch_number: batch.batch_number,
        expiry_date: batch.expiry_date,
        quantity_base: batch.quantity_base,
      },
    });
  }

  async bulkDeleteBatches(
    ids: number[],
    userId: number
  ): Promise<{ deleted: number[]; errors: Array<{ id: number; reason: string }> }> {
    const deleted: number[] = [];
    const errors: Array<{ id: number; reason: string }> = [];
    for (const id of ids) {
      try {
        await this.deleteBatch(id, userId);
        deleted.push(id);
      } catch (e) {
        errors.push({ id, reason: e instanceof Error ? e.message : 'Unknown error' });
      }
    }
    return { deleted, errors };
  }
}
