import type { ProductRepository }  from '../repositories/sql/product.repository';
import type { CategoryRepository } from '../repositories/sql/category.repository';
import type { BatchRepository }    from '../repositories/sql/batch.repository';
import type { SettingsRepository } from '../repositories/sql/settings.repository';
import type { EventBus }           from '../events/event-bus';
import type { Product, ProductFilters, PaginatedResult, CreateProductInput, UpdateProductInput, BulkCreateProductInput } from '../types/models';
import { Validate }                from '../common/validation';
import { diffValues }              from '../common/audit-diff';
import { translateSqlError }       from '../common/sql-errors';
import { NotFoundError, ValidationError } from '../types/errors';
import { Money }                   from '../common/money';

export class ProductService {
  constructor(
    private readonly repo:     ProductRepository,
    private readonly catRepo:  CategoryRepository,
    private readonly batchRepo: BatchRepository,
    private readonly bus:      EventBus,
    private readonly settingsRepo?: SettingsRepository
  ) {}

  async getAll(search?: string): Promise<Product[]> {
    return search ? await this.repo.search(search) : await this.repo.getAll();
  }

  async getList(filters: ProductFilters): Promise<PaginatedResult<Product>> {
    return await this.repo.getList(filters);
  }

  async getById(id: number): Promise<Product> {
    const p = await this.repo.getById(id);
    if (!p) throw new NotFoundError('Product', id);
    return p;
  }

  async search(query: string): Promise<Product[]> {
    if (!query?.trim()) return [];
    return await this.repo.search(query.trim());
  }

  async findByBarcode(barcode: string): Promise<Product | undefined> {
    if (!barcode?.trim()) return undefined;
    return await this.repo.findByBarcode(barcode.trim());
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
      result = await this.repo.create({ ...data, name }, categoryId);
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

  async update(id: number, data: UpdateProductInput, userId: number): Promise<Product> {
    Validate.id(id);
    const existing = await this.repo.getById(id);
    if (!existing) throw new NotFoundError('Product', id);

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

  async bulkCreate(
    items: BulkCreateProductInput[],
    userId: number
  ): Promise<Array<{ success: boolean; name: string; error?: string; id?: number }>> {
    if (!Array.isArray(items) || items.length === 0) {
      throw new ValidationError('Items array is required and must not be empty', 'items');
    }
    let defaultMarkupPercent = 20;
    if (this.settingsRepo) {
      const raw = await this.settingsRepo.get('default_markup_percent');
      const parsed = Number(raw);
      if (Number.isFinite(parsed) && parsed > 0) defaultMarkupPercent = parsed;
    }
    const results = await this.repo.bulkCreate(items, { defaultMarkupPercent });
    const successCount = results.filter(r => r.success).length;
    const failedCount = results.length - successCount;
    const errors = results.filter(r => !r.success).map(r => `${r.name}: ${r.error}`);
    if (successCount > 0 || failedCount > 0) {
      this.bus.emit('entity:mutated', {
        action: 'BULK_CREATE_PRODUCTS', table: 'products',
        recordId: null, userId,
        newValues: { scope: 'bulk', count: successCount, failedCount, errors },
      });
    }
    return results;
  }
}
