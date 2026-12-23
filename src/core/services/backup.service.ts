import { AUTOMATIC, type BackupRepository } from '../repositories/sql/backup.repository';
import type { EventBus }          from '../events/event-bus';
import type { BackupEntry }       from '../types/repositories';
import { ValidationError }        from '../types/errors';

export class BackupService {
  constructor(
    private readonly repo: BackupRepository,
    private readonly bus:  EventBus,
    /** Brings a restored database, which may be from an earlier version, up to date. */
    private readonly migrate: () => Promise<unknown>
  ) {}

  async create(userId: number, label?: string): Promise<BackupEntry> {
    const entry = await this.repo.create(label);
    this._log('MANUAL_BACKUP', userId, { filename: entry.filename, size: entry.size });
    return entry;
  }

  /** The backup the app makes by itself. */
  async createAutomatic(): Promise<BackupEntry> {
    const entry = await this.repo.create(AUTOMATIC);
    this._log('AUTO_BACKUP', null, { filename: entry.filename, size: entry.size });
    return entry;
  }

  /**
   * Milliseconds until the next automatic backup is due, counted from the last
   * one. Counting from the start of the app would mean no backups at all in a
   * shop that closes it more often than the interval.
   */
  async untilNextAutomatic(hours: number): Promise<number> {
    const last = (await this.repo.list()).find((b) => b.filename.endsWith(`-${AUTOMATIC}.bak`));
    return last ? Math.max(0, Date.parse(last.created_at) + hours * 3_600_000 - Date.now()) : 0;
  }

  async list(): Promise<BackupEntry[]> {
    return await this.repo.list();
  }

  async restore(filename: string, userId: number, displayFilename?: string): Promise<void> {
    // Sanitize filename (no directory traversal)
    if (typeof filename !== 'string' || /[/\\]|\.\./.test(filename)) {
      throw new ValidationError('Invalid backup filename', 'filename');
    }
    await this.repo.restore(filename);
    await this.migrate();
    this._log('RESTORE_BACKUP', userId, { filename: displayFilename || filename });
  }

  private _log(action: 'MANUAL_BACKUP' | 'AUTO_BACKUP' | 'RESTORE_BACKUP', userId: number | null, newValues: Record<string, unknown>): void {
    this.bus.emit('entity:mutated', { action, table: 'backups', recordId: null, userId, newValues });
  }
}
