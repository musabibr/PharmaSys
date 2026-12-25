import type { SettingsRepository } from '../repositories/sql/settings.repository';
import type { EventBus }            from '../events/event-bus';
import type { Setting }             from '../types/models';
import { Validate }                 from '../common/validation';
import { ValidationError }          from '../types/errors';
import { brokenLimits, isNumberSetting } from '../common/number-settings';
import {
  ROUNDING_RULES_SETTING, ROUNDING_DEFAULT_SETTING, ROUNDING_SMALL_DEFAULT_SETTING,
  customRulesProblem, isRuleId,
} from '../common/price-rounding';

const ALLOWED_KEYS = new Set([
  'business_name', 'business_address', 'business_phone',
  'currency_symbol', 'currency', 'expiry_warning_days',
  'auto_backup_hours', 'receipt_header', 'receipt_footer',
  'default_markup_percent', 'low_stock_threshold',
  'bank_config', 'language', 'theme',
  // Internal / migration
  'money_migration_manual_needed', 'money_migration_completed',
  'session_timeout_minutes', 'account_lockout_attempts',
  'account_lockout_duration_minutes', 'login_show_names', 'shifts_enabled',
  'recurring_generation_mode', 'recurring_generation_hour',
  'return_window_shifts', 'return_window_days', 'void_window_hours',
  'daily_count_products',
  'buy_for_days',
  // Cash exchange validation
  'cash_exchange_validation_enabled', 'cash_exchange_validation_mode',
  'cash_exchange_min_threshold', 'cash_exchange_allow_admin_override',
  'cash_exchange_use_realtime',
  // Cash calculation template
  'cash_calculation_mode', 'cash_reserve_amount',
  // Selling-price rounding: the pharmacy's own rules and the ones offered first
  ROUNDING_RULES_SETTING, ROUNDING_DEFAULT_SETTING, ROUNDING_SMALL_DEFAULT_SETTING,
]);

export class SettingsService {
  constructor(
    private readonly repo: SettingsRepository,
    private readonly bus:  EventBus
  ) {}

  async get(key: string): Promise<string | null> {
    return await this.repo.get(key);
  }

  async getAll(): Promise<Setting[]> {
    return await this.repo.getAll();
  }

  async set(key: string, value: string, userId?: number): Promise<void> {
    const k = Validate.requiredString(key, 'Setting key', 100);
    if (!ALLOWED_KEYS.has(k)) {
      throw new ValidationError(`Unknown setting key: ${k}`, 'key');
    }
    const limits = isNumberSetting(k) ? brokenLimits(k, String(value)) : null;
    if (limits) {
      throw new ValidationError(`${k} must be a whole number from ${limits.min} to ${limits.max}`, k);
    }
    if (k === ROUNDING_RULES_SETTING) {
      const problem = customRulesProblem(String(value));
      if (problem) throw new ValidationError(problem, 'value');
    }
    if ((k === ROUNDING_DEFAULT_SETTING || k === ROUNDING_SMALL_DEFAULT_SETTING) && !isRuleId(value)) {
      throw new ValidationError('Unknown rounding rule', 'value');
    }
    await this.repo.set(k, value);
    if (userId) {
      this.bus.emit('entity:mutated', {
        action: 'UPDATE_SETTING', table: 'settings',
        recordId: null, userId,
        newValues: { key: k, value },
      });
    }
  }
}
