import type { NeededItemRepository, NeededItemRow } from '../repositories/sql/needed-item.repository';
import type { ProductRepository } from '../repositories/sql/product.repository';
import type { ReportRepository } from '../repositories/sql/report.repository';
import type { EventBus } from '../events/event-bus';
import type { ArrivedItem, LowProduct, NeededItem, NeededItemInput, NeededUnit, PaginatedResult, UserPublic } from '../types/models';
import { Validate } from '../common/validation';
import { hasPermission, resolvePermissions } from '../common/permissions';
import { nameKey } from '../common/purchase-match';
import { BusinessRuleError, NotFoundError, PermissionError, ValidationError } from '../types/errors';

const MAX_AT_ONCE = 500;

/** What an invoice line says about the list. */
export interface ArrivedLine {
  needed_id?: number | null;
  /** The part that didn't come and stays on the list, if somebody wants that. */
  keep_needed?: { quantity: number; unit?: NeededUnit } | null;
}

/**
 * The list of what is needed. Nobody has to know who will bring it: that is
 * said when goods arrive, on their invoice, which ticks them off.
 */
export class OrderListService {
  constructor(
    private readonly repo: NeededItemRepository,
    private readonly products: ProductRepository,
    private readonly reports: Pick<ReportRepository, 'getReorderRecommendations'>,
    private readonly bus: EventBus,
  ) {}

  async getAll(): Promise<NeededItem[]> {
    return await this.repo.getOpen();
  }

  async getArrived(filters: { page?: number; limit?: number } = {}): Promise<PaginatedResult<ArrivedItem>> {
    const limit = Math.min(Math.max(Math.floor(Number(filters.limit) || 20), 1), 100);
    const page = Math.max(Math.floor(Number(filters.page) || 1), 1);
    return await this.repo.getArrived(page, limit);
  }

  /** Products that sell and run out within two weeks, without those that are on the list. */
  async getLow(): Promise<LowProduct[]> {
    const listed = new Set((await this.repo.getOpenRows()).map((row) => row.product_id));
    return (await this.reports.getReorderRecommendations())
      .filter((p) => p.daily_velocity_base > 0 && !listed.has(p.id))
      .map((p) => ({
        product_id: p.id, name: p.name, parent_unit: p.parent_unit, child_unit: p.child_unit, conversion_factor: p.conversion_factor || 1,
        stock_base: p.current_stock_base, weekly_base: p.daily_velocity_base * 7,
      }));
  }

  /** What is on the list already is not written twice: `already` says so. */
  async add(input: NeededItemInput, userId: number): Promise<{ item: NeededItem; already: boolean }> {
    if (!input || typeof input !== 'object') throw new ValidationError('Say what is needed', 'name');
    const { id, already } = await this.repo.inTransaction(async () => {
      const product = await this._productOf(input);
      const name = product?.name ?? Validate.requiredString(input.name, 'Product name', 200);
      const same = (await this.repo.getOpenRows()).find((row) => (product ? row.product_id === product.id : !row.product_id && nameKey(row.name) === nameKey(name)));
      if (same) return { id: same.id, already: true };
      const id = await this.repo.insert({
        product_id: product?.id ?? null, name,
        quantity: quantityOf(input.quantity), unit: product ? unitOf(input.unit) : 'parent',
        unit_name: product ? null : Validate.optionalString(input.unit_name, 'Unit', 30),
        source: input.source === 'till' ? 'till' : 'list', user_id: userId,
      });
      this.bus.emit('entity:mutated', { action: 'ADD_TO_ORDER_LIST', table: 'needed_items', recordId: id, userId, newValues: { name, quantity: quantityOf(input.quantity) } });
      return { id, already: false };
    });
    return { item: await this._item(id), already };
  }

  /** Returns what was added, so that it can be taken back. */
  async addMany(productIds: number[], userId: number): Promise<{ ids: number[] }> {
    if (!Array.isArray(productIds) || productIds.length === 0) throw new ValidationError('Choose at least one product', 'product_ids');
    if (productIds.length > MAX_AT_ONCE) throw new ValidationError(`At most ${MAX_AT_ONCE} products at a time`, 'product_ids');
    const wanted = productIds.map((id) => Validate.id(id, 'Product'));
    return await this.repo.inTransaction(async () => {
      const listed = new Set((await this.repo.getOpenRows()).map((row) => row.product_id));
      const ids: number[] = [];
      for (const product of await this.repo.getActiveProducts(wanted)) {
        if (listed.has(product.id)) continue;
        ids.push(await this.repo.insert({ product_id: product.id, name: product.name, quantity: null, unit: 'parent', unit_name: null, source: 'list', user_id: userId }));
      }
      if (ids.length > 0) this.bus.emit('entity:mutated', { action: 'ADD_TO_ORDER_LIST', table: 'needed_items', recordId: null, userId, newValues: { lines: ids.length } });
      return { ids };
    });
  }

  async update(id: number, change: { quantity?: number | null; unit?: NeededUnit; unit_name?: string | null }, user: UserPublic): Promise<NeededItem> {
    await this.repo.inTransaction(async () => {
      const row = await this._changeable(id, user, 'needed');
      const next = {
        quantity: change?.quantity === undefined ? row.quantity : quantityOf(change.quantity),
        unit: change?.unit === undefined || !row.product_id ? row.unit : unitOf(change.unit),
        unit_name: change?.unit_name === undefined || row.product_id ? row.unit_name : Validate.optionalString(change.unit_name, 'Unit', 30),
      };
      if (next.quantity === row.quantity && next.unit === row.unit && next.unit_name === row.unit_name) return;
      await this.repo.setQuantity(id, next.quantity, next.unit, next.unit_name);
      this.bus.emit('entity:mutated', {
        action: 'UPDATE_ORDER_LIST', table: 'needed_items', recordId: id, userId: user.id,
        oldValues: { name: row.name, quantity: row.quantity }, newValues: { name: row.name, quantity: next.quantity },
      });
    });
    return await this._item(id);
  }

  async remove(id: number, user: UserPublic): Promise<{ success: boolean }> {
    await this.repo.inTransaction(async () => {
      const row = await this._changeable(id, user);
      if (row.status === 'removed') return;
      if (row.status === 'arrived') throw new BusinessRuleError(`"${row.name}" has arrived already`);
      await this.repo.setRemoved(id);
      this.bus.emit('entity:mutated', { action: 'REMOVE_FROM_ORDER_LIST', table: 'needed_items', recordId: id, userId: user.id, oldValues: { name: row.name, quantity: row.quantity } });
    });
    return { success: true };
  }

  /** Takes a removal back. */
  async restore(id: number, user: UserPublic): Promise<NeededItem> {
    const back = await this.repo.inTransaction(async () => {
      const row = await this._changeable(id, user);
      if (row.status === 'arrived') throw new BusinessRuleError(`"${row.name}" has arrived already`);
      const other = row.status === 'removed' && (await this.repo.getOpenRows()).find((open) => sameThing(open, row));
      if (other) return other.id; // written down again meanwhile
      if (row.status === 'removed') {
        await this.repo.setNeeded(id);
        this.bus.emit('entity:mutated', { action: 'ADD_TO_ORDER_LIST', table: 'needed_items', recordId: id, userId: user.id, newValues: { name: row.name, quantity: row.quantity } });
      }
      return id;
    });
    return await this._item(back);
  }

  // ─── Called by the invoices, inside their transaction ───────────────────────

  /** Goods were received: whatever the list says about them is done. */
  async arrived(product: { id: number; name: string }, purchaseId: number, line: ArrivedLine, userId: number): Promise<void> {
    const open = await this.repo.getOpenRows();
    const rows = open.filter((row) => row.id === line.needed_id || row.product_id === product.id
      || (!row.product_id && nameKey(row.name) === nameKey(product.name)));
    for (const row of rows) {
      await this.repo.setArrived(row.id, product.id, purchaseId);
      this.bus.emit('entity:mutated', {
        action: 'ORDER_LIST_ARRIVED', table: 'needed_items', recordId: row.id, userId, newValues: { name: product.name, purchase_id: purchaseId },
      });
    }
    const [first] = rows;
    if (first && line.keep_needed) {
      await this.repo.insert({
        product_id: product.id, name: product.name, unit_name: null, source: first.source, user_id: first.user_id, created_at: first.created_at, rest_of: first.id,
        quantity: Validate.positiveInteger(line.keep_needed.quantity, `Quantity of "${product.name}" that stays on the list`), unit: unitOf(line.keep_needed.unit),
      });
    }
  }

  /** An invoice, or its line for one product, was deleted: what it brought is needed again. */
  async takenBack(purchaseId: number, productId?: number): Promise<void> {
    for (const row of await this.repo.getByPurchase(purchaseId)) {
      if (productId !== undefined && row.product_id !== productId) continue;
      await this.repo.removeRestOf(row.id);
      if ((await this.repo.getOpenRows()).some((open) => sameThing(open, row))) await this.repo.setRemoved(row.id);
      else await this.repo.setNeeded(row.id);
    }
  }

  async invoicesMerged(fromId: number, toId: number): Promise<void> {
    await this.repo.movePurchase(fromId, toId);
  }

  // ────────────────────────────────────────────────────────────────────────────

  private async _productOf(input: NeededItemInput): Promise<{ id: number; name: string } | null> {
    if (input.product_id === undefined || input.product_id === null) {
      const name = Validate.requiredString(input.name, 'Product name', 200);
      return await this.products.findByName(name) ?? await this.products.findByOtherName(name) ?? null;
    }
    const id = Validate.id(input.product_id, 'Product');
    const [product] = await this.repo.getActiveProducts([id]);
    if (!product) throw new NotFoundError('Product', id);
    return product;
  }

  private async _item(id: number): Promise<NeededItem> {
    const [item] = await this.repo.getOpen(id);
    if (!item) throw new NotFoundError('Item on the list', id);
    return item;
  }

  /** Everybody may write things down, and change what they wrote. The rest is for those who purchase. */
  private async _changeable(id: number, user: UserPublic, status?: NeededItemRow['status']): Promise<NeededItemRow> {
    const row = await this.repo.getById(Validate.id(id, 'Item'));
    if (!row || (status && row.status !== status)) throw new NotFoundError('Item on the list', id);
    if (row.user_id !== user.id && !hasPermission(user.role, resolvePermissions(user), 'purchases.manage')) {
      throw new PermissionError('Somebody else wrote this on the list. Ask them, or somebody who may manage purchases.');
    }
    return row;
  }
}

function sameThing(a: NeededItemRow, b: NeededItemRow): boolean {
  return a.id !== b.id && (a.product_id || b.product_id ? a.product_id === b.product_id : nameKey(a.name) === nameKey(b.name));
}

function quantityOf(quantity: number | null | undefined): number | null {
  return quantity === undefined || quantity === null ? null : Validate.positiveInteger(quantity, 'Quantity');
}

function unitOf(unit: unknown): NeededUnit {
  return unit === undefined || unit === null ? 'parent' : Validate.enum(unit as string, ['parent', 'child'] as const, 'Unit');
}
