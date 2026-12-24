import { checkUnchanged, type Edited } from '../common/edits';
import type { UserRepository } from '../repositories/sql/user.repository';
import type { EventBus }       from '../events/event-bus';
import type { UserPublic, CreateUserInput, UpdateUserInput } from '../types/models';
import { Validate }            from '../common/validation';
import { hashPassword }        from '../common/passwords';
import { BusinessRuleError, NotFoundError, ValidationError } from '../types/errors';
import { ALL_PERMISSION_KEYS, deriveLegacyPermissions, resolvePermissions } from '../common/permissions';
import type { PermissionKey } from '../common/permissions';
import { diffValues } from '../common/audit-diff';
import { translateSqlError } from '../common/sql-errors';

export class UserService {
  constructor(
    private readonly repo: UserRepository,
    private readonly bus:  EventBus
  ) {}

  async getAll(): Promise<UserPublic[]> {
    return await this.repo.getAll();
  }

  async getById(id: number): Promise<UserPublic> {
    const user = await this.repo.getById(id);
    if (!user) throw new NotFoundError('User', id);
    return user;
  }

  async create(data: CreateUserInput, createdBy: number): Promise<UserPublic> {
    const username = Validate.requiredString(data.username, 'Username', 50);
    const fullName = Validate.requiredString(data.full_name, 'Full name', 100);
    const role     = Validate.enum(data.role, ['admin', 'pharmacist', 'cashier'] as const, 'Role');

    const password = Validate.passwordString(data.password);

    const existing = await this.repo.findByUsername(username);
    if (existing) throw new ValidationError('Username already exists', 'username');

    // Resolve permissions: if micro-permissions provided, use them; otherwise use legacy booleans
    const { permissionsJson, legacyPerms } = this._resolveInputPermissions(data);

    const hash = hashPassword(password);
    // H7: the findByUsername check above races, and is case-sensitive where
    // the UNIQUE column may not be — translate the constraint violation into
    // a field error rather than a generic 500.
    let result;
    try {
      result = await this.repo.create({
        ...data, username, full_name: fullName, role, password_hash: hash,
        perm_finance: legacyPerms.perm_finance === 1,
        perm_inventory: legacyPerms.perm_inventory === 1,
        perm_reports: legacyPerms.perm_reports === 1,
        permissions_json: permissionsJson,
      });
    } catch (err) {
      throw translateSqlError(err);
    }

    this.bus.emit('entity:mutated', {
      action: 'CREATE_USER', table: 'users',
      recordId: result.lastInsertRowid, userId: createdBy,
      newValues: { username, role },
    });

    return await this.getById(result.lastInsertRowid);
  }

  async update(id: number, { before, ...data }: UpdateUserInput & Edited & { password?: string }, updatedBy: number): Promise<UserPublic> {
    Validate.id(id);
    const existing = await this.repo.getById(id);
    if (!existing) throw new NotFoundError('User', id);

    if (before) checkUnchanged({ ...existing, permissions: [...resolvePermissions(existing)] }, before, data);

    // Only what is given changes; the Users screen sends just is_active to
    // switch someone off or on.
    const fullName = data.full_name !== undefined
      ? Validate.requiredString(data.full_name, 'Full name', 100)
      : existing.full_name;
    const role = data.role !== undefined
      ? Validate.enum(data.role, ['admin', 'pharmacist', 'cashier'] as const, 'Role')
      : existing.role;
    const isActive = data.is_active === undefined ? existing.is_active === 1 : Boolean(Number(data.is_active));
    const passwordHash = data.password ? hashPassword(Validate.passwordString(data.password)) : undefined;

    if (existing.role === 'admin' && existing.is_active && (role !== 'admin' || !isActive)
        && await this.repo.countOtherActiveAdmins(id) === 0) {
      throw new BusinessRuleError(
        'This is the only active administrator. Make another user an administrator first.'
      );
    }

    const { permissionsJson, legacyPerms } = this._resolveInputPermissions(data, existing);

    await this.repo.update(id, {
      full_name: fullName, role, password_hash: passwordHash,
      perm_finance:   legacyPerms.perm_finance === 1,
      perm_inventory: legacyPerms.perm_inventory === 1,
      perm_reports:   legacyPerms.perm_reports === 1,
      permissions_json: permissionsJson,
      is_active:      isActive,
    });

    // Diff every field that actually changed — full_name/is_active/permissions
    // edits used to vanish from the audit log entirely (only `role` was ever
    // recorded). password_hash is never diffed directly (would leak the
    // hash); a password change is flagged as a boolean instead.
    const { oldValues, newValues } = diffValues(
      {
        full_name: existing.full_name, role: existing.role,
        is_active: existing.is_active, permissions_json: existing.permissions_json,
      },
      {
        full_name: fullName, role,
        is_active: isActive ? 1 : 0, permissions_json: permissionsJson,
      },
    );
    if (passwordHash) newValues.password_changed = true;

    this.bus.emit('entity:mutated', {
      action: 'UPDATE_USER', table: 'users',
      recordId: id, userId: updatedBy,
      oldValues: { username: existing.username, ...oldValues },
      newValues: { username: existing.username, ...newValues },
    });

    return await this.getById(id);
  }

  async resetPassword(userId: number, newPassword: string, resetBy: number): Promise<void> {
    Validate.id(userId);
    Validate.passwordString(newPassword);
    const user = await this.repo.getById(userId);
    if (!user) throw new NotFoundError('User', userId);

    const hash = hashPassword(newPassword);
    await this.repo.resetPassword(userId, hash);

    this.bus.emit('entity:mutated', {
      action: 'RESET_PASSWORD', table: 'users',
      recordId: userId, userId: resetBy,
      newValues: { username: user.username },
    });
  }

  async unlock(userId: number, unlockedBy: number): Promise<void> {
    Validate.id(userId);
    const user = await this.repo.getFullById(userId);
    if (!user) throw new NotFoundError('User', userId);

    await this.repo.unlock(userId);

    this.bus.emit('entity:mutated', {
      action: 'UNLOCK_ACCOUNT', table: 'users',
      recordId: userId, userId: unlockedBy,
      newValues: { username: user.username },
    });
  }

  /**
   * Resolve input permissions into permissions_json and legacy column values.
   * If a `permissions` array is provided, it takes precedence and legacy columns are derived.
   * Otherwise legacy booleans are used and permissions_json is cleared. With neither, a user
   * who is being edited keeps what they have.
   */
  private _resolveInputPermissions(
    data: { permissions?: PermissionKey[]; perm_finance?: boolean; perm_inventory?: boolean; perm_reports?: boolean },
    existing?: UserPublic,
  ): {
    permissionsJson: string | null;
    legacyPerms: { perm_finance: number; perm_inventory: number; perm_reports: number };
  } {
    if (data.permissions) {
      if (!Array.isArray(data.permissions)) throw new ValidationError('Permissions must be a list', 'permissions');
      const validKeys = new Set<string>(ALL_PERMISSION_KEYS);
      const filtered = data.permissions.filter(k => validKeys.has(k));
      return {
        permissionsJson: JSON.stringify(filtered),
        legacyPerms: deriveLegacyPermissions(filtered),
      };
    }

    const legacy = (key: 'perm_finance' | 'perm_inventory' | 'perm_reports') =>
      data[key] === undefined ? existing?.[key] ?? 0 : data[key] ? 1 : 0;
    const given = [data.perm_finance, data.perm_inventory, data.perm_reports].some((v) => v !== undefined);
    return {
      permissionsJson: given ? null : existing?.permissions_json ?? null,
      legacyPerms: {
        perm_finance:   legacy('perm_finance'),
        perm_inventory: legacy('perm_inventory'),
        perm_reports:   legacy('perm_reports'),
      },
    };
  }
}
