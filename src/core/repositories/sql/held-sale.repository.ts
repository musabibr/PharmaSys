import type { BaseRepository } from './base.repository';
import type { IHeldSaleRepository } from '../../types/repositories';
import type { HeldCart, HeldSale } from '../../types/models';

/** A cart that was sold isn't held any more, also where the answer to deleting it got lost. */
const UNSOLD = `NOT EXISTS (SELECT 1 FROM transactions t WHERE t.cart_id = json_extract(h.cart_json, '$.id'))`;
const HELD = 'SELECT h.*, u.username FROM held_sales h JOIN users u ON u.id = h.user_id';

const parsed = (text: string | null) => { try { return JSON.parse(text ?? 'null'); } catch { return undefined; } };

export class HeldSaleRepository implements IHeldSaleRepository {
  constructor(private readonly base: BaseRepository) {}

  async getAll(userId?: number): Promise<HeldSale[]> {
    const rows = await this.base.getAll<HeldSale & { cart_json: string | null }>(
      `${HELD} WHERE ${UNSOLD} ${userId ? 'AND h.user_id = ?' : ''} ORDER BY h.created_at DESC, h.id DESC`,
      userId ? [userId] : []
    );
    return rows.map(({ cart_json, ...row }) => ({ ...row, items: parsed(row.items_json), cart: parsed(cart_json) ?? null }));
  }

  async getById(id: number): Promise<HeldSale | undefined> {
    const row = await this.base.getOne<HeldSale>(`SELECT * FROM held_sales WHERE id = ?`, [id]);
    return row && { ...row, items: parsed(row.items_json) };
  }

  /** A cart is held once: this record takes the place of an earlier one. */
  async save({ user_id, customer_note, items_json, total_amount, cart }: {
    user_id: number; customer_note: string | null; items_json: string; total_amount: number; cart?: HeldCart;
  }) {
    return await this.base.inTransaction(async () => {
      if (cart) await this.base.run(`DELETE FROM held_sales WHERE user_id = ? AND json_extract(cart_json, '$.id') = ?`, [user_id, cart.id]);
      return await this.base.run(
        `INSERT INTO held_sales (user_id, customer_note, items_json, total_amount, cart_json) VALUES (?, ?, ?, ?, ?)`,
        [user_id, customer_note, items_json, total_amount, cart ? JSON.stringify(cart) : null]
      );
    });
  }

  async delete(id: number): Promise<void> {
    await this.base.runImmediate(
      `DELETE FROM held_sales WHERE id = ?`,
      [id]
    );
  }
}
