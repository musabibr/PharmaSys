import type { TransactionRepository } from '../repositories/sql/transaction.repository';
import type { BatchRepository }       from '../repositories/sql/batch.repository';
import type { ShiftRepository }       from '../repositories/sql/shift.repository';
import type { ProductRepository }     from '../repositories/sql/product.repository';
import type { BaseRepository }        from '../repositories/sql/base.repository';
import { AuditRepository }            from '../repositories/sql/audit.repository';
import type { SettingsRepository }    from '../repositories/sql/settings.repository';
import type { CashExchangeService }   from './cash-exchange.service';
import type { ClockService } from './clock.service';
import type { ProductService } from './product.service';
import type { EventBus }              from '../events/event-bus';
import type {
  Transaction, TransactionItem, TransactionFilters, PaginatedResult,
  CreateTransactionInput, CreateTransactionItemInput,
  CreateReturnInput, FoundSales, SaleForReturn, UserPublic,
  PaymentMethod, UnitType, BatchStatus, AdjustmentType,
  ProductSaleRecord, ProductSaleFilters,
} from '../types/models';
import type { IFIFOBatch } from '../types/repositories';
import { Validate }        from '../common/validation';
import { Money }           from '../common/money';
import { packPrice, unitCost, unitPrice as smallUnitPrice } from '../common/batch-prices';
import { allocateRefund, cashOfRefund, lineAmounts, splitAmount } from '../common/sale-math';
import { receiptNumber } from '../common/receipt-code';
import { toAsciiDigits } from '../common/dates';
import { isExpired, todayLocalISO } from '../common/expiry';
import { numberSetting } from '../common/number-settings';
import { REASONS } from '../common/stock-check';
import { transferNumber } from '../common/transfer-number';
import type { SaleRights } from '../common/sale-permissions';
import { NotFoundError, ValidationError, ConflictError, BusinessRuleError, InternalError, PermissionError } from '../types/errors';

interface DeductedLine {
  batchId:      number;
  productId:    number;
  quantityBase: number;
  unitType:     UnitType;
  unitPrice:    number;
  costPrice:    number;
  discountPct:  number;
  lineTotal:    number;
  grossProfit:  number;
  checkoutDiscountAllocation?: number;
  cfSnapshot:   number;
}

/** Enough to find the right one by its day and goods. */
const MOST_SALES = 30;
/** Shown before anything is typed. */
const LAST_SALES = 10;
/** The sales of so many of the products that fit best are looked for. */
const MOST_PRODUCTS = 50;

const SOMEBODY_ELSES = 'Somebody else made this sale. You can take back only what you sold yourself. Ask an administrator.';

export class TransactionService {
  constructor(
    private readonly repo:        TransactionRepository,
    private readonly batchRepo:   BatchRepository,
    private readonly shiftRepo:   ShiftRepository,
    private readonly productRepo: ProductRepository,
    private readonly base:        BaseRepository,
    private readonly bus:         EventBus,
    private readonly settingsRepo?: SettingsRepository,
    private readonly auditRepo?:  AuditRepository,
    private readonly cashExchangeService?: CashExchangeService,
    private readonly clock?:     ClockService,
    private readonly products?:  ProductService,
  ) {}

  private async _shiftsEnabled(): Promise<boolean> {
    if (!this.settingsRepo) return true;
    return (await this.settingsRepo.get('shifts_enabled')) !== 'false';
  }

  /** The user's open shift, which a sale or return is booked to. Only an admin can work without one. */
  private async _openShiftId(userId: number, userRole: string | undefined, action: string): Promise<number | null> {
    if (!(await this._shiftsEnabled())) return null;
    const shift = await this.shiftRepo.findOpenByUser(userId);
    if (!shift && userRole !== 'admin') {
      throw new ValidationError(`No open shift. Please open a shift before ${action}.`, 'shift');
    }
    return shift?.id ?? null;
  }

  /** How far back a sale can be returned or voided. */
  private async _window(key: 'return_window_shifts' | 'return_window_days' | 'void_window_hours'): Promise<number> {
    return numberSetting(key, await this.settingsRepo?.get(key));
  }

  async getAll(filters: TransactionFilters): Promise<PaginatedResult<Transaction>> {
    return await this.repo.getAll(filters);
  }

  async getById(id: number): Promise<Transaction> {
    Validate.id(id);
    const txn = await this.repo.getById(id);
    if (!txn) throw new NotFoundError('Transaction', id);
    return txn;
  }

  async createSale(
    input: CreateTransactionInput,
    userId: number,
    userRole?: string,
    rights: SaleRights = { discounts: true, bankTransfers: true },
  ): Promise<Transaction> {
    Validate.id(userId, 'User');
    const earlier = await this._soldBefore(input, userId);
    if (earlier) return earlier;
    await this.clock?.check();
    if (!input.items || input.items.length === 0) {
      throw new ValidationError('Sale must contain at least one item', 'items');
    }
    const data = this._checkedPayment({
      ...input,
      transaction_type: 'sale',
      items: input.items.map((item) => this._checkedItem(item)),
    });
    if (!rights.discounts && (data.discount_amount || data.items.some((item) => item.discount_percent))) {
      throw new PermissionError('You do not have permission to give discounts.');
    }
    if (!rights.bankTransfers && data.payment_method !== 'cash') {
      throw new PermissionError('You do not have permission to take bank transfers.');
    }

    const shiftId = await this._openShiftId(userId, userRole, 'making a sale');

    const MAX_RETRIES = 3;
    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      try {
        return await this.base.inTransaction(async () => {
          const meanwhile = await this._soldBefore(data, userId);
          if (meanwhile) return meanwhile;
          if (data.reference_number) await this.cashExchangeService?.checkTransfer(data.reference_number, data.bank_name ?? '', data.transfer_confirmed);
          const lines = await this._deductFIFO(data.items, rights.discounts);
          const sale = await this._commitTransaction(data, lines, userId, shiftId, null);
          if (data.cash_exchange) {
            if (!this.cashExchangeService) {
              throw new InternalError('Cash exchange service is unavailable.');
            }
            sale.cash_exchange = await this.cashExchangeService.createForSale(
              data.cash_exchange,
              userId,
              sale.id,
              shiftId,
              userRole || 'cashier',
            );
          }
          return sale;
        });
      } catch (err) {
        if (err instanceof ConflictError && attempt < MAX_RETRIES - 1) {
          continue;
        }
        throw err;
      }
    }
    throw new ConflictError('Sale could not be committed after 3 retries. Please try again.');
  }

  /** The sale a cart of this user became, if it was sold. */
  async getByCart(cartId: string, userId: number): Promise<Transaction | null> {
    const id = await this.repo.getIdByCart(Validate.requiredString(cartId, 'Cart', 64));
    const sale = id === undefined ? undefined : await this.repo.getById(id);
    return sale?.user_id === userId ? sale : null;
  }

  /** A till that got no answer sends its cart again. */
  private async _soldBefore(data: CreateTransactionInput, userId: number): Promise<Transaction | null> {
    if (!data.cart_id) return null;
    const sale = await this.getByCart(data.cart_id, userId);
    if (sale && sale.total_amount !== data.total_amount) {
      throw new BusinessRuleError(`This cart was already sold as ${sale.transaction_number}. Clear the cart and start a new sale.`);
    }
    return sale;
  }

  /** The sale that goods may have come from, by its number, its goods or the customer. `only`: the sales of this user. */
  async findForReturn(text: string, only?: number): Promise<FoundSales> {
    const typed = String(text ?? '').trim();
    if (!typed) return { sale_id: null, sales: await this.repo.findSales({ user_id: only }, LAST_SALES) };

    const number = receiptNumber(typed);
    const sale = number ? await this.repo.findSale(number) : undefined;
    if (sale) {
      if (only !== undefined && sale.user_id !== only) throw new PermissionError(SOMEBODY_ELSES);
      return { sale_id: sale.id, sales: [] };
    }

    const [ending] = /^\d{1,5}$/.exec(toAsciiDigits(typed)) ?? [];
    const numbered = ending ? await this.repo.findSales({ user_id: only, ending: ending.padStart(4, '0') }, MOST_SALES) : [];
    if (numbered.length) return { sale_id: null, sales: numbered };

    const { how, ids } = await this.products!.findIds(typed, MOST_PRODUCTS);
    const search = (product_ids: number[]) => this.repo.findSales({ user_id: only, text: typed, product_ids }, MOST_SALES);
    // The customer Osman comes before medicines that only sound like him.
    const customers = how === 'all' ? [] : await search([]);
    return customers.length ? { sale_id: null, sales: customers } : { sale_id: null, sales: await search(ids), how };
  }

  private async _getSaleOf(userId: number, id: number, anybodys: boolean): Promise<Transaction> {
    const sale = await this.getById(id);
    if (!anybodys && sale.user_id !== userId) throw new PermissionError(SOMEBODY_ELSES);
    return sale;
  }

  /** A sale with what of it can still come back, or why nothing can. `anybodys`: not only what this user sold. */
  async getForReturn(id: number, user: Pick<UserPublic, 'id' | 'role'>, anybodys: boolean): Promise<SaleForReturn> {
    const sale = await this._getSaleOf(user.id, id, anybodys);
    const shift = await this._shiftsEnabled() ? await this.shiftRepo.findOpenByUser(user.id) : undefined;
    return {
      id: sale.id,
      transaction_number: sale.transaction_number,
      created_at: sale.created_at,
      username: sale.username,
      customer_name: sale.customer_name,
      payment_method: sale.payment_method,
      bank_name: sale.bank_name,
      total_amount: sale.total_amount,
      discount_amount: sale.discount_amount,
      cash_tendered: sale.cash_tendered,
      items: (sale.items ?? []).map(({ cost_price: _cost, gross_profit: _profit, ...item }) => item),
      returned: await this.repo.getReturnedQuantities(id),
      returns: (sale.returns ?? []).map(({ id, transaction_number, created_at, username, total_amount, cash_tendered }) =>
        ({ id, transaction_number, created_at, username, total_amount, cash_tendered })),
      problem: await this._whyNotReturnable(sale, user.id, anybodys),
      needs_shift: !shift && user.role !== 'admin' && await this._shiftsEnabled(),
      drawer: shift ? (await this.shiftRepo.getExpectedCash(shift.id)).expected_cash : null,
    };
  }

  /** `anybodys`: not only what this user sold. */
  async createReturn(data: CreateReturnInput, userId: number, userRole?: string, anybodys = userRole === 'admin'): Promise<Transaction> {
    Validate.id(userId, 'User');
    Validate.id(data.original_transaction_id, 'Original transaction');
    if (!data.items || data.items.length === 0) {
      throw new ValidationError('Return must contain at least one item', 'items');
    }
    await this.clock?.check();

    return await this.base.inTransaction(async () => {
      const original = await this._getSaleOf(userId, data.original_transaction_id, anybodys);
      const problem = await this._whyNotReturnable(original, userId, anybodys);
      if (problem) throw new ValidationError(problem, 'original_transaction_id');

      // A2 fix (2026-08-15 cutover — historical rows predating this are left
      // as-is, see issues.md): a return used to inherit the ORIGINAL sale's
      // shift_id and created_at. That mutated already-closed shift
      // reconciliation retroactively (expected_cash for a closed shift no
      // longer matched what was actually recorded when it closed), and
      // deducted today's refund from a shift that isn't open today — so the
      // cashier's drawer closed short by exactly the refund amount with
      // nothing on screen explaining why. A return is its own cash event: it
      // belongs to the shift and date it actually happened in.
      // parent_transaction_id still links it to the original sale for
      // "returns against period X" cohort reporting.
      const shiftId = await this._openShiftId(userId, userRole, 'processing a return');

      // Base units returned per batch: by earlier returns, plus the items of
      // this request handled so far.
      const returnedMap = await this.repo.getReturnedQuantities(original.id);
      const lines: DeductedLine[] = [];

      for (const item of data.items) {
        Validate.id(item.batch_id, 'Batch');
        Validate.positiveInteger(item.quantity, 'Return quantity');

        // The line sold in the same unit; strips can also come back from a box
        // that was sold whole.
        const soldLines = original.items!.filter((i) => i.batch_id === item.batch_id);
        const origItem = soldLines.find((i) => i.unit_type === item.unit_type)
          ?? (item.unit_type === 'child' ? soldLines.find((i) => i.unit_type === 'parent') : undefined);
        if (!origItem) {
          throw new ValidationError(
            `Item not found in original transaction (batch ${item.batch_id})`,
            'items'
          );
        }

        const quantityBase = item.unit_type === 'parent'
          ? item.quantity * (origItem.conversion_factor_snapshot ?? 1)
          : item.quantity;

        // C1 fix: a sale can legitimately contain two lines against the same
        // batch (e.g. "1 box" + "3 strips" both FIFO-resolve to the same
        // batch). returnedMap aggregates returns per batch, so the sold side
        // must be aggregated the same way — measuring against origItem alone
        // (a single matched line) under-reports what's actually returnable
        // whenever a second line on the same batch exists.
        const soldBase = soldLines.reduce((sum, i) => sum + i.quantity_base, 0);
        const alreadyBase = returnedMap[item.batch_id] ?? 0;
        if (quantityBase > soldBase - alreadyBase) {
          throw new ValidationError(
            `Not so much of "${origItem.product_name}" is left of this sale. Perhaps it came back meanwhile: open the sale again.`,
            'quantity'
          );
        }
        returnedMap[item.batch_id] = alreadyBase + quantityBase;

        const batchId = await this._restock(item.batch_id, origItem, quantityBase, userId);

        // Each unit is refunded at what was paid for it on the line that sold
        // it. The rows keep the unit, price and cost of that line: the amounts
        // are already in line_total and gross_profit.
        for (const slice of allocateRefund(soldLines, alreadyBase, quantityBase)) {
          lines.push({
            batchId,
            productId:    slice.line.product_id,
            quantityBase: slice.quantityBase,
            unitType:     slice.line.unit_type,
            unitPrice:    slice.line.unit_price,
            costPrice:    slice.line.cost_price,
            discountPct:  slice.line.discount_percent ?? 0,
            lineTotal:    slice.lineTotal,
            grossProfit:  slice.cost - slice.lineTotal,
            checkoutDiscountAllocation: slice.discount,
            cfSnapshot:   slice.line.conversion_factor_snapshot ?? 1,
          });
        }
      }

      const subtotal = lines.reduce((s, l) => s + l.lineTotal, 0);
      const discount = lines.reduce((s, l) => s + (l.checkoutDiscountAllocation ?? 0), 0);
      const total = subtotal - discount;

      // Returns are refunded the way the customer paid.
      const paymentMethod = (original.payment_method ?? 'cash') as PaymentMethod;
      const cashPart = cashOfRefund(original, total);

      // No createdAt override — the return gets its own current timestamp
      // (A2), not the original sale's.
      return await this._commitTransaction({
        transaction_type: 'return',
        subtotal,
        discount_amount: discount,
        total_amount:    total,
        payment_method:  paymentMethod,
        bank_name:       paymentMethod === 'cash' ? undefined : original.bank_name ?? undefined,
        cash_tendered:   cashPart,
        payment:         paymentMethod === 'mixed' ? { cash: cashPart, bank: total - cashPart } : undefined,
        notes:           data.notes ?? undefined,
        items:           [],
      }, lines, userId, shiftId, original.id);
    });
  }

  /** Why this user can't take back goods of this sale, if so. */
  private async _whyNotReturnable(sale: Transaction, userId: number, anybodys: boolean): Promise<string | null> {
    if (sale.transaction_type !== 'sale') return 'Can only return a sale transaction';
    if (sale.is_voided) return 'This sale was cancelled, and its goods are back in stock already. There is nothing to take back.';
    if (!sale.items?.length) return 'Transaction has no items to return';

    if (!anybodys && await this._shiftsEnabled()) {
      const shifts = await this._window('return_window_shifts');
      if (sale.shift_id && !(await this.shiftRepo.getLastNShiftIds(userId, shifts)).includes(sale.shift_id)) {
        return `This sale is too old for you: you can take back what you sold in your last ${shifts} shift(s). Ask an administrator.`;
      }
      return null;
    }
    // Everybody's sales are not in one's own shifts, so days count there.
    const days = await this._window('return_window_days');
    if (new Date(sale.created_at).getTime() < Date.now() - days * 24 * 60 * 60 * 1000) {
      return `This sale is too old: goods can come back for ${days} day(s). An administrator can change that in Settings.`;
    }
    return null;
  }

  /** Put returned units back into the batch they were sold from. Returns the batch they are in now. */
  private async _restock(batchId: number, sold: TransactionItem, quantityBase: number, userId: number): Promise<number> {
    const restoredNumber = `RESTORED-${batchId}-REVIEW`;
    // A batch that was deleted after the sale comes back under this number on
    // its first return; later returns add to it.
    const batch = await this.batchRepo.getById(batchId)
      ?? await this.batchRepo.getByNumber(sold.product_id, restoredNumber);
    if (!batch) return await this._recreateDeletedBatch(batchId, restoredNumber, sold, quantityBase, userId);

    // Quarantined batches stay quarantined, and expired stock doesn't go back
    // on sale.
    const status: BatchStatus =
      batch.status === 'quarantine' || isExpired(batch.expiry_date) ? 'quarantine' : 'active';
    const newQty = batch.quantity_base + quantityBase;
    const ok = await this.batchRepo.updateQuantityOptimistic(batch.id, newQty, status, batch.version);
    if (!ok) throw new ConflictError('Batch modified concurrently during return. Please retry.');

    this.bus.emit('stock:changed', {
      batchId:          batch.id,
      productId:        sold.product_id,
      previousQuantity: batch.quantity_base,
      newQuantity:      newQty,
      changeReason:     'return',
      userId,
    });
    return batch.id;
  }

  /** Rebuild a deleted batch, in quarantine, from what its sale recorded. */
  private async _recreateDeletedBatch(
    batchId: number, batchNumber: string, sold: TransactionItem, quantityBase: number, userId: number,
  ): Promise<number> {
    const cf = sold.conversion_factor_snapshot ?? 1;
    const asSold = { cost: sold.cost_price, price: sold.unit_price };
    const parent = sold.unit_type === 'parent' ? asSold : { cost: asSold.cost * cf, price: asSold.price * cf };
    const child = sold.unit_type === 'child'
      ? asSold
      : { cost: Money.costPerChild(asSold.cost, cf), price: Money.divideToChild(asSold.price, cf) };

    const auditRepo = this.auditRepo ?? new AuditRepository(this.base);
    const originalExpiry = await auditRepo.getDeletedBatchExpiry(batchId);

    // C5 fix: 2099-12-31 reads as a live, sellable medicine on every
    // report and in the POS grid — if a pharmacist releases this
    // batch from quarantine without noticing the RESTORED- prefix,
    // stock of unknown age re-enters circulation with a 73-year
    // expiry and every expiry report stays clean. Falling back to
    // "today" instead means it reads as EXPIRED everywhere (POS,
    // dashboard, expiry reports) until someone verifies the real
    // date physically and corrects it — unmistakably wrong is safer
    // here than unmistakably fine.
    const newBatchId = await this.batchRepo.restoreDeletedBatch({
      product_id:           sold.product_id,
      batch_number:         batchNumber,
      expiry_date:          originalExpiry ?? todayLocalISO(),
      quantity_base:        quantityBase,
      cost_per_parent:      parent.cost,
      cost_per_child:       child.cost,
      selling_price_parent: parent.price,
      selling_price_child:  child.price,
    });

    this.bus.emit('entity:mutated', {
      action: 'RESTORE_BATCH', table: 'batches',
      recordId: newBatchId, userId,
      newValues: { batch_number: batchNumber, status: 'quarantine', quantity_base: quantityBase },
    });
    this.bus.emit('stock:changed', {
      batchId:          newBatchId,
      productId:        sold.product_id,
      previousQuantity: 0,
      newQuantity:      quantityBase,
      changeReason:     'return',
      userId,
    });
    return newBatchId;
  }

  async getSalesByProduct(filters: ProductSaleFilters): Promise<PaginatedResult<ProductSaleRecord>> {
    if (filters.product_ids) {
      for (const id of filters.product_ids) Validate.id(id, 'Product');
    }
    if (filters.user_id !== undefined) Validate.id(filters.user_id, 'User');
    return await this.repo.getSalesByProduct(filters);
  }

  /** `neverHappened`: the sale was only a record, so no goods come back. Stock that was counted since stays as it is. */
  async voidTransaction(
    id: number, reason: string, voidedBy: number, force?: boolean, voidedByRole?: string, neverHappened = false,
  ): Promise<Transaction> {
    Validate.id(id);
    Validate.id(voidedBy, 'User');
    const r = Validate.requiredString(reason, 'Void reason', 500);

    const txn = await this.repo.getById(id);
    if (!txn) throw new NotFoundError('Transaction', id);
    if (txn.is_voided) throw new ValidationError('Transaction is already voided', 'voided');

    // Void time window (configurable via settings, mirrors the return
    // window below) — previously there was NO time limit on voiding a
    // transaction at all. Non-admins are blocked outside the window; an
    // admin can still void an old transaction, but it's flagged on the
    // audit event rather than silently allowed (same reasoning as the
    // closed-shift override just below — an unrestricted admin bypass
    // with no trace is a standing fraud-review gap).
    let windowOverride = false;
    if (txn.created_at) {
      const voidWindowHours = await this._window('void_window_hours');
      const txnAge = Date.now() - new Date(txn.created_at).getTime();
      if (txnAge > voidWindowHours * 60 * 60 * 1000) {
        if (voidedByRole !== 'admin') {
          throw new ValidationError(
            `This transaction is too old to void. Voids are only allowed within ${voidWindowHours} hour(s).`,
            'date'
          );
        }
        windowOverride = true;
      }
    }

    // C2: voidTransaction correctly avoids double-restoring stock for a
    // sale that had a partial return, but never touched the return itself.
    // The sale would then be excluded from revenue while its return stayed
    // live — a refund charged against a sale that officially never
    // happened, net_sales = 0 - return_total. txn.returns is already
    // populated with only non-voided returns (see repo.getById), so this
    // is free. Refusing (rather than cascading) keeps the void auditable:
    // the operator sees exactly what has to happen first.
    if (txn.transaction_type === 'sale' && txn.returns && txn.returns.length > 0) {
      const numbers = txn.returns.map(r => r.transaction_number).join(', ');
      throw new BusinessRuleError(
        `Cannot void this sale — it has ${txn.returns.length} active return(s) (${numbers}). Void those first.`
      );
    }

    // A4: a shift's expected_cash/variance are a frozen snapshot once closed
    // — voiding a transaction that fed that snapshot after the fact makes it
    // permanently unreproducible with no visible trace. Non-admins are
    // blocked outright; an admin can still override, recorded on the event.
    let closedShiftOverride = false;
    if (txn.shift_id) {
      const shift = await this.shiftRepo.getById(txn.shift_id);
      if (shift?.status === 'closed') {
        if (voidedByRole !== 'admin') {
          throw new BusinessRuleError(
            'Cannot void a transaction from a closed shift. Ask an admin to make this correction.'
          );
        }
        closedShiftOverride = true;
      }
    }

    return await this.base.inTransaction(async () => {
      // For sale voids: load already-returned quantities so we don't double-restore
      let returnedMap: Record<string, number> = {};
      if (txn.transaction_type === 'sale') {
        returnedMap = await this.repo.getReturnedQuantities(id);
      }

      // Track how much returned quantity has been consumed per batch across
      // multiple transaction_items. Without this, if 2 items reference the same
      // batch_id, each would subtract the full alreadyReturned, causing incorrect
      // stock restoration.
      const consumedReturned: Record<string, number> = {};

      // Restore/re-deduct stock for each item
      for (const item of (txn.items ?? [])) {
        const batch = await this.batchRepo.getById(item.batch_id);
        if (!batch) {
          // Batch was deleted — stock cannot be adjusted. Emit audit event.
          this.bus.emit('entity:mutated', {
            action: 'VOID_STOCK_SKIP', table: 'batches',
            recordId: item.batch_id, userId: voidedBy,
            newValues: { reason: 'Batch deleted — stock not adjusted', product_id: item.product_id },
          });
          continue;
        }

        let newQty: number;
        let newStatus: BatchStatus;

        if (txn.transaction_type === 'sale') {
          // Sale void: restore stock, minus any already-returned quantities
          const key = `${item.batch_id}`;
          const totalReturned = returnedMap[key] ?? 0;
          const alreadyConsumed = consumedReturned[key] ?? 0;
          const remainingReturned = Math.max(0, totalReturned - alreadyConsumed);
          const deductFromThis = Math.min(item.quantity_base, remainingReturned);
          consumedReturned[key] = alreadyConsumed + deductFromThis;

          const restoreQty = item.quantity_base - deductFromThis;
          if (restoreQty <= 0) continue; // Fully returned — nothing to restore
          if (neverHappened && await this._isCounted(id, item, restoreQty, voidedBy)) continue;
          newQty    = batch.quantity_base + restoreQty;
          // Don't restore expired batches to active — quarantine instead
          if (isExpired(batch.expiry_date)) {
            newStatus = 'quarantine';
          } else if (batch.status === 'sold_out') {
            newStatus = 'active';
          } else {
            newStatus = batch.status;
          }
        } else if (txn.transaction_type === 'return') {
          // Return void: re-deduct the returned stock
          if (batch.quantity_base < item.quantity_base) {
            if (!force) {
              throw new ValidationError(
                `Cannot void return — insufficient stock in batch ${item.batch_id}`,
                'quantity'
              );
            }
            // Force: clamp to 0 and record the discrepancy as an inventory
            // adjustment. More was sold than the books now say was there, so
            // the missing units are entered as found (negative = added).
            newQty = 0;
            const lostQty = item.quantity_base - batch.quantity_base;
            if (lostQty > 0) {
              await this.batchRepo.insertAdjustment({
                product_id:    batch.product_id!,
                batch_id:      item.batch_id,
                quantity_base: -lostQty,
                reason:        REASONS.forced(id, lostQty),
                type:          'correction' as AdjustmentType,
                user_id:       voidedBy,
              });
            }
          } else {
            newQty = batch.quantity_base - item.quantity_base;
          }
          newStatus = newQty === 0 ? 'sold_out' : batch.status;
        } else {
          continue;
        }

        const success = await this.batchRepo.updateQuantityOptimistic(
          item.batch_id, newQty, newStatus, batch.version
        );
        if (!success) throw new ConflictError('Batch modified concurrently during void. Please retry.');

        this.bus.emit('stock:changed', {
          batchId:          item.batch_id,
          productId:        batch.product_id!,
          previousQuantity: batch.quantity_base,
          newQuantity:      newQty,
          changeReason:     'void',
          userId:           voidedBy,
        });
      }

      await this.repo.markVoided(id, r, voidedBy);

      this.bus.emit('entity:mutated', {
        action: 'VOID_TRANSACTION', table: 'transactions',
        recordId: id, userId: voidedBy,
        newValues: {
          void_reason: r,
          ...(closedShiftOverride ? { closedShiftOverride: true } : {}),
          ...(windowOverride ? { windowOverride: true } : {}),
        },
      });

      return (await this.repo.getById(id))!;
    });
  }

  // ─── Private Helpers ────────────────────────────────────────────────────────

  /**
   * Was this line's product counted after the sale? Then the count has put the
   * stock right already, and an adjustment explains to the stock check why it
   * doesn't go up with the void.
   */
  private async _isCounted(saleId: number, line: TransactionItem, units: number, userId: number): Promise<boolean> {
    if (await this.batchRepo.isBeingCounted(line.product_id)) {
      throw new BusinessRuleError(`"${line.product_name}" is being counted right now. Finish the stock count first.`);
    }
    const count = await this.batchRepo.getCountSince(line.batch_id, { sale: saleId });
    if (!count) return false;
    await this.batchRepo.insertAdjustment({
      product_id: line.product_id, batch_id: line.batch_id, quantity_base: units, type: 'correction', user_id: userId,
      reason: 'Sale saved twice, stock stays as counted', cycle_count_id: count,
    });
    return true;
  }

  /** One line of a sale with its numbers checked; an omitted price falls back to the batch's. */
  private _checkedItem(item: CreateTransactionItemInput): CreateTransactionItemInput {
    return {
      ...item,
      product_id: Validate.id(item.product_id, 'Product'),
      quantity: Validate.positiveInteger(item.quantity, 'Quantity'),
      unit_type: Validate.enum(item.unit_type, ['parent', 'child'] as const, 'Unit type'),
      unit_price: item.unit_price == null ? undefined : Validate.wholeAmount(item.unit_price, 'Unit price'),
      discount_percent: Validate.percent(item.discount_percent ?? 0, 'Line discount'),
    };
  }

  /**
   * Check the payment against the total the till showed. `_commitTransaction`
   * then refuses the sale if that total isn't the one the stock adds up to, so
   * every check here also holds for the amount that gets recorded.
   */
  private _checkedPayment(data: CreateTransactionInput): CreateTransactionInput {
    const { payment_method } = data;
    const total_amount = Validate.wholeAmount(data.total_amount, 'Total amount');

    if (!['cash', 'bank_transfer', 'mixed'].includes(payment_method)) {
      throw new ValidationError(`Invalid payment method: ${payment_method}`, 'payment_method');
    }

    if (payment_method === 'cash') {
      const tendered = Validate.wholeAmount(data.cash_tendered ?? 0, 'Cash tendered');
      if (tendered < total_amount) {
        throw new ValidationError(
          'Cash tendered must be ≥ total amount', 'cash_tendered'
        );
      }
    }

    if (payment_method === 'bank_transfer' && data.bank_received_amount !== undefined) {
      const bankReceived = Money.round(Validate.positiveNumber(data.bank_received_amount, 'Bank amount received'));
      if (bankReceived < total_amount) {
        throw new ValidationError(
          'Bank amount received must be at least the invoice total.',
          'bank_received_amount',
        );
      }
    }

    if (data.cash_exchange) {
      if (payment_method !== 'bank_transfer') {
        throw new ValidationError(
          'Cash exchange is available only for bank transfer payments.',
          'cash_exchange',
        );
      }
      if (data.bank_received_amount === undefined) {
        throw new ValidationError(
          'Bank amount received is required when recording a cash exchange.',
          'bank_received_amount',
        );
      }
      const bankReceived = Money.round(Validate.positiveNumber(data.bank_received_amount, 'Bank amount received'));
      const exchangeAmount = Money.round(Validate.positiveNumber(data.cash_exchange.cash_amount, 'Cash exchange amount'));
      if (bankReceived - total_amount !== exchangeAmount) {
        throw new ValidationError(
          'Cash exchange must equal the amount received above the invoice total.',
          'cash_exchange',
        );
      }
    }

    if (payment_method !== 'mixed') return { ...data, total_amount };

    if (!data.payment) {
      throw new ValidationError('Mixed payment requires a payment breakdown', 'payment');
    }
    let parts: { cash?: unknown; bank?: unknown };
    try {
      parts = typeof data.payment === 'string' ? JSON.parse(data.payment) : data.payment;
    } catch {
      throw new ValidationError('Invalid payment breakdown JSON', 'payment');
    }
    const cash = Validate.wholeAmount(parts?.cash ?? 0, 'Cash part');
    const bank = Validate.wholeAmount(parts?.bank ?? 0, 'Bank part');
    if (cash + bank !== total_amount) {
      throw new ValidationError('Mixed payment parts must equal total amount exactly', 'payment');
    }
    // The drawer gets the cash part, whatever else the caller sent.
    return { ...data, total_amount, cash_tendered: cash, payment: { cash, bank } };
  }

  /**
   * FIFO stock deduction.
   * Iterates batches sorted by expiry (oldest first) and deducts until
   * the requested quantity is satisfied.
   */
  private async _deductFIFO(
    items: CreateTransactionItemInput[],
    mayDiscount: boolean
  ): Promise<DeductedLine[]> {
    const lines: DeductedLine[] = [];

    for (const item of items) {
      const product = await this.productRepo.getCurrent(item.product_id);
      if (!product) throw new NotFoundError('Product', item.product_id);

      const cf = product.conversion_factor ?? 1;
      if (item.conversion_factor && item.conversion_factor !== cf) {
        throw new BusinessRuleError(`The units of "${product.name}" have changed. Remove it from the cart and add it again.`);
      }
      const basePerUnit = item.unit_type === 'parent' ? cf : 1;
      let remainingBase = item.quantity * basePerUnit;

      // If caller specified a batch, use only that one; otherwise FIFO all batches.
      // A stale/malformed batch_id (cart line captured before the product was
      // switched, or any REST caller) must never be allowed to deduct stock
      // from a batch belonging to a different product, or sell expired stock
      // that the FIFO path would have excluded.
      const batches: IFIFOBatch[] = item.batch_id
        ? await (async () => {
            const b = await this.batchRepo.getById(item.batch_id!) as unknown as IFIFOBatch | undefined;
            if (!b) throw new NotFoundError('Batch', item.batch_id!);
            if (b.product_id !== product.id) {
              throw new ValidationError(
                `Batch ${item.batch_id} does not belong to product ${product.id}`, 'batch_id'
              );
            }
            if (b.status !== 'active') {
              throw new ValidationError(`Batch ${item.batch_id} is not available for sale (status: ${b.status})`, 'batch_id');
            }
            if (isExpired(b.expiry_date)) {
              throw new ValidationError(`Batch ${item.batch_id} is expired`, 'batch_id');
            }
            return [b];
          })()
        : await this.batchRepo.getAvailableByProduct(product.id);

      if (batches.length === 0) {
        // Check if stock exists but is expired/quarantined to give a better error message
        const allBatches = await this.batchRepo.getByProduct(product.id);
        const hasExpired = allBatches.some(b => b.status === 'active' && b.quantity_base > 0 && isExpired(b.expiry_date));
        const hasQuarantined = allBatches.some(b => b.status === 'quarantine' && b.quantity_base > 0);
        const reason = hasExpired ? ' (all batches are expired)'
          : hasQuarantined ? ' (stock is quarantined)'
          : '';
        throw new ValidationError(
          `No available stock for product "${product.name}"${reason}`, 'stock'
        );
      }

      // First pass: deduct stock and pin down each fragment's price/cost.
      const discountPct = item.discount_percent ?? 0;
      const fragments: Array<{ batchId: number; take: number; shelfPrice: number; unitPrice: number; costPrice: number }> = [];

      for (const batch of batches) {
        if (remainingBase <= 0) break;

        const take = Math.min(batch.quantity_base, remainingBase);
        const newQty = batch.quantity_base - take;
        const newStatus = newQty === 0 ? 'sold_out' : 'active';

        const success = await this.batchRepo.updateQuantityOptimistic(
          batch.id, newQty, newStatus, batch.version
        );
        if (!success) throw new ConflictError('Batch modified concurrently. Please retry.');

        const shelfPrice = item.unit_type === 'parent' ? packPrice(batch) : smallUnitPrice(batch);
        const unitPrice = item.unit_price ?? shelfPrice;

        const costPrice = item.unit_type === 'parent' ? batch.cost_per_parent : unitCost(batch);

        fragments.push({ batchId: batch.id, take, shelfPrice, unitPrice, costPrice });
        remainingBase -= take;
      }

      if (remainingBase > 0) {
        throw new ValidationError(
          `Insufficient stock for product "${product.name}"`, 'stock'
        );
      }

      // Selling below the shelf price is a discount too. The till quotes one
      // price for the whole line, so the cheapest batch counts. The usual
      // reason is a price that went up while the item was in the cart.
      const lowestPrice = Math.min(...fragments.map((f) => f.shelfPrice));
      if (!mayDiscount && fragments[0].unitPrice < lowestPrice) {
        throw new BusinessRuleError(
          `The price of "${product.name}" is now ${lowestPrice}. Remove it from the cart and add it again.`
        );
      }

      // C3: the line is priced once, exactly as the till shows it, and that
      // amount is divided over the batches it was filled from. Pricing each
      // batch's share by itself rounds more than once and can end up 1 SDG off
      // the quoted price. Only when no price was given and the batches disagree
      // is there no single quoted total; each share then has its own price.
      const samePrice = fragments.every((f) => f.unitPrice === fragments[0].unitPrice);
      const lineTotals = samePrice
        ? splitAmount(lineAmounts(fragments[0].unitPrice, item.quantity, discountPct).net, fragments.map((f) => f.take))
        : fragments.map((f) => lineAmounts(f.unitPrice, f.take / basePerUnit, discountPct).net);

      fragments.forEach((f, idx) => {
        // Unit costs can have decimals; only the total is rounded.
        const costTotal = Math.round((f.costPrice * f.take) / basePerUnit);
        lines.push({
          batchId:      f.batchId,
          productId:    product.id,
          quantityBase: f.take,
          unitType:     item.unit_type,
          unitPrice:    f.unitPrice,
          costPrice:    f.costPrice,
          discountPct,
          lineTotal:    lineTotals[idx],
          grossProfit:  lineTotals[idx] - costTotal,
          cfSnapshot:   cf,
        });
      });
    }

    return lines;
  }

  private async _commitTransaction(
    data:           CreateTransactionInput,
    lines:          DeductedLine[],
    userId:         number,
    shiftId:        number | null,
    parentTxnId:    number | null,
  ): Promise<Transaction> {
    const txnNumber  = await this.repo.getNextNumber(
      data.transaction_type === 'sale' ? 'TXN' : 'RTN'
    );
    const subtotal   = lines.reduce((s, l) => s + l.lineTotal, 0);
    const discount   = Math.round(data.discount_amount ?? 0);
    const tax        = Math.round(data.tax_amount ?? 0);

    if (subtotal <= 0 && data.transaction_type === 'sale') {
      throw new ValidationError('Subtotal must be positive', 'subtotal');
    }
    if (discount < 0) {
      throw new ValidationError('Discount cannot be negative', 'discount_amount');
    }
    if (discount > subtotal) {
      throw new ValidationError('Discount cannot exceed subtotal', 'discount_amount');
    }
    if (tax < 0) {
      throw new ValidationError('Tax cannot be negative', 'tax_amount');
    }

    const total      = subtotal - discount + tax;

    // The till's total is what the customer agreed to and what the payment was
    // checked against. If the stock adds up to anything else, record nothing:
    // this throws inside the caller's transaction, so the deduction above rolls
    // back too.
    if (data.transaction_type === 'sale' && data.total_amount !== total) {
      throw new ValidationError(
        `The order total changed while checking out (was ${data.total_amount}, is now ${total}) — please review and retry.`,
        'total_amount',
      );
    }

    // `data.cash_tendered` for a cash sale is the raw amount the cashier typed
    // as "amount received" — it is legitimately larger than `total` whenever
    // change is given. Keep that raw figure as `cash_received` (receipt
    // "change given" display only) and clamp the stored `cash_tendered` to
    // `total` so it always means cash actually retained in the drawer.
    // Storing the raw figure in `cash_tendered` inflated every shift's
    // expected cash by the change given and booked a matching negative "bank
    // portion", closing the drawer short by exactly that amount.
    const rawCashTendered =
      data.payment_method === 'cash'  ? (data.cash_tendered ?? total)
      : data.payment_method === 'mixed' ? (data.cash_tendered ?? 0)
      : 0;
    const cashReceived = data.payment_method === 'cash' ? rawCashTendered : null;
    const cashTendered = data.payment_method === 'cash'
      ? Math.min(rawCashTendered, total)
      : rawCashTendered;

    // Serialize payment breakdown to JSON string for storage (IPC delivers it as an object)
    const paymentJson: string | null = data.payment == null
      ? null
      : typeof data.payment === 'string' ? data.payment : JSON.stringify(data.payment);

    const txnId = await this.repo.insert({
      transaction_number:    txnNumber,
      user_id:               userId,
      shift_id:              shiftId,
      transaction_type:      data.transaction_type,
      subtotal,
      discount_amount:       discount,
      tax_amount:            tax,
      total_amount:          total,
      payment_method:        data.payment_method as PaymentMethod,
      bank_name:             data.bank_name ?? null,
      // In one way of writing, or the same transfer isn't recognized again.
      reference_number:      transferNumber(data.reference_number) || null,
      cash_tendered:         cashTendered,
      cash_received:         cashReceived,
      payment:               paymentJson,
      customer_name:         data.customer_name ?? null,
      customer_phone:        data.customer_phone ?? null,
      notes:                 data.notes ?? null,
      parent_transaction_id: parentTxnId,
      cart_id: data.cart_id ?? null,
      created_at: null,
    });

    const discountShares = splitAmount(discount, lines.map((l) => l.lineTotal));
    for (const [i, line] of lines.entries()) {
      await this.repo.insertItem({
        transaction_id:             txnId,
        product_id:                 line.productId,
        batch_id:                   line.batchId,
        quantity_base:              line.quantityBase,
        unit_type:                  line.unitType,
        unit_price:                 line.unitPrice,
        cost_price:                 line.costPrice,
        discount_percent:           line.discountPct,
        line_total:                 line.lineTotal,
        gross_profit:               line.grossProfit,
        checkout_discount_allocation: line.checkoutDiscountAllocation ?? discountShares[i],
        conversion_factor_snapshot: line.cfSnapshot,
      });
    }

    this.bus.emit('transaction:created', {
      transactionId:   txnId,
      transactionType: (data.transaction_type === 'void' ? 'sale' : data.transaction_type) as 'sale' | 'return',
      userId,
      shiftId,
      totalAmount:     total,
      itemCount:       lines.length,
    });
    this.bus.emit('entity:mutated', {
      action: data.transaction_type === 'sale' ? 'CREATE_SALE' : 'CREATE_RETURN',
      table:  'transactions',
      recordId: txnId, userId,
      newValues: {
        transaction_number: txnNumber,
        total_amount:       total,
        payment_method:     data.payment_method,
        item_count:         lines.length,
        shift_id:           shiftId,
      },
    });

    return (await this.repo.getById(txnId))!;
  }
}
