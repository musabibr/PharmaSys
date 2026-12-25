import type { TransactionRepository } from '../repositories/sql/transaction.repository';
import type { SettingsRepository }    from '../repositories/sql/settings.repository';
import type { EventBus }              from '../events/event-bus';
import type { ClockDoubt }            from '../types/models';
import { nowLocal }                   from '../common/dates';
import { WrongClockError }            from '../types/errors';

const HOUR = 3_600_000;
/** A sale can be a little ahead when somebody corrects the clock by a few minutes, or the time zone. */
const AHEAD = 12 * HOUR;
/** Nobody sells anything for two months? */
const BEHIND = 60 * 24 * HOUR;

/** The number of the last sale that an administrator has looked at and confirmed today's date with. */
const CONFIRMED = 'clock_confirmed_sale';

/**
 * Is the date of this computer right? With an empty battery it starts again
 * years ago after a power cut. Then expired medicine could be sold, and sales
 * would be saved under a wrong day; with a date in the future, regular expenses
 * would be booked for years. The last sale tells: if it is ahead of today or
 * months ago, one of the two dates is wrong, and an administrator decides.
 */
export class ClockService {
  constructor(
    private readonly transactions: TransactionRepository,
    private readonly settings:     SettingsRepository,
    private readonly bus:          EventBus,
  ) {}

  /** Both dates, if they can't both be right. */
  async getDoubt(): Promise<ClockDoubt | null> {
    const last = await this.transactions.getLast();
    if (!last) return null;
    const since = Date.now() - new Date(last.created_at.replace(' ', 'T')).getTime();
    if (since > -AHEAD && since < BEHIND) return null;
    if (last.id <= Number(await this.settings.get(CONFIRMED) ?? 0)) return null;
    return { now: nowLocal(), last_sale: last.created_at };
  }

  /** Nothing is sold while the date is in doubt. */
  async check(): Promise<void> {
    const doubt = await this.getDoubt();
    if (doubt) throw new WrongClockError(doubt);
  }

  async confirm(userId: number): Promise<void> {
    const doubt = await this.getDoubt();
    const last = await this.transactions.getLast();
    if (!doubt || !last) return;
    await this.settings.set(CONFIRMED, String(last.id));
    this.bus.emit('entity:mutated', {
      action: 'CONFIRM_CLOCK', table: 'settings', recordId: null, userId,
      newValues: { computer_date: doubt.now, last_sale: doubt.last_sale },
    });
  }
}
