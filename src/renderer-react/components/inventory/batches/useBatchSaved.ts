import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { api } from '@/api';
import { invalidateProducts } from '@/stores/products.store';

/** Long enough to read the message, notice the mistake and reach for the button. */
const SHOWN_MS = 12_000;

/** Says that a change to a batch was saved and offers to take it back. `reload` runs after either. */
export function useBatchSaved(reload: () => void): (text: string, undoId?: string) => void {
  const { t } = useTranslation();
  const changed = () => { invalidateProducts(); reload(); };
  const undo = (undoId: string) => {
    api.batches.undo(undoId).then(
      () => { toast.success(t('Undone. Everything is as before.')); changed(); },
      (err: Error) => toast.error(err.message),
    );
  };
  return (text, undoId) => {
    changed();
    toast.success(text, { duration: SHOWN_MS, action: undoId ? { label: t('Undo'), onClick: () => undo(undoId) } : undefined });
  };
}
