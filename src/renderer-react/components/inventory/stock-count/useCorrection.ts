import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { CorrectedCount, CycleCountItem } from '@/api/types';
import { useStable } from '@/hooks/useStable';
import { quantityText } from './quantities';

/** Saves a corrected number, says what that did to the stock, and offers to take it back. Resolves to false when it failed. */
export function useCorrection(correct: (itemId: number, quantity: number) => Promise<CorrectedCount>, isOpen: boolean) {
  const { t } = useTranslation();
  return useStable(async (item: CycleCountItem, quantity: number): Promise<boolean> => {
    const report = (err: unknown) => { toast.error((err as Error).message); };
    try {
      const { stock_change: change } = await correct(item.id, quantity);
      if (quantity === item.counted_quantity && !item.left_out) return true;
      const by = { quantity: quantityText(Math.abs(change), item) };
      const undo = () => correct(item.id, item.counted_quantity!).then(() => { toast.success(t('Taken back')); }, report);
      toast.success(
        change > 0 ? t('Corrected. The stock goes up by {{quantity}}.', by)
          : change < 0 ? t('Corrected. The stock goes down by {{quantity}}.', by)
          : isOpen ? t('Corrected. The stock follows when the count is finished.')
          : t('Corrected. The stock stays as it is.'),
        // A difference that had been left out can't be left out again.
        item.left_out ? undefined : { action: { label: t('Undo'), onClick: undo } }
      );
      return true;
    } catch (err) {
      report(err);
      return false;
    }
  });
}
