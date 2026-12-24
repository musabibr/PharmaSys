import type { BaseRepository } from './base.repository';
import type { IAuthRepository } from '../../types/repositories';
import type { User, UserPublic } from '../../types/models';
import { PUBLIC_USER_COLUMNS } from './user.repository';

export class AuthRepository implements IAuthRepository {
  constructor(private readonly base: BaseRepository) {}

  /** Capital letters make no difference, unless two names differ by nothing else. */
  async findByUsername(username: string): Promise<User | undefined> {
    return await this.base.getOne<User>(
      `SELECT id, username, password_hash, full_name, role,
              perm_finance, perm_inventory, perm_reports, permissions_json,
              is_active, must_change_password,
              failed_login_attempts, locked_until,
              security_question, security_answer_hash,
              security_answer_failed_attempts, security_answer_locked_until,
              created_at, updated_at
       FROM users WHERE username = ? COLLATE NOCASE AND is_active = 1
       ORDER BY username = ? DESC, id LIMIT 1`,
      [username, username]
    );
  }

  /** Those of these names who may log in. */
  async findActive(usernames: string[]): Promise<Array<Pick<User, 'username' | 'full_name' | 'role' | 'failed_login_attempts' | 'locked_until'>>> {
    if (usernames.length === 0) return [];
    return await this.base.getAll(
      `SELECT username, full_name, role, failed_login_attempts, locked_until
       FROM users WHERE is_active = 1 AND username COLLATE NOCASE IN (${usernames.map(() => '?').join(', ')})
       ORDER BY full_name COLLATE NOCASE, id`,
      usernames
    );
  }

  /** How many people may log in. */
  async countActive(): Promise<number> {
    return (await this.base.getOne<{ n: number }>('SELECT COUNT(*) AS n FROM users WHERE is_active = 1'))!.n;
  }

  /** The salt in front of a password's hash is new for every password. */
  async getPasswordSalt(userId: number): Promise<string | undefined> {
    const row = await this.base.getOne<{ salt: string }>(
      `SELECT substr(password_hash, 1, instr(password_hash, ':') - 1) AS salt FROM users WHERE id = ?`,
      [userId]
    );
    return row?.salt;
  }

  /** The user, if active and still with the password that has this salt. */
  async findLoggedIn(userId: number, salt: string): Promise<UserPublic | undefined> {
    return await this.base.getOne<UserPublic>(
      `SELECT ${PUBLIC_USER_COLUMNS} FROM users
       WHERE id = ? AND is_active = 1 AND instr(password_hash, ? || ':') = 1`,
      [userId, salt]
    );
  }

  async incrementFailedAttempts(userId: number, newCount: number): Promise<void> {
    await this.base.rawRun(
      'UPDATE users SET failed_login_attempts = ?, locked_until = NULL WHERE id = ?',
      [newCount, userId]
    );
  }

  async lockAccount(userId: number, lockedUntil: string, attempts: number): Promise<void> {
    await this.base.rawRun(
      `UPDATE users SET locked_until = ?, failed_login_attempts = ? WHERE id = ?`,
      [lockedUntil, attempts, userId]
    );
  }

  async resetFailedAttempts(userId: number): Promise<void> {
    await this.base.rawRun(
      `UPDATE users SET failed_login_attempts = 0, locked_until = NULL,
       updated_at = datetime('now', 'localtime') WHERE id = ?`,
      [userId]
    );
  }

  async updatePassword(userId: number, hash: string, mustChange = false): Promise<void> {
    await this.base.runImmediate(
      `UPDATE users SET password_hash = ?, must_change_password = ?,
       updated_at = datetime('now', 'localtime') WHERE id = ?`,
      [hash, mustChange ? 1 : 0, userId]
    );
  }

  async isFirstLaunch(): Promise<boolean> {
    const admin = await this.base.getOne<{ password_hash: string }>(
      `SELECT password_hash FROM users WHERE username = 'admin' AND role = 'admin'`
    );
    if (!admin) return true;
    // isFirstLaunch = the admin password is still the default 'admin123'
    // The actual check (hash comparison) is done in AuthService using crypto
    return false; // placeholder — AuthService does the real check
  }

  async getSecurityQuestion(username: string): Promise<{ question: string | null }> {
    if (!username || typeof username !== 'string') return { question: null };
    const user = await this.base.getOne<{ security_question: string | null }>(
      'SELECT security_question FROM users WHERE username = ? AND is_active = 1',
      [username.trim()]
    );
    return { question: user?.security_question ?? null };
  }

  async findForSecurityReset(username: string): Promise<User | undefined> {
    return await this.base.getOne<User>(
      `SELECT id, role, security_question, security_answer_hash,
              security_answer_failed_attempts, security_answer_locked_until
       FROM users WHERE username = ? AND is_active = 1`,
      [username.trim()]
    );
  }

  async updateSecurityAnswerAttempts(userId: number, attempts: number, lockedUntil: string | null = null): Promise<void> {
    await this.base.rawRun(
      `UPDATE users SET security_answer_failed_attempts = ?,
       security_answer_locked_until = ? WHERE id = ?`,
      [attempts, lockedUntil, userId]
    );
  }

  async setSecurityQuestion(userId: number, question: string, answerHash: string): Promise<void> {
    await this.base.runImmediate(
      `UPDATE users SET security_question = ?, security_answer_hash = ?,
       security_answer_failed_attempts = 0, security_answer_locked_until = NULL,
       updated_at = datetime('now', 'localtime') WHERE id = ?`,
      [question, answerHash, userId]
    );
  }

  async clearSecurityAnswerLock(userId: number): Promise<void> {
    await this.base.rawRun(
      `UPDATE users SET security_answer_locked_until = NULL,
       security_answer_failed_attempts = 0 WHERE id = ?`,
      [userId]
    );
  }

  async unlockAccount(userId: number): Promise<void> {
    await this.base.runImmediate(
      `UPDATE users SET locked_until = NULL, failed_login_attempts = 0,
       updated_at = datetime('now', 'localtime') WHERE id = ?`,
      [userId]
    );
  }
}
