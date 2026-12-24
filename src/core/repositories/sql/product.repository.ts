import type { BaseRepository } from './base.repository';
import { containsText } from './search';
import { packPriceSql, unitPriceSql } from './price-sql';
import type { IProductRepository } from '../../types/repositories';
import type { Product, StockOverviewRow, ProductFilters, PaginatedResult, CreateProductInput, UpdateProductInput } from '../../types/models';
import { PAGINATION } from '../../common/constants';
import { TODAY_SQL } from '../../common/expiry';

export class ProductRepository implements IProductRepository {
  constructor(private readonly base: BaseRepository) {}

  async inTransaction<T>(work: () => Promise<T>): Promise<T> {
    return await this.base.inTransaction(work);
  }

  /** Inside a transaction: what `work` wrote is undone when it fails, the rest stays. */
  async savepoint<T>(work: () => Promise<T>): Promise<T> {
    return await this.base.savepoint(work);
  }

  private static readonly STOCK_SUBQUERY =
    `COALESCE((SELECT SUM(b.quantity_base) FROM batches b
      WHERE b.product_id = p.id AND b.quantity_base > 0
        AND b.status = 'active' AND b.expiry_date >= ${TODAY_SQL}), 0) as total_stock_base`;

  /** What the till charges now (for the batch that expires first), or charged last when nothing is on sale. */
  private static readonly SELL_PRICE_SUBQUERY = [[packPriceSql('b'), 'selling_price'], [unitPriceSql('b'), 'selling_price_child']]
    .map(([price, column]) => `COALESCE(
      (SELECT ${price} FROM batches b
        WHERE b.product_id = p.id AND b.status = 'active' AND b.quantity_base > 0 AND b.expiry_date >= ${TODAY_SQL}
        ORDER BY b.expiry_date ASC, b.id ASC LIMIT 1),
      (SELECT ${price} FROM batches b WHERE b.product_id = p.id ORDER BY b.created_at DESC, b.id DESC LIMIT 1),
      0) as ${column}`)
    .join(', ');

  async getAll(search?: string): Promise<Product[]> {
    if (search) return this.search(search);
    return await this.base.getAll<Product>(
      `SELECT p.*, c.name as category_name, ${ProductRepository.STOCK_SUBQUERY},
              ${ProductRepository.SELL_PRICE_SUBQUERY}
       FROM products p
       LEFT JOIN categories c ON p.category_id = c.id
       WHERE p.is_active = 1
       ORDER BY p.name`
    );
  }

  /** Every active product with what lies on its shelf, also what can't be sold any more, and the numbers of all its batches. */
  async getStockOverview(): Promise<StockOverviewRow[]> {
    return await this.base.getAll<StockOverviewRow>(
      `SELECT p.*, c.name as category_name, ${ProductRepository.STOCK_SUBQUERY},
              ${ProductRepository.SELL_PRICE_SUBQUERY},
              COALESCE(s.on_shelf, 0) AS on_shelf, s.next_expiry, s.batch_numbers
       FROM products p
       LEFT JOIN categories c ON p.category_id = c.id
       LEFT JOIN (
         SELECT product_id,
                SUM(CASE WHEN quantity_base > 0 AND status != 'sold_out' THEN quantity_base ELSE 0 END) AS on_shelf,
                MIN(CASE WHEN quantity_base > 0 AND status != 'sold_out' THEN expiry_date END) AS next_expiry,
                GROUP_CONCAT(batch_number, char(10)) AS batch_numbers
         FROM batches GROUP BY product_id
       ) s ON s.product_id = p.id
       WHERE p.is_active = 1
       ORDER BY p.name, p.id`
    );
  }

  async getList(filters: ProductFilters): Promise<PaginatedResult<Product>> {
    const conditions: string[] = ['p.is_active = 1'];
    const params: unknown[] = [];

    if (filters.search) {
      const match = containsText(['p.name', 'p.generic_name', 'p.barcode', 'p.other_names'], filters.search);
      conditions.push(match.sql);
      params.push(...match.params);
    }
    if (filters.category_id) {
      conditions.push('p.category_id = ?');
      params.push(filters.category_id);
    }

    const page  = Math.max(1, filters.page ?? 1);
    const limit = Math.min(PAGINATION.MAX_LIMIT, Math.max(PAGINATION.MIN_LIMIT, filters.limit ?? PAGINATION.DEFAULT_LIMIT));
    const offset = (page - 1) * limit;
    const where = `WHERE ${conditions.join(' AND ')}`;

    const sortCol = filters.sort_by === 'created_at' ? 'p.created_at' : 'p.name';
    const sortDir = filters.sort_dir === 'desc' ? 'DESC' : 'ASC';

    const countRow = await this.base.getOne<{ count: number }>(
      `SELECT COUNT(*) as count FROM products p ${where}`,
      [...params]
    );
    const total = countRow?.count ?? 0;

    const data = await this.base.getAll<Product>(
      `SELECT p.*, c.name as category_name, ${ProductRepository.STOCK_SUBQUERY},
              ${ProductRepository.SELL_PRICE_SUBQUERY}
       FROM products p
       LEFT JOIN categories c ON p.category_id = c.id
       ${where}
       ORDER BY ${sortCol} ${sortDir}, p.id ${sortDir}
       LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );

    return { data, total, page, limit, totalPages: Math.ceil(total / limit) || 1 };
  }

  async getById(id: number): Promise<Product | undefined> {
    return await this.base.getOne<Product>(
      `SELECT p.*, c.name as category_name, ${ProductRepository.STOCK_SUBQUERY},
              ${ProductRepository.SELL_PRICE_SUBQUERY}
       FROM products p
       LEFT JOIN categories c ON p.category_id = c.id
       WHERE p.id = ?`,
      [id]
    );
  }

  async search(query: string): Promise<Product[]> {
    const match = containsText(['p.name', 'p.generic_name', 'p.barcode', 'p.other_names'], query);
    return await this.base.getAll<Product>(
      `SELECT p.*, c.name as category_name, ${ProductRepository.STOCK_SUBQUERY},
              ${ProductRepository.SELL_PRICE_SUBQUERY}
       FROM products p
       LEFT JOIN categories c ON p.category_id = c.id
       WHERE p.is_active = 1
         AND ${match.sql}
       ORDER BY p.name
       LIMIT 100`,
      match.params
    );
  }

  async findByName(name: string): Promise<Product | undefined> {
    return await this.base.getOne<Product>(
      `SELECT p.*, c.name as category_name, ${ProductRepository.STOCK_SUBQUERY},
              ${ProductRepository.SELL_PRICE_SUBQUERY}
       FROM products p
       LEFT JOIN categories c ON p.category_id = c.id
       WHERE p.is_active = 1 AND LOWER(TRIM(p.name)) = LOWER(TRIM(?))`,
      [name]
    );
  }

  async findByBarcode(barcode: string): Promise<Product | undefined> {
    return await this.base.getOne<Product>(
      `SELECT p.*, c.name as category_name, ${ProductRepository.STOCK_SUBQUERY},
              ${ProductRepository.SELL_PRICE_SUBQUERY}
       FROM products p
       LEFT JOIN categories c ON p.category_id = c.id
       WHERE p.barcode = ? AND +p.is_active = 1`, // the + makes SQLite go by the barcode, not through all products
      [barcode]
    ) ?? await this.findByOtherName(barcode);
  }

  /** The product that another one with this name or barcode was merged into. */
  async findByOtherName(name: string): Promise<Product | undefined> {
    const merged = await this.base.getOne<{ id: number }>(
      `SELECT m.id FROM products g CROSS JOIN products m ON m.id = g.merged_into AND m.is_active = 1 -- by its index: only the few merged ones
       WHERE g.merged_into > 0 AND (LOWER(TRIM(g.name)) = LOWER(TRIM(?)) OR TRIM(g.barcode) = TRIM(?)) ORDER BY g.id DESC LIMIT 1`, [name, name]
    );
    return merged && await this.getById(merged.id);
  }

  /** A product by its number, or the one it was merged into. */
  async getCurrent(id: number): Promise<Product | undefined> {
    const product = await this.getById(id);
    return product?.merged_into ? await this.getById(product.merged_into) : product;
  }

  async create(data: CreateProductInput, categoryId: number | null) {
    return await this.base.runImmediate(
      `INSERT INTO products (name, generic_name, usage_instructions, category_id,
       barcode, parent_unit, child_unit, conversion_factor, min_stock_level, requires_expiry)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        data.name,
        data.generic_name ?? null,
        data.usage_instructions ?? null,
        categoryId,
        data.barcode ?? null,
        data.parent_unit ?? 'Box',
        data.child_unit ?? 'Strip',
        data.conversion_factor ?? 1,
        data.min_stock_level ?? 0,
        data.requires_expiry === undefined || data.requires_expiry ? 1 : 0,
      ]
    );
  }

  async update(id: number, data: UpdateProductInput): Promise<void> {
    // These can be emptied: null clears them, only undefined leaves them alone.
    type Clearable = 'generic_name' | 'usage_instructions' | 'barcode';
    const given = (column: Clearable) => (data[column] !== undefined ? '?' : column);
    const value = (column: Clearable) => (data[column] !== undefined ? [data[column] || null] : []);
    await this.base.runImmediate(
      `UPDATE products SET
         name = COALESCE(?, name),
         generic_name = ${given('generic_name')},
         usage_instructions = ${given('usage_instructions')},
         category_id = ${'category_id' in data ? '?' : 'category_id'},
         barcode = ${given('barcode')},
         parent_unit = COALESCE(?, parent_unit),
         child_unit = COALESCE(?, child_unit),
         conversion_factor = COALESCE(?, conversion_factor),
         min_stock_level = COALESCE(?, min_stock_level),
         requires_expiry = COALESCE(?, requires_expiry),
         is_active = COALESCE(?, is_active),
         updated_at = datetime('now', 'localtime')
       WHERE id = ?`,
      [
        data.name ?? null,
        ...value('generic_name'),
        ...value('usage_instructions'),
        ...('category_id' in data ? [data.category_id ?? null] : []),
        ...value('barcode'),
        data.parent_unit ?? null,
        data.child_unit ?? null,
        data.conversion_factor ?? null,
        data.min_stock_level ?? null,
        data.requires_expiry !== undefined ? (data.requires_expiry ? 1 : 0) : null,
        data.is_active !== undefined ? (data.is_active ? 1 : 0) : null,
        id,
      ]
    );
  }

  async softDelete(id: number): Promise<void> {
    await this.base.runImmediate(
      `UPDATE products SET is_active = 0, updated_at = datetime('now', 'localtime') WHERE id = ?`,
      [id]
    );
  }

  async hasActiveBatches(id: number): Promise<boolean> {
    // Check ANY batch with stock (active, quarantine, or sold_out with remaining quantity)
    // Also check batches referenced by transactions or adjustments
    const row = await this.base.getOne<{ cnt: number }>(
      `SELECT COUNT(*) as cnt FROM batches
       WHERE product_id = ? AND (quantity_base > 0 OR
         EXISTS (SELECT 1 FROM transaction_items WHERE batch_id = batches.id) OR
         EXISTS (SELECT 1 FROM inventory_adjustments WHERE batch_id = batches.id))`,
      [id]
    );
    return (row?.cnt ?? 0) > 0;
  }

  async getDeleteInfo(id: number): Promise<{ has_stock: boolean; batch_count: number; txn_count: number }> {
    const stockRow = await this.base.getOne<{ qty: number; batches: number }>(
      `SELECT COALESCE(SUM(quantity_base), 0) as qty, COUNT(*) as batches
       FROM batches WHERE product_id = ? AND quantity_base > 0`,
      [id]
    );
    const txnRow = await this.base.getOne<{ cnt: number }>(
      `SELECT COUNT(DISTINCT ti.transaction_id) as cnt
       FROM transaction_items ti JOIN batches b ON b.id = ti.batch_id WHERE b.product_id = ?`,
      [id]
    );
    return {
      has_stock: (stockRow?.qty ?? 0) > 0,
      batch_count: stockRow?.batches ?? 0,
      txn_count: txnRow?.cnt ?? 0,
    };
  }
}
