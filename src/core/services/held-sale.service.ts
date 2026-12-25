import type { HeldSaleRepository } from '../repositories/sql/held-sale.repository';
import type { EventBus }            from '../events/event-bus';
import type { HeldCart, HeldSale }  from '../types/models';
import { Validate }                 from '../common/validation';
import { lineAmounts }               from '../common/sale-math';
import { NotFoundError, ValidationError, InternalError, PermissionError } from '../types/errors';

export class HeldSaleService {
  constructor(
    private readonly repo: HeldSaleRepository,
    private readonly bus:  EventBus
  ) {}

  async getAll(requestingUserId: number, requestingUserRole: string): Promise<HeldSale[]> {
    if (requestingUserRole === 'admin') {
      return await this.repo.getAll();
    }
    return await this.repo.getAll(requestingUserId);
  }

  async save(userId: number, items: unknown[], customerNote?: string, cart?: HeldCart): Promise<HeldSale> {
    Validate.id(userId, 'User');
    if (!Array.isArray(items) || items.length === 0) {
      throw new ValidationError('Cart cannot be empty', 'items');
    }

    const goods = (items as Array<{ quantity?: unknown; unit_price?: unknown; discount_percent?: unknown }>)
      .reduce((s, i) => s + lineAmounts(Number(i.unit_price), Number(i.quantity), Number(i.discount_percent)).net, 0);

    const held = cart && {
      id: Validate.requiredString(cart.id, 'Cart', 100),
      discount: Validate.wholeAmount(cart.discount ?? 0, 'Discount'),
      customer: Validate.optionalString(cart.customer, 'Customer', 200) ?? undefined,
      phone: Validate.optionalString(cart.phone, 'Phone', 50) ?? undefined,
      notes: Validate.optionalString(cart.notes, 'Notes', 1000) ?? undefined,
    };
    const totalAmount = Math.max(0, goods - (held?.discount ?? 0));

    const result = await this.repo.save({
      user_id: userId,
      customer_note: customerNote ?? null,
      items_json: JSON.stringify(items),
      total_amount: totalAmount,
      cart: held,
    });

    this.bus.emit('entity:mutated', {
      action: 'HOLD_SALE', table: 'held_sales',
      recordId: result.lastInsertRowid, userId,
      newValues: { item_count: items.length, total_amount: totalAmount },
    });

    const saved = (await this.repo.getAll(userId)).find(s => s.id === result.lastInsertRowid);
    if (!saved) throw new InternalError('Failed to retrieve held sale after save');
    return saved;
  }

  async delete(id: number, userId: number, userRole?: string): Promise<void> {
    Validate.id(id);

    // H6: getAll already scopes to the requesting user unless admin, but
    // delete did not — any cashier could remove a colleague's parked sale
    // just by guessing a sequential id. Ownership is enforced here so both
    // transports get it, not only whichever one remembered to check.
    const existing = await this.repo.getById(id);
    if (!existing) throw new NotFoundError('HeldSale', id);
    if (existing.user_id !== userId && userRole !== 'admin') {
      throw new PermissionError('You can only delete your own held sales');
    }

    await this.repo.delete(id);
    this.bus.emit('entity:mutated', {
      action: 'DELETE_HELD_SALE', table: 'held_sales',
      recordId: id, userId,
      oldValues: {
        owner_user_id: existing.user_id,
        total_amount: existing.total_amount,
        customer_note: existing.customer_note,
      },
    });
  }
}
