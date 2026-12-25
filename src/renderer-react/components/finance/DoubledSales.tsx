import { Fragment, useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Copy, Loader2 } from 'lucide-react';
import { api, localMessage } from '@/api';
import type { DoubledSale } from '@/api/types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { formatCurrency, unitLabel } from '@/lib/utils';
import { dayText } from '@/lib/when';

/** Drawn at once. The rest moves up as the first ones are settled. */
const SHOWN = 50;

const idsOf = (pairs: DoubledSale[]) => pairs.map((p): [number, number] => [p.first.id, p.second.id]);
/** With the seconds: the two are often only a few apart. */
const timeOf = (at: string) => at.slice(11, 19);

/** For administrators: earlier versions could save a sale twice, and only the pharmacy knows which. */
export function DoubledSales({ onChange }: { onChange: () => void }) {
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const [pairs, setPairs] = useState<DoubledSale[]>();
  const [open, setOpen] = useState(!!(location.state as { doubled?: boolean } | null)?.doubled);

  const load = useCallback(async () => {
    try {
      setPairs(await api.transactions.getDoubled());
    } catch {
      setPairs([]);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);
  // Asked for once: on the way back to this page it stays closed.
  useEffect(() => { if (open) navigate(location.pathname, { replace: true, state: null }); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (!pairs || (pairs.length === 0 && !open)) return null;
  return (
    <>
      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-sm">
        <Copy className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
        <span className="flex-1">{t('Sales that look as if they were saved twice: {{count}}', { count: pairs.length })}</span>
        <Button size="sm" variant="outline" onClick={() => setOpen(true)}>{t('Look at them')}</Button>
      </div>
      {open && <DoubledSalesDialog pairs={pairs} reload={load} onChange={onChange} onClose={() => setOpen(false)} />}
    </>
  );
}

function DoubledSalesDialog({ pairs, reload, onChange, onClose }: {
  pairs: DoubledSale[]; reload: () => Promise<void>; onChange: () => void; onClose: () => void;
}) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const likely = pairs.filter((p) => p.likely);
  const others = pairs.filter((p) => !p.likely);

  async function save(work: () => Promise<void>) {
    setBusy(true);
    try {
      await work();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('Something went wrong'));
    } finally {
      await reload();
      setBusy(false);
    }
  }

  async function cancel(chosen: DoubledSale[]) {
    const amount = formatCurrency(chosen.reduce((sum, p) => sum + p.total_amount, 0));
    if (!await confirm({
      title: chosen.length === 1 ? t('Was this only one sale?') : t('Were these {{count}} pairs only one sale each?', { count: chosen.length }),
      description: t('One of the two is cancelled: its goods go back into stock, and {{amount}} is taken off the sales. The one on the receipt stays. This cannot be undone.', { amount }),
      confirmLabel: t('Yes, cancel the extra one'),
      destructive: true,
    })) return;
    await save(async () => {
      const { cancelled, left } = await api.transactions.cancelDoubled(idsOf(chosen));
      if (cancelled) toast.success(t('Extra sales cancelled: {{count}}', { count: cancelled }));
      for (const message of new Set(left)) toast.error(localMessage(message));
      onChange();
    });
  }

  const keep = (chosen: DoubledSale[]) => save(async () => {
    await api.transactions.setReal(idsOf(chosen), true);
    toast.success(t('Both sales stay. You will not be asked again.'), {
      action: { label: t('Undo'), onClick: () => void save(async () => { await api.transactions.setReal(idsOf(chosen), false); }) },
    });
  });

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="flex max-h-[85vh] max-w-3xl flex-col">
        <DialogHeader>
          <DialogTitle>{t('Saved twice?')}</DialogTitle>
          <DialogDescription>
            {t('Earlier versions could save a sale twice when the network was slow. These are equal sales of the same cashier, less than a minute apart.')}
          </DialogDescription>
        </DialogHeader>
        <div className="-me-2 flex-1 space-y-5 overflow-y-auto pe-2">
          {pairs.length === 0 && <p className="py-8 text-center text-muted-foreground">{t('All done. Nothing else looks saved twice.')}</p>}
          <Section
            title={t('Most likely one sale each')} pairs={likely} busy={busy} onCancel={cancel} onKeep={keep}
            all={<Button size="sm" variant="outline" disabled={busy} onClick={() => void cancel(likely)}>{t('Cancel the extra one of all {{count}}', { count: likely.length })}</Button>}
          />
          <Section
            title={t('Perhaps two customers who wanted the same')} pairs={others} busy={busy} onCancel={cancel} onKeep={keep}
            all={<Button size="sm" variant="outline" disabled={busy} onClick={() => void keep(others)}>{t('All {{count}} were two real sales', { count: others.length })}</Button>}
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Section({ title, pairs, all, busy, onCancel, onKeep }: {
  title: string; pairs: DoubledSale[]; all: React.ReactNode; busy: boolean;
  onCancel: (pairs: DoubledSale[]) => Promise<void>; onKeep: (pairs: DoubledSale[]) => Promise<void>;
}) {
  const { t } = useTranslation();
  if (pairs.length === 0) return null;
  return (
    <section className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          {title}{busy && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />}
        </h3>
        {pairs.length > 1 && all}
      </div>
      <ul className="divide-y rounded-lg border">
        {pairs.slice(0, SHOWN).map((pair) => (
          <li key={`${pair.first.id}-${pair.second.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2.5">
            <div className="min-w-[15rem] flex-1 text-sm">
              <p className="font-medium">
                {pair.items.map((item, i) => (
                  <Fragment key={i}>{i > 0 && ' + '}<bdi>{item.quantity} {unitLabel(item.unit)} {item.product_name}</bdi></Fragment>
                ))}
              </p>
              <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                <span className="font-semibold text-foreground">{formatCurrency(pair.total_amount)}</span>
                <span>{pair.username}</span>
                <bdi>{dayText(pair.first.created_at)}</bdi>
                <bdi>{timeOf(pair.first.created_at)} / {timeOf(pair.second.created_at)}</bdi>
                <Badge variant={pair.likely ? 'warning' : 'secondary'}>{t('{{count}} s apart', { count: pair.seconds })}</Badge>
              </p>
            </div>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void onKeep([pair])}>{t('Two real sales')}</Button>
              <Button size="sm" variant="destructive" disabled={busy} onClick={() => void onCancel([pair])}>{t('Saved twice')}</Button>
            </div>
          </li>
        ))}
      </ul>
      {pairs.length > SHOWN && <p className="text-xs text-muted-foreground">{t('And {{count}} more', { count: pairs.length - SHOWN })}</p>}
    </section>
  );
}
