import {
  RESTATED_TABLES, type BatchState, type CountRow, type LooseRecords, type NamedProduct, type ProductMergeRepository, type Restated, type RestatedTable, type RoundPlace,
} from '../repositories/sql/product-merge.repository';
import type { ProductRepository } from '../repositories/sql/product.repository';
import type { BatchRepository } from '../repositories/sql/batch.repository';
import type { CycleCountRepository } from '../repositories/sql/cycle-count.repository';
import type { CountRoundRepository } from '../repositories/sql/count-round.repository';
import type { ProductService } from './product.service';
import type { EventBus } from '../events/event-bus';
import type { LookAlikePair, MergeOptions, Product, ProductMerge } from '../types/models';
import { BusinessRuleError, NotFoundError, ValidationError } from '../types/errors';
import { priceColumns } from '../common/batch-prices';
import { findLookAlikes, type LookAlikes } from '../common/product-names';
import { haveSameUnits, rescaleFor, unitsOf } from '../common/product-merge';
import { nameKey, type Units } from '../common/purchase-match';
import { REASONS } from '../common/stock-check';
import { Validate } from '../common/validation';
import { stateOf } from './count-round.service';

/** Pairs sent at once. The others move up as these are decided. */
const SHOWN = 100;

const PRICES = ['selling_price_parent', 'selling_price_child', 'selling_price_parent_override', 'selling_price_child_override', 'price_manually_set_at'] as const;
const COSTS = ['cost_per_parent', 'cost_per_child', 'cost_per_child_override'] as const;

/** Everything it takes to separate two products again. */
interface Before {
  /** What the two came in, and what they come in as one. */
  units: { kept: Units; gone: Units; merged: Units };
  /** With other units, everything of that product is restated and rounded: what it was and what it became. */
  restated: Array<{ table: RestatedTable; before: Restated; after: Restated }>;
  /** Units per batch that the records didn't explain. */
  unexplained: Array<[number, number]>;
  /** What the merge has written into the kept product: before and after. */
  details: Record<string, [string | number | null, string | number | null]>;
  batches: Array<{ before: BatchState; after: BatchState }>;
  loose: LooseRecords;
  counts: {
    rows: CountRow[];
    left: CountRow | null;
    outdated: number[];
    /** The full count that was open, and the kept product's place in it, if it had one. */
    round_id: number | null;
    place: RoundPlace | null;
  };
}

const pick = <T, K extends keyof T>(from: T, keys: readonly K[]) => Object.fromEntries(keys.map((key) => [key, from[key]])) as Pick<T, K>;
const isSame = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Products that were entered twice, such as with another spacing. Merging them
 * gives all stock, sales and invoices of one to the other, which is then also
 * found by the name and barcode of the first. Nothing is thrown away: the two
 * can be separated again at any time.
 */
export class ProductMergeService {
  /** The pairs of the products as they were the last time. */
  private _found: { products: NamedProduct[]; pairs: Array<LookAlikes<NamedProduct>> } = { products: [], pairs: [] };

  constructor(
    private readonly repo: ProductMergeRepository,
    private readonly products: ProductService,
    private readonly productRepo: ProductRepository,
    private readonly batchRepo: BatchRepository,
    private readonly counts: CycleCountRepository,
    private readonly rounds: CountRoundRepository,
    private readonly bus: EventBus,
  ) {}

  // ─── Pairs ──────────────────────────────────────────────────────────────────

  /** Products that look like the same one, except those somebody has found different. Or any two, to merge them. */
  async getLookAlikes(ids?: [number, number]): Promise<{ total: number; pairs: LookAlikePair[] }> {
    if (ids) return { total: 1, pairs: await this._describe([{ first: await this._product(ids[0]), second: await this._product(ids[1]), reason: null }]) };
    const products = await this.repo.getNames();
    this._found = { products, pairs: findLookAlikes(products, this._found) };
    const different = new Set((await this.repo.getDifferent()).map((pair) => pair.join()));
    const open = this._found.pairs.filter(({ first, second }) => !different.has([first.id, second.id].sort((a, b) => a - b).join()));
    return { total: open.length, pairs: await this._describe(open.slice(0, SHOWN)) };
  }

  private async _describe(pairs: Array<{ first: { id: number }; second: { id: number }; reason: LookAlikePair['reason'] }>): Promise<LookAlikePair[]> {
    const details = new Map((await this.repo.getDetails(pairs.flatMap(({ first, second }) => [first.id, second.id]))).map((p) => [p.id, p]));
    return pairs.map(({ first, second, reason }) => {
      const [a, b] = [details.get(first.id)!, details.get(second.id)!];
      const isFirst = a.sales !== b.sales ? a.sales > b.sales : !!a.barcode !== !!b.barcode ? !!a.barcode : a.id < b.id;
      const found = a.last_variance && a.last_variance === -(b.last_variance ?? 0) && haveSameUnits(a, b) ? Math.abs(a.last_variance) : null;
      const shown = ({ last_variance: _, ...product }: typeof a) => product;
      return { reason, keep_id: isFirst ? a.id : b.id, products: [shown(a), shown(b)], count_difference: found };
    });
  }

  /** These are two products: don't ask about them again. Or ask after all. */
  async markDifferent(firstId: number, secondId: number, different: boolean, userId: number): Promise<void> {
    const [first, second] = [await this._product(firstId), await this._product(secondId)];
    if (first.id === second.id) throw new ValidationError('Choose two different products.', 'product_id');
    await this.repo.setDifferent(first.id, second.id, different ? userId : null);
  }

  async getMerges(): Promise<ProductMerge[]> {
    return await this.repo.getAll();
  }

  // ─── Merging ────────────────────────────────────────────────────────────────

  /**
   * Two entries of one product become one. Its price is that of the product
   * that is kept, and it gets what it lacks from the other one. When the units
   * differ, somebody has to say whose are right.
   */
  async merge(keepId: number, goneId: number, { units }: MergeOptions, userId: number): Promise<ProductMerge> {
    const id = await this.repo.inTransaction(async () => {
      const [first, gone] = [await this._product(keepId), await this._product(goneId)];
      if (first.id === gone.id) throw new ValidationError('Choose two different products.', 'product_id');
      const keptUnits = unitsOf(first);
      const goneUnits = unitsOf(gone);
      const batchesBefore = [...await this.repo.getBatches(first.id), ...await this.repo.getBatches(gone.id)];
      const goneBatches = (await this.repo.getBatches(gone.id)).map((b) => b.id);

      const openRows = (await this.repo.getOpenRows([first.id, gone.id])).map(({ row }) => row);
      const wrong = haveSameUnits(first, gone) ? null : units === 'gone' ? first : units === 'kept' ? gone : undefined;
      if (wrong === undefined) throw new BusinessRuleError('The units of these two products differ. Choose which ones are right.');
      const restated: Before['restated'] = [];
      const unexplained = wrong ? [...await this.batchRepo.getUnexplained(first.id), ...await this.batchRepo.getUnexplained(gone.id)] : [];
      if (wrong) {
        const old = await Promise.all(RESTATED_TABLES.map(async (table) => ({ table, records: await this.repo.getRestated(table, wrong.id) })));
        await this._setUnits(wrong.id, unitsOf(wrong), wrong === first ? goneUnits : keptUnits, userId);
        for (const { table, records } of old) {
          const now = await this.repo.getRestated(table, wrong.id);
          records.forEach((before, i) => restated.push({ table, before, after: now[i] }));
        }
      }
      const kept = await this._product(keepId);
      const counts = await this._readCounts(kept.id, gone.id);

      const mergeId = await this.repo.create(kept.id, gone.id, userId);
      await this._renumber(kept.id, goneBatches);
      await this.repo.moveBatches(goneBatches, gone.id, kept.id);
      const loose = await this.repo.moveLoose(gone.id, kept.id);
      if (kept.selling_price) await this._setPrice(goneBatches, kept);
      await this.repo.retire(gone.id, kept.id);
      await this._complete(kept, gone, userId);
      await this.repo.refreshNames(kept.id);
      const countsBefore = await this._mergeCounts(kept.id, gone.id, counts);

      const after = new Map((await this.repo.getBatchesById(batchesBefore.map((b) => b.id))).map((b) => [b.id, b]));
      const now = await this._product(kept.id);
      const details = pick(now, ['barcode', 'generic_name', 'usage_instructions', 'category_id', 'min_stock_level']);
      const before: Before = {
        units: { kept: keptUnits, gone: goneUnits, merged: unitsOf(kept) },
        restated,
        unexplained,
        details: Object.fromEntries(Object.entries(details).flatMap(([field, value]) => {
          const old = first[field as keyof typeof details];
          return old === value ? [] : [[field, [old, value]]];
        })),
        batches: batchesBefore.filter((b) => goneBatches.includes(b.id) || !isSame(b, after.get(b.id))).map((b) => ({ before: b, after: after.get(b.id)! })),
        loose,
        counts: { ...countsBefore, rows: openRows },
      };
      await this.repo.setBefore(mergeId, before);
      this.bus.emit('entity:mutated', {
        action: 'MERGE_PRODUCTS', table: 'products', recordId: kept.id, userId,
        newValues: { product_name: kept.name, merged_product: gone.name, batches: goneBatches.length },
      });
      return mergeId;
    });
    return (await this.repo.getAll()).find((merge) => merge.id === id)!;
  }

  /**
   * Separate two products that were merged. What was sold since goes with the
   * batch it was sold from. Units, prices and batch numbers are as before,
   * unless somebody has changed them since.
   */
  async undo(mergeId: number, userId: number): Promise<void> {
    await this.repo.inTransaction(async () => {
      const merge = await this.repo.getById(Validate.id(mergeId, 'Merge'));
      if (!merge) throw new NotFoundError('ProductMerge', mergeId);
      if (merge.undone_at) throw new BusinessRuleError('These two products are separate already.');
      const before = JSON.parse(merge.before) as Before;
      const gone = (await this.productRepo.getById(merge.gone_id))!;
      const holder = (await this.productRepo.getById(gone.merged_into!))!;
      const taken = await this.productRepo.findByName(gone.name);
      if (taken) throw new BusinessRuleError(`There is another product called "${gone.name}" now. Change its name first.`);

      const batchIds = await this.repo.getBatchesOf(gone.id, holder.id);
      const now = new Map((await this.repo.getBatchesById(before.batches.map((b) => b.before.id))).map((b) => [b.id, b]));
      const { units } = before;
      const restated = isSame(unitsOf(holder), units.merged) ? await this._unchanged(before.restated) : [];
      const isCountUntouched = await this._isCountUntouched(holder.id, merge.created_at, before.counts);
      await this.repo.moveBatches(batchIds, holder.id, gone.id, true);
      await this.repo.moveLooseBack(before.loose, holder.id, gone.id);
      await this.repo.markUndone(merge.id, userId);
      await this.repo.restore(gone.id);
      for (const id of new Set([gone.id, holder.id, merge.kept_id])) await this.repo.refreshNames(id);

      // The batches are in the units of the product they come from.
      await this.repo.setDetails(gone.id, pick(holder, ['parent_unit', 'child_unit', 'conversion_factor']));
      await this._setUnits(gone.id, unitsOf(holder), units.gone, userId);
      let kept = (await this.productRepo.getById(merge.kept_id))!;
      if (kept.is_active && isSame(unitsOf(kept), units.merged)) await this._setUnits(kept.id, units.merged, units.kept, userId);
      await this.repo.setDetails(kept.id, Object.fromEntries(
        Object.entries(before.details).filter(([field, [, after]]) => kept[field as keyof Product] === after).map(([field, [old]]) => [field, old])
      ));
      kept = (await this.productRepo.getById(kept.id))!;
      const areUnitsBack = isSame(unitsOf(kept), units.kept);
      if (areUnitsBack || isSame(units.merged, units.kept)) for (const { table, before: old } of restated) await this.repo.setRestated(table, old);
      for (const batch of before.batches) await this._restoreBatch(batch, now.get(batch.before.id), userId);
      await this._explain(before.unexplained, areUnitsBack ? [kept.id, gone.id] : [gone.id], userId);
      if (isCountUntouched && areUnitsBack) await this._restoreCounts(kept.id, before.counts);
      else await this._countBoth(holder.id, gone.id);
      this.bus.emit('entity:mutated', {
        action: 'UNMERGE_PRODUCTS', table: 'products', recordId: kept.id, userId,
        newValues: { product_name: kept.name, merged_product: gone.name, batches: batchIds.length },
      });
    });
  }

  /** A product that can be merged: not one that was merged or deleted already. */
  private async _product(id: number): Promise<Product> {
    const product = await this.products.getById(Validate.id(id, 'Product'));
    if (!product.is_active) throw new BusinessRuleError(`"${product.name}" is not in the product list any more. Please open the list again.`);
    return product;
  }

  private async _setUnits(id: number, from: Units, to: Units, userId: number): Promise<void> {
    if (isSame(from, to)) return;
    await this.products.update(id, {
      parent_unit: to.parentUnit, child_unit: to.childUnit, conversion_factor: to.convFactor, rescaleStock: rescaleFor(from, to),
    }, userId);
  }

  /** A product can't have the same batch number twice: "A12" becomes "A12 (2)". */
  private async _renumber(keptId: number, batchIds: number[]): Promise<void> {
    const taken = new Set((await this.repo.getBatches(keptId)).map((b) => nameKey(b.batch_number ?? '')));
    for (const { id, batch_number: number } of await this.repo.getBatchesById(batchIds)) {
      if (!number?.trim()) continue;
      let free = number;
      for (let n = 2; taken.has(nameKey(free)); n++) free = `${number.trim()} (${n})`;
      taken.add(nameKey(free));
      if (free !== number) await this.repo.setBatch(id, { batch_number: free });
    }
  }

  /** The till has one price for a product. */
  private async _setPrice(batchIds: number[], kept: Product): Promise<void> {
    const packSize = kept.conversion_factor || 1;
    const { selling_price_parent, selling_price_child, selling_price_parent_override, selling_price_child_override } =
      priceColumns({ cost: 0, price: kept.selling_price!, pricePerUnit: packSize > 1 ? kept.selling_price_child : null }, packSize);
    for (const id of batchIds) {
      await this.repo.setBatch(id, {
        selling_price_parent, selling_price_child, selling_price_parent_override, selling_price_child_override, price_manually_set_at: null,
      });
    }
  }

  private async _complete(kept: Product, gone: Product, userId: number): Promise<void> {
    await this.products.complete(kept, {
      barcode: gone.barcode ?? undefined, generic_name: gone.generic_name ?? undefined,
      usage_instructions: gone.usage_instructions ?? undefined, category_name: gone.category_name,
    }, userId);
    if (!kept.min_stock_level && gone.min_stock_level) await this.repo.setDetails(kept.id, { min_stock_level: gone.min_stock_level });
  }

  /** The restated records that are still as the merge has left them. */
  private async _unchanged(restated: Before['restated']): Promise<Before['restated']> {
    const now = new Map<string, Restated>();
    for (const table of RESTATED_TABLES) {
      const ids = restated.filter((r) => r.table === table).map((r) => r.after.id);
      for (const record of await this.repo.getRestatedById(table, ids)) now.set(`${table} ${record.id}`, record);
    }
    return restated.filter(({ table, after }) => isSame(now.get(`${table} ${after.id}`), after));
  }

  /** Rounding to other units and back must not leave units that nobody can explain. */
  private async _explain(before: Before['unexplained'], productIds: number[], userId: number): Promise<void> {
    for (const product_id of productIds) {
      const now = new Map(await this.batchRepo.getUnexplained(product_id));
      for (const [batch_id, units] of before) {
        const quantity_base = units - (now.get(batch_id) ?? units);
        if (quantity_base === 0) continue;
        await this.batchRepo.insertAdjustment({ product_id, batch_id, quantity_base, type: 'correction', user_id: userId, reason: REASONS.separated });
      }
    }
  }

  /** Number, prices, costs and quantity as before the merge, as far as nobody has changed them since. `now`: before the units changed back. */
  private async _restoreBatch({ before, after }: Before['batches'][number], now: BatchState | undefined, userId: number): Promise<void> {
    if (!now) return;
    const unchanged = (keys: ReadonlyArray<keyof BatchState>) => (isSame(pick(now, keys), pick(after, keys)) ? pick(before, keys) : {});
    await this.repo.setBatch(now.id, { ...unchanged(['batch_number']), ...unchanged(PRICES), ...unchanged(COSTS) });
    if (now.version !== after.version) return;
    const batch = (await this.batchRepo.getById(now.id))!;
    const units = before.quantity_base - batch.quantity_base;
    if (units === 0 && before.status === batch.status) return;
    await this.batchRepo.updateQuantityOptimistic(batch.id, before.quantity_base, before.status, batch.version);
    if (units !== 0) await this.batchRepo.insertAdjustment({
      product_id: batch.product_id, batch_id: batch.id, quantity_base: -units, type: 'correction', user_id: userId, reason: REASONS.separated,
    });
  }

  // ─── Stock counts ───────────────────────────────────────────────────────────

  /**
   * What open counts have of the two, and what is known of each: by how much
   * its shelf differs from the records. Null when nobody can tell yet. A
   * product without stock needs no counting, and one that a finished part of
   * the same full count has counted is right.
   */
  private async _readCounts(keptId: number, goneId: number) {
    const rows = await this.repo.getOpenRows([keptId, goneId]);
    const live = new Map((await this.counts.getItemsById(rows.map(({ row }) => row.id))).map((item) => [item.id, item]));
    const round = await this.rounds.getOpen();
    const listed = round ? await this.rounds.getProducts(round.id) : [];
    const products = await Promise.all([keptId, goneId].map(async (id) => {
      const place = listed.find((p) => p.product_id === id);
      const state = place ? stateOf(place) : null;
      const stock = await this.repo.getOnHand(id);
      const [own, second] = rows.filter(({ row }) => row.product_id === id && row.status === 'counted' && !row.outdated);
      const known = second ? null
        : own ? { by: own.kind === 'absent' ? 'absent' : 'count', difference: live.get(own.row.id)!.variance! }
        : stock === 0 ? { by: 'none', difference: 0 }
        : state === 'counted' ? { by: 'count', difference: 0 } : null;
      return { state, stock, known };
    }));
    return { rows, round, products };
  }

  /**
   * One row in the open counts instead of two. What was counted under both
   * names is added up as of the later moment. If only one of them was counted,
   * or one was counted and the other not found, the product has to be counted
   * again, now that it is known to be one.
   */
  private async _mergeCounts(
    keptId: number, goneId: number, { rows, round, products }: Awaited<ReturnType<ProductMergeService['_readCounts']>>
  ): Promise<Omit<Before['counts'], 'rows'>> {
    const known = products.map((p) => p.known);
    const ways = new Set(known.map((k) => k?.by ?? 'unknown').filter((by) => by !== 'none'));
    const difference = ways.has('unknown') || ways.size > 1 ? null : known.reduce((sum, k) => sum + k!.difference, 0);
    const counted = rows.filter(({ row }) => row.status === 'counted' && !row.outdated)
      .sort((a, b) => String(a.row.counted_at).localeCompare(String(b.row.counted_at)) || a.row.id - b.row.id);
    const lists = rows.filter(({ kind }) => kind !== 'absent' && kind !== 'walk');
    const left = (counted.length > 0 && difference !== null
      ? counted[counted.length - 1] : lists.find(({ row }) => row.product_id === keptId) ?? lists[0])?.row;
    for (const { row } of rows) if (row !== left) await this.counts.removeItem(row.id);
    if (left) {
      const expected = [keptId, goneId].reduce((sum, id, i) =>
        sum + Number(rows.find(({ row }) => row.product_id === id)?.row.expected_quantity ?? products[i].stock), 0);
      await this.repo.setRow(left.id, keptId, expected);
      if (counted.length > 0 && difference !== null) {
        const books = (await this.counts.getItemById(left.id))!.system_quantity!;
        await this.repo.setRow(left.id, keptId, expected, Math.max(0, books + difference));
      } else if (left.status !== 'pending') await this.counts.clearCount(left.id);
    }

    let outdated: number[] = [];
    let place: RoundPlace | null = null;
    if (round && products.some(({ state }) => state !== null)) {
      place = await this.repo.getPlace(round.id, keptId) ?? null;
      if (!place) await this.repo.addPlace(round.id, keptId, goneId);
      const states = products.flatMap(({ state }) => (state === null || state === 'gone' ? [] : state));
      if (ways.has('absent') && difference !== null || (states.length > 0 && states.every((state) => state === 'missing'))) {
        await this.rounds.setNotFound(round.id, [keptId]);
      } else if (difference === null || states.some((state) => state !== 'counted')) {
        outdated = await this.repo.setOutdated(round.id, [keptId, goneId]);
        await this.rounds.setNotFound(round.id, [keptId], true);
      }
    }
    const row = left ? (await this.repo.getOpenRows([keptId])).find((r) => r.row.id === left.id)!.row : null;
    return { left: row, outdated, round_id: round?.id ?? null, place };
  }

  /** Whether open counts have the product as the merge has left it, and nobody has counted it since. */
  private async _isCountUntouched(holderId: number, since: string, { rows, left }: Before['counts']): Promise<boolean> {
    const now = (await this.repo.getOpenRows([holderId])).map(({ row }) => row);
    return isSame(now, left ? [left] : []) && await this.repo.areOpen(rows.map((row) => row.cycle_count_id)) && !(await this.repo.wasCountedSince(holderId, since));
  }

  private async _restoreCounts(keptId: number, { rows, left, outdated, round_id, place }: Before['counts']): Promise<void> {
    if (left) await this.counts.removeItem(left.id);
    for (const row of rows) await this.repo.insertRow(row);
    await this.repo.setCurrent(outdated);
    if (place) await this.repo.setPlace(place);
    else if (round_id) await this.repo.removePlace(round_id, keptId);
  }

  /** What was counted as one product since can't be told apart: both have to be counted again. */
  private async _countBoth(keptId: number, goneId: number): Promise<void> {
    for (const { row, kind } of await this.repo.getOpenRows([keptId])) {
      if (kind === 'absent' || kind === 'walk') await this.counts.removeItem(row.id);
      else {
        if (row.status !== 'pending') await this.counts.clearCount(row.id);
        await this.counts.addProducts(row.cycle_count_id, [goneId]);
      }
    }
    const round = await this.rounds.getOpen();
    if (!round) return;
    await this.repo.setOutdated(round.id, [keptId, goneId]);
    await this.rounds.setNotFound(round.id, [keptId, goneId], true);
  }
}
