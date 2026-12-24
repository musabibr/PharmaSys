import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { ArrowLeft, Check, ListChecks, MoreVertical, Printer, RotateCcw, ScanBarcode } from 'lucide-react';
import { api } from '@/api';
import type { CountPart, CountRoundDetails, CycleCount } from '@/api/types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Progress } from '@/components/ui/progress';
import { Skeleton } from '@/components/ui/skeleton';
import { useLiveRefresh } from '@/hooks/useLiveRefresh';
import { useAnyPermission, usePermission } from '@/hooks/usePermission';
import { STOCK_COUNT_PERMISSIONS } from '@/lib/permissions';
import { cn, formatDate } from '@/lib/utils';
import { LookAlikesNotice } from '../LookAlikes';
import { useAuthStore } from '@/stores/auth.store';
import { forecast } from '../../../../core/common/count-parts';
import { todayLocalISO } from '../../../../core/common/dates';
import { MissingProducts } from './MissingProducts';
import { StartRoundDialog } from './StartRoundDialog';
import { printRound } from './print-round';
import { byCategory, clickOn, lookOf, nextFor, partName, shortLabel, type PartLook } from './round';

const REFRESH_SECONDS = 15;

const TILE: Record<PartLook, string> = {
  done: 'border-transparent bg-success/20',
  mine: 'border-2 border-primary font-medium',
  busy: 'border-2 border-primary/50',
  next: 'border-2 border-dashed border-warning bg-warning/10 font-medium',
  left: 'border-transparent bg-muted hover:bg-muted/70',
};

interface Props {
  id: number;
  onBack: () => void;
  onOpenCount: (countId: number) => void;
  /** To what was counted in a part, for administrators. */
  onLook: (partId: number) => void;
}

/** A full count as a map: what is done, who is at what, and what comes next. */
export function RoundMap({ id, onBack, onOpenCount, onLook }: Props) {
  const { t, i18n } = useTranslation();
  const confirm = useConfirm();
  const user = useAuthStore((s) => s.currentUser);
  const canCount = useAnyPermission(STOCK_COUNT_PERMISSIONS);
  const showValue = usePermission('inventory.view_costs');
  const [round, setRound] = useState<CountRoundDetails | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [changing, setChanging] = useState(false);
  const [showMissing, setShowMissing] = useState(false);

  const load = useCallback(async () => {
    try {
      setRound(await api.countRounds.getById(id));
      setError('');
    } catch (err) {
      setError((err as Error).message);
    }
  }, [id]);
  useEffect(() => { load(); }, [load]);
  useLiveRefresh(load, REFRESH_SECONDS, round?.status === 'open');

  const attempt = async (work: () => Promise<void>) => {
    setBusy(true);
    try {
      await work();
    } catch (err) {
      toast.error((err as Error).message);
      load(); // somebody else may have been faster
    }
    setBusy(false);
  };

  if (!round || !user) {
    return (
      <div className="flex h-full flex-col gap-4 p-4">
        <Button variant="ghost" className="self-start" onClick={onBack}><ArrowLeft className="me-2 h-4 w-4" />{t('All counts')}</Button>
        {error
          ? <div className="space-y-3 py-12 text-center text-sm text-muted-foreground"><p>{error}</p><Button variant="outline" onClick={load}>{t('Try again')}</Button></div>
          : <><Skeleton className="h-10 w-full" /><Skeleton className="h-64 w-full" /></>}
      </div>
    );
  }

  const today = todayLocalISO();
  const viewer = { id: user.id, isAdmin: user.role === 'admin' };
  const isOpen = round.status === 'open';
  const editable = isOpen && canCount;
  const next = nextFor(round, viewer, today);
  /** Everything is counted in it, but nobody has said so yet. */
  const toFinish = round.parts.find((p) => p.count_id !== null && p.counter_id === viewer.id && p.to_count === 0);
  const undecided = round.missing.filter((p) => !p.is_absent).length;
  const done = round.products - round.to_count - undecided;
  const allSearched = round.to_count === 0;
  const { day, finish } = forecast(round, today);
  const byName = round.order_by !== 'value' && round.order_by !== 'last';
  /** What still has to be finished before the full count can be. */
  const unfinished = [
    ...round.parts.filter((p) => p.count_id !== null).map((p) => ({ id: p.count_id!, name: [p.title, `${p.first} – ${p.last}`].filter(Boolean).join(' · '), counter: p.counter })),
    ...round.counts.map((c) => ({ id: c.id, name: c.kind === 'walk' ? t('Scanned along the shelves') : c.name, counter: c.counter })),
  ];

  const openCount = (work: Promise<CycleCount>) => attempt(async () => { onOpenCount((await work).id); });
  const count = (part: CountPart | null) => openCount(api.countRounds.openPart(id, part?.id ?? null));
  const handleClick = (part: CountPart) => {
    const does = isOpen ? clickOn(part, viewer, today) : viewer.isAdmin ? 'look' : 'finished';
    if (does === 'look') onLook(part.id);
    else if (does === 'finished') toast.info(t('This part is finished. If a number is wrong, tell an administrator.'));
    else if (does === 'taken') toast.info(t('{{name}} is counting this part. Take another one.', { name: part.counter }));
    else if (canCount) count(part);
  };

  const reopen = async () => { setRound(await api.countRounds.reopen(id)); toast.success(t('The full count is open again')); };
  const handleFinish = async () => {
    const left = round.to_count + undecided;
    if (left > 0 && !await confirm({
      title: t('End the full count now?'),
      description: t('Products that are not counted: {{n}}. They keep the stock they have in the system.', { n: left }),
      confirmLabel: t('End the full count'),
    })) return;
    await attempt(async () => {
      setRound(await api.countRounds.finish(id));
      toast.success(t('The full count is finished'), viewer.isAdmin ? { action: { label: t('Undo'), onClick: () => { attempt(reopen); } } } : undefined);
    });
  };
  const handlePrint = () => attempt(async () => { printRound(round, await api.countRounds.getItems(id), { showValue, t }); });

  const date = (iso: string) => new Date(`${iso}T12:00`).toLocaleDateString(i18n.language === 'ar' ? 'ar-SD-u-nu-latn' : 'en-GB', { day: 'numeric', month: 'long' });
  const figure = (label: string, products: number, colour = '') => (
    <div className="flex-1 rounded-md border p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={cn('text-lg font-semibold tabular-nums', products > 0 && colour)}>{products}</p>
    </div>
  );
  const describe = (part: CountPart) =>
    [`${part.first} – ${part.last}`, t('Products: {{n}}', { n: part.products }), part.count_id !== null && part.counter].filter(Boolean).join(' · ');
  const walk = (
    <Button variant={round.order_by === 'walk' ? 'default' : 'outline'} disabled={busy} onClick={() => openCount(api.countRounds.walk(id))}>
      <ScanBarcode className="me-2 h-4 w-4" />{t('Scan as I walk')}
    </Button>
  );

  return (
    <div className="flex h-full flex-col gap-3 p-4">
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="ghost" size="icon" onClick={onBack} aria-label={t('All counts')} title={t('All counts')}><ArrowLeft className="h-5 w-5" /></Button>
        <h2 className="min-w-0 truncate-name text-lg font-semibold">{round.name}</h2>
        <Badge variant={isOpen ? 'default' : 'success'}>{isOpen ? t('In Progress') : t('Finished')}</Badge>
        <span className="flex-1" />
        <Button variant="outline" size="icon" disabled={busy} title={t('Print the report for all parts')} aria-label={t('Print the report for all parts')} onClick={handlePrint}><Printer className="h-4 w-4" /></Button>
        {(editable || (viewer.isAdmin && !isOpen)) && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="icon" aria-label={t('More')} title={t('More')}><MoreVertical className="h-4 w-4" /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {isOpen ? (
                <>
                  <DropdownMenuItem onSelect={() => setChanging(true)}>{t('Change the parts')}</DropdownMenuItem>
                  {viewer.isAdmin && !allSearched && <><DropdownMenuSeparator /><DropdownMenuItem onSelect={handleFinish}>{t('End the full count now')}</DropdownMenuItem></>}
                </>
              ) : (
                <DropdownMenuItem onSelect={() => { attempt(reopen); }}><RotateCcw className="me-2 h-4 w-4" />{t('Open again')}</DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>

      <div className="space-y-1.5">
        <Progress className="h-2.5" value={round.products ? (100 * done) / round.products : 0} />
        <div className="flex flex-wrap justify-between gap-x-4 text-sm">
          <span className="font-medium">{t('{{counted}} of {{products}} counted', { counted: done.toLocaleString(), products: round.products.toLocaleString() })}</span>
          <span className="text-muted-foreground">
            {isOpen ? <>{t('Day {{n}}', { n: day })}{!allSearched && day > 1 && finish && <> · {t('At this pace you finish on {{date}}', { date: date(finish) })}</>}</>
              : round.finished_at && t('Finished on {{day}}', { day: formatDate(round.finished_at.slice(0, 10)).replace(/-/g, '/') })}
          </span>
        </div>
      </div>

      {editable && !allSearched && (
        <div className="flex flex-wrap items-center gap-2">
          {toFinish && (
            <Button disabled={busy} onClick={() => onOpenCount(toFinish.count_id!)}>
              <Check className="me-2 h-4 w-4" />{t('Finish your part')}:
              <span className="ms-1"><bdi>{toFinish.title ?? `${toFinish.first} – ${toFinish.last}`}</bdi></span>
            </Button>
          )}
          {round.order_by === 'walk' && walk}
          {next && (
            <Button variant={round.order_by === 'walk' || toFinish ? 'outline' : 'default'} disabled={busy} onClick={() => count(null)}>
              <ListChecks className="me-2 h-4 w-4" />
              {next.counter_id === viewer.id && next.count_id !== null ? t('Go on with your part') : t('Count the next part')}:
              <span className="ms-1"><bdi>{next.title ?? `${next.first} – ${next.last}`}</bdi></span>
              <span className="ms-1.5 font-normal opacity-80">({next.to_count})</span>
            </Button>
          )}
          {round.order_by !== 'walk' && walk}
        </div>
      )}

      {editable && <LookAlikesNotice counting onChange={load} />}

      <Card className="min-h-0 flex-1 overflow-hidden">
        <CardContent className="h-full space-y-4 overflow-auto p-4">
          {allSearched && (
            <section className="space-y-3">
              <p className="text-sm">
                {!isOpen ? t('The next full count can follow the way you went this time.')
                  : undecided > 0 ? t('All shelves are done. The system still has these products, but nobody has found them.')
                  : unfinished.length > 0 ? t('Everything is counted. Finish what is still open below, then the full count.')
                  : t('Everything is counted.')}
              </p>
              {isOpen && round.missing.length > 0 && <MissingProducts round={round} editable={editable} onChange={setRound} />}
              <div className="flex gap-3">
                {figure(t('Right from the start'), round.right)}
                {figure(t('Less than in the system'), round.less, 'text-destructive')}
                {figure(t('More than in the system'), round.more, 'text-success')}
              </div>
              <div className="flex flex-wrap gap-2">
                {editable && <Button disabled={busy || undecided > 0 || unfinished.length > 0} onClick={handleFinish}><Check className="me-2 h-4 w-4" />{t('Finish the full count')}</Button>}
                <Button variant="outline" disabled={busy} onClick={handlePrint}><Printer className="me-2 h-4 w-4" />{t('Print the report for all parts')}</Button>
              </div>
            </section>
          )}

          {!allSearched && isOpen && undecided > 0 && (
            <section className="space-y-2">
              <p className="flex items-center gap-3 text-sm">
                {t('Products nobody has found so far: {{n}}', { n: undecided })}
                <Button size="sm" variant="outline" className="h-7" onClick={() => setShowMissing(!showMissing)}>{showMissing ? t('Hide them') : t('Show them')}</Button>
              </p>
              {showMissing && <MissingProducts round={round} editable={editable} onChange={setRound} />}
            </section>
          )}

          {isOpen && (allSearched ? unfinished : unfinished.filter((c) => round.counts.some((own) => own.id === c.id))).map((c) => (
            <div key={c.id} className="flex flex-wrap items-center gap-3 rounded-md border px-3 py-2 text-sm">
              <span className="min-w-0 flex-1 truncate"><span className="font-medium">{c.counter ?? t('Nobody')}</span> · <bdi>{partName({ name: c.name, round_name: round.name })}</bdi></span>
              <Button size="sm" variant="outline" className="h-7" onClick={() => onOpenCount(c.id)}>{t('Open')}</Button>
            </div>
          ))}

          <div className="space-y-2">
            {byCategory(round.parts).map((group) => (
              <div key={group.title ?? ''} className="flex gap-4 border-b pb-2 last:border-0">
                {(group.title !== null || round.parts.some((p) => p.title !== null)) && (
                  <div className="w-40 shrink-0 pt-1 text-sm font-medium">
                    {group.title ?? t('Other products')}
                    <span className="block text-xs font-normal text-muted-foreground">
                      {group.done === group.products ? t('Finished') : <bdi>{group.done} / {group.products}</bdi>}
                    </span>
                  </div>
                )}
                <div className="flex flex-1 flex-wrap gap-1.5">
                  {group.parts.map((part) => {
                    const look = lookOf(part, viewer, isOpen ? next : undefined, today);
                    const isBeingCounted = look === 'mine' || look === 'busy';
                    return (
                      <button key={part.id} type="button" title={describe(part)} aria-label={describe(part)} disabled={busy} onClick={() => handleClick(part)}
                        className={cn('relative h-9 min-w-24 overflow-hidden rounded-md border px-2.5 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', TILE[look])}>
                        {look !== 'done' && <span className="absolute inset-y-0 start-0 bg-success/20" style={{ width: `${100 - (100 * part.to_count) / part.products}%` }} />}
                        <span className="relative flex items-center justify-center gap-1 whitespace-nowrap">
                          {look === 'done' && <Check className="h-3.5 w-3.5 text-success" />}
                          {isBeingCounted
                            ? <>{look === 'mine' ? t('You') : part.counter} <bdi className="tabular-nums">{part.products - part.to_count}/{part.products}</bdi></>
                            : <bdi>{shortLabel(part, round.parts.indexOf(part) + 1, byName)}</bdi>}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
      {isOpen && (
        <div className="flex flex-wrap gap-x-5 gap-y-1.5 text-xs text-muted-foreground">
          <span className="flex items-center gap-1.5"><i className={cn('h-3.5 w-5 rounded', TILE.done)} />{t('Counted')}</span>
          <span className="flex items-center gap-1.5"><i className={cn('h-3.5 w-5 rounded', TILE.busy)} />{t('Someone is counting it')}</span>
          <span className="flex items-center gap-1.5"><i className={cn('h-3.5 w-5 rounded', TILE.next)} />{t('Next')}</span>
          <span className="flex items-center gap-1.5"><i className={cn('h-3.5 w-5 rounded', TILE.left)} />{t('Left. Click any part to count it.')}</span>
        </div>
      )}
      {viewer.isAdmin && <p className="text-xs text-muted-foreground">{t('As an administrator you can open every part, also the finished ones and those of other people, and correct their numbers.')}</p>}

      {changing && <StartRoundDialog round={round} onSaved={(changed) => { setRound(changed); setChanging(false); }} onClose={() => setChanging(false)} />}
    </div>
  );
}
