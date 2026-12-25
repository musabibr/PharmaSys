import { useTranslation } from 'react-i18next';
import { ArrowLeft, FileUp, PenLine, type LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useStartIn } from '@/hooks/useStartIn';
import { CreatePurchaseFlow } from './CreatePurchaseFlow';
import { FastInvoiceTab } from './FastInvoiceTab';
import { begunInvoices } from './fast-invoice';
import type { InvoiceWay } from './places';
import type { ReorderPrefill } from './ProductPurchasesTab';

interface NewInvoiceTabProps {
  way: InvoiceWay | null;
  onWay: (way: InvoiceWay | null) => void;
  prefill: Partial<ReorderPrefill> | null;
  onTyped: (text: string) => void;
  onRead: () => void;
}

/** A new invoice, typed or from a file. Both are kept while one goes back and forth. */
export function NewInvoiceTab({ way, onWay, prefill, onTyped, onRead }: NewInvoiceTabProps) {
  const { t } = useTranslation();
  if (!way) return <Choice onWay={onWay} />;
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 px-4 pt-2">
        <Button variant="ghost" size="sm" className="-ms-2 h-9 gap-1.5" onClick={() => onWay(null)}><ArrowLeft className="h-4 w-4" />{t('Back')}</Button>
      </div>
      <div className="min-h-0 flex-1">
        {way === 'typed'
          ? <FastInvoiceTab prefill={prefill} onSaved={onTyped} onLeave={() => onWay(null)} />
          : <CreatePurchaseFlow onComplete={onRead} />}
      </div>
    </div>
  );
}

function Choice({ onWay }: { onWay: (way: InvoiceWay) => void }) {
  const { t } = useTranslation();
  const begun = begunInvoices();
  useStartIn(() => document.getElementById(begun.file && !begun.typed ? 'new-file' : 'new-typed'));
  const ways: Array<{ way: InvoiceWay; Icon: LucideIcon; title: string; text: string }> = [
    { way: 'typed', Icon: PenLine, title: t('Type it'), text: t('Type a few letters or scan, the rest is filled in') },
    { way: 'file', Icon: FileUp, title: t('From a file'), text: t('A PDF from the supplier, or an invoice that this program saved') },
  ];
  return (
    <div className="mx-auto flex h-full max-w-3xl flex-col gap-5 p-6 pt-12">
      <h2 className="text-center text-lg font-semibold">{t('How do you want to enter the invoice?')}</h2>
      <div className="flex gap-4">
        {ways.map(({ way, Icon, title, text }) => (
          <button key={way} id={`new-${way}`} type="button" onClick={() => onWay(way)}
            className="flex min-h-52 flex-1 flex-col items-center justify-center gap-2 rounded-lg border-2 bg-card p-6 text-center hover:border-primary hover:bg-muted focus-visible:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <Icon className="h-10 w-10 text-primary" />
            <span className="text-lg font-semibold">{title}</span>
            <span className="text-sm text-muted-foreground">{text}</span>
            {begun[way] && <span className="mt-1 rounded-full bg-amber-500/15 px-3 py-1 text-sm font-medium text-amber-700 dark:text-amber-400">{t('You have begun one. Go on with it.')}</span>}
          </button>
        ))}
      </div>
    </div>
  );
}
