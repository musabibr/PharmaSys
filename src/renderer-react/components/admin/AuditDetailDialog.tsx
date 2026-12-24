import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AuditEntry } from '@/api/types';
import { actionLabel, actionBadgeVariant, formatDateTime, diffFields, listsProducts, resolveEntryName } from '@/lib/audit';
import { loadProducts } from '@/stores/products.store';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
} from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import {
  Table, TableHeader, TableBody, TableHead, TableRow, TableCell,
} from '@/components/ui/table';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  entry: AuditEntry | null;
}

/**
 * Everything one entry of the audit log recorded, as a table of fields before
 * and after. The lists only show a short preview. The table scrolls inside the
 * dialog: a bulk price update has a line for every product.
 */
export function AuditDetailDialog({ open, onOpenChange, entry }: Props) {
  const { t } = useTranslation();
  const name = entry ? resolveEntryName(entry) : null;
  const [products, setProducts] = useState<Map<number, string>>();
  const needsNames = entry !== null && listsProducts(entry);
  useEffect(() => {
    if (needsNames) loadProducts().then((all) => setProducts(new Map(all.map((p) => [p.id, p.name]))));
  }, [needsNames]);
  const fields = entry ? diffFields(entry, t, products) : [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[85vh] flex flex-col overflow-hidden">
        <DialogHeader>
          <DialogTitle>{name ?? t('Audit Entry Details')}</DialogTitle>
          <DialogDescription>
            {entry ? `${t(actionLabel(entry.action))} — ${formatDateTime(entry.created_at)}` : ''}
          </DialogDescription>
        </DialogHeader>

        {entry && (
          <div className="flex-1 min-h-0 space-y-4 overflow-y-auto pe-1">
            <div className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm">
              <div>
                <span className="font-medium text-muted-foreground">{t('Action')}:</span>{' '}
                <Badge variant={actionBadgeVariant(entry.action)} className="ms-1">
                  {t(actionLabel(entry.action))}
                </Badge>
              </div>
              <div>
                <span className="font-medium text-muted-foreground">{t('User')}:</span>{' '}
                {entry.username || (entry.user_id ? `#${entry.user_id}` : t('System'))}
              </div>
              {name && (
                <div className="col-span-2">
                  <span className="font-medium text-muted-foreground">{t(entry.table_name === 'products' || entry.table_name === 'batches' ? 'Product' : 'Record')}:</span>{' '}
                  {name}
                  {entry.batch_number && (
                    <span className="text-muted-foreground"> · {t('Batch')} {entry.batch_number}</span>
                  )}
                </div>
              )}
              <div className="col-span-2">
                <span className="font-medium text-muted-foreground">{t('Time')}:</span>{' '}
                {formatDateTime(entry.created_at)}
              </div>
            </div>

            {fields.length > 0 ? (
              <div className="rounded-md border overflow-hidden">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('Field')}</TableHead>
                      <TableHead>{t('Previous Value')}</TableHead>
                      <TableHead>{t('New Value')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {fields.map((f) => (
                      <TableRow key={f.key}>
                        <TableCell className="font-medium text-sm">{f.label}</TableCell>
                        <TableCell className={`text-sm whitespace-pre-line break-words ${f.changed ? 'text-muted-foreground line-through decoration-muted-foreground/50' : 'text-muted-foreground'}`}>
                          {f.oldValue}
                        </TableCell>
                        <TableCell className={`text-sm whitespace-pre-line break-words ${f.changed ? 'font-medium text-foreground' : 'text-muted-foreground'}`}>
                          {f.newValue}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            ) : (
              <p className="text-center text-sm text-muted-foreground py-6">{t('No detail data available.')}</p>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
