import type { CountRoundRepository, OpenCount, RoundProduct } from '../repositories/sql/count-round.repository';
import type { CycleCountRepository } from '../repositories/sql/cycle-count.repository';
import type { CycleCountService } from './cycle-count.service';
import type { EventBus } from '../events/event-bus';
import type {
  CountPart, CountPartDetails, CountRound, CountRoundDetails, CountRoundInput, CountRoundSummary, CycleCount, CycleCountItem, UserPublic,
} from '../types/models';
import type { MutationAction } from '../types/events';
import { BusinessRuleError, ConflictError, NotFoundError, PermissionError } from '../types/errors';
import { cutIntoParts, isBusy, PART_ORDERS, partsInTurn, type PartOrder } from '../common/count-parts';
import { addDaysISO, PAPER_LIST_DAYS, todayLocalISO } from '../common/dates';
import { Validate } from '../common/validation';

type Actor = Pick<UserPublic, 'id' | 'role'>;

/** What is left to do for a product of a full count. One that was sold out before anybody looked for it needs no counting. */
export function stateOf(p: RoundProduct): 'counted' | 'gone' | 'missing' | 'to_count' {
  if (p.item_id !== null) return 'counted';
  if (p.stock_now <= 0 || p.not_found === 0) return 'gone';
  return p.not_found !== null ? 'missing' : 'to_count';
}

/**
 * Full counts: everything in stock, over as many days as it takes. It is cut
 * into parts, and every part is a stock count of its own that is finished and
 * booked while the shop goes on selling. A product is done as soon as it is in
 * any count that belongs to the full one, so people can also scan along the
 * shelves without a list, and tick the products off in all the parts.
 */
export class CountRoundService {
  constructor(
    private readonly repo: CountRoundRepository,
    private readonly countRepo: CycleCountRepository,
    private readonly counts: CycleCountService,
    private readonly bus: EventBus
  ) {}

  async getAll(): Promise<CountRoundSummary[]> {
    return await this.repo.getAll();
  }

  async getById(id: number): Promise<CountRoundDetails> {
    const round = await this._round(id);
    const products = await this.repo.getProducts(id);
    const open = await this.repo.getOpenCounts(id);
    const differences = products.flatMap((p) => (p.item_id === null ? [] : p.variance ?? 0));
    return {
      ...round,
      products: products.length,
      to_count: products.filter((p) => stateOf(p) === 'to_count').length,
      parts: this._parts(products, open),
      counts: open.filter((c) => c.part_id === null && c.kind !== 'absent')
        .map((c) => ({ id: c.id, name: c.name, kind: c.kind, counter_id: c.counter_id, counter: c.counter ?? c.created_by_username, counted: c.counted })),
      missing: products.filter((p) => p.not_found && (p.is_absent || stateOf(p) === 'missing')).map((p) => ({
        product_id: p.product_id, name: p.name, parent_unit: p.parent_unit, child_unit: p.child_unit, conversion_factor: p.conversion_factor,
        part_id: p.part_id, not_found: p.not_found!, stock_now: p.stock_now, is_absent: !!p.is_absent,
      })),
      right: differences.filter((n) => n === 0).length,
      less: differences.filter((n) => n < 0).length,
      more: differences.filter((n) => n > 0).length,
    };
  }

  /** Begin with everything in stock. Counts that are going on already become part of it. */
  async create(data: CountRoundInput, user: Actor): Promise<CountRoundDetails> {
    const input = this._input(data);
    const id = await this.repo.inTransaction(async () => {
      if (await this.repo.getOpen()) throw new BusinessRuleError('There is a full count already. Finish that one first.');
      const products = (await this.counts.getProducts()).filter((p) => p.on_hand > 0);
      if (products.length === 0) throw new BusinessRuleError('There is nothing in stock to count.');
      const newId = await this.repo.create(input, user.id);
      await this._cut(newId, products, input, 0);
      await this.repo.adoptOpenCounts(newId, addDaysISO(todayLocalISO(), -PAPER_LIST_DAYS));
      this._announce('START_COUNT_ROUND', newId, user, { ...input, products: products.length });
      return newId;
    });
    return await this.getById(id);
  }

  /** Cut what nobody has counted or begun yet in another way. */
  async change(id: number, data: CountRoundInput, user: Actor): Promise<CountRoundDetails> {
    const input = this._input(data);
    await this.repo.inTransaction(async () => {
      const { name, order_by, part_size } = await this._openRound(id);
      const products = await this.repo.getProducts(id);
      const left = products.filter((p) => stateOf(p) === 'to_count' && !p.is_open)
        .map((p) => ({ id: p.product_id, name: p.name, category_name: p.category_name }))
        .sort((a, b) => a.name.localeCompare(b.name));
      await this.repo.update(id, input);
      await this.repo.removeProducts(id, left.map((p) => p.id));
      await this._cut(id, left, input, Math.max(0, ...products.map((p) => p.position)) + 1);
      this._announce('CHANGE_COUNT_ROUND', id, user, { ...input }, { name, order_by, part_size });
    });
    return await this.getById(id);
  }

  /**
   * Count a part: `partId`, or the next one. Somebody who went on to other
   * things without finishing it finds their entries again, and so does whoever
   * takes it over: anybody on another day, an administrator at any time. What
   * waits in other lists of the full count comes along. Only an ordinary stock
   * count that somebody is at today keeps its products while there are others.
   */
  async openPart(id: number, partId: number | null, user: Actor): Promise<CycleCount> {
    const countId = await this.repo.inTransaction(async () => {
      const round = await this._openRound(id);
      const today = todayLocalISO();
      const products = await this.repo.getProducts(id);
      const open = await this.repo.getOpenCounts(id);
      const parts = this._parts(products, open);
      const wanted = partId === null ? partsInTurn(parts, user.id, today) : parts.filter((p) => p.id === partId);
      if (wanted.length === 0 && partId !== null) throw new NotFoundError('CountPart', partId);
      if (partId !== null && wanted[0].counter_id !== user.id && user.role !== 'admin' && isBusy(wanted[0], today)) {
        throw new ConflictError(`${wanted[0].counter} is counting this part. Take another one.`);
      }

      const toCount = products.filter((p) => stateOf(p) === 'to_count');
      const isKept = (c: OpenCount) => c.part_id === null && c.kind !== 'walk' && c.active_at.slice(0, 10) >= today;
      const elsewhere = new Map((await this.countRepo.getOpenElsewhere(toCount.map((p) => p.product_id))).map((row) => [row.product_id, row]));
      let taken: string | undefined;
      for (const lists of [open.filter((c) => !isKept(c)), open]) {
        for (const part of wanted) {
          const own = toCount.filter((p) => p.part_id === part.id).map((p) => p.product_id);
          if (own.length === 0 && part.count_id === null) throw new BusinessRuleError('This part is finished. If a number is wrong, tell an administrator.');
          const free = own.filter((product) => !elsewhere.has(product) || lists.some((c) => c.id === elsewhere.get(product)!.count_id));
          if (free.length === 0 && part.count_id === null) {
            taken = elsewhere.get(own[0])!.count_name;
            continue;
          }
          const name = [round.name, part.title, `${part.first} – ${part.last}`].filter(Boolean).join(' · ');
          const countId = part.count_id ?? await this._newCount({ name, round_id: id, part_id: part.id }, user);
          if (part.count_id !== null && part.counter_id !== user.id) await this.counts.assign(countId, user.id, user.id);
          await this.countRepo.moveItems(free.flatMap((product) => elsewhere.get(product)?.id ?? []), countId);
          await this.countRepo.addProducts(countId, free);
          return countId;
        }
      }
      // Only a count from before the full one, opened again, does not give its products away.
      if (taken) throw new ConflictError(`What is left of this part is in the stock count "${taken}". Finish or cancel that one first.`);
      throw new BusinessRuleError('Everything is counted, or being counted.');
    });
    return await this.counts.getById(countId);
  }

  /** Scan along the shelves without a list. Whoever has begun with that goes on. */
  async walk(id: number, user: Actor & Pick<UserPublic, 'username'>): Promise<CycleCount> {
    const countId = await this.repo.inTransaction(async () => {
      const round = await this._openRound(id);
      const own = (await this.repo.getOpenCounts(id)).find((c) => c.kind === 'walk' && c.counter_id === user.id);
      return own?.id ?? await this._newCount({ name: `${round.name} · ${user.username}`, round_id: id, kind: 'walk' }, user);
    });
    return await this.counts.getById(countId);
  }

  /** One part as a whole, whoever has counted it in however many goes. */
  async getPart(partId: number): Promise<CountPartDetails> {
    const { round_id } = await this._part(partId);
    const part = this._parts(await this.repo.getProducts(round_id), await this.repo.getOpenCounts(round_id)).find((p) => p.id === partId);
    if (!part) throw new NotFoundError('CountPart', partId);
    return { ...part, round_id, items: await this.countRepo.getItemsById(await this.repo.getItemIds(partId)) };
  }

  /** Have a part counted again, whatever was entered so far; or not after all. */
  async countAgain(partId: number, again: boolean, user: Actor): Promise<void> {
    await this.repo.inTransaction(async () => {
      const { round_id } = await this._part(partId);
      await this._openRound(round_id);
      const open = (await this.repo.getOpenCounts(round_id)).find((c) => c.part_id === partId);
      if (again && open) throw new BusinessRuleError(`"${open.name}" is not finished yet. Finish it first.`);
      const products = (await this.repo.getProducts(round_id)).filter((p) => p.part_id === partId).map((p) => p.product_id);
      await this.repo.setOutdated(partId, again);
      this._announce('COUNT_PART_AGAIN', round_id, user, { count_again: again, product_ids: products });
    });
  }

  /**
   * Decide that there is nothing left of products that nobody found, or take
   * that back. The stock follows when the full count is finished.
   */
  async setAbsent(id: number, productIds: number[], absent: boolean, user: Actor): Promise<CountRoundDetails> {
    const ids = this._ids(productIds);
    await this.repo.inTransaction(async () => {
      const round = await this._openRound(id);
      const open = (await this.repo.getOpenCounts(id)).find((c) => c.kind === 'absent');
      if (!absent) {
        const rows = open ? await this.countRepo.getItems(open.id, ids) : [];
        for (const row of rows) await this.counts.removeItem(row.id, user.id);
        return;
      }
      const products = (await this.repo.getProducts(id)).filter((p) => ids.includes(p.product_id) && stateOf(p) === 'missing');
      if (products.length === 0) return;
      const countId = open?.id ?? await this._newCount({ name: round.name, round_id: id, kind: 'absent' }, user);
      for (const row of await this.counts.addProducts(countId, products.map((p) => p.product_id), user.id)) {
        await this.counts.recordCount(row.id, 0, user.id);
      }
    });
    return await this.getById(id);
  }

  /** Put products that nobody found back into their parts, to look for them once more; or not after all. */
  async lookAgain(id: number, productIds: number[], again: boolean, user: Actor): Promise<CountRoundDetails> {
    const ids = this._ids(productIds);
    await this.repo.inTransaction(async () => {
      await this._openRound(id);
      await this.repo.setNotFound(id, ids, again);
      this._announce('CHANGE_COUNT_ROUND', id, user, { count_again: again, product_ids: ids });
    });
    return await this.getById(id);
  }

  /** End a full count. Only an administrator does so before everything is counted: the rest keeps its stock. */
  async finish(id: number, user: Actor): Promise<CountRoundDetails> {
    await this.repo.inTransaction(async () => {
      await this._openRound(id);
      for (const count of await this.repo.getOpenCounts(id)) {
        if (count.kind === 'absent') await this.counts.complete(count.id, { adjust: true, uncounted: 'keep' }, user.id);
        else if (count.counted === 0) await this.counts.cancel(count.id, user.id);
        else throw new BusinessRuleError(`"${count.name}" is not finished yet. Finish it first.`);
      }
      const left = (await this.repo.getProducts(id)).filter((p) => ['to_count', 'missing'].includes(stateOf(p))).length;
      if (left > 0 && user.role !== 'admin') throw new PermissionError(`${left} products are not counted yet. Only an administrator can end the full count now.`);
      await this.repo.setStatus(id, 'finished');
      this._announce('FINISH_COUNT_ROUND', id, user, { status: 'finished', ...(left > 0 && { left_out: left }) });
    });
    return await this.getById(id);
  }

  /** Go on with a finished full count. Products that were given up when it was finished get their stock back. */
  async reopen(id: number, user: Actor): Promise<CountRoundDetails> {
    await this.repo.inTransaction(async () => {
      const round = await this._round(id);
      if (round.status === 'open') throw new BusinessRuleError('This full count is open already.');
      if (await this.repo.getOpen()) throw new BusinessRuleError('There is a full count already. Finish that one first.');
      await this.repo.setStatus(id, 'open');
      const given = (await this.countRepo.getAll()).find((c) => c.round_id === id && c.kind === 'absent' && c.status === 'completed');
      if (given) {
        const products = (await this.countRepo.getItems(given.id)).map((row) => row.product_id);
        await this.counts.reopen(given.id, user.id, user.role);
        await this.repo.setNotFound(id, products);
      }
      this._announce('REOPEN_COUNT_ROUND', id, user, { status: 'open' }, { status: 'finished' });
    });
    return await this.getById(id);
  }

  /** Everything that was entered, for the report. */
  async getItems(id: number): Promise<CycleCountItem[]> {
    await this._round(id);
    return await this.countRepo.getItemsOfRound(id);
  }

  private _announce(action: MutationAction, id: number, user: Actor, newValues: Record<string, unknown>, oldValues?: Record<string, unknown>): void {
    this.bus.emit('entity:mutated', { action, table: 'count_rounds', recordId: id, userId: user.id, newValues, ...(oldValues && { oldValues }) });
  }

  private _input({ name, order_by, part_size }: CountRoundInput): CountRoundInput {
    return {
      name: Validate.requiredString(name, 'Name', 200),
      order_by: Validate.enum(order_by, PART_ORDERS, 'Order'),
      part_size: Math.min(500, Validate.positiveInteger(part_size, 'Products per part')),
    };
  }

  private _ids(ids: number[]): number[] {
    return (Array.isArray(ids) ? ids : []).map((id) => Validate.id(id, 'Product'));
  }

  private async _round(id: number): Promise<CountRound> {
    const round = await this.repo.getById(id);
    if (!round) throw new NotFoundError('CountRound', id);
    return round;
  }

  private async _openRound(id: number): Promise<CountRound> {
    const round = await this._round(id);
    if (round.status !== 'open') throw new BusinessRuleError('This full count is finished. Open it again to change it.');
    return round;
  }

  private async _part(partId: number): Promise<{ id: number; round_id: number }> {
    const part = await this.repo.getPart(partId);
    if (!part) throw new NotFoundError('CountPart', partId);
    return part;
  }

  /** Put products into new parts, which start at a place behind the others. */
  private async _cut(
    id: number, products: Array<{ id: number; category_name: string | null }>, { order_by, part_size }: Pick<CountRoundInput, 'order_by' | 'part_size'>, position: number
  ): Promise<void> {
    for (const { title, product_ids } of cutIntoParts(await this._sorted(products, order_by), order_by, part_size)) {
      await this.repo.addPart(id, title, product_ids, position);
      position += product_ids.length;
    }
  }

  /** Products come by name. */
  private async _sorted<T extends { id: number }>(products: T[], order: PartOrder): Promise<T[]> {
    if (order === 'value') {
      const value = await this.repo.getStockValues();
      return [...products].sort((a, b) => (value.get(b.id) ?? 0) - (value.get(a.id) ?? 0));
    }
    if (order === 'last') {
      const place = await this.repo.getLastOrder();
      return [...products].sort((a, b) => (place.get(a.id) ?? Infinity) - (place.get(b.id) ?? Infinity) || 0);
    }
    return products;
  }

  private _parts(products: RoundProduct[], open: OpenCount[]): CountPart[] {
    const parts = new Map<number, RoundProduct[]>();
    for (const p of products) parts.set(p.part_id, [...(parts.get(p.part_id) ?? []), p]);
    return [...parts].map(([id, rows]) => {
      const count = open.find((c) => c.part_id === id);
      const having = (state: ReturnType<typeof stateOf>) => rows.filter((p) => stateOf(p) === state).length;
      return {
        id, title: rows[0].title, first: rows[0].name, last: rows[rows.length - 1].name,
        products: rows.length, to_count: having('to_count'), not_found: having('missing'),
        count_id: count?.id ?? null, counter_id: count?.counter_id ?? null, counter: count?.counter ?? null, active_at: count?.active_at ?? null,
      };
    });
  }

  private async _newCount(data: Pick<CycleCount, 'name'> & Partial<Pick<CycleCount, 'round_id' | 'part_id' | 'kind'>>, user: Actor): Promise<number> {
    const id = await this.countRepo.create({ ...data, name: data.name.slice(0, 200), created_by: user.id });
    await this.countRepo.markStarted(id);
    if (data.kind !== 'absent') await this.countRepo.assign(id, user.id);
    this.bus.emit('entity:mutated', {
      action: 'CREATE_CYCLE_COUNT', table: 'cycle_counts', recordId: id, userId: user.id, newValues: { name: data.name, status: 'in_progress' },
    });
    return id;
  }
}
