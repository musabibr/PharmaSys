import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Building2, FileText, MoreVertical, Pencil, Plus, Power, PowerOff, Search, Trash2, X } from 'lucide-react';
import { api } from '@/api';
import type { Supplier, SupplierDebt } from '@/api/types';
import { useLiveRefresh } from '@/hooks/useLiveRefresh';
import { usePermission } from '@/hooks/usePermission';
import { useStartIn } from '@/hooks/useStartIn';
import { cn, formatAmount, isolated } from '@/lib/utils';
import { useAuthStore } from '@/stores/auth.store';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Choice } from '@/components/ui/choice';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { DebtAges } from './DebtAges';
import { DueDay } from './DueDay';
import { DuePayments } from './DuePayments';
import { SupplierDialog } from './SupplierDialog';
import { SupplierForm } from './SupplierForm';
import { addUp, lateOf, whomFirst } from './debts';

const REFRESH_SECONDS = 30;

interface SuppliersTabProps {
  /** Another number when an invoice was changed somewhere else on the page. */
  changes: number;
  /** The opened supplier. Null: the invoices that name none. */
  openId: number | null | undefined;
  onOpen: (id: number | null | undefined) => void;
  onInvoices: (supplierId: number) => void;
  onOpenInvoice: (id: number) => void;
  onPay?: (supplierId: number | null, invoiceId?: number) => void;
  /** Every single payment, instead of the suppliers. */
  byPayment: boolean;
  onByPayment: (byPayment: boolean) => void;
  onUndo?: (paymentId: number) => Promise<void>;
}

/** Every supplier with what is owed to him, whom to pay first on top. */
export function SuppliersTab({ changes, openId, onOpen, onInvoices, onOpenInvoice, onPay, onUndo, byPayment, onByPayment }: SuppliersTabProps) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const mayManage = usePermission('purchases.suppliers.manage');
  const isAdmin = useAuthStore((s) => s.currentUser?.role === 'admin');
  const searchField = useRef<HTMLInputElement>(null);
  const [debts, setDebts] = useState<SupplierDebt[] | null>(null);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [form, setForm] = useState<{ supplier: Supplier | null } | null>(null);
  useStartIn(() => searchField.current);

  const load = useCallback(() => {
    api.suppliers.getDebts().then((found) => { setDebts(whomFirst(found)); setError(''); }, (err: Error) => setError(err.message));
  }, []);
  useEffect(load, [load, changes]);
  useLiveRefresh(load, REFRESH_SECONDS, true);

  // Who is no longer bought from is only there for those who can bring him back.
  const known = useMemo(() => (debts ?? []).filter(({ supplier, owed }) => owed > 0 || mayManage || !!supplier?.is_active), [debts, mayManage]);
  const shown = useMemo(() => {
    const text = search.trim().toLowerCase();
    return text ? known.filter(({ supplier }) => [supplier?.name, supplier?.phone, supplier?.address].some((value) => value?.toLowerCase().includes(text))) : known;
  }, [known, search]);
  const opened = debts?.find(({ supplier }) => (supplier?.id ?? null) === openId);

  async function setActive(supplier: Supplier, is_active: 0 | 1, canUndo = true) {
    try {
      await api.suppliers.update(supplier.id, { is_active } as Partial<Supplier>);
      toast.success(is_active ? t('Supplier activated') : t('Supplier deactivated'),
        canUndo ? { action: { label: t('Undo'), onClick: () => void setActive(supplier, is_active ? 0 : 1, false) } } : undefined);
      load();
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  async function remove(supplier: Supplier) {
    if (!await confirm({ title: t('Delete Supplier'), description: t('Permanently delete {{name}}? This cannot be undone.', { name: isolated(supplier.name) }), confirmLabel: t('Delete'), destructive: true })) return;
    try {
      await api.suppliers.delete(supplier.id);
      toast.success(t('Supplier deleted'));
      load();
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  if (!debts) {
    return error
      ? <div className="space-y-3 py-12 text-center text-sm text-muted-foreground"><p>{error}</p><Button variant="outline" onClick={load}>{t('Try again')}</Button></div>
      : <div className="space-y-3 p-4"><Skeleton className="h-16 w-full" /><Skeleton className="h-72 w-full" /></div>;
  }

  return (
    <div className="flex h-full flex-col gap-3 p-4">
      <DebtAges debt={addUp(debts)} />
      <div className="flex items-center gap-2">
        <div role="group" aria-label={t('Show')} className="flex gap-1.5">
          <Choice chosen={!byPayment} onClick={() => onByPayment(false)}>{t('Suppliers')}</Choice>
          <Choice chosen={byPayment} onClick={() => onByPayment(true)}>{t('Payments due')}</Choice>
        </div>
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute start-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input ref={searchField} className="px-8" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={byPayment ? t('Invoice number or supplier') : t('Name or phone of a supplier')} aria-label={t('Search')}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !byPayment && shown.length === 1) {
                e.preventDefault(); // or the same Enter presses Pay in the opened supplier
                onOpen(shown[0].supplier?.id ?? null);
              } else if (e.key === 'Escape' && search) { e.stopPropagation(); setSearch(''); }
            }} />
          {search && (
            <button type="button" className="absolute end-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              aria-label={t('Clear')} onClick={() => { setSearch(''); searchField.current?.focus(); }}><X className="h-4 w-4" /></button>
          )}
        </div>
        {mayManage && !byPayment && <Button className="gap-1.5" onClick={() => setForm({ supplier: null })}><Plus className="h-4 w-4" />{t('Add Supplier')}</Button>}
      </div>

      {byPayment ? <DuePayments changes={changes} search={search} onOpenInvoice={onOpenInvoice} onPay={onPay} /> : (
      <div className="min-h-0 flex-1 overflow-auto rounded-md border [&>div]:overflow-visible">
        {shown.length === 0 ? (
          <div className="flex h-full min-h-48 flex-col items-center justify-center gap-3 text-muted-foreground">
            <Building2 className="h-10 w-10 opacity-30" />
            <p>{search.trim() ? t('No suppliers match your search') : t('No suppliers yet')}</p>
          </div>
        ) : (
          <Table>
            <TableHeader className="sticky top-0 z-10 bg-background">
              <TableRow>
                <TableHead className="w-10 text-center">#</TableHead>
                <TableHead>{t('Supplier')}</TableHead>
                <TableHead>{t('Phone')}</TableHead>
                <TableHead className="text-end">{t('Unpaid invoices')}</TableHead>
                <TableHead className="text-end">{t('You owe')}</TableHead>
                <TableHead className="text-end">{t('Late')}</TableHead>
                <TableHead className="ps-8">{t('Next payment')}</TableHead>
                <TableHead className="w-36" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((debt, i) => {
                const { supplier, open_invoices, owed, late_since, next } = debt;
                const id = supplier?.id ?? null;
                return (
                  <TableRow key={id ?? 'none'} className={cn('cursor-pointer hover:bg-muted/50', supplier?.is_active === 0 && 'opacity-60')} onClick={() => onOpen(id)}>
                    <TableCell className="text-center tabular-nums text-muted-foreground">{i + 1}</TableCell>
                    <TableCell className="min-w-44">
                      <button type="button" className="rounded-sm text-start align-middle font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        onClick={(e) => { e.stopPropagation(); onOpen(id); }}>
                        <span className="line-clamp-2"><bdi>{supplier?.name ?? t('Without a supplier')}</bdi></span>
                      </button>
                      {supplier?.is_active === 0 && <Badge variant="secondary" className="ms-2">{t('Inactive')}</Badge>}
                    </TableCell>
                    <TableCell><bdi dir="ltr">{supplier?.phone || '–'}</bdi></TableCell>
                    <TableCell className="text-end tabular-nums">{open_invoices || '–'}</TableCell>
                    <TableCell className="text-end font-semibold tabular-nums">{owed > 0 ? formatAmount(owed) : '–'}</TableCell>
                    <TableCell className="text-end tabular-nums">{lateOf(debt) > 0 ? <span className="font-medium text-destructive">{formatAmount(lateOf(debt))}</span> : '–'}</TableCell>
                    <TableCell className="ps-8">{late_since || next ? <DueDay day={late_since ?? next!.due_date} /> : '–'}</TableCell>
                    <TableCell onClick={(e) => e.stopPropagation()}>
                      <div className="flex items-center justify-end gap-1">
                        {onPay && owed > 0 && <Button size="sm" variant="outline" className="h-9 px-4" onClick={() => onPay(id)}>{t('Pay')}</Button>}
                        {mayManage && supplier && <Button variant="ghost" size="icon" className="h-9 w-9" aria-label={t('Edit')} title={t('Edit')} onClick={() => setForm({ supplier })}><Pencil className="h-4 w-4" /></Button>}
                        {supplier && (
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button variant="ghost" size="icon" className="h-9 w-9" aria-label={t('More')} title={t('More')}><MoreVertical className="h-4 w-4" /></Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="[&>[role=menuitem]]:min-h-9 [&>[role=menuitem]]:gap-2.5">
                              <DropdownMenuItem onSelect={() => onInvoices(supplier.id)}><FileText className="h-4 w-4" />{t('Its invoices')}</DropdownMenuItem>
                              {mayManage && (
                                <>
                                  <DropdownMenuSeparator />
                                  {supplier.is_active
                                    ? <DropdownMenuItem onSelect={() => void setActive(supplier, 0)}><PowerOff className="h-4 w-4" />{t('Deactivate')}</DropdownMenuItem>
                                    : <DropdownMenuItem onSelect={() => void setActive(supplier, 1)}><Power className="h-4 w-4" />{t('Activate')}</DropdownMenuItem>}
                                  {isAdmin && <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => void remove(supplier)}><Trash2 className="h-4 w-4" />{t('Delete')}</DropdownMenuItem>}
                                </>
                              )}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </div>
      )}

      {opened && (
        <SupplierDialog
          debt={opened} changes={changes} onClose={() => onOpen(undefined)} onOpenInvoice={onOpenInvoice}
          onPay={onPay && (() => onPay(opened.supplier?.id ?? null))} onUndo={onUndo}
          onInvoices={opened.supplier ? () => onInvoices(opened.supplier!.id) : undefined}
          onEdit={mayManage && opened.supplier ? () => setForm({ supplier: opened.supplier }) : undefined}
        />
      )}
      {form && <SupplierForm supplier={form.supplier} onClose={() => setForm(null)} onSaved={load} />}
    </div>
  );
}
