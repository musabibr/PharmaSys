import type { BaseRepository } from './base.repository';

export interface SavedRequest {
  user_id: number;
  /** What the device was answered, as JSON. None if it gave up before the request was carried out. */
  answer: string | null;
}

/** Changes that devices on the network asked for, each under the number the device gave it. */
export class SavedRequestRepository {
  constructor(private readonly base: BaseRepository) {}

  async inTransaction<T>(work: () => Promise<T>): Promise<T> {
    return await this.base.inTransaction(work);
  }

  async get(number: string): Promise<SavedRequest | undefined> {
    return await this.base.getOne<SavedRequest>('SELECT user_id, answer FROM saved_requests WHERE number = ?', [number]);
  }

  async add(number: string, userId: number, answer: string | null): Promise<void> {
    await this.base.run('INSERT INTO saved_requests (number, user_id, answer) VALUES (?, ?, ?)', [number, userId, answer]);
  }

  async deleteOlderThan(days: number): Promise<void> {
    await this.base.run(`DELETE FROM saved_requests WHERE created_at < datetime('now', 'localtime', ?)`, [`-${days} days`]);
  }
}
