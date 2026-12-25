import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { ClipboardList, Hourglass, Receipt, type LucideIcon } from 'lucide-react';
import type { Today } from '@/api/types';
import { DUE_CLASS, dueTone, dueWords } from '@/components/purchases/due';
import { howFar } from '@/lib/expiry-words';
import { formatAmount, formatQuantity } from '@/lib/utils';
import { Button } from '@/components/ui/button';

interface Row { key: string; name: string; detail: ReactNode; end: ReactNode; to: string; state: unknown }
interface List { title: string; icon: LucideIcon; count: number; sum?: string; nothing: string; to: string; state: unknown; rows: Row[] }

/** What expires soon, what has to be bought and what has to be paid: the first of each, and the way to all of it. */
export function Lists({ today: { expiring, to_buy, payments } }: { today: Today }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();

  const lists: List[] = [
    ...(expiring ? [{
      title: t('Expires soon'), icon: Hourglass, count: expiring.batches, nothing: t('Nothing expires in the next {{count}} days', { count: expiring.days }),
      to: '/inventory', state: { tab: 'batches', show: 'soon' },
      rows: expiring.first.map((b) => ({
        key: `${b.id}`, name: b.product_name ?? '', to: '/inventory', state: { tab: 'batches', show: 'soon' },
        detail: formatQuantity(b.quantity_base, b.parent_unit ?? '', b.child_unit ?? '', b.conversion_factor ?? 1),
        end: <span className="text-amber-700 dark:text-amber-400">{howFar(b.expiry_date, i18n.language)}</span>,
      })),
    }] : []),
    ...(to_buy ? [{
      title: t('Has to be bought'), icon: ClipboardList, count: to_buy.products, nothing: t('Nothing has to be bought'),
      to: '/inventory', state: { tab: 'reorder' },
      rows: to_buy.first.map((p) => ({
        key: `${p.product_id}`, name: p.name, to: '/inventory', state: { tab: 'reorder' },
        detail: p.min_stock_level > 0 ? t('Minimum: {{quantity}}', { quantity: formatQuantity(p.min_stock_level * p.conversion_factor, p.parent_unit, p.child_unit, p.conversion_factor) }) : '',
        end: p.stock_base > 0 ? t('{{quantity}} left', { quantity: formatQuantity(p.stock_base, p.parent_unit, p.child_unit, p.conversion_factor) }) : <span className="text-destructive">{t('Sold out')}</span>,
      })),
    }] : []),
    ...(payments ? [{
      title: t('Payments due'), icon: Receipt, count: payments.payments, sum: formatAmount(payments.amount), nothing: t('Nothing has to be paid'),
      to: '/purchases', state: { tab: 'aging' },
      rows: payments.first.map((p, i) => {
        const { text, values } = dueWords(p.due, i18n.language);
        return {
          key: `${p.purchase_id}-${i}`, name: p.supplier ?? t('Without a supplier'), to: '/purchases', state: { tab: 'invoices', purchaseId: p.purchase_id },
          detail: <span className={DUE_CLASS[dueTone(p.due, p.alert_days_before)]}>{t(text, values)}</span>, end: <b className="tabular-nums">{formatAmount(p.amount)}</b>,
        };
      }),
    }] : []),
  ];
  if (lists.length === 0) return null;

  return (
    <div data-tour="home-lists" className="flex flex-wrap items-stretch gap-5">
      {lists.map(({ title, icon: Icon, count, sum, nothing, to, state, rows }) => (
        <section key={title} className="flex min-w-72 flex-1 flex-col overflow-hidden rounded-lg border bg-card">
          <header className="flex min-h-12 items-center gap-2 border-b py-1.5 pe-2 ps-4">
            <Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
            <h2 className="font-semibold">{title}</h2>
            <span className="rounded-full bg-muted px-2 text-sm font-medium tabular-nums">{formatAmount(count)}</span>
            {sum && count > 0 && <span className="truncate text-sm tabular-nums text-muted-foreground">{sum}</span>}
            <Button variant="outline" size="sm" className="ms-auto shrink-0" onClick={() => navigate(to, { state })}>{t('View all')}</Button>
          </header>
          {rows.length === 0 ? <p className="m-auto px-4 py-8 text-center text-sm text-muted-foreground">{nothing}</p> : (
            <ol className="divide-y text-sm">
              {rows.map((row, i) => (
                <li key={row.key}>
                  <button type="button" onClick={() => navigate(row.to, { state: row.state })} className="flex w-full items-center gap-3 px-4 py-2 text-start hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                    <span className="w-4 shrink-0 tabular-nums text-muted-foreground">{i + 1}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium" title={row.name}><bdi>{row.name}</bdi></span>
                      {row.detail && <span className="block truncate text-xs text-muted-foreground">{row.detail}</span>}
                    </span>
                    <span className="max-w-[45%] shrink-0 text-end">{row.end}</span>
                  </button>
                </li>
              ))}
            </ol>
          )}
        </section>
      ))}
    </div>
  );
}
