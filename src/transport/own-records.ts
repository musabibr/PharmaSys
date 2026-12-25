/**
 * Sales, shifts and cash exchanges have one permission for everybody's records
 * and one for the user's own. Both transports go through here.
 */
import type { ServiceContainer } from '../core/services/index';
import type { CashExchangeFilters, CreateReturnInput, ShiftFilters, TransactionFilters, UserPublic } from '../core/types/models';
import { hasAnyPermission, resolvePermissions, type PermissionKey } from '../core/common/permissions';
import { PermissionError } from '../core/types/errors';

/** Whose records the user is limited to, or undefined for everybody's. */
function limit(user: UserPublic, everybodys: PermissionKey[], own: PermissionKey[]): number | undefined {
  const permissions = resolvePermissions(user);
  if (hasAnyPermission(user.role, permissions, everybodys)) return undefined;
  if (hasAnyPermission(user.role, permissions, own)) return user.id;
  throw new PermissionError('You do not have permission for this action.');
}

function check(record: { user_id: number }, only: number | undefined, message: string): void {
  if (only !== undefined && record.user_id !== only) throw new PermissionError(message);
}

const limited = <T extends { user_id?: number }>(filters: T | undefined, only: number | undefined): T =>
  ({ ...filters, ...(only !== undefined && { user_id: only }) }) as T;

// ─── Sales ──────────────────────────────────────────────────────────────────

export async function getTransactions(services: ServiceContainer, user: UserPublic, filters?: TransactionFilters) {
  const only = limit(user, ['finance.transactions.view'], ['finance.transactions.view_own']);
  return await services.transaction.getAll(limited(filters, only));
}

export async function getTransaction(services: ServiceContainer, user: UserPublic, id: number) {
  const only = limit(user, ['finance.transactions.view'], ['finance.transactions.view_own']);
  const transaction = await services.transaction.getById(id);
  check(transaction, only, 'You can only view your own transactions.');
  return transaction;
}

export async function createReturn(services: ServiceContainer, user: UserPublic, data: CreateReturnInput) {
  const only = limit(user, ['finance.transactions.return'], ['finance.transactions.return_own']);
  if (only !== undefined) {
    check(await services.transaction.getById(data.original_transaction_id), only, 'You can only return your own transactions.');
  }
  return await services.transaction.createReturn(data, user.id, user.role);
}

export async function getReturnedQuantities(services: ServiceContainer, user: UserPublic, transactionId: number) {
  const only = limit(user,
    ['finance.transactions.view', 'finance.transactions.return'],
    ['finance.transactions.view_own', 'finance.transactions.return_own']);
  if (only !== undefined) {
    check(await services.transaction.getById(transactionId), only, 'You can only view your own transactions.');
  }
  return await services.transaction.getReturnedQuantities(transactionId);
}

// ─── Shifts ─────────────────────────────────────────────────────────────────

export async function getShifts(services: ServiceContainer, user: UserPublic, filters?: ShiftFilters) {
  const only = limit(user, ['finance.shifts.view'], ['finance.shifts.view_own']);
  return await services.shift.getAll(limited(filters, only));
}

export async function getShift(services: ServiceContainer, user: UserPublic, id: number) {
  const only = limit(user, ['finance.shifts.view'], ['finance.shifts.view_own']);
  const shift = await services.shift.getById(id);
  check(shift, only, 'You can only view your own shifts.');
  return shift;
}

export async function getShiftReport(services: ServiceContainer, user: UserPublic, id: number) {
  const only = limit(user, ['finance.shifts.view'], ['finance.shifts.view_own']);
  const report = await services.shift.getReport(id);
  if (report.shift) check(report.shift, only, 'You can only view your own shift reports.');
  return report;
}

/** Also for everyone who has to count the drawer at the end of their own shift. */
export async function getExpectedCash(services: ServiceContainer, user: UserPublic, shiftId: number) {
  const only = limit(user, ['finance.shifts.view'], ['finance.shifts.view_own', 'finance.shifts.manage', 'finance.shifts.close', 'pos.sales']);
  check(await services.shift.getById(shiftId), only, 'You can only view your own shifts.');
  return await services.shift.getExpectedCash(shiftId);
}

// ─── Stock ──────────────────────────────────────────────────────────────────
/** Everybody takes back only what they did themselves: see BatchUndo. */
export const MAY_UNDO: PermissionKey[] =
  ['pos.found', 'inventory.batches.manage', 'inventory.batches.adjust', 'inventory.batches.damage'];

// ─── Cash exchanges ─────────────────────────────────────────────────────────

/** The checkout hands back cash too, when a bank transfer was more than the total. */
export const MAY_EXCHANGE_CASH: PermissionKey[] =
  ['finance.cash_exchanges.view', 'finance.cash_exchanges.view_own', 'finance.cash_exchanges.manage', 'pos.bank_transfer'];

export async function getCashExchanges(services: ServiceContainer, user: UserPublic, filters?: CashExchangeFilters) {
  const only = limit(user, ['finance.cash_exchanges.view'], ['finance.cash_exchanges.view_own', 'finance.cash_exchanges.manage']);
  return await services.cashExchange.getAll(limited(filters, only));
}

export async function getCashExchange(services: ServiceContainer, user: UserPublic, id: number) {
  const only = limit(user, ['finance.cash_exchanges.view'], ['finance.cash_exchanges.view_own', 'finance.cash_exchanges.manage']);
  const exchange = await services.cashExchange.getById(id);
  check(exchange, only, 'You can only view your own cash exchanges.');
  return exchange;
}

/** Is there enough cash in the drawer? Of somebody else's drawer only with the right to see their shift. */
export async function validateCashAvailability(
  services: ServiceContainer,
  user: UserPublic,
  { amount, shiftId, adminOverride }: { amount: number; shiftId: number | null; adminOverride?: boolean },
) {
  const only = limit(user, ['finance.shifts.view'], MAY_EXCHANGE_CASH);
  if (shiftId) check(await services.shift.getById(shiftId), only, 'You can only view your own shifts.');
  return await services.cashExchange.validateCashAvailability(amount, shiftId, user.role, adminOverride ?? false);
}
