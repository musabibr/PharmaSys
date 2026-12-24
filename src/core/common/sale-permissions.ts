import { resolvePermissions, hasPermission } from './permissions';

/** The user fields the check reads (UserPublic has them all). */
type CheckedUser = Parameters<typeof resolvePermissions>[0] & { role: string };

/** What someone who may sell can do besides selling at the shelf price for cash. */
export interface SaleRights {
  discounts: boolean;
  bankTransfers: boolean;
}

export function saleRights(user: CheckedUser): SaleRights {
  const permissions = resolvePermissions(user);
  return {
    discounts: hasPermission(user.role, permissions, 'pos.discounts'),
    bankTransfers: hasPermission(user.role, permissions, 'pos.bank_transfer'),
  };
}
