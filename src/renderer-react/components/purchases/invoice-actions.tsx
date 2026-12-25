import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { api } from '@/api';
import type { Purchase, PurchaseItem } from '@/api/types';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { usePermission } from '@/hooks/usePermission';
import { practiceName } from '@/lib/practice';
import { html, printHtml } from '@/lib/print';
import { displayInvoiceId, formatAmount, formatCost, formatExpiryMMYY, formatQuantity, isolated } from '@/lib/utils';
import { dayText } from '@/lib/when';
import { useAuthStore } from '@/stores/auth.store';

/** The form that "From a file" reads. */
function asFile(p: Purchase) {
  return {
    _version: 1,
    _type: 'pharmasys_purchase',
    exported_at: new Date().toISOString(),
    supplier_name: p.supplier_name ?? null,
    invoice_reference: p.invoice_reference ?? null,
    purchase_date: p.purchase_date,
    alert_days_before: p.alert_days_before,
    notes: p.notes ?? null,
    items: (p.items ?? []).map((item) => {
      const factor = item.conversion_factor ?? 1;
      return {
        product_name: item.product_name ?? '',
        generic_name: '',
        category_name: '',
        parent_unit: item.parent_unit ?? 'Unit',
        child_unit: item.child_unit ?? '',
        conversion_factor: factor,
        quantity: item.quantity_received,
        cost_per_parent: item.cost_per_parent,
        selling_price_parent: item.selling_price_parent,
        selling_price_child: factor > 1 ? Math.floor(item.selling_price_parent / factor) : 0,
        expiry_date: item.expiry_date ?? '',
        batch_number: item.batch_number ?? '',
        usage_instructions: '',
      };
    }),
    payment_plan: {
      type: p.payments?.length === 1 && !p.payments[0].due_date ? 'full' : 'installments',
      installments: (p.payments ?? []).filter((part) => !part.is_paid).map(({ due_date, amount }) => ({ due_date, amount })),
    },
  };
}

/** "10 Box" */
export const quantityOf = ({ quantity_received, parent_unit, child_unit, conversion_factor = 1 }: PurchaseItem) =>
  formatQuantity(Math.round(quantity_received * conversion_factor), parent_unit ?? '', child_unit ?? '', conversion_factor);

/** The rarer things that can be done with an invoice, from the list and from the opened one. */
export function useInvoiceActions() {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const mayDelete = usePermission('purchases.delete');
  const isAdmin = useAuthStore((s) => s.currentUser?.role === 'admin');

  /** With its lines and instalments, which lists don't have. */
  async function whole(id: number): Promise<Purchase | null> {
    try {
      return await api.purchases.getById(id);
    } catch (err) {
      toast.error((err as Error).message);
      return null;
    }
  }

  async function print(id: number) {
    const p = await whole(id);
    if (!p) return;
    const left = p.total_amount - p.total_paid;
    printHtml(html`
      <div class="header">
        <div><h2>${t('Invoice')} ${displayInvoiceId(p)}</h2><p>${p.supplier_name ?? t('Without a supplier')}</p></div>
        <p>${dayText(p.purchase_date)}</p>
      </div>
      <table>
        <thead><tr><th>#</th><th>${t('Product')}</th><th>${t('Qty')}</th><th>${t('Cost')}</th><th>${t('Total')}</th><th>${t('Expiry')}</th></tr></thead>
        <tbody>${(p.items ?? []).map((item, i) => html`<tr>
          <td>${i + 1}</td><td>${item.product_name}</td><td>${quantityOf(item)}</td>
          <td class="num">${formatCost(item.cost_per_parent, '')}</td><td class="num">${formatAmount(item.line_total)}</td><td>${formatExpiryMMYY(item.expiry_date) || '–'}</td>
        </tr>`)}</tbody>
      </table>
      <div class="summary">
        <p>${t('Total')}: <b>${formatAmount(p.total_amount)} SDG</b></p>
        <p>${t('Paid')}: ${formatAmount(p.total_paid)}</p>
        <p>${t('Left to pay')}: <b>${formatAmount(left)}</b></p>
        ${left > 0 ? (p.payments ?? []).filter((part) => !part.is_paid).map((part) => html`<p>${dayText(part.due_date)}: ${formatAmount(part.amount)}</p>`) : ''}
      </div>`, { portrait: true });
  }

  async function saveAsFile(id: number) {
    const p = await whole(id);
    if (!p) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(asFile(p), null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = practiceName(`purchase-${p.purchase_number}-${p.purchase_date}.json`);
    link.click();
    URL.revokeObjectURL(url);
    toast.success(t('Purchase exported'));
  }

  /** Whether it is gone. */
  async function remove(p: Purchase): Promise<boolean> {
    const isSure = await confirm({
      title: t('Delete invoice {{number}}?', { number: isolated(displayInvoiceId(p)) }),
      description: t('Its goods are taken out of the stock again. This cannot be undone.'),
      confirmLabel: t('Delete'), destructive: true,
    });
    if (!isSure) return false;
    try {
      sayKept((await api.purchases.delete(p.id, isAdmin)).stock_kept);
      toast.success(t('Purchase deleted successfully'));
      return true;
    } catch (err) {
      toast.error((err as Error).message);
      return false;
    }
  }

  /** A stock count since then has set the stock, so a change of the invoice leaves it alone. */
  function sayKept(products: string[]) {
    if (products.length > 0) toast.info(t('The stock stays as it is, because it was counted since then: {{names}}', { names: products.join(', ') }), { duration: 10_000 });
  }

  return {
    whole, print, saveAsFile, remove, sayKept,
    /** Only an administrator can delete what was paid already. */
    canRemove: (p: Purchase) => mayDelete && (p.total_paid === 0 || isAdmin),
  };
}
