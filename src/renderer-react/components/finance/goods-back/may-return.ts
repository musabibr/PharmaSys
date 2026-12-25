import type { Transaction } from '@/api/types';
import { usePermission } from '@/hooks/usePermission';
import { useAuthStore } from '@/stores/auth.store';

/** May the user take back what was sold: of anybody, of his own sales, or not at all. */
export function useMayReturn(): (sale: Pick<Transaction, 'user_id'>) => boolean {
  const ofAll = usePermission('finance.transactions.return');
  const ofOwn = usePermission('finance.transactions.return_own');
  const userId = useAuthStore((s) => s.currentUser?.id);
  return (sale) => ofAll || (ofOwn && sale.user_id === userId);
}
