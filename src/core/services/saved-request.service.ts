import type { SavedRequestRepository } from '../repositories/sql/saved-request.repository';
import { ConflictError } from '../types/errors';

/** An answer as the device gets it. */
export interface Answer {
  status: number;
  body: unknown;
}

/** Devices ask again within seconds. The rest is for one that was switched off in between. */
const KEEP_DAYS = 7;
const CLEAN_UP_EVERY_MS = 60 * 60 * 1000;

/**
 * A device whose question got no answer can't know whether it was carried out,
 * and has to send it again. The number it sends along makes sure that nothing
 * is saved twice.
 */
export class SavedRequestService {
  private _cleanedUp = 0;

  constructor(private readonly repo: SavedRequestRepository) {}

  /**
   * Carry out a change, or give the answer from the first time. Both are saved
   * in one transaction: there is no change without its number, and none twice.
   */
  async once(number: string, userId: number, work: () => Promise<Answer>): Promise<Answer> {
    await this._cleanUp();
    return await this.repo.inTransaction(async () => {
      const earlier = await this.repo.get(number);
      if (earlier) {
        if (earlier.answer === null || earlier.user_id !== userId) {
          throw new ConflictError('This request came too late and was not carried out. Please do it again.');
        }
        return JSON.parse(earlier.answer) as Answer;
      }
      const answer = await work();
      await this.repo.add(number, userId, JSON.stringify(answer));
      return answer;
    });
  }

  /**
   * Was it saved? If it wasn't, it never will be: the request may still be on
   * its way, and the device is about to tell its user to do it again.
   */
  async settle(number: string, userId: number): Promise<{ saved: boolean; answer?: unknown }> {
    return await this.repo.inTransaction(async () => {
      const request = await this.repo.get(number);
      if (!request) await this.repo.add(number, userId, null);
      if (!request || request.answer === null) return { saved: false };
      if (request.user_id !== userId) return { saved: true };
      const { body } = JSON.parse(request.answer) as Answer;
      return { saved: true, answer: (body as { data?: unknown } | undefined)?.data };
    });
  }

  private async _cleanUp(): Promise<void> {
    if (Date.now() - this._cleanedUp < CLEAN_UP_EVERY_MS) return;
    this._cleanedUp = Date.now();
    await this.repo.deleteOlderThan(KEEP_DAYS);
  }
}
