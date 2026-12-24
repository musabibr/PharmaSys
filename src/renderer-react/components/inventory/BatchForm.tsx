import { useTranslation } from 'react-i18next';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { BatchEditor, type BatchEditorProps } from './batches/BatchEditor';
import { useBatchSaved } from './batches/useBatchSaved';

/** Adds a batch to a product, or edits one, in a window of its own. */
export function BatchForm({ onSaved, ...props }: Omit<BatchEditorProps, 'onSaved'> & { onSaved: () => void }) {
  const { t } = useTranslation();
  const saved = useBatchSaved(onSaved);
  return (
    <Dialog open onOpenChange={(open) => { if (!open) props.onClose(); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{props.batch ? t('Edit Batch') : t('Add New Batch')}</DialogTitle>
          <DialogDescription>{props.product.name}</DialogDescription>
        </DialogHeader>
        <BatchEditor {...props} onSaved={saved} />
      </DialogContent>
    </Dialog>
  );
}
