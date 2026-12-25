import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { toast } from 'sonner';
import { Check, Copy, Loader2 } from 'lucide-react';
import { api } from '@/api';
import type { LookAlikeProduct, Product, ProductMerge } from '@/api/types';
import { useApiCall } from '@/api/hooks';
import { Button } from '@/components/ui/button';
import { Combobox } from '@/components/ui/combobox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { usePermission } from '@/hooks/usePermission';
import { LIKENESS_LABELS, SOLD_LABELS } from '@/lib/labels';
import { cn, formatCurrency, formatQuantity, isolated, unitLabel } from '@/lib/utils';
import { dayText, monthText } from '@/lib/when';
import { invalidateProducts, loadProducts, PRODUCTS_CHANGED } from '@/stores/products.store';
import { todayLocalISO } from '../../../core/common/dates';
import { haveSameUnits, mergedStock } from '../../../core/common/product-merge';
import { likeness, markDifference, searchText } from '../../../core/common/product-names';
import { keyOf, refreshCards, soldWhen, type Decision, type PairCard } from './look-alikes';

const amountOf = (p: Pick<LookAlikeProduct, 'parent_unit' | 'child_unit' | 'conversion_factor'>, quantity: number) =>
  formatQuantity(quantity, p.parent_unit, p.child_unit, p.conversion_factor);

/** How many pairs of products look as if they were entered twice, for those who may correct it. */
export function useLookAlikes(): number {
  const canManage = usePermission('inventory.products.manage');
  const [total, setTotal] = useState(0);
  useEffect(() => {
    if (!canManage) return;
    const load = () => { api.products.getLookAlikes().then((found) => setTotal(found.total), () => { /* only a hint */ }); };
    load();
    window.addEventListener(PRODUCTS_CHANGED, load);
    return () => window.removeEventListener(PRODUCTS_CHANGED, load);
  }, [canManage]);
  return total;
}

/** Says when products look as if they were entered twice. For those who may correct it. */
export function LookAlikesNotice({ counting, onChange }: {
  /** Before or during a stock count, where it matters most. */
  counting?: boolean;
  onChange?: () => void;
}) {
  const { t } = useTranslation();
  const canManage = usePermission('inventory.products.manage');
  const total = useLookAlikes();
  const [open, setOpen] = useState(false);

  if (!canManage || (total === 0 && !open)) return null;
  return (
    <>
      <div className="flex shrink-0 flex-wrap items-center gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-sm">
        <Copy className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
        <span className="min-w-60 flex-1">
          <span className="font-medium">{t('Pairs of products that look the same: {{n}}', { n: total })}</span>{' '}
          {counting && t('Check them first, or their boxes are counted under two names.')}
        </span>
        <Button size="sm" variant="outline" onClick={() => setOpen(true)}>{t('Check them')}</Button>
      </div>
      {open && <LookAlikesDialog onChange={onChange} onClose={() => setOpen(false)} />}
    </>
  );
}

interface DialogProps {
  /** To merge this one with any other. Without it: all that look alike. */
  product?: Pick<Product, 'id' | 'name'>;
  onChange?: () => void;
  onClose: () => void;
}

/** Products that may have been entered twice, to merge them or to say that they are different. */
export function LookAlikesDialog({ product, onChange, onClose }: DialogProps) {
  const { t } = useTranslation();
  const [cards, setCards] = useState<PairCard[] | null>(null);
  const [total, setTotal] = useState(0);
  const [merges, setMerges] = useState<ProductMerge[]>([]);
  const [otherId, setOtherId] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const productId = product?.id;

  const load = useCallback(async () => {
    try {
      const all = await api.products.getMerges();
      const isOne = (a: number, b: number) => all.some((m) => (m.kept_id === a && m.gone_id === b) || (m.kept_id === b && m.gone_id === a));
      const found = productId === undefined ? await api.products.getLookAlikes()
        : otherId !== null && !isOne(productId, otherId) ? await api.products.getLookAlikes([productId, otherId]) : { total: 0, pairs: [] };
      setMerges(productId === undefined ? all : all.filter((m) => m.kept_id === productId));
      setCards((before) => refreshCards(before ?? [], found.pairs));
      setTotal(found.total);
      setError('');
    } catch (err) {
      setError((err as Error).message);
    }
  }, [productId, otherId]);
  useEffect(() => { void load(); }, [load]);

  const settle = (card: PairCard, done: Decision | undefined) =>
    setCards((all) => (all ?? []).map((other) => (keyOf(other.pair) === keyOf(card.pair) ? { ...other, done } : other)));

  /** Change something on the server, and show what is left. */
  async function save(work: () => Promise<void>) {
    setBusy(true);
    try {
      await work();
    } catch (err) {
      toast.error((err as Error).message);
    }
    invalidateProducts();
    onChange?.();
    await load();
    setBusy(false);
  }

  const decide = (card: PairCard, work: () => Promise<Decision>) => save(async () => settle(card, await work()));
  const undo = (card: PairCard) => {
    const { done, pair: { products: [a, b] } } = card;
    if (!done || done.kind === 'later') return settle(card, undefined);
    return save(async () => {
      if (done.kind === 'merged') await api.products.unmerge(done.merge.id);
      if (done.kind === 'different') await api.products.markDifferent(a.id, b.id, false);
      if (done.kind === 'corrected') await api.products.update(done.id, { name: done.before });
    });
  };
  const separate = (merge: ProductMerge) => save(async () => {
    await api.products.unmerge(merge.id);
    toast.success(t('They are two products again.'));
  });

  const later = cards?.filter((card) => card.done?.kind === 'later').length ?? 0;
  const mergedHere = new Set(cards?.flatMap(({ done }) => (done?.kind === 'merged' ? [done.merge.id] : [])));
  const before = merges.filter((m) => !mergedHere.has(m.id));
  /** The product was merged into the other one a moment ago. */
  const isGone = cards?.some(({ done }) => done?.kind === 'merged' && done.merge.gone_id === productId);

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent className="flex max-h-[90vh] max-w-3xl flex-col">
        <DialogHeader>
          <DialogTitle>{product ? t('Merge with another product') : t('Products that look the same')}</DialogTitle>
          <DialogDescription>
            {!product && cards && <span className="font-medium text-foreground">{total > later ? t('{{n}} to decide', { n: total - later }) : t('All decided')}. </span>}
            {t('Merging puts the stock, the past sales and the barcodes of both together. You can undo it at any time.')}
          </DialogDescription>
        </DialogHeader>

        <div className="-m-1 min-h-0 flex-1 space-y-3 overflow-y-auto p-1">
          {product && !isGone && <OtherProduct product={product} value={otherId} disabled={busy} onChange={setOtherId} />}
          {error && <p className="flex flex-wrap items-center gap-3 text-sm text-destructive">{error}<Button size="sm" variant="outline" onClick={() => void load()}>{t('Try again')}</Button></p>}
          {!cards && !error && <Loader2 className="mx-auto my-10 h-6 w-6 animate-spin text-muted-foreground" />}
          {cards?.map((card) => (card.done
            ? <Decided key={keyOf(card.pair)} done={card.done} busy={busy} onUndo={() => void undo(card)} />
            : <Pair key={keyOf(card.pair)} card={card} busy={busy} onDecide={(work) => void decide(card, work)} onLater={() => settle(card, { kind: 'later' })} />
          ))}
          {cards && total > cards.filter((card) => !card.done || card.done.kind === 'later').length && (
            <p className="text-sm text-muted-foreground">{t('More pairs follow when these are decided.')}</p>
          )}
          {before.length > 0 && (
            <details className="rounded-lg border text-sm">
              <summary className="cursor-pointer px-4 py-2.5 font-medium">{t('Merged before: {{n}}', { n: before.length })}</summary>
              <ul className="divide-y border-t">
                {before.map((m) => (
                  <li key={m.id} className="flex flex-wrap items-center gap-3 px-4 py-2">
                    <span className="min-w-60 flex-1">
                      <bdi>{m.gone_name}</bdi>
                      <span className="block text-xs text-muted-foreground">
                        {t('is now part of {{name}}', { name: isolated(m.kept_name) })} · <bdi>{dayText(m.created_at)}</bdi> · {m.username}
                      </span>
                    </span>
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => void separate(m)}>{t('Separate again')}</Button>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
        <DialogFooter className="items-center">
          {busy && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
          <Button variant="outline" disabled={busy} onClick={onClose}>{t('Close')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function OtherProduct({ product, value, disabled, onChange }: {
  product: Pick<Product, 'id' | 'name'>; value: number | null; disabled: boolean; onChange: (id: number) => void;
}) {
  const { t } = useTranslation();
  const { data } = useApiCall(() => loadProducts(), []);
  const options = useMemo(
    () => (data ?? []).filter((p) => p.id !== product.id).map((p) => ({ value: String(p.id), label: p.name, keywords: searchText(p) })),
    [data, product.id]
  );
  return (
    <div className="space-y-1.5">
      <Label htmlFor="merge-other">{t('Which one is the same product as {{name}}?', { name: isolated(product.name) })}</Label>
      <Combobox
        id="merge-other" options={options} value={value === null ? '' : String(value)} disabled={disabled} onValueChange={(id) => { if (id) onChange(Number(id)); }}
        placeholder={t('Choose the other product')} searchPlaceholder={t('Search by name, generic, or barcode...')} emptyText={t('No products found')}
      />
    </div>
  );
}

/** Two products side by side, the one to keep marked, and what can be done about them. */
function Pair({ card: { pair }, busy, onDecide, onLater }: {
  card: PairCard; busy: boolean; onDecide: (work: () => Promise<Decision>) => void; onLater: () => void;
}) {
  const { t } = useTranslation();
  const [keepId, setKeepId] = useState(pair.keep_id);
  const [step, setStep] = useState<'units' | 'name' | null>(null);
  const [first, second] = pair.products;
  const [kept, other] = keepId === first.id ? [first, second] : [second, first];
  const sameUnits = haveSameUnits(first, second);

  const merge = (units?: 'kept' | 'gone') => onDecide(async () => ({ kind: 'merged', merge: await api.products.merge(kept.id, other.id, units ? { units } : {}) }));
  const correct = (name: string) => onDecide(async () => {
    await api.products.update(other.id, { name });
    return { kind: 'corrected', id: other.id, before: other.name, name };
  });

  const nameOf = (p: LookAlikeProduct) => {
    const [start, different, end] = pair.reason && pair.reason !== 'barcode' ? markDifference(p.name, (p === first ? second : first).name) : [p.name, '', ''];
    return <bdi>{start}{different && <mark className="rounded-sm bg-amber-300/60 text-inherit dark:bg-amber-500/40">{different.replace(/ /g, '\u00a0')}</mark>}{end}</bdi>;
  };
  const sold = ({ last_sold_at: at }: LookAlikeProduct) => {
    const today = todayLocalISO();
    return t(SOLD_LABELS[soldWhen(at, today)], { month: at ? monthText(at) : '' });
  };
  const hints = [
    pair.reason && t(LIKENESS_LABELS[pair.reason]),
    pair.count_difference && t('The count agrees: one is {{amount}} short, the other has {{amount}} too many.', { amount: amountOf(first, pair.count_difference) }),
    sameUnits && first.selling_price && second.selling_price && first.selling_price !== second.selling_price && t('The prices differ. The price of the one you keep counts.'),
  ].filter(Boolean);

  return (
    <section className="space-y-3 rounded-lg border p-4">
      <div role="radiogroup" aria-label={t('Which one do you want to keep?')} className="flex flex-wrap gap-2">
        {pair.products.map((p) => (
          <label key={p.id} className={cn('flex grow basis-72 cursor-pointer gap-3 rounded-md border px-3 py-2.5 transition-colors',
            p === kept ? 'border-primary bg-primary/5' : 'border-muted hover:border-muted-foreground/40')}>
            <input type="radio" name={`keep-${keyOf(pair)}`} checked={p === kept} disabled={busy} onChange={() => { setKeepId(p.id); setStep(null); }} className="mt-1 h-4 w-4 shrink-0 accent-primary" />
            <span className="min-w-0 text-sm">
              <span className="font-medium">{nameOf(p)}</span>
              <span className="mt-0.5 block text-xs text-muted-foreground">
                {[amountOf(p, p.on_hand), p.selling_price ? formatCurrency(p.selling_price) : '', sold(p)].filter(Boolean).map((fact, i) => <span key={i}>{i > 0 && ' · '}<bdi>{fact}</bdi></span>)}
              </span>
            </span>
          </label>
        ))}
      </div>
      {hints.length > 0 && <p className="text-sm text-muted-foreground">{hints.join(' ')}</p>}

      {step === 'units' ? (
        <div className="space-y-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3">
          <p className="text-sm font-medium">{t('Their units differ. Which ones are right?')}</p>
          <div className="flex flex-wrap gap-2">
            {pair.products.map((p) => (
              <Button key={p.id} variant="outline" disabled={busy} className="h-auto flex-col items-start gap-0.5 py-2" onClick={() => merge(p === kept ? 'kept' : 'gone')}>
                <bdi>{p.conversion_factor > 1 ? `1 ${unitLabel(p.parent_unit)} = ${p.conversion_factor} ${unitLabel(p.child_unit)}` : `1 ${unitLabel(p.parent_unit)}`}</bdi>
                <span className="text-xs font-normal text-muted-foreground">{t('Together: {{amount}}', { amount: amountOf(p, mergedStock(pair.products, p)) })}</span>
              </Button>
            ))}
            <Button variant="ghost" disabled={busy} className="self-center" onClick={() => setStep(null)}>{t('Cancel')}</Button>
          </div>
        </div>
      ) : step === 'name' ? (
        <CorrectName name={other.name} like={kept.name} busy={busy} onSave={correct} onCancel={() => setStep(null)} />
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={busy} onClick={() => (sameUnits ? merge() : setStep('units'))}>{t('Merge, keep the marked one')}</Button>
          {pair.reason && (
            <>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => onDecide(async () => { await api.products.markDifferent(first.id, second.id, true); return { kind: 'different' }; })}>
                {t('They are different')}
              </Button>
              {pair.reason !== 'barcode' && <Button size="sm" variant="outline" disabled={busy} onClick={() => setStep('name')}>{t('Correct a name')}</Button>}
              <Button size="sm" variant="ghost" disabled={busy} onClick={onLater}>{t('Later')}</Button>
            </>
          )}
        </div>
      )}
    </section>
  );
}

function CorrectName({ name, like, busy, onSave, onCancel }: {
  name: string; like: string; busy: boolean; onSave: (name: string) => void; onCancel: () => void;
}) {
  const { t } = useTranslation();
  const [typed, setTyped] = useState(name);
  const [same, setSame] = useState(false);
  return (
    <form
      className="space-y-2 rounded-md border bg-muted/40 p-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!typed.trim() || likeness(typed, like)) setSame(true);
        else onSave(typed.trim());
      }}
    >
      <Label htmlFor="correct-name">{t('Correct the name')}</Label>
      <Input id="correct-name" autoFocus dir="auto" value={typed} maxLength={200} onChange={(e) => { setTyped(e.target.value); setSame(false); }} />
      {same && <p role="alert" className="text-sm text-destructive">{t('The two names still look the same.')}</p>}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={busy}>{t('Save the name')}</Button>
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onCancel}>{t('Cancel')}</Button>
      </div>
    </form>
  );
}

function outcome(done: Decision, t: TFunction): { title: string; name?: string; text?: string } {
  switch (done.kind) {
    case 'merged': return {
      title: t('Merged'), name: done.merge.kept_name,
      text: t('It has {{amount}} now. Both names and barcodes find it, and the past sales are together.', { amount: amountOf(done.merge, done.merge.on_hand) }),
    };
    case 'different': return { title: t('Kept apart'), text: t('The app does not ask about these two again.') };
    case 'corrected': return { title: t('Name corrected'), name: done.name };
    case 'later': return { title: t('Later'), text: t('The pair stays on the list.') };
  }
}

function Decided({ done, busy, onUndo }: { done: Decision; busy: boolean; onUndo: () => void }) {
  const { t } = useTranslation();
  const { title, name, text } = outcome(done, t);
  return (
    <section className="flex flex-wrap items-center gap-3 rounded-lg border bg-muted/30 px-4 py-3 text-sm">
      <div className="min-w-60 flex-1">
        <p className={cn('flex items-center gap-1.5 font-medium', done.kind !== 'later' && 'text-success')}>{done.kind !== 'later' && <Check className="h-4 w-4" />}{title}</p>
        {name && <p className="mt-0.5 font-medium"><bdi>{name}</bdi></p>}
        {text && <p className="mt-0.5 text-muted-foreground">{text}</p>}
      </div>
      <Button size="sm" variant="outline" disabled={busy} onClick={onUndo}>{t('Undo')}</Button>
    </section>
  );
}
