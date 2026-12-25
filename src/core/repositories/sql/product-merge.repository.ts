import type { BaseRepository } from './base.repository';
import type { Batch, LookAlikeProduct, Product, ProductMerge } from '../../types/models';
import { onHandSql } from './cycle-count.repository';
import { packPriceSql, unitPriceSql } from './price-sql';

export type NamedProduct = Pick<Product, 'id' | 'name' | 'barcode'>;

/** What a merge can change of a batch. */
export type BatchState = Pick<Batch,
  'id' | 'batch_number' | 'quantity_base' | 'status' | 'version' | 'cost_per_parent' | 'cost_per_child' | 'cost_per_child_override'
  | 'selling_price_parent' | 'selling_price_child' | 'selling_price_parent_override' | 'selling_price_child_override' | 'price_manually_set_at'>;

/** A row of an open stock count, as it is stored. */
export type CountRow = Record<string, string | number | null> & { id: number; cycle_count_id: number; product_id: number };

/** The kept product's place in a full count. */
export type RoundPlace = { round_id: number; product_id: number; not_found: number | null; outdated: number };

/** Records with numbers that change when their product gets another pack size, and those numbers. */
const RESTATED = {
  purchase_items: ['conversion_factor_snapshot'],
  stock_entries: ['quantity_base'],
  inventory_adjustments: ['quantity_base'],
  cycle_count_items: ['expected_quantity', 'counted_quantity', 'first_quantity', 'system_quantity', 'variance', 'unit_cost'],
} as const;
export type RestatedTable = keyof typeof RESTATED;
export const RESTATED_TABLES = Object.keys(RESTATED) as RestatedTable[];
export type Restated = { id: number } & Record<string, number | null>;

/** Records without a batch of their product: they have to be remembered to bring them back. */
export type LooseRecords = Record<LooseTable, number[]>;

const WITH_BATCH = ['transaction_items', 'inventory_adjustments', 'purchase_items', 'stock_entries'] as const;
const WITHOUT_BATCH = [...WITH_BATCH, 'purchase_order_items', 'needed_items'] as const;
type LooseTable = typeof WITHOUT_BATCH[number];

const LIST = '(SELECT value FROM json_each(?))';
/** A product (the first parameter) and those that were merged into it, directly or by way of others. */
const TREE = `WITH RECURSIVE tree(id) AS (
  SELECT ? UNION SELECT m.gone_id FROM tree JOIN product_merges m ON m.kept_id = tree.id WHERE m.undone_at IS NULL)`;

/** Products that were entered twice: which look like it, and all the records that go from one to the other. */
export class ProductMergeRepository {
  constructor(private readonly base: BaseRepository) {}

  async inTransaction<T>(work: () => Promise<T>): Promise<T> {
    return await this.base.inTransaction(work);
  }

  // ─── Pairs ──────────────────────────────────────────────────────────────────

  async getNames(): Promise<NamedProduct[]> {
    return await this.base.getAll('SELECT id, name, barcode FROM products WHERE is_active = 1 ORDER BY name COLLATE NOCASE, id');
  }

  /** The pairs that somebody has found different. */
  async getDifferent(): Promise<Array<[number, number]>> {
    const rows = await this.base.getAll<{ first_id: number; second_id: number }>(
      `SELECT first_id, second_id FROM look_alikes WHERE kind = 'product' AND user_id IS NOT NULL`
    );
    return rows.map((row) => [row.first_id, row.second_id]);
  }

  async setDifferent(firstId: number, secondId: number, userId: number | null): Promise<void> {
    await this.base.run(
      `INSERT INTO look_alikes (kind, first_id, second_id, user_id) VALUES ('product', ?, ?, ?)
       ON CONFLICT (kind, first_id, second_id) DO UPDATE SET user_id = excluded.user_id`,
      [Math.min(firstId, secondId), Math.max(firstId, secondId), userId]
    );
  }

  /** What people need to see to decide, and what the last count found of each. */
  async getDetails(ids: number[]): Promise<Array<LookAlikeProduct & { last_variance: number | null }>> {
    const price = (column: string) => `COALESCE(
      (SELECT ${column} FROM batches b WHERE b.product_id = p.id AND b.status = 'active' AND b.quantity_base > 0 ORDER BY b.expiry_date, b.id LIMIT 1),
      (SELECT ${column} FROM batches b WHERE b.product_id = p.id ORDER BY b.id DESC LIMIT 1), 0)`;
    return await this.base.getAll(
      `SELECT p.id, p.name, p.barcode, p.parent_unit, p.child_unit, p.conversion_factor,
              ${price(packPriceSql('b'))} AS selling_price, ${price(unitPriceSql('b'))} AS selling_price_child, ${onHandSql('p.id')} AS on_hand,
              (SELECT COUNT(*) FROM transaction_items WHERE product_id = p.id) AS sales,
              (SELECT created_at FROM transactions WHERE id = (SELECT MAX(transaction_id) FROM transaction_items WHERE product_id = p.id)) AS last_sold_at,
              (SELECT i.variance FROM cycle_count_items i WHERE i.product_id = p.id AND i.status = 'verified' ORDER BY i.counted_at DESC, i.id DESC LIMIT 1) AS last_variance
       FROM products p WHERE p.id IN ${LIST}`, [JSON.stringify(ids)]
    );
  }

  // ─── Merges ─────────────────────────────────────────────────────────────────

  async create(keptId: number, goneId: number, userId: number): Promise<number> {
    return await this.base.runReturningId(
      `INSERT INTO product_merges (kept_id, gone_id, before, user_id) VALUES (?, ?, '{}', ?)`, [keptId, goneId, userId]
    );
  }

  async setBefore(id: number, before: unknown): Promise<void> {
    await this.base.run('UPDATE product_merges SET before = ? WHERE id = ?', [JSON.stringify(before), id]);
  }

  async getById(id: number): Promise<{ id: number; kept_id: number; gone_id: number; before: string; created_at: string; undone_at: string | null } | undefined> {
    return await this.base.getOne('SELECT id, kept_id, gone_id, before, created_at, undone_at FROM product_merges WHERE id = ?', [id]);
  }

  /** The merges that still hold, the last one first. */
  async getAll(): Promise<ProductMerge[]> {
    return await this.base.getAll<ProductMerge>(
      `SELECT m.id, m.kept_id, k.name AS kept_name, m.gone_id, g.name AS gone_name, u.username, m.created_at,
              ${onHandSql('k.id')} AS on_hand, k.parent_unit, k.child_unit, k.conversion_factor
       FROM product_merges m
       JOIN products k ON k.id = m.kept_id
       JOIN products g ON g.id = m.gone_id
       JOIN users u ON u.id = m.user_id
       WHERE m.undone_at IS NULL ORDER BY m.id DESC`
    );
  }

  async markUndone(id: number, userId: number): Promise<void> {
    await this.base.run(`UPDATE product_merges SET undone_by = ?, undone_at = datetime('now', 'localtime') WHERE id = ?`, [userId, id]);
  }

  // ─── Products ───────────────────────────────────────────────────────────────

  async retire(goneId: number, keptId: number): Promise<void> {
    await this.base.run(
      `UPDATE products SET is_active = CASE WHEN id = ? THEN 0 ELSE is_active END, merged_into = ?, updated_at = datetime('now', 'localtime')
       WHERE id = ? OR merged_into = ?`, [goneId, keptId, goneId, goneId]
    );
  }

  /** A product of its own again, with those that had been merged into it before. */
  async restore(goneId: number): Promise<void> {
    await this.base.run(
      `UPDATE products SET is_active = CASE WHEN id = ? THEN 1 ELSE is_active END, merged_into = CASE WHEN id = ? THEN NULL ELSE ? END,
              updated_at = datetime('now', 'localtime')
       WHERE id IN (${TREE} SELECT id FROM tree)`, [goneId, goneId, goneId, goneId]
    );
  }

  /** Under which names and barcodes the products merged into this one are still known. */
  async refreshNames(id: number): Promise<void> {
    await this.base.run(
      `UPDATE products AS k SET other_names = (
         SELECT group_concat(text, char(10)) FROM (
           SELECT DISTINCT trim(text) AS text FROM (
             SELECT name AS text FROM products WHERE merged_into = k.id UNION ALL SELECT barcode FROM products WHERE merged_into = k.id
           ) WHERE COALESCE(trim(text), '') NOT IN ('', trim(k.name), COALESCE(trim(k.barcode), ''))))
       WHERE id = ?`, [id]
    );
  }

  /** Details of a product, also back to nothing. */
  async setDetails(id: number, details: Record<string, string | number | null>): Promise<void> {
    const columns = Object.keys(details);
    if (columns.length === 0) return;
    await this.base.run(
      `UPDATE products SET ${columns.map((column) => `${column} = ?`).join(', ')}, updated_at = datetime('now', 'localtime') WHERE id = ?`,
      [...Object.values(details), id]
    );
  }

  // ─── Stock and past records ─────────────────────────────────────────────────

  async getBatches(productId: number): Promise<BatchState[]> {
    return await this._batches('product_id = ?', productId);
  }

  async getBatchesById(ids: number[]): Promise<BatchState[]> {
    return await this._batches(`id IN ${LIST}`, JSON.stringify(ids));
  }

  private async _batches(where: string, param: unknown): Promise<BatchState[]> {
    return await this.base.getAll<BatchState>(
      `SELECT id, batch_number, quantity_base, status, version, cost_per_parent, cost_per_child, cost_per_child_override, selling_price_parent,
              selling_price_child, selling_price_parent_override, selling_price_child_override, price_manually_set_at
       FROM batches WHERE ${where} ORDER BY expiry_date, id`, [param]
    );
  }

  /** Change columns of a batch, except its quantity: that needs an adjustment. */
  async setBatch(id: number, columns: Partial<Omit<BatchState, 'id' | 'version' | 'quantity_base' | 'status'>>): Promise<void> {
    const names = Object.keys(columns);
    if (names.length === 0) return;
    await this.base.run(
      `UPDATE batches SET ${names.map((name) => `${name} = ?`).join(', ')}, version = version + 1, updated_at = datetime('now', 'localtime') WHERE id = ?`,
      [...Object.values(columns), id]
    );
  }

  /** Give batches to another product, with their sales, adjustments, invoice lines and entries. */
  async moveBatches(batchIds: number[], fromId: number, toId: number, isUndo = false): Promise<void> {
    const ids = JSON.stringify(batchIds);
    for (const table of WITH_BATCH) {
      await this.base.run(`UPDATE ${table} SET product_id = ? WHERE product_id = ? AND batch_id IN ${LIST}`, [toId, fromId, ids]);
    }
    await this.base.run(
      `UPDATE batches SET product_id = ?, merged_from = ${isUndo ? 'NULLIF(merged_from, ?)' : 'COALESCE(merged_from, ?)'},
              version = version + 1, updated_at = datetime('now', 'localtime')
       WHERE id IN ${LIST}`, [toId, isUndo ? toId : fromId, ids]
    );
  }

  /** Give a product's records without a batch to another one. Returns which they were. */
  async moveLoose(fromId: number, toId: number): Promise<LooseRecords> {
    const moved = {} as LooseRecords;
    for (const table of WITHOUT_BATCH) {
      moved[table] = (await this.base.getAll<{ id: number }>(`SELECT id FROM ${table} WHERE product_id = ?`, [fromId])).map(({ id }) => id);
      await this._moveIds(table, moved[table], fromId, toId);
    }
    return moved;
  }

  async moveLooseBack(moved: LooseRecords, fromId: number, toId: number): Promise<void> {
    for (const table of WITHOUT_BATCH) await this._moveIds(table, moved[table], fromId, toId);
  }

  /** An order that has both products keeps both lines. */
  private async _moveIds(table: LooseTable, ids: number[] | undefined, fromId: number, toId: number): Promise<void> {
    if (!ids?.length) return; // merges of earlier versions don't know every table
    await this.base.run(`UPDATE OR IGNORE ${table} SET product_id = ? WHERE product_id = ? AND id IN ${LIST}`, [toId, fromId, JSON.stringify(ids)]);
  }

  /** The batches a product had when it was merged into the one that has them now, or got from a product merged into it before. */
  async getBatchesOf(goneId: number, holderId: number): Promise<number[]> {
    return (await this.base.getAll<{ id: number }>(
      `${TREE} SELECT id FROM batches WHERE product_id = ? AND merged_from IN (SELECT id FROM tree) ORDER BY id`, [goneId, holderId]
    )).map(({ id }) => id);
  }

  /** The invoice lines or finished counts of a product, with the numbers that depend on its pack size. */
  async getRestated(table: RestatedTable, productId: number): Promise<Restated[]> {
    const isFinished = table === 'cycle_count_items' ? ` AND cycle_count_id NOT IN (SELECT id FROM cycle_counts WHERE status = 'in_progress')` : '';
    return await this.base.getAll<Restated>(`SELECT id, ${RESTATED[table].join(', ')} FROM ${table} WHERE product_id = ?${isFinished} ORDER BY id`, [productId]);
  }

  async getRestatedById(table: RestatedTable, ids: number[]): Promise<Restated[]> {
    return await this.base.getAll<Restated>(`SELECT id, ${RESTATED[table].join(', ')} FROM ${table} WHERE id IN ${LIST} ORDER BY id`, [JSON.stringify(ids)]);
  }

  async setRestated(table: RestatedTable, { id, ...numbers }: Restated): Promise<void> {
    await this.base.run(`UPDATE ${table} SET ${RESTATED[table].map((column) => `${column} = ?`).join(', ')} WHERE id = ?`, [...RESTATED[table].map((column) => numbers[column]), id]);
  }

  // ─── Stock counts ───────────────────────────────────────────────────────────

  /** The rows of these products in open counts, with the kind of count. */
  async getOpenRows(productIds: number[]): Promise<Array<{ row: CountRow; kind: string | null; round_id: number | null }>> {
    const rows = await this.base.getAll<CountRow>(
      `SELECT i.* FROM cycle_count_items i JOIN cycle_counts c ON c.id = i.cycle_count_id
       WHERE c.status = 'in_progress' AND i.product_id IN ${LIST} ORDER BY i.id`, [JSON.stringify(productIds)]
    );
    const counts = new Map((await this.base.getAll<{ id: number; kind: string | null; round_id: number | null }>(
      `SELECT id, kind, round_id FROM cycle_counts WHERE id IN ${LIST}`, [JSON.stringify(rows.map((row) => row.cycle_count_id))]
    )).map((c) => [c.id, c]));
    return rows.map((row) => ({ row, kind: counts.get(row.cycle_count_id)!.kind, round_id: counts.get(row.cycle_count_id)!.round_id }));
  }

  /** The row is for this product from now on. With `counted`, that is what was counted under both names. */
  async setRow(id: number, productId: number, expected: number, counted?: number): Promise<void> {
    await this.base.run('UPDATE cycle_count_items SET product_id = ?, expected_quantity = ? WHERE id = ?', [productId, expected, id]);
    if (counted === undefined) return;
    await this.base.run(
      `UPDATE cycle_count_items SET counted_quantity = ?, confirmed_variance = NULL, first_quantity = NULL, corrected_by = NULL, corrected_at = NULL
       WHERE id = ?`, [counted, id]
    );
  }

  async insertRow(row: CountRow): Promise<void> {
    const columns = Object.keys(row);
    await this.base.run(
      `INSERT INTO cycle_count_items (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`, Object.values(row)
    );
  }

  async areOpen(countIds: number[]): Promise<boolean> {
    const ids = [...new Set(countIds)];
    const row = await this.base.getOne<{ n: number }>(
      `SELECT COUNT(*) AS n FROM cycle_counts WHERE status = 'in_progress' AND id IN ${LIST}`, [JSON.stringify(ids)]
    );
    return row!.n === ids.length;
  }

  /** Whether the product was counted after this moment, in whatever count. */
  async wasCountedSince(productId: number, time: string): Promise<boolean> {
    return !!(await this.base.getOne(
      `SELECT 1 FROM cycle_count_items WHERE product_id = ? AND status <> 'pending' AND counted_at > ? LIMIT 1`, [productId, time]
    ));
  }

  /** Everything the records have of a product, also what is expired. */
  async getOnHand(productId: number): Promise<number> {
    return (await this.base.getOne<{ units: number }>(`SELECT ${onHandSql('?')} AS units`, [productId]))!.units;
  }

  /** What a full count has of these products so far no longer counts for it. Returns the entries it was. */
  async setOutdated(roundId: number, productIds: number[]): Promise<number[]> {
    const ids = (await this.base.getAll<{ id: number }>(
      `SELECT i.id FROM cycle_count_items i JOIN cycle_counts c ON c.id = i.cycle_count_id
       WHERE c.round_id = ? AND c.status = 'completed' AND i.status <> 'pending' AND i.outdated = 0 AND i.product_id IN ${LIST}`,
      [roundId, JSON.stringify(productIds)]
    )).map(({ id }) => id);
    await this.base.run(`UPDATE cycle_count_items SET outdated = 2 WHERE id IN ${LIST}`, [JSON.stringify(ids)]);
    return ids;
  }

  async setCurrent(itemIds: number[]): Promise<void> {
    await this.base.run(`UPDATE cycle_count_items SET outdated = 0 WHERE outdated = 2 AND id IN ${LIST}`, [JSON.stringify(itemIds)]);
  }

  /** The product's place in a full count, if it is part of it. */
  async getPlace(roundId: number, productId: number): Promise<RoundPlace | undefined> {
    return await this.base.getOne<RoundPlace>(
      'SELECT round_id, product_id, not_found, outdated FROM count_round_products WHERE round_id = ? AND product_id = ?', [roundId, productId]
    );
  }

  /** Put a product into a full count next to another one. */
  async addPlace(roundId: number, productId: number, nextTo: number): Promise<void> {
    await this.base.run(
      `INSERT INTO count_round_products (round_id, product_id, part_id, position)
       SELECT round_id, ?, part_id, position FROM count_round_products WHERE round_id = ? AND product_id = ?`, [productId, roundId, nextTo]
    );
  }

  async setPlace({ round_id, product_id, not_found, outdated }: RoundPlace): Promise<void> {
    await this.base.run(
      'UPDATE count_round_products SET not_found = ?, outdated = ? WHERE round_id = ? AND product_id = ?', [not_found, outdated, round_id, product_id]
    );
  }

  async removePlace(roundId: number, productId: number): Promise<void> {
    await this.base.run('DELETE FROM count_round_products WHERE round_id = ? AND product_id = ?', [roundId, productId]);
  }
}
