import type { BaseRepository } from './base.repository';
import { sinceDay, SOLD_SINCE_SQL } from './search';
import { packPriceSql, unitPriceSql } from './price-sql';
import type { IProductRepository } from '../../types/repositories';
import type {
  Product, ProductNames, StockOverviewRow, ProductFilters, PaginatedResult, CreateProductInput, UpdateProductInput, SoldLately, ShelfFacts,
} from '../../types/models';
import { PAGINATION } from '../../common/constants';
import { TODAY_SQL } from '../../common/expiry';

/** What the till can sell. */
const sellable = (b: string) => `${b}.quantity_base > 0 AND ${b}.status = 'active' AND ${b}.expiry_date >= ${TODAY_SQL}`;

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
      WHERE b.product_id = p.id AND ${sellable('b')}), 0) as total_stock_base`;

  /** What the till charges now (for the batch that expires first), or charged last when nothing is on sale. */
  private static readonly SELL_PRICE_SUBQUERY = [[packPriceSql('b'), 'selling_price'], [unitPriceSql('b'), 'selling_price_child']]
    .map(([price, column]) => `COALESCE(
      (SELECT ${price} FROM batches b
        WHERE b.product_id = p.id AND ${sellable('b')}
        ORDER BY b.expiry_date ASC, b.id ASC LIMIT 1),
      (SELECT ${price} FROM batches b WHERE b.product_id = p.id ORDER BY b.created_at DESC, b.id DESC LIMIT 1),
      0) as ${column}`)
    .join(', ');

  /** A product with its stock and its price now. */
  private static readonly SELECT =
    `SELECT p.*, c.name as category_name, ${ProductRepository.STOCK_SUBQUERY},
            ${ProductRepository.SELL_PRICE_SUBQUERY}
     FROM products p
     LEFT JOIN categories c ON p.category_id = c.id`;

  async getAll(): Promise<Product[]> {
    return await this.base.getAll<Product>(`${ProductRepository.SELECT} WHERE p.is_active = 1 ORDER BY p.name`);
  }

  /** Every active product by name, with what it is searched by. */
  async getNames(): Promise<ProductNames[]> {
    return await this.base.getAll<ProductNames>(
      `SELECT p.id, p.name, p.generic_name, p.other_names, p.barcode, p.category_id, p.created_at
       FROM products p WHERE p.is_active = 1 ORDER BY p.name, p.id`
    );
  }

  /** A page of these products, in the order of `ids`. */
  async getPage(ids: number[], filters: Pick<ProductFilters, 'page' | 'limit'>): Promise<PaginatedResult<Product>> {
    const { page, limit, offset } = ProductRepository._paging(filters);
    const wanted = ids.slice(offset, offset + limit);
    const rows = await this.base.getAll<Product>(
      `${ProductRepository.SELECT} WHERE p.id IN (SELECT value FROM json_each(?))`, [JSON.stringify(wanted)]
    );
    const place = new Map(wanted.map((id, i) => [id, i]));
    const data = rows.sort((a, b) => place.get(a.id)! - place.get(b.id)!);
    return { data, total: ids.length, page, limit, totalPages: Math.ceil(ids.length / limit) || 1 };
  }

  private static _paging(filters: Pick<ProductFilters, 'page' | 'limit'>): { page: number; limit: number; offset: number } {
    const page = Math.max(1, filters.page ?? 1);
    const limit = Math.min(PAGINATION.MAX_LIMIT, Math.max(PAGINATION.MIN_LIMIT, filters.limit ?? PAGINATION.DEFAULT_LIMIT));
    return { page, limit, offset: (page - 1) * limit };
  }

  /** What was sold since this day, by product. Sales that were taken back later count, voided ones don't. */
  async getSoldSince(day: string): Promise<SoldLately[]> {
    return await this.base.getAll<SoldLately>(
      `SELECT i.product_id, COUNT(*) AS times, SUM(i.unit_type = 'parent') AS packs
       FROM transactions t JOIN transaction_items i ON i.transaction_id = t.id
       WHERE t.transaction_type = 'sale' AND t.is_voided = 0 AND ${sinceDay('t.created_at')}
       GROUP BY i.product_id`, [day]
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

  /** What lies on the shelves, for the filters of the stock list. Products without any goods have no row. */
  async getShelfFacts(soldSince: string): Promise<ShelfFacts[]> {
    return await this.base.getAll<ShelfFacts>(
      `SELECT s.*, CASE WHEN s.stock > 0 THEN (
                SELECT ${packPriceSql('b')} FROM batches b
                WHERE b.product_id = s.id AND ${sellable('b')} ORDER BY b.expiry_date, b.id LIMIT 1) ELSE 0 END AS price,
              s.stock > 0 AND s.id NOT IN (${SOLD_SINCE_SQL}) AS is_slow
       FROM (
         SELECT b.product_id AS id, SUM(b.quantity_base) AS on_shelf, MIN(b.expiry_date) AS next_expiry,
                SUM(CASE WHEN ${sellable('b')} THEN b.quantity_base ELSE 0 END) AS stock,
                MIN(CASE WHEN b.expiry_date >= ${TODAY_SQL} THEN b.expiry_date END) AS expires
         FROM batches b WHERE b.quantity_base > 0 AND b.status != 'sold_out' GROUP BY b.product_id
       ) s`, [soldSince]
    );
  }

  /** Every active product or those of a category, by name or age. For a search see ProductService.getList. */
  async getList(filters: Omit<ProductFilters, 'search'>): Promise<PaginatedResult<Product>> {
    const conditions: string[] = ['p.is_active = 1'];
    const params: unknown[] = [];

    if (filters.category_id) {
      conditions.push('p.category_id = ?');
      params.push(filters.category_id);
    }

    const { page, limit, offset } = ProductRepository._paging(filters);
    const where = `WHERE ${conditions.join(' AND ')}`;

    const sortCol = filters.sort_by === 'created_at' ? 'p.created_at' : 'p.name';
    const sortDir = filters.sort_dir === 'desc' ? 'DESC' : 'ASC';

    const countRow = await this.base.getOne<{ count: number }>(
      `SELECT COUNT(*) as count FROM products p ${where}`,
      [...params]
    );
    const total = countRow?.count ?? 0;

    const data = await this.base.getAll<Product>(
      `${ProductRepository.SELECT}
       ${where}
       ORDER BY ${sortCol} ${sortDir}, p.id ${sortDir}
       LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );

    return { data, total, page, limit, totalPages: Math.ceil(total / limit) || 1 };
  }

  async getById(id: number): Promise<Product | undefined> {
    return await this.base.getOne<Product>(`${ProductRepository.SELECT} WHERE p.id = ?`, [id]);
  }

  async findByName(name: string): Promise<Product | undefined> {
    return await this.base.getOne<Product>(
      `${ProductRepository.SELECT} WHERE p.is_active = 1 AND LOWER(TRIM(p.name)) = LOWER(TRIM(?))`, [name]
    );
  }

  async findByBarcode(barcode: string): Promise<Product | undefined> {
    return await this.base.getOne<Product>(
      `${ProductRepository.SELECT} WHERE p.barcode = ? AND +p.is_active = 1`, // the + makes SQLite go by the barcode, not through all products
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
