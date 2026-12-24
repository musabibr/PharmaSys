import type { BaseRepository } from '../repositories/sql/base.repository';
import type { DoubledSaleRepository, OpenPair } from '../repositories/sql/doubled-sale.repository';
import type { TransactionService } from './transaction.service';
import type { DoubledSale } from '../types/models';
import { BusinessRuleError, ValidationError } from '../types/errors';
import { Validate } from '../common/validation';

/** Somebody who pressed again after an error took up to a minute. */
const WITHIN_SECONDS = 60;
/** Nobody rings up two sales and takes the money twice in this time. */
const TOO_QUICK_SECONDS = 5;
/** Nor do two customers in a row want all of these. */
const MANY_GOODS = 3;

/** The two sales of a pair, as [first, second]. */
type Pair = [number, number];

/**
 * Earlier versions saved a sale again when a device got no answer to the first
 * one. Which sales that happened to, only the pharmacy can tell; this finds
 * those that look like it.
 */
export class DoubledSaleService {
  constructor(
    private readonly repo: DoubledSaleRepository,
    private readonly transactions: TransactionService,
    private readonly base: BaseRepository,
  ) {}

  /** The most likely ones first. */
  async getAll(): Promise<DoubledSale[]> {
    await this.repo.search(WITHIN_SECONDS);
    const all = await Promise.all((await this.repo.getOpen()).map(async (pair) => {
      const items = await this.repo.getGoods(pair.second.id);
      const { first, second, seconds, username, total_amount } = pair;
      const likely = seconds <= TOO_QUICK_SECONDS || pair.same_reference || items.length >= MANY_GOODS;
      return { first, second, seconds, likely, username, total_amount, items };
    }));
    return all.sort((a, b) => Number(b.likely) - Number(a.likely));
  }

  /**
   * Each of these pairs was one sale. The first record is voided, because the
   * receipt has the number of the second: the till got no answer to the first.
   * Only if goods were returned on the first, the second has to go.
   * Those that can't be voided now are left, with the reason.
   */
  async cancel(pairs: Pair[], userId: number): Promise<{ cancelled: number; left: string[] }> {
    const left: string[] = [];
    let cancelled = 0;
    // Of a sale that was saved three times, 1 = 2 and 2 = 3: in this order both can still be found.
    for (const [first, second] of this._checked(pairs).sort((a, b) => a[0] - b[0])) {
      try {
        await this.base.savepoint(() => this._cancel(first, second, userId));
        cancelled++;
      } catch (err) {
        if (!(err instanceof BusinessRuleError)) throw err;
        left.push(err.message);
      }
    }
    return { cancelled, left };
  }

  private async _cancel(firstId: number, secondId: number, userId: number): Promise<void> {
    const pair = (await this.repo.getOpen()).find((p: OpenPair) => p.first.id === firstId && p.second.id === secondId);
    if (!pair) throw new BusinessRuleError('These two sales are not on the list any more. Please open it again.');
    const [gone, kept] = pair.first_has_returns ? [pair.second, pair.first] : [pair.first, pair.second];
    await this.transactions.voidTransaction(gone.id, `Saved twice, the same as ${kept.transaction_number}`, userId, false, 'admin', true);
    await this.repo.decide(firstId, secondId, userId);
    await this.repo.replace(gone.id, kept.id);
  }

  /** Two real sales each, or with `real` false: ask again. */
  async setReal(pairs: Pair[], real: boolean, userId: number): Promise<void> {
    await this.base.inTransaction(async () => {
      for (const [first, second] of this._checked(pairs)) await this.repo.decide(first, second, real ? userId : null);
    });
  }

  private _checked(pairs: Pair[]): Pair[] {
    if (!Array.isArray(pairs) || !pairs.every(Array.isArray)) throw new ValidationError('Pairs of sales are required', 'pairs');
    return pairs.map(([first, second]) => [Validate.id(first), Validate.id(second)]);
  }
}
