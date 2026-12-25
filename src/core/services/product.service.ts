import { checkUnchanged, type Edited } from '../common/edits';
import type { ProductRepository }  from '../repositories/sql/product.repository';
import type { CategoryRepository } from '../repositories/sql/category.repository';
import type { BatchRepository }    from '../repositories/sql/batch.repository';
import type { SettingsRepository } from '../repositories/sql/settings.repository';
import type { BatchService }       from './batch.service';
import type { EventBus }           from '../events/event-bus';
import type {
  Product, ProductDetails, ProductFilters, ProductNames, ProductPage, CreateProductInput, UpdateProductInput,
  BulkCreateProductInput, ImportedRow, SoldLately, StockFilter, StockListFilters, StockListPage, UserPublic,
} from '../types/models';
import { Validate }                from '../common/validation';
import { diffValues }              from '../common/audit-diff';
import { translateSqlError }       from '../common/sql-errors';
import { batchExpiry }             from '../common/expiry';
import { keptUnits, restateLine }  from '../common/purchase-match';
import { ingredientsOf, searchProducts, type Found, type FoundHow } from '../common/product-search';
import { addDaysISO, todayLocalISO } from '../common/dates';
import { closeness }              from '../common/product-names';
import { HARDLY_SOLD_DAYS }       from '../common/constants';
import { numberSetting }          from '../common/number-settings';
import { hasPermission, resolvePermissions } from '../common/permissions';
import { NotFoundError, ValidationError, BusinessRuleError, PermissionError } from '../types/errors';

/** What receiving goods needs to know about their product. */
export type ReceivingProduct = Pick<Product, 'id' | 'name' | 'parent_unit' | 'child_unit' | 'conversion_factor'>;

/** The data with its units under the names they are kept by; `now` is the product it changes. */
function withKeptUnits<T extends Pick<UpdateProductInput, 'parent_unit' | 'child_unit'>>(data: T, now?: Product): T {
  const { parentUnit, childUnit } = keptUnits(data.parent_unit ?? now?.parent_unit ?? '', data.child_unit ?? '');
  return { ...data, ...(data.parent_unit && { parent_unit: parentUnit }), ...(data.child_unit && { child_unit: childUnit }) };
}

/** What people ask for changes slowly, and finding it out means reading every sale of these days. */
const LATELY_DAYS = 60;
const LATELY_KEPT_MS = 10 * 60_000;
/** As many as a list that somebody picks from can hold. */
const MOST_FOUND = 100;
const MOST_REPLACEMENTS = 12;
const STOCK_FILTERS: StockFilter[] = ['sold-out', 'soon', 'slow', 'no-price'];

export class ProductService {
  private names = new Map<number, ProductNames>();
  private lately: { at: number; sold: Map<number, SoldLately> } | null = null;

  constructor(
    private readonly repo:     ProductRepository,
    private readonly catRepo:  CategoryRepository,
    private readonly batchRepo: BatchRepository,
    private readonly bus:      EventBus,
    private readonly batches:  BatchService,
    private readonly settings: Pick<SettingsRepository, 'get'>
  ) {}

  async getAll(search?: string): Promise<Product[]> {
    return search ? await this.search(search) : await this.repo.getAll();
  }

  /**
   * The active products by name. One that hasn't changed is the same object as
   * before: the search works out once what it compares them by.
   */
  private async _names(): Promise<ProductNames[]> {
    const names = (await this.repo.getNames()).map((now) => {
      const before = this.names.get(now.id);
      return before && (Object.keys(now) as Array<keyof ProductNames>).every((key) => now[key] === before[key]) ? before : now;
    });
    this.names = new Map(names.map((product) => [product.id, product]));
    return names;
  }

  private async _lately(): Promise<Map<number, SoldLately>> {
    if (!this.lately || Math.abs(Date.now() - this.lately.at) > LATELY_KEPT_MS) {
      const sold = await this.repo.getSoldSince(addDaysISO(todayLocalISO(), -LATELY_DAYS));
      this.lately = { at: Date.now(), sold: new Map(sold.map((row) => [row.product_id, row])) };
    }
    return this.lately.sold;
  }

  private async _find(names: ProductNames[], text: string): Promise<Found<ProductNames>> {
    const sold = await this._lately();
    return searchProducts(names, text, (p) => sold.get(p.id)?.times ?? 0);
  }

  /** With the unit it is mostly sold in, which is where a sale starts. */
  private async _withUsualUnit<P extends Product>(products: P[]): Promise<P[]> {
    const sold = await this._lately();
    return products.map((p) => {
      const { times, packs } = sold.get(p.id) ?? { times: 0, packs: 0 };
      return { ...p, usual_unit: p.conversion_factor > 1 && packs * 2 < times ? 'child' : 'parent' };
    });
  }

  async getList(filters: ProductFilters): Promise<ProductPage> {
    const text = String(filters.search ?? '').trim();
    if (!text && filters.sort_by !== 'sold') return await this.repo.getList(filters);

    const names = (await this._names()).filter((p) => !filters.category_id || p.category_id === Number(filters.category_id));
    const sold = await this._lately();
    const { how, products } = text ? await this._find(names, text) : { how: undefined, products: names };
    const sign = filters.sort_dir === 'desc' ? -1 : 1;
    if (!text) products.sort((a, b) => (sold.get(b.id)?.times ?? 0) - (sold.get(a.id)?.times ?? 0));
    else if (filters.sort_by === 'created_at') products.sort((a, b) => sign * (a.created_at.localeCompare(b.created_at) || a.id - b.id));
    else if (sign < 0) products.sort((a, b) => b.name.localeCompare(a.name));

    const page = await this.repo.getPage(products.map((p) => p.id), filters);
    return { ...page, data: await this._withUsualUnit(page.data), ...(how && { how }) };
  }

  /** The products of the shop for whoever looks after the stock, with the numbers of the filters. */
  async getStockList(filters: StockListFilters, user: UserPublic): Promise<StockListPage> {
    const maySeeSlow = hasPermission(user.role, resolvePermissions(user), 'inventory.dead_capital');
    const show = filters.show || undefined;
    if (show && !STOCK_FILTERS.includes(show)) throw new ValidationError('Unknown filter', 'show');
    if (show === 'slow' && !maySeeSlow) throw new PermissionError();

    const today = todayLocalISO();
    const soon = addDaysISO(today, numberSetting('expiry_warning_days', await this.settings.get('expiry_warning_days')));
    const facts = new Map((await this.repo.getShelfFacts(addDaysISO(today, -HARDLY_SOLD_DAYS))).map((row) => [row.id, row]));
    const expires = (id: number) => facts.get(id)?.expires ?? '9999';
    const is: Record<StockFilter, (id: number) => boolean> = {
      'sold-out': (id) => !facts.get(id)?.stock,
      soon: (id) => expires(id) <= soon,
      slow: (id) => facts.get(id)?.is_slow === 1,
      'no-price': (id) => facts.get(id)?.price === 0 && !is['sold-out'](id),
    };

    const text = String(filters.search ?? '').trim();
    const names = (await this._names()).filter((p) => !filters.category_id || p.category_id === Number(filters.category_id));
    const { how, products } = text ? await this._find(names, text) : { how: undefined, products: names };
    const counts: StockListPage['counts'] = { all: products.length };
    for (const name of STOCK_FILTERS) if (name !== 'slow' || maySeeSlow) counts[name] = products.filter((p) => is[name](p.id)).length;

    const shown = show ? products.filter((p) => is[show](p.id)) : [...products];
    if (filters.sort_by === 'created_at') shown.sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id - a.id);
    else if (show === 'soon' && !text) shown.sort((a, b) => expires(a.id).localeCompare(expires(b.id)));
    const page = await this.repo.getPage(shown.map((p) => p.id), filters);
    const data = page.data.map((p) => ({ ...p, on_shelf: facts.get(p.id)?.on_shelf ?? 0, next_expiry: facts.get(p.id)?.next_expiry ?? null }));
    return { ...page, data, counts, ...(how && { how }) };
  }

  /** What can be sold instead of it: the same active ingredient, in stock, the most alike first. */
  async getReplacements(id: number): Promise<Product[]> {
    const product = await this.getById(Validate.id(id));
    const ingredients = ingredientsOf(product);
    if (!ingredients) return [];
    const sold = await this._lately();
    const same = (await this._names())
      .filter((other) => other.id !== product.id && ingredientsOf(other) === ingredients)
      .map(({ id: other, name }) => ({ id: other, name, alike: closeness(product.name, name), times: sold.get(other)?.times ?? 0 }))
      .sort((a, b) => b.alike - a.alike || b.times - a.times || a.name.localeCompare(b.name));
    const { data } = await this.repo.getPage(same.map((p) => p.id), { limit: MOST_FOUND });
    return await this._withUsualUnit(data.filter((p) => p.total_stock_base).slice(0, MOST_REPLACEMENTS));
  }

  async getById(id: number): Promise<Product> {
    const p = await this.repo.getById(id);
    if (!p) throw new NotFoundError('Product', id);
    return p;
  }

  async search(query: string): Promise<Product[]> {
    return query?.trim() ? (await this.getList({ search: query, limit: MOST_FOUND })).data : [];
  }

  /** The products a text fits best, for a search in what was sold. */
  async findIds(text: string, most: number): Promise<{ how: FoundHow; ids: number[] }> {
    const { how, products } = await this._find(await this._names(), text);
    return { how, ids: products.slice(0, most).map((product) => product.id) };
  }

  async findByBarcode(barcode: string): Promise<Product | undefined> {
    const product = barcode?.trim() ? await this.repo.findByBarcode(barcode.trim()) : undefined;
    return product && (await this._withUsualUnit([product]))[0];
  }

  async create(data: CreateProductInput, userId: number): Promise<Product> {
    const name = Validate.requiredString(data.name, 'Product name', 200);

    // Service-level duplicate check (safety net if unique index doesn't exist)
    const existing = await this.repo.findByName(name);
    if (existing) {
      throw new ValidationError(`Product "${name}" already exists`, 'name');
    }

    let categoryId: number | null = null;
    if (data.category_id) {
      const cat = await this.catRepo.getById(data.category_id);
      if (!cat) throw new NotFoundError('Category', data.category_id);
      categoryId = data.category_id;
    }

    if (data.conversion_factor !== undefined) {
      Validate.positiveInteger(data.conversion_factor, 'Conversion factor');
    }

    // H7: a duplicate name/barcode is a UNIQUE-constraint violation, which
    // otherwise falls through every AppError check and reaches the user as
    // "An unexpected error occurred" in a packaged build.
    let result;
    try {
      result = await this.repo.create({ ...withKeptUnits(data), name }, categoryId);
    } catch (err) {
      throw translateSqlError(err);
    }
    const newId = result.lastInsertRowid as number;

    this.bus.emit('entity:mutated', {
      action: 'CREATE_PRODUCT', table: 'products',
      recordId: newId, userId,
      newValues: { name },
    });

    return await this.getById(newId);
  }

  async update(id: number, { before, ...data }: UpdateProductInput & Edited, userId: number): Promise<Product> {
    Validate.id(id);
    const existing = await this.repo.getById(id);
    if (!existing) throw new NotFoundError('Product', id);
    if (existing.merged_into) {
      throw new BusinessRuleError(`"${existing.name}" was merged into "${(await this.getById(existing.merged_into)).name}". Change that one.`);
    }
    data = withKeptUnits(data, existing);
    checkUnchanged(existing, before, data);

    // Only validate category if it's being changed to a new value
    if (data.category_id !== undefined && data.category_id !== null && data.category_id !== existing.category_id) {
      const cat = await this.catRepo.getById(data.category_id);
      if (!cat) throw new NotFoundError('Category', data.category_id);
    }

    // Validate conversion_factor if provided (must be positive integer, prevents division-by-zero)
    if (data.conversion_factor !== undefined) {
      Validate.positiveInteger(data.conversion_factor, 'Conversion factor');
    }

    // Cascade CF change: recalculate child prices with the new CF, and ONLY
    // rescale physical stock when the caller explicitly opts to preserve pack
    // (box) count. quantity_base is the physical count of smallest units, so
    // silently rescaling it on every CF edit corrupted stock (the reported
    // variance bug). Default ('keep_units') leaves quantities untouched.
    // H7: renaming onto an existing product name is the common way to trip
    // the UNIQUE index — translate it into a field error rather than letting
    // it surface as a generic 500.
    try {
      if (data.conversion_factor !== undefined && data.conversion_factor !== existing.conversion_factor) {
        const rescale = data.rescaleStock === 'keep_packs';
        await this.batchRepo.inTransaction(async () => {
          await this.repo.update(id, data);
          if (rescale) {
            await this.batchRepo.rescaleQuantitiesForProduct(id, existing.conversion_factor!, data.conversion_factor!, userId);
          } else {
            // The unit count stays, so each unit keeps its cost and price: pack values follow the pack size.
            await this.batchRepo.rescalePackValuesForProduct(id, existing.conversion_factor!, data.conversion_factor!);
          }
          await this.batchRepo.recalculateChildPricesForProduct(id, data.conversion_factor!);
        });

        this.bus.emit('entity:mutated', {
          action: 'CASCADE_CF_CHANGE', table: 'products',
          recordId: id, userId,
          oldValues: { conversion_factor: existing.conversion_factor },
          newValues: { conversion_factor: data.conversion_factor, rescaleStock: data.rescaleStock ?? 'keep_units' },
        });
      } else {
        await this.repo.update(id, data);
      }
    } catch (err) {
      throw translateSqlError(err);
    }

    // Record the PREVIOUS value of every field the patch actually changed —
    // without this the audit log can only show what a product became, never
    // what it was, so a price/barcode/min-stock edit is unrecoverable.
    const { oldValues, newValues } = diffValues(
      existing as unknown as Record<string, unknown>,
      data as Record<string, unknown>,
    );

    this.bus.emit('entity:mutated', {
      action: 'UPDATE_PRODUCT', table: 'products',
      recordId: id, userId,
      // `product_name` identifies the row in the log without looking like a change.
      oldValues: { product_name: existing.name, ...oldValues },
      newValues: { product_name: existing.name, ...newValues },
    });

    return await this.getById(id);
  }

  async delete(id: number, userId: number): Promise<void> {
    Validate.id(id);
    const existing = await this.repo.getById(id);
    if (!existing) throw new NotFoundError('Product', id);

    // B4: this is only a SOFT delete (is_active = 0) — history (past sales,
    // past adjustments) is exactly what a deactivation should NOT be blocked
    // by, since transaction/adjustment rows never expire. The old check
    // (hasActiveBatches) also counted history, so any product that had ever
    // moved a single unit could never be deactivated again — "sell or adjust
    // all batches first" was permanently unsatisfiable advice. Only
    // remaining physical stock should block it.
    const info = await this.repo.getDeleteInfo(id);
    if (info?.has_stock) {
      throw new ValidationError('Cannot deactivate a product that still has stock. Sell or adjust all batches to zero first.', 'id');
    }

    await this.repo.softDelete(id);

    this.bus.emit('entity:mutated', {
      action: 'DELETE_PRODUCT', table: 'products',
      recordId: id, userId,
      oldValues: { name: existing.name },
    });
  }

  async getDeleteInfo(id: number): Promise<{ has_stock: boolean; batch_count: number; txn_count: number } | undefined> {
    const existing = await this.repo.getById(id);
    if (!existing) return undefined;
    return this.repo.getDeleteInfo(id);
  }

  async bulkDelete(
    ids: number[],
    userId: number
  ): Promise<{ deleted: number[]; errors: Array<{ id: number; reason: string }> }> {
    const deleted: number[] = [];
    const errors: Array<{ id: number; reason: string }> = [];

    for (const id of ids) {
      try {
        await this.delete(id, userId);
        deleted.push(id);
      } catch (err) {
        errors.push({ id, reason: err instanceof Error ? err.message : String(err) });
      }
    }

    return { deleted, errors };
  }

  /** A product that goods can be received for: if it was merged into another one, that. */
  async getForReceiving(id: number): Promise<Product> {
    const product = await this.repo.getCurrent(id);
    if (!product) throw new NotFoundError('Product', id);
    if (product.is_active === 0) {
      throw new BusinessRuleError(`"${product.name}" has been deleted, so nothing can be received for it`);
    }
    return product;
  }

  /**
   * The product that goods are: the one with their barcode, or else with their
   * name (or that was merged into it), completed with what it lacks (see
   * complete); otherwise a new one. Two
   * active products can't share a name (there is a unique index), so goods named
   * like an existing product belong to it. Part of the caller's transaction.
   */
  async findOrCreate(details: ProductDetails, userId: number, replace = false): Promise<{ product: ReceivingProduct; matchedBy: 'barcode' | 'name' | null }> {
    const name = Validate.requiredString(details.name, 'Product name', 200);
    const barcode = Validate.optionalString(details.barcode, 'Barcode', 100) ?? undefined;
    const sameBarcode = barcode ? await this.repo.findByBarcode(barcode) : undefined;
    const existing = sameBarcode ?? await this.repo.findByName(name) ?? await this.repo.findByOtherName(name);
    if (existing) {
      await this.complete(existing, details, userId, replace);
      return { product: existing, matchedBy: sameBarcode ? 'barcode' : 'name' };
    }

    const packSize = Validate.positiveInteger(details.conversion_factor ?? 1, 'Conversion factor');
    const product = withKeptUnits({
      name,
      parent_unit: details.parent_unit || 'Box',
      child_unit: details.child_unit || (packSize > 1 ? 'Strip' : ''),
      conversion_factor: packSize,
    });
    const { lastInsertRowid: id } = await this.repo.create({
      ...product, barcode,
      generic_name: details.generic_name,
      usage_instructions: details.usage_instructions,
      min_stock_level: Validate.nonNegativeNumber(details.min_stock_level ?? 0, 'Min stock level'),
    }, details.category_name?.trim() ? await this._categoryId(details.category_name) : null);
    return { product: { id, ...product }, matchedBy: null };
  }

  /**
   * Fill in what a product lacks: its generic (scientific) name, instructions,
   * category and barcode, unless another product has that barcode. What is
   * already set stays, as the product record is the authority. With `replace`,
   * the generic name, the instructions and the minimum stock given replace it.
   */
  async complete(product: Product, details: Omit<ProductDetails, 'name'>, userId: number, replace = false): Promise<void> {
    const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
    const change: UpdateProductInput = {};
    const oldValues: Record<string, unknown> = {};
    const newValues: Record<string, unknown> = {};
    const set = <K extends keyof UpdateProductInput & keyof Product>(field: K, value: UpdateProductInput[K]) => {
      change[field] = value;
      oldValues[field] = product[field] ?? null;
      newValues[field] = value;
    };

    const generic = text(details.generic_name).slice(0, 200);
    if (generic && generic !== text(product.generic_name) && (replace || !text(product.generic_name))) set('generic_name', generic);
    const instructions = text(details.usage_instructions);
    if (instructions && instructions !== text(product.usage_instructions) && (replace || !text(product.usage_instructions))) set('usage_instructions', instructions);
    if (replace && details.min_stock_level !== undefined) {
      const minimum = Validate.nonNegativeNumber(details.min_stock_level, 'Min stock level');
      if (minimum !== product.min_stock_level) set('min_stock_level', minimum);
    }
    const category = text(details.category_name);
    if (category && !product.category_id) {
      change.category_id = await this._categoryId(category);
      oldValues.category_id = product.category_id ?? null;
      newValues.category_name = category;
    }
    const barcode = text(details.barcode);
    if (barcode && !text(product.barcode) && ((await this.repo.findByBarcode(barcode))?.id ?? product.id) === product.id) set('barcode', barcode);

    if (Object.keys(change).length === 0) return;
    await this.repo.update(product.id, change);
    this.bus.emit('entity:mutated', {
      action: 'UPDATE_PRODUCT', table: 'products',
      recordId: product.id, userId, oldValues, newValues,
    });
  }

  /** The category of that name, created when the pharmacy has none by that name yet. */
  private async _categoryId(name: string): Promise<number> {
    const cleaned = Validate.requiredString(name, 'Category name', 100);
    const existing = await this.catRepo.findByName(cleaned);
    return existing ? existing.id : (await this.catRepo.create(cleaned)).lastInsertRowid;
  }

  /** Products and stock from a file or quick entry. A row that can't be saved leaves nothing behind and doesn't stop the others. */
  async bulkCreate(items: BulkCreateProductInput[], userId: number): Promise<ImportedRow[]> {
    if (!Array.isArray(items) || items.length === 0) {
      throw new ValidationError('Items array is required and must not be empty', 'items');
    }
    const results: ImportedRow[] = [];
    await this.repo.inTransaction(async () => {
      for (const item of items) {
        const name = String(item.name ?? '').trim();
        try {
          results.push({ success: true, name, ...await this.repo.savepoint(() => this._importRow(item, userId)) });
        } catch (err) {
          results.push({ success: false, name, error: (translateSqlError(err) as Error).message });
        }
      }
    });

    const errors = results.filter(r => !r.success).map(r => `${r.name}: ${r.error}`);
    this.bus.emit('entity:mutated', {
      action: 'BULK_CREATE_PRODUCTS', table: 'products',
      recordId: null, userId,
      newValues: { scope: 'bulk', count: results.length - errors.length, failedCount: errors.length, errors },
    });
    return results;
  }

  private async _importRow(item: BulkCreateProductInput, userId: number): Promise<{ id: number; created: boolean }> {
    let product: ReceivingProduct;
    let created = false;
    if (item.product_id) {
      const known = await this.getForReceiving(item.product_id);
      await this.complete(known, item, userId, item.update);
      product = known;
    } else {
      const found = await this.findOrCreate(item, userId, item.update);
      product = found.product;
      created = !found.matchedBy;
    }

    const given = {
      ...item,
      expiry_date: batchExpiry(item.expiry_date, item.name),
      quantity_base: Validate.nonNegativeNumber(item.quantity_base ?? 0, 'Quantity'),
      cost_per_parent: item.cost_per_parent ?? 0,
    };
    const goods = created ? given : ProductService._inPacksOf(product, given);
    if (goods.quantity_base > 0) {
      await this.batches.receive(product, goods, userId, { keepOtherPrices: item.keep_other_prices });
    } else if (item.update && !created && goods.selling_price_parent) {
      await this.batches.updateSellingPricesByProduct(product.id, goods.selling_price_parent, goods.selling_price_child ?? null, userId);
    }
    return { id: product.id, created };
  }

  /** Goods counted in the packs of their row (a box of 10 strips), in those of their product (a box of 3). */
  private static _inPacksOf<T extends BulkCreateProductInput & { quantity_base: number; cost_per_parent: number }>(product: ReceivingProduct, goods: T): T {
    if (!goods.parent_unit && !goods.conversion_factor) return goods; // counted in the product's own
    const packSize = product.conversion_factor || 1;
    const from = { parentUnit: goods.parent_unit ?? '', childUnit: goods.child_unit ?? '', convFactor: goods.conversion_factor || 1 };
    const line = restateLine(
      { quantity: goods.quantity_base / from.convFactor, cost: goods.cost_per_parent, sellPrice: goods.selling_price_parent ?? 0, sellPriceChild: goods.selling_price_child ?? 0 },
      from, { parentUnit: product.parent_unit ?? '', childUnit: product.child_unit ?? '', convFactor: packSize },
    );
    if (from.convFactor === packSize && line.cost === goods.cost_per_parent) return goods; // the same packs
    return {
      ...goods,
      quantity_base: Math.round(line.quantity * packSize),
      cost_per_parent: line.cost, cost_per_child: undefined,
      selling_price_parent: line.sellPrice, selling_price_child: line.sellPriceChild,
    };
  }
}
