import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { api } from '@/api';
import type { SupplierPayment } from '@/api/types';
import { formatAmount, isolated } from '@/lib/utils';

/** Long enough to read the message, notice the mistake and reach for the button. */
const SHOWN_MS = 12_000;

/** Says that a supplier was paid, and takes a payment back. `changed` runs after either. */
export function useSupplierPaid(changed: () => void): { say: (payment: SupplierPayment) => void; undo: (id: number) => Promise<void> } {
  const { t } = useTranslation();
  const undo = async (id: number) => {
    try {
      await api.suppliers.undoPayment(id);
      toast.success(t('Undone. Everything is as before.'));
    } catch (err) {
      toast.error((err as Error).message);
    }
    changed();
  };
  const say = ({ id, amount, supplier_name, drawer_of }: SupplierPayment) => {
    changed();
    toast.success(supplier_name
      ? t('{{amount}} paid to {{name}}.', { amount: formatAmount(amount), name: isolated(supplier_name) })
      : t('{{amount}} paid.', { amount: formatAmount(amount) }), {
      duration: SHOWN_MS,
      description: drawer_of ? t('The shift expects that much less.') : undefined,
      action: { label: t('Undo'), onClick: () => void undo(id!) },
    });
  };
  return { say, undo };
}
