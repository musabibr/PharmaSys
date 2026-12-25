import type { BaseRepository } from './base.repository';
import { containsText, sinceDay, untilDay } from './search';
import type { ICashExchangeRepository } from '../../types/repositories';
import type {
  CashExchange,
  CashExchangeFilters,
  CreateCashExchangeInput,
  PaginatedResult,
  TransferUse,
} from '../../types/models';
import { PAGINATION } from '../../common/constants';

/** Pure data-access repository for the independent bank-to-cash exchange ledger. */
export class CashExchangeRepository implements ICashExchangeRepository {
  constructor(private readonly base: BaseRepository) {}

  async getById(id: number): Promise<CashExchange | undefined> {
    return await this.base.getOne<CashExchange>(
      `SELECT ce.*, u.username,
              t.transaction_number,
              t.is_voided AS linked_transaction_is_voided,
              t.customer_name AS transaction_customer_name,
              t.customer_phone AS transaction_customer_phone
       FROM cash_exchanges ce
       JOIN users u ON u.id = ce.user_id
       LEFT JOIN transactions t ON t.id = ce.linked_transaction_id
       WHERE ce.id = ?`,
      [id],
    );
  }

  async getAll(filters: CashExchangeFilters): Promise<PaginatedResult<CashExchange>> {
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (filters.start_date) {
      conditions.push(sinceDay('ce.created_at'));
      params.push(filters.start_date);
    }
    if (filters.end_date) {
      conditions.push(untilDay('ce.created_at'));
      params.push(filters.end_date);
    }
    if (filters.user_id) {
      conditions.push('ce.user_id = ?');
      params.push(filters.user_id);
    }
    if (filters.shift_id) {
      conditions.push('ce.shift_id = ?');
      params.push(filters.shift_id);
    }
    if (filters.linked_transaction_id) {
      conditions.push('ce.linked_transaction_id = ?');
      params.push(filters.linked_transaction_id);
    }
    if (filters.bank_name) {
      conditions.push('ce.bank_name = ?');
      params.push(filters.bank_name);
    }
    if (filters.customer_name) {
      const match = containsText(['ce.customer_name'], filters.customer_name);
      conditions.push(match.sql);
      params.push(...match.params);
    }
    if (filters.search?.trim()) {
      const match = containsText(
        ['ce.bank_name', 'ce.reference_number', 'ce.customer_name', 'ce.customer_phone', 't.transaction_number'],
        filters.search,
      );
      conditions.push(match.sql);
      params.push(...match.params);
    }

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const page = Math.max(1, Number(filters.page) || 1);
    const limit = Math.min(
      PAGINATION.MAX_LIMIT,
      Math.max(PAGINATION.MIN_LIMIT, Number(filters.limit) || PAGINATION.DEFAULT_LIMIT),
    );
    const offset = (page - 1) * limit;

    const count = await this.base.getOne<{ total: number }>(
      `SELECT COUNT(*) AS total
       FROM cash_exchanges ce
       LEFT JOIN transactions t ON t.id = ce.linked_transaction_id
       ${where}`,
      params,
    );

    const data = await this.base.getAll<CashExchange>(
      `SELECT ce.*, u.username,
              t.transaction_number,
              t.is_voided AS linked_transaction_is_voided,
              t.customer_name AS transaction_customer_name,
              t.customer_phone AS transaction_customer_phone
       FROM cash_exchanges ce
       JOIN users u ON u.id = ce.user_id
       LEFT JOIN transactions t ON t.id = ce.linked_transaction_id
       ${where}
       ORDER BY ce.created_at DESC, ce.id DESC
       LIMIT ? OFFSET ?`,
      [...params, limit, offset],
    );

    const total = count?.total ?? 0;
    return { data, total, page, limit, totalPages: Math.ceil(total / limit) || 1 };
  }

  async inTransaction<T>(work: () => Promise<T>): Promise<T> {
    return await this.base.inTransaction(work);
  }

  /**
   * The last sale or exchange since this day that names one of these transfer
   * numbers of this bank, or doesn't say which bank it was.
   */
  async getTransferUse(numbers: string[], bank: string, since: string): Promise<TransferUse | undefined> {
    // "+": few have this number, and many are of the last days.
    const same = `reference_number IN (${numbers.map(() => '?').join(', ')}) AND ${sinceDay('+created_at')}
                  AND COALESCE(NULLIF(bank_name, ''), ?) = ? COLLATE NOCASE`;
    const values = [...numbers, since, bank, bank];
    return await this.base.getOne<TransferUse>(
      `SELECT * FROM (
         SELECT transaction_number, total_amount AS amount, created_at FROM transactions
          WHERE ${same} AND +transaction_type = 'sale' AND is_voided = 0
         UNION ALL
         SELECT NULL, cash_amount, created_at FROM cash_exchanges WHERE ${same} AND linked_transaction_id IS NULL
       ) ORDER BY +created_at DESC LIMIT 1`,
      [...values, ...values]
    );
  }

  async create(data: CreateCashExchangeInput & {
    user_id: number;
    shift_id: number | null;
    linked_transaction_id: number | null;
  }): Promise<number> {
    return await this.base.runReturningId(
      `INSERT INTO cash_exchanges (
         linked_transaction_id, shift_id, user_id,
         bank_name, reference_number, bank_amount, cash_amount,
         customer_name, customer_phone, notes
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        data.linked_transaction_id,
        data.shift_id,
        data.user_id,
        data.bank_name,
        data.reference_number,
        data.bank_amount,
        data.cash_amount,
        data.customer_name ?? null,
        data.customer_phone ?? null,
        data.notes ?? null,
      ],
    );
  }
}
