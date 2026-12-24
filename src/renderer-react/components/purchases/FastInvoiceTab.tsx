import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Loader2, Plus, Save, SlidersHorizontal, X } from 'lucide-react';
import { api } from '@/api';
import { useApiCall } from '@/api/hooks';
import type { NeededItem, Product } from '@/api/types';
import { useLiveRefresh } from '@/hooks/useLiveRefresh';
import { usePermission } from '@/hooks/usePermission';
import { useRowsThatFit } from '@/hooks/useRowsThatFit';
import { useStartIn } from '@/hooks/useStartIn';
import { cn, formatCurrency, isolated, pageOf, unitLabel } from '@/lib/utils';
import { invalidateProducts, loadProducts } from '@/stores/products.store';
import { useNumberSetting } from '@/stores/settings.store';
import { Button } from '@/components/ui/button';
import { PageTurner } from '@/components/ui/data-pagination';
import { DateField } from '@/components/ui/date-field';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { productFinder } from '../../../core/common/purchase-match';
import type { ReorderPrefill } from './ProductPurchasesTab';
import {
  addLines, amountOf, becomes, blankLine, cancel, counted, fold, fromItem, isBlank, isDivided, isStarted, keepInvoice, keptInvoice, lineOfNeeded, lineOfProduct,
  linesTotalOf, marginOf, missing, neededFor, newInvoice, newProductLine, next, open, openLine, paperTotal, problemOf, sellPrice, smallPrice, toItem, toItems,
  unitName, withKnown, type FastInvoice, type FastLine, type Field, type Pricing,
} from './fast-invoice';
import { FastLineCard, fieldId, goTo } from './FastLineCard';
import { LineDialog } from './LineDialog';
import { Notice, type NoticeText } from './Notice';
import { wantedText } from './order-list';
import { AlreadyPaid, MethodSelect, Schedule } from './PurchaseDetailsForm';
import { paymentInput, paymentProblem, type PurchaseDetails } from './purchase-details';
import { ProductSearch } from './ProductSearch';
import { usePriceRounding } from './RoundingRules';
import { SupplierSelect } from './SupplierSelect';

const ROW = 38;
const REFRESH_SECONDS = 30;
const SEARCH = 'fast-search';
const GRID = 'grid items-center gap-2 px-3 grid-cols-[1.75rem_minmax(0,1fr)_7.5rem_5.5rem_4.5rem_6.5rem_5.5rem_5.5rem_4rem_2rem]';

/** What is asked once before saving. */
type Question = 'expiry' | 'sum' | 'only-total';

interface FastInvoiceTabProps {
  /** To buy a product again. */
  prefill: Partial<ReorderPrefill> | null;
  /** Saved; `text` says so. */
  onSaved: (text: string) => void;
  onLeave: () => void;
}

const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));
const amountText = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 3 });

/** An invoice typed by hand, as few keys as possible: what the program knows is filled in already. */
export function FastInvoiceTab({ prefill, onSaved, onLeave }: FastInvoiceTabProps) {
  const { t } = useTranslation();
  const markup = useNumberSetting('default_markup_percent');
  const { packRule, childRule } = usePriceRounding();
  const pricing = useMemo<Pricing>(() => ({ markup, packRule, childRule }), [markup, packRule, childRule]);

  const [invoice, setInvoice] = useState<FastInvoice>(() => keptInvoice(pricing) ?? newInvoice());
  const [products, setProducts] = useState<Product[]>([]);
  const [needed, setNeeded] = useState<NeededItem[]>([]);
  const [notice, setNotice] = useState<NoticeText | null>(null);
  const [problem, setProblem] = useState<{ key: string; field: Field; text: string } | null>(null);
  const [question, setQuestion] = useState<Question | null>(null);
  const [agreed, setAgreed] = useState<Question[]>([]);
  /** Going through the lines without an expiry date. */
  const [chasing, setChasing] = useState(false);
  const [failed, setFailed] = useState('');
  const [isSaving, setSaving] = useState(false);
  const [detailsFor, setDetailsFor] = useState<FastLine | null>(null);
  const [showsPayment, setShowsPayment] = useState(false);
  const [isDateValid, setDateValid] = useState(true);
  const [page, setPage] = useState(1);
  const [listPage, setListPage] = useState(1);
  const [box, rows] = useRowsThatFit(ROW, 2);

  const { lines, details } = invoice;
  const current = openLine(invoice);
  const supplierId = details.supplierId;
  const finder = useMemo(() => productFinder(products), [products]);
  const listed = useMemo(() => new Set(needed.map((n) => n.product_id)), [needed]);

  const loadNeeded = useCallback(() => { api.orderList.getAll().then(setNeeded, () => {}); }, []);
  useEffect(() => { loadNeeded(); void loadProducts().then(setProducts, () => {}); }, [loadNeeded]);
  useLiveRefresh(loadNeeded, REFRESH_SECONDS, true);
  useEffect(() => keepInvoice(invoice), [invoice]);

  // ─── Where typing goes on, once it is on the screen ───
  const focus = useRef<Field | typeof SEARCH | null>(null);
  useEffect(() => {
    if (!focus.current) return;
    const to = focus.current;
    focus.current = null;
    if (to === SEARCH) document.getElementById(SEARCH)?.focus();
    else goTo(to);
  });

  useStartIn(() => document.getElementById(current ? fieldId('quantity') : SEARCH));

  /** Shows another state of the invoice, and goes to where it is typed on. */
  function show(state: FastInvoice, field?: Field) {
    const line = openLine(state);
    setInvoice(state);
    setProblem(null);
    setQuestion(null);
    setFailed('');
    focus.current = line ? field ?? (!line.name ? 'name' : !line.productId && line.childUnit && !line.per ? 'per' : 'quantity') : SEARCH;
    if (line) setPage(Math.floor(state.lines.indexOf(line) / rows) + 1);
    else if (state.lines.length > lines.length) setPage(Infinity);
  }
  /** The same with a word about it, and a way back to how it is now. */
  function showAndSay(state: FastInvoice, text: string) {
    const back = invoice;
    show(state);
    setNotice({ text, undo: () => { show(back); setNotice(null); } });
  }
  const changeLine = (key: string, change: (line: FastLine) => FastLine) =>
    setInvoice((prev) => ({ ...prev, lines: prev.lines.map((l) => (l.key === key ? change(l) : l)) }));
  const changeDetails = (change: Partial<PurchaseDetails>) => {
    setFailed('');
    setInvoice((prev) => ({ ...prev, details: { ...prev.details, ...change } }));
  };

  // ─── What the program knows: last costs of this supplier, today's prices ───
  const asked = useRef(new Set<string>());
  const unknown = lines.flatMap((l) => (l.productId && !asked.current.has(`${supplierId} ${l.key} ${l.productId}`) ? [l] : []));
  const isWaiting = invoice.hasSupplier && unknown.length > 0;
  useEffect(() => {
    if (!isWaiting) return;
    for (const l of unknown) asked.current.add(`${supplierId} ${l.key} ${l.productId}`);
    api.purchases.matchContext([...new Set(unknown.map((l) => l.productId!))], supplierId).then((found) => {
      const byId = new Map(found.map((c) => [c.product_id, c]));
      setInvoice((prev) => (prev.details.supplierId !== supplierId ? prev : {
        ...prev, lines: prev.lines.map((l) => (l.productId && byId.has(l.productId) ? withKnown(l, byId.get(l.productId)!) : l)),
      }));
    }, () => { /* typed by hand then */ });
  });

  // ─── Lines ───
  function add(added: FastLine[], text?: string) {
    setChasing(false);
    if (text) showAndSay(addLines(invoice, added), text);
    else { show(addLines(invoice, added)); setNotice(null); }
  }
  function pick(product: Product) {
    const had = lines.find((l) => l.productId === product.id);
    if (had) show(open(invoice, had.key));
    else add([lineOfProduct(product, needed)]);
  }
  const addNew = (typed: { name: string; barcode: string }) => add([newProductLine(typed, needed)]);

  // Buying a product again starts with it.
  const isPrefilled = useRef(false);
  useEffect(() => {
    if (!prefill || isPrefilled.current || (prefill.productId && products.length === 0)) return;
    isPrefilled.current = true;
    const product = products.find((p) => p.id === prefill.productId);
    const isOther = isStarted(invoice) && prefill.supplierId !== undefined && invoice.details.supplierId !== prefill.supplierId;
    if (isOther) {
      setNotice({ text: t('This invoice is not saved yet. Save or cancel it first, then order again.'), isError: true });
      return;
    }
    const base: FastInvoice = { ...invoice, hasSupplier: true, details: { ...details, supplierId: prefill.supplierId ?? details.supplierId } };
    const had = lines.find((l) => l.productId === product?.id);
    show(!product ? base : had ? open(base, had.key) : addLines(base, [lineOfProduct(product, needed)]));
  });

  const left = needed.filter((n) => !lines.some((l) => l.wanted?.id === n.id || neededFor(l, [n])));

  function toProduct(line: FastLine, product: Product) {
    const had = lines.find((l) => l.productId === product.id);
    if (!had) {
      changeLine(line.key, (l) => becomes(l, product, needed));
      focus.current = 'quantity';
    } else show(open({ ...invoice, open: null, before: null, lines: lines.filter((l) => l !== line) }, had.key));
  }

  function cancelLine() {
    if (!current) return;
    const { before } = invoice;
    const name = isolated(current.name);
    setChasing(false);
    const state = cancel(invoice);
    if (isBlank(current) || JSON.stringify(before) === JSON.stringify(current)) { show(state); setNotice(null); return; }
    showAndSay(state, before ? t('{{name}} is as it was before', { name }) : current.wanted ? t('{{name}} is back on the list', { name }) : t('{{name}} was not added', { name }));
  }

  function removeLine(line: FastLine) {
    const name = isolated(line.name || t('New product'));
    const isOpen = invoice.open === line.key;
    const state = { ...invoice, lines: lines.filter((l) => l !== line), ...(isOpen && { open: null, before: null }) };
    showAndSay(state, line.wanted ? t('{{name}} is back on the list', { name }) : t('{{name}} removed', { name }));
  }

  /** Folds the line and goes on with the next one that needs something. */
  function done() {
    if (!current) return;
    const same = !current.productId && finder.exact({ name: current.name, barcode: current.barcode });
    if (same) { toProduct(current, same); return; }
    if (!current.name.trim() && !isBlank(current)) { point(current, problemOf(current)!); return; }
    setNotice(null);
    const state = chasing ? next(invoice, (l) => !l.expiry && l !== current) : next(invoice);
    if (!state.open) setChasing(false);
    show(state, chasing ? 'expiry' : undefined);
  }

  function point(line: FastLine, what: { field: Field; text: string }) {
    show(open(invoice, line.key), what.field);
    setProblem({ key: line.key, ...what });
  }

  // ─── Saving ───
  const sum = linesTotalOf(lines);
  const paper = paperTotal(invoice);
  const total = paper || sum;

  async function save(answered: Question[] = agreed) {
    if (isSaving) return;
    const state = fold(invoice);
    setFailed('');
    setQuestion(null);
    setNotice(null);
    if (!isDateValid || !details.purchaseDate) { setFailed(t('Purchase date is required')); return; }
    if (state.lines.length === 0 && !paper) { show(state); setNotice({ text: t('Write down first what came'), isError: true }); return; }
    if (state.lines.length === 0 && !answered.includes('only-total')) { setQuestion('only-total'); return; }
    for (const line of state.lines) {
      const wrong = problemOf(line);
      if (wrong) { point(line, wrong); return; }
    }
    if (state.lines.some((l) => !l.expiry) && !answered.includes('expiry')) { setQuestion('expiry'); return; }
    if (state.lines.length > 0 && paper && paper !== sum && !answered.includes('sum')) { setQuestion('sum'); return; }
    const unpaid = paymentProblem(details, total, t);
    if (unpaid) {
      setFailed(unpaid);
      if (details.paymentType === 'installments') setShowsPayment(true);
      return;
    }
    setSaving(true);
    try {
      await api.purchases.create({
        supplier_id: supplierId ?? undefined, invoice_reference: details.invoiceRef.trim() || undefined, purchase_date: details.purchaseDate,
        total_amount: total, alert_days_before: details.alertDays, notes: details.notes.trim() || undefined,
        items: state.lines.length > 0 ? toItems(state.lines, pricing) : undefined, ...paymentInput(details, total),
        idempotency_key: invoice.id, force_confirm_mismatch: answered.includes('sum'),
      });
    } catch (err) {
      if ((err as { code?: string }).code === 'TOTAL_MISMATCH') setQuestion('sum');
      else setFailed(messageOf(err));
      return;
    } finally {
      setSaving(false);
    }
    invalidateProducts();
    keepInvoice(null);
    setInvoice(newInvoice());
    const saved = { total: isolated(formatCurrency(total)), count: state.lines.length };
    onSaved(saved.count ? t('Invoice saved: {{total}}. Products: {{count}}', saved) : t('Invoice saved: {{total}}', saved));
  }

  function answer(which: Question, isYes: boolean) {
    setQuestion(null);
    if (isYes) {
      const answered = [...agreed, which];
      setAgreed(answered);
      void save(answered);
    } else if (which === 'expiry') {
      setChasing(true);
      show(next(fold(invoice), (l) => !l.expiry), 'expiry');
    } else if (which === 'sum') document.getElementById('fast-paper')?.focus();
    else focusSearch();
  }
  const focusSearch = () => document.getElementById(SEARCH)?.focus();

  /** Starts again. The order list is as it was. */
  function discard() {
    const back = invoice;
    setAgreed([]);
    setPage(1);
    show(newInvoice());
    setNotice(isStarted(back) ? { text: t('Invoice cancelled'), undo: () => { show(back); setNotice(null); } } : null);
  }

  if (!invoice.hasSupplier) {
    return <WhoBrought notice={notice} onLeave={onLeave} onChosen={(id) => { setNotice(null); show({ ...invoice, hasSupplier: true, details: { ...details, supplierId: id } }); }} />;
  }

  const shown = pageOf(lines, page, rows);
  const shownLeft = pageOf(left, listPage, Math.max(2, rows - 1));
  const unsure = question && {
    expiry: { text: t('No expiry date for: {{names}}', { names: names(lines.filter((l) => !l.expiry), t) }), no: t('Type it now'), yes: t("They don't expire") },
    sum: { text: t('The paper says {{paper}}, your lines come to {{sum}}.', { paper: isolated(formatCurrency(total)), sum: isolated(formatCurrency(sum)) }), no: t('Look again'), yes: t('Save it like this') },
    'only-total': { text: t('No products are written down. Nothing will be added to the stock. Save only the total of {{total}}?', { total: isolated(formatCurrency(total)) }), no: t('Write the products'), yes: t('Only the total') },
  }[question];
  return (
    <div className="flex h-full flex-col gap-2.5 p-4">
      <div className="flex gap-2.5">
        <div className="min-w-0 flex-[2] [&_button]:!h-9"><Label className="text-xs text-muted-foreground">{t('Supplier')}</Label><SupplierSelect value={supplierId} onChange={(id) => changeDetails({ supplierId: id })} /></div>
        <div className="min-w-0 flex-1"><Label htmlFor="fast-number" className="text-xs text-muted-foreground">{t('Invoice Number')}</Label>
          <Input id="fast-number" dir="ltr" autoComplete="off" value={details.invoiceRef} onChange={(e) => changeDetails({ invoiceRef: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') focusSearch(); }} /></div>
        <div className="w-52"><Label className="text-xs text-muted-foreground">{t('Date')}</Label><DateField aria-label={t('Purchase Date')} value={details.purchaseDate} onChange={(purchaseDate) => changeDetails({ purchaseDate })} onValidityChange={setDateValid} /></div>
      </div>

      {current ? (
        <FastLineCard
          key={current.key} line={current} lines={lines} pricing={pricing} finder={finder} problem={problem?.key === current.key ? problem : null}
          onChange={(line) => { setProblem(null); changeLine(line.key, () => line); }}
          onIsProduct={(product) => toProduct(current, product)}
          onAnotherExpiry={() => add([blankLine({ ...current, key: crypto.randomUUID(), batchNumber: blankLine().batchNumber, quantity: '', amount: '', expiry: '', keep: false, seen: false })])}
          onDetails={() => setDetailsFor(current)} onCancel={cancelLine} onDone={done}
        />
      ) : (
        <div className="rounded-md border border-primary/50 bg-primary/5 p-3">
          <div className="flex gap-2">
            <ProductSearch
              id={SEARCH} autoFocus className="flex-1" label={t('What came?')} placeholder={lines.length ? t('Next product: type a name or scan') : t('What came? Type a name or scan')}
              products={products} finder={finder} listed={listed} onPick={pick} onNew={addNew}
              about={(p) => {
                const n = needed.find((item) => item.product_id === p.id);
                return lines.some((l) => l.productId === p.id) ? <span className="text-primary">{t('in this invoice already')}</span>
                  : n ? <span className="text-success">{t('on your list')}{n.quantity ? <>: <bdi>{wantedText(n)}</bdi></> : null}</span> : null;
              }}
            />
            <Button variant="outline" className="h-11 gap-1.5" onClick={() => addNew({ name: '', barcode: '' })}><Plus className="h-4 w-4" />{t('New product')}</Button>
          </div>
          <p className="pt-1.5 text-xs text-muted-foreground">
            {needed.length > 0 ? t('Click what came on your list below. Everything else you type here, whether the program knows it or not.') : t('A few letters are enough, then press Enter. What the program does not know is added right here.')}
          </p>
        </div>
      )}

      <div className="flex min-h-0 flex-1 gap-2.5">
        {needed.length > 0 && (
          <aside className="flex w-60 shrink-0 flex-col" aria-label={t('On your list')}>
            <div className="flex h-9 items-center justify-between gap-2 text-sm"><b>{t('On your list')} ({left.length})</b><PageTurner page={shownLeft.page} pages={shownLeft.pages} onPageChange={setListPage} className="[&>span]:sr-only" /></div>
            <div className="min-h-0 flex-1 overflow-hidden rounded-md border">
              {shownLeft.rows.map((n) => (
                <button
                  key={n.id} type="button" style={{ height: ROW }} title={n.name} onClick={() => add([lineOfNeeded(n, products)])}
                  className="flex w-full items-center gap-2 border-b px-2 text-start text-sm hover:bg-primary/10 focus-visible:bg-primary/10 focus-visible:outline-none"
                >
                  <span className="w-5 shrink-0 text-xs tabular-nums text-muted-foreground">{needed.indexOf(n) + 1}</span>
                  <bdi className="min-w-0 flex-1 truncate">{n.name}</bdi>
                  <bdi className="shrink-0 text-xs text-muted-foreground">{wantedText(n)}</bdi>
                </button>
              ))}
              {left.length === 0 && <p className="p-3 text-sm text-muted-foreground">{t('Nothing is left on it')}</p>}
              {left.length > 1 && (
                <Button variant="ghost" size="sm" className="w-full" onClick={() => add(left.map((n) => lineOfNeeded(n, products)), t('Products added: {{count}}', { count: left.length }))}>{t('All of it came')}</Button>
              )}
            </div>
          </aside>
        )}

        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex h-9 items-center gap-3 text-sm">
            <b className="shrink-0">{t('In this invoice')} ({lines.length})</b>
            <Notice notice={notice}>{lines.length > 0 && <span className="truncate text-xs text-muted-foreground">{t('Click a line to change it')}</span>}</Notice>
            <PageTurner page={shown.page} pages={shown.pages} onPageChange={setPage} />
          </div>
          <div className={cn(GRID, 'h-8 shrink-0 rounded-t-md border bg-muted/60 text-xs font-medium text-muted-foreground')}>
            <span>#</span><span>{t('Product')}</span><span>{t('Quantity')}</span><span>{t('Price')}</span><span>{t('Expiry')}</span><span>{t('Amount')}</span>
            <span className="truncate">{t('Sell/Base')}</span><span className="truncate">{t('Sell/Small')}</span><span>{t('Margin')}</span><span />
          </div>
          <div ref={box} className="min-h-0 flex-1 overflow-hidden rounded-b-md border border-t-0">
            {shown.rows.map((line, i) => (
              <FoldedLine
                key={line.key} line={line} lines={lines} number={shown.first + i + 1} pricing={pricing} isOpen={line === current}
                onOpen={() => { if (line !== current) { setNotice(null); setChasing(false); show(open(invoice, line.key)); } }} onRemove={() => removeLine(line)}
              />
            ))}
            {lines.length === 0 && <p className="flex h-full items-center justify-center text-sm text-muted-foreground">{t('Nothing yet')}</p>}
          </div>
        </div>
      </div>

      {unsure && (
        <div role="alertdialog" aria-label={unsure.text} className="flex flex-wrap items-center gap-2 rounded-md border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-sm">
          <p className="min-w-0 flex-1 font-medium">{unsure.text}</p>
          <Button autoFocus size="sm" onClick={() => answer(question!, false)}>{unsure.no}</Button>
          <Button size="sm" variant="outline" onClick={() => answer(question!, true)}>{unsure.yes}</Button>
        </div>
      )}
      {failed && <p role="alert" className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive">{failed}</p>}

      <div className="flex flex-wrap items-end gap-x-4 gap-y-2 border-t pt-3">
        <div><p className="text-xs text-muted-foreground">{t('Total')}</p><p className="flex h-9 items-center text-xl font-bold tabular-nums"><bdi>{formatCurrency(sum)}</bdi></p></div>
        <div className="w-40">
          <Label htmlFor="fast-paper" className="flex justify-between gap-1 text-xs text-muted-foreground">{t('Total on the paper')}</Label>
          <Input
            id="fast-paper" type="number" min={0} step={1} dir="ltr" value={invoice.paper} aria-describedby="fast-paper-hint"
            onChange={(e) => { setAgreed([]); setFailed(''); setInvoice((prev) => ({ ...prev, paper: e.target.value })); }}
            onKeyDown={(e) => { if (e.key === 'Enter') document.getElementById('fast-save')?.focus(); }}
          />
        </div>
        <p id="fast-paper-hint" className={cn('flex h-9 w-36 items-center text-xs', paper === sum ? 'text-success' : 'text-destructive')}>
          {!paper || lines.length === 0 ? '' : paper === sum ? t('same as your lines') : paper < sum ? t('your lines are {{amount}} more', { amount: amountText(sum - paper) }) : t('{{amount}} still missing', { amount: amountText(paper - sum) })}
        </p>
        <div className="flex h-9 items-center rounded-md border p-0.5">
          {([['full', t('Paid now')], ['installments', t('Pay later')]] as const).map(([type, text]) => (
            <button
              key={type} type="button" aria-pressed={details.paymentType === type} onClick={() => changeDetails({ paymentType: type })}
              className={cn('h-full rounded-sm px-3 text-sm', details.paymentType === type ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground')}
            >{text}</button>
          ))}
        </div>
        {details.paymentType === 'full' && <MethodSelect className="w-36" value={details.paymentMethod} onChange={(method) => changeDetails({ paymentMethod: method, bankReference: method === 'cash' ? '' : details.bankReference })} />}
        {details.paymentType === 'full' && details.paymentMethod === 'bank_transfer' && (
          <Input className="w-40" dir="ltr" aria-label={t('Reference Number')} placeholder={t('Reference Number')} value={details.bankReference} onChange={(e) => changeDetails({ bankReference: e.target.value })} />
        )}
        <Button variant="ghost" className="gap-1.5" onClick={() => setShowsPayment(true)}>
          <SlidersHorizontal className="h-4 w-4" />{details.paymentType === 'full' ? t('Notes') : t('Dates and notes')}
        </Button>
        <span className="flex-1" />
        <Button variant="outline" onClick={discard}>{t('Cancel the invoice')}</Button>
        <Button id="fast-save" className="min-w-28 gap-1.5" disabled={isSaving} onClick={() => void save()}>
          {isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}{t('Save')}
        </Button>
      </div>

      <LineDialog
        line={detailsFor && toItem(detailsFor, pricing)} title={t('More details')} finder={finder} onClose={() => setDetailsFor(null)}
        onSave={(item) => {
          const before = detailsFor!;
          const own = products.find((p) => p.id === before.productId);
          const product = own && own.name === item.name.trim() ? own : finder.exact(item);
          changeLine(before.key, () => fromItem(item, before, product, pricing));
          setDetailsFor(null);
          focus.current = 'quantity';
        }}
      />
      {showsPayment && (
        <Dialog open onOpenChange={(isOpen) => { if (!isOpen) setShowsPayment(false); }}>
          <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
            <DialogHeader>
              <DialogTitle>{details.paymentType === 'full' ? t('Notes') : t('Dates and notes')}</DialogTitle>
              <DialogDescription>{details.paymentType === 'full' ? t('What should be remembered about this invoice.') : t('What is paid already, and when the rest is due. You can also set the dates later.')}</DialogDescription>
            </DialogHeader>
            {details.paymentType === 'installments' && (
              <>
                <AlreadyPaid details={details} onChange={changeDetails} total={total} />
                <Schedule details={details} onChange={changeDetails} total={total} />
                <div className="flex items-center gap-3">
                  <Label htmlFor="fast-alert" className="flex-1">{t('Alert Days Before Due')}</Label>
                  <Input id="fast-alert" type="number" min={0} max={90} step={1} className="w-24" value={details.alertDays} onChange={(e) => changeDetails({ alertDays: Math.round(Number(e.target.value) || 0) })} />
                </div>
              </>
            )}
            <div className="space-y-1.5"><Label htmlFor="fast-notes">{t('Notes')}</Label><Textarea id="fast-notes" rows={3} value={details.notes} placeholder={t('Optional notes')} onChange={(e) => changeDetails({ notes: e.target.value })} /></div>
            {failed && <p role="alert" className="text-sm text-destructive">{failed}</p>}
            <DialogFooter><Button onClick={() => setShowsPayment(false)}>{t('Done')}</Button></DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

const NAMED = 3;
function names(lines: FastLine[], t: (text: string, values?: Record<string, unknown>) => string): string {
  const first = lines.slice(0, NAMED).map((l) => isolated(l.name)).join(', ');
  return lines.length > NAMED ? t('{{names}} and {{count}} more', { names: first, count: lines.length - NAMED }) : first;
}

function FoldedLine({ line, lines, number, pricing, isOpen, onOpen, onRemove }: {
  line: FastLine; lines: FastLine[]; number: number; pricing: Pricing; isOpen: boolean; onOpen: () => void; onRemove: () => void;
}) {
  const { t } = useTranslation();
  const { paid, free } = counted(line);
  const kept = line.keep ? missing(line, lines) : null;
  const margin = marginOf(line, pricing);
  const price = Number(line.price) || 0;
  /** What still has to be typed, quietly while the line is open. */
  const open = (text: string, tone = 'text-destructive') => (isOpen ? <span className="text-muted-foreground">–</span> : <span className={tone}>{text}</span>);
  const wrong = problemOf(line);
  return (
    <div className={cn(GRID, 'relative border-b text-sm', isOpen ? 'bg-primary/10' : 'hover:bg-muted/40')} style={{ height: ROW }}>
      <button type="button" className="absolute inset-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring" aria-label={t('Change {{name}}', { name: line.name || t('New product') })} onClick={onOpen} />
      <span className="tabular-nums text-muted-foreground">{number}</span>
      <bdi className="truncate" title={line.name}>
        <bdi className="font-medium">{line.name || t('New product')}</bdi>
        {!line.productId && line.name && <span className="text-xs text-primary"> · {t('New')}</span>}
        {kept && <span className="text-xs text-muted-foreground"> · {t('{{quantity}} stay on the list', { quantity: isolated(`${kept.quantity} ${unitLabel(unitName(line, kept.unit))}`) })}</span>}
      </bdi>
      <span className="truncate">{paid ? <><bdi dir="ltr">{free ? `${paid}+${free}` : paid}</bdi> {unitLabel(unitName(line))}</> : open(t('how many?'))}</span>
      <span className="tabular-nums">{price ? amountText(price) : open(t('price?'))}</span>
      <span>{!line.expiry ? open(t('none'), 'text-amber-700 dark:text-amber-400') : <bdi className={cn(wrong?.field === 'expiry' && !isOpen && 'text-destructive')}>{line.expiry}</bdi>}</span>
      <span className="font-medium tabular-nums">{amountText(amountOf(line))}</span>
      <span className="tabular-nums">{sellPrice(line, pricing) ? amountText(sellPrice(line, pricing)) : '–'}</span>
      <span className="tabular-nums">{isDivided(line) ? amountText(smallPrice(line, pricing)) : '–'}</span>
      <bdi dir="ltr" className="tabular-nums rtl:text-end">{margin === null ? '–' : `${margin}%`}</bdi>
      <button type="button" className="relative flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive" aria-label={t('Remove {{name}}', { name: line.name || t('New product') })} onClick={onRemove}><X className="h-4 w-4" /></button>
    </div>
  );
}

/** The first question: whose goods are these? A new name becomes a new supplier. */
function WhoBrought({ notice, onChosen, onLeave }: { notice: NoticeText | null; onChosen: (supplierId: number | null) => void; onLeave: () => void }) {
  const { t } = useTranslation();
  const canAdd = usePermission('purchases.suppliers.manage');
  const { data } = useApiCall(() => api.suppliers.getAll(), []);
  const [text, setText] = useState('');
  const [isBusy, setBusy] = useState(false);
  const [failed, setFailed] = useState('');
  useStartIn(() => document.getElementById('fast-supplier'));
  const suppliers = useMemo(() => data ?? [], [data]);
  const typed = text.trim();
  const finder = useMemo(() => productFinder(suppliers), [suppliers]);
  const hits = suppliers.filter((s) => s.name.toLowerCase().includes(typed.toLowerCase()));
  const found = (hits.length || !typed ? hits : finder.likely(typed).map(({ product }) => product)).slice(0, 12);
  const isKnown = !!finder.exact({ name: typed });

  async function create() {
    setBusy(true);
    setFailed('');
    try {
      onChosen((await api.suppliers.create({ name: typed })).id);
    } catch (err) {
      setFailed(messageOf(err));
      setBusy(false);
    }
  }
  function first() {
    if (!typed || isBusy) return;
    if (found.length) onChosen(found[0].id);
    else if (canAdd && data) void create();
  }
  return (
    <div className="flex h-full flex-col gap-3 overflow-y-auto p-4">
      <div>
        <h2 className="text-lg font-semibold">{t('Who brought the goods?')}</h2>
        <p className="text-sm text-muted-foreground">{t('Each supplier gets a separate invoice.')}</p>
      </div>
      {notice && <Notice notice={notice} className="flex-none" />}
      <Input
        id="fast-supplier" autoComplete="off" className="h-11 max-w-xl text-base" aria-label={t('Supplier Name')} value={text}
        placeholder={canAdd ? t('Type the name, also of a new supplier') : t('Type the name of the supplier')} onChange={(e) => { setText(e.target.value); setFailed(''); }}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); first(); } else if (e.key === 'Escape') onLeave(); }}
      />
      {failed && <p role="alert" className="text-sm text-destructive">{failed}</p>}
      <div className="flex max-w-4xl flex-wrap gap-2">
        {found.map((s, i) => <Button key={s.id} className="h-11" variant={typed && i === 0 ? 'default' : 'outline'} onClick={() => onChosen(s.id)}><bdi>{s.name}</bdi></Button>)}
        {typed && !isKnown && canAdd && (
          <Button className="h-11 gap-1.5" disabled={isBusy} variant={found.length ? 'outline' : 'default'} onClick={() => void create()}><Plus className="h-4 w-4" />{t('New supplier')}: <bdi>{typed}</bdi></Button>
        )}
        {!typed && <Button className="h-11" variant="outline" onClick={() => onChosen(null)}>{t('Without a supplier')}</Button>}
      </div>
      <div className="pt-2"><Button variant="outline" onClick={onLeave}>{t('Cancel')}</Button></div>
    </div>
  );
}
