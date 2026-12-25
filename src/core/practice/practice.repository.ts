import type { BaseRepository } from '../repositories/sql/base.repository';
import { nextNumber } from '../repositories/sql/next-number';

const quoted = (name: string) => `"${name}"`;

/** Puts what was just recorded on an earlier day. Only for the invented data of practice mode, never for a shop. */
export class PracticeRepository {
  /** The tables whose rows have a time, and the last row that has its time already. */
  private readonly tables: Array<{ name: string; times: string[]; done: number }> = [];

  constructor(private readonly base: BaseRepository) {}

  /** Everything recorded from now on waits for `moveTo`. */
  async begin(): Promise<void> {
    // The data can be made again at any time, so it needn't be on the disk after every step.
    await this.base.rawRun('PRAGMA synchronous = OFF');
    for (const { name } of await this.base.getAll<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")) {
      const columns = (await this.base.getAll<{ name: string }>(`PRAGMA table_info(${quoted(name)})`)).map((c) => c.name);
      const times = ['created_at', 'updated_at', 'opened_at'].filter((column) => columns.includes(column));
      if (columns.includes('id') && times.length > 0) this.tables.push({ name, times, done: 0 });
    }
  }

  /** Everything recorded since the last time happened then: '2026-12-24 14:57:00'. */
  async moveTo(when: string): Promise<void> {
    const done = (name: string) => this.tables.find((table) => table.name === name)!.done;
    const sold = await this.base.getAll<{ id: number; number: string }>('SELECT id, transaction_number AS number FROM transactions WHERE id > ? ORDER BY id', [done('transactions')]);
    for (const { id, number } of sold) {
      const right = await nextNumber(this.base, 'transactions', `${number.split('-')[0]}-${when.slice(0, 10).replace(/-/g, '')}`, 4);
      await this.base.run('UPDATE transactions SET transaction_number = ? WHERE id = ?', [right, id]);
      await this.base.run('UPDATE audit_logs SET new_values = REPLACE(new_values, ?, ?) WHERE id > ?', [number, right, done('audit_logs')]);
    }
    for (const table of this.tables) {
      const last = (await this.base.getOne<{ id: number | null }>(`SELECT MAX(id) AS id FROM ${quoted(table.name)}`))?.id ?? 0;
      if (last <= table.done) continue;
      await this.base.run(
        `UPDATE ${quoted(table.name)} SET ${table.times.map((column) => `${column} = ?`).join(', ')} WHERE id > ?`,
        [...table.times.map(() => when), table.done]
      );
      table.done = last;
    }
  }

  async closedAt(shiftId: number, when: string): Promise<void> {
    await this.base.run('UPDATE shifts SET closed_at = ? WHERE id = ?', [when, shiftId]);
  }

  /** The goods of this batch, and the line of the invoice they came with, are good until this day. */
  async setExpiry(batchId: number, day: string): Promise<void> {
    await this.base.run('UPDATE batches SET expiry_date = ? WHERE id = ?', [day, batchId]);
    await this.base.run('UPDATE purchase_items SET expiry_date = ? WHERE batch_id = ?', [day, batchId]);
  }

  async renameAdmin(username: string, fullName: string): Promise<void> {
    await this.base.run("UPDATE users SET username = ?, full_name = ?, must_change_password = 0 WHERE username = 'admin'", [username, fullName]);
  }

  /** Nothing was changed after it was made. */
  async finish(): Promise<void> {
    for (const { name, times } of this.tables) {
      if (times.includes('updated_at')) await this.base.run(`UPDATE ${quoted(name)} SET updated_at = created_at WHERE updated_at > created_at`);
    }
  }
}
