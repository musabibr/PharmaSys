import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Map as MapIcon, Play, Plus } from 'lucide-react';
import { api } from '@/api';
import type { CountRoundSummary, CycleCountSummary } from '@/api/types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { DataPagination } from '@/components/ui/data-pagination';
import { Progress } from '@/components/ui/progress';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useAnyPermission, usePermission } from '@/hooks/usePermission';
import { COUNT_STATUS_LABELS } from '@/lib/labels';
import { STOCK_COUNT_PERMISSIONS } from '@/lib/permissions';
import { formatCurrency, formatDate, pageOf } from '@/lib/utils';
import { CountSheet } from './CountSheet';
import { DailyCount } from './DailyCount';
import { NewCountDialog } from './NewCountDialog';
import { PartView } from './PartView';
import { RoundMap } from './RoundMap';
import { StartRoundDialog } from './StartRoundDialog';
import { countsInList } from './count';

const ROWS = 15;

/** The list of counts, a full count as a map, one part of it to look at, or a count to work on. */
type Screen = { show: 'list' } | { show: 'round'; id: number } | { show: 'part'; id: number; round: number } | { show: 'count'; id: number; round?: number };

/** Stock counts. While everything is being counted, its map comes first. */
export function StockCountTab() {
  const [screen, setScreen] = useState<Screen | null>(null);
  useEffect(() => {
    api.countRounds.getAll().then(
      (rounds) => setScreen((now) => now ?? (rounds[0]?.status === 'open' ? { show: 'round', id: rounds[0].id } : { show: 'list' })),
      () => setScreen((now) => now ?? { show: 'list' }) // which says what is wrong
    );
  }, []);

  const toList = () => setScreen({ show: 'list' });
  const toRound = (id: number) => setScreen({ show: 'round', id });
  switch (screen?.show) {
    case undefined: return <div className="space-y-4 p-4"><Skeleton className="h-10 w-full" /><Skeleton className="h-64 w-full" /></div>;
    case 'list': return <CountList onOpenRound={toRound} onOpen={(id) => setScreen({ show: 'count', id })} />;
    case 'round': return (
      <RoundMap key={screen.id} id={screen.id} onBack={toList}
        onOpenCount={(id) => setScreen({ show: 'count', id, round: screen.id })} onLook={(id) => setScreen({ show: 'part', id, round: screen.id })} />
    );
    case 'part': return (
      <PartView key={screen.id} id={screen.id} onBack={() => toRound(screen.round)} onOpenCount={(id) => setScreen({ show: 'count', id, round: screen.round })} />
    );
    case 'count': return (
      <CountSheet key={screen.id} id={screen.id} onBack={() => (screen.round === undefined ? toList() : toRound(screen.round))}
        onOpenCount={(id) => setScreen({ show: 'count', id, round: screen.round })} />
    );
  }
}

function CountList({ onOpen, onOpenRound }: { onOpen: (id: number) => void; onOpenRound: (id: number) => void }) {
  const { t } = useTranslation();
  const canCount = useAnyPermission(STOCK_COUNT_PERMISSIONS);
  const canViewCosts = usePermission('inventory.view_costs');
  const [counts, setCounts] = useState<CycleCountSummary[] | null>(null);
  const [rounds, setRounds] = useState<CountRoundSummary[]>([]);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState<'count' | 'round' | null>(null);

  const load = useCallback(() => {
    setError('');
    Promise.all([api.cycleCounts.getAll(), api.countRounds.getAll()]).then(
      ([allCounts, allRounds]) => { setCounts(allCounts); setRounds(allRounds); },
      (err: Error) => setError(err.message)
    );
  }, []);
  useEffect(load, [load]);

  const handleStart = (id: number) => {
    api.cycleCounts.start(id).then(() => onOpen(id), (err: Error) => { toast.error(err.message); });
  };

  const openRound = rounds.find((r) => r.status === 'open');
  const all = countsInList(rounds, counts ?? []);
  const { rows, page: current, pages } = pageOf(all, page, ROWS);

  const values = ({ differences, shortage_value, overage_value }: Pick<CycleCountSummary, 'differences' | 'shortage_value' | 'overage_value'>) => (
    <>
      <TableCell className="text-end tabular-nums">{differences}</TableCell>
      {canViewCosts && <TableCell className="whitespace-nowrap text-end text-destructive">{shortage_value > 0 && formatCurrency(shortage_value)}</TableCell>}
      {canViewCosts && <TableCell className="whitespace-nowrap text-end text-success">{overage_value > 0 && formatCurrency(overage_value)}</TableCell>}
    </>
  );
  const started = (at: string, by: string | undefined) => (
    <TableCell className="whitespace-nowrap">
      {formatDate(at.slice(0, 10))} {at.slice(11, 16)}
      <div className="text-xs text-muted-foreground">{by}</div>
    </TableCell>
  );
  const nameButton = (name: string, open: () => void) => (
    <button type="button" className="text-start hover:underline" onClick={(e) => { e.stopPropagation(); open(); }}>{name}</button>
  );

  return (
    <div className="flex h-full flex-col gap-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">{t('Compare what is on the shelves with the system, and correct the stock.')}</p>
        {canCount && (
          <div className="flex gap-2">
            <Button variant="outline" className="gap-2" onClick={() => setCreating('count')}><Plus className="h-4 w-4" />{t('New Stock Count')}</Button>
            <Button className="gap-2" disabled={counts === null} onClick={() => (openRound ? onOpenRound(openRound.id) : setCreating('round'))}>
              <MapIcon className="h-4 w-4" />{openRound ? t('Go on with the full count') : t('Start a full count')}
            </Button>
          </div>
        )}
      </div>
      {counts !== null && !openRound && <DailyCount counts={counts} onOpen={onOpen} />}

      <Card className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <CardContent className="min-h-0 flex-1 overflow-auto p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('Name')}</TableHead>
                <TableHead>{t('Status')}</TableHead>
                <TableHead className="w-56">{t('Counted')}</TableHead>
                <TableHead className="text-end">{t('Differences')}</TableHead>
                {canViewCosts && <TableHead className="text-end">{t('Shortage')}</TableHead>}
                {canViewCosts && <TableHead className="text-end">{t('Overage')}</TableHead>}
                <TableHead>{t('Started')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => {
                if ('part_size' in row) {
                  const open = () => onOpenRound(row.id);
                  return (
                    <TableRow key={`round-${row.id}`} className="cursor-pointer" onClick={open}>
                      <TableCell className="font-medium">
                        <span className="flex items-center gap-2"><MapIcon className="h-4 w-4 shrink-0 text-primary" />{nameButton(row.name, open)}</span>
                      </TableCell>
                      <TableCell><Badge variant={row.status === 'open' ? 'default' : 'secondary'}>{row.status === 'open' ? t('In Progress') : t('Completed')}</Badge></TableCell>
                      <TableCell className="text-xs text-muted-foreground">{t('Products: {{n}}', { n: row.counted })}</TableCell>
                      {values(row)}
                      {started(row.created_at, row.created_by_username)}
                    </TableRow>
                  );
                }
                const open = () => onOpen(row.id);
                const isPending = row.status === 'pending';
                return (
                  <TableRow key={row.id} className={isPending ? undefined : 'cursor-pointer'} onClick={isPending ? undefined : open}>
                    <TableCell className="font-medium">
                      {isPending ? row.name : nameButton(row.name, open)}
                      {row.notes && <div className="text-xs font-normal text-muted-foreground">{row.notes}</div>}
                    </TableCell>
                    <TableCell>
                      <Badge variant={row.status === 'in_progress' ? 'default' : 'secondary'}>{t(COUNT_STATUS_LABELS[row.status])}</Badge>
                      {row.status === 'completed' && row.adjusted === 0 && <div className="mt-1 text-xs text-muted-foreground">{t('Stock not changed')}</div>}
                    </TableCell>
                    <TableCell>
                      {isPending ? (
                        canCount && <Button size="sm" variant="outline" onClick={() => handleStart(row.id)}><Play className="me-1 h-4 w-4" />{t('Start')}</Button>
                      ) : (
                        <div className="flex items-center gap-2">
                          <Progress className="w-24" value={row.products ? (100 * row.counted) / row.products : 0} />
                          <span className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">{row.counted} / {row.products}</span>
                        </div>
                      )}
                    </TableCell>
                    {values(row)}
                    {started(row.started_at ?? row.created_at, row.created_by_username)}
                  </TableRow>
                );
              })}
              {counts === null && !error && [1, 2, 3].map((n) => <TableRow key={n}><TableCell colSpan={7}><Skeleton className="h-8 w-full" /></TableCell></TableRow>)}
              {error && <TableRow><TableCell colSpan={7} className="space-y-3 py-8 text-center text-muted-foreground"><p>{error}</p><Button variant="outline" onClick={load}>{t('Try again')}</Button></TableCell></TableRow>}
              {counts !== null && all.length === 0 && <TableRow><TableCell colSpan={7} className="py-8 text-center text-muted-foreground">{t('No stock counts yet')}</TableCell></TableRow>}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      <DataPagination page={current} totalPages={pages} total={all.length} pageSize={ROWS} onPageChange={setPage} />
      {creating === 'count' && <NewCountDialog onStarted={onOpen} onClose={() => setCreating(null)} />}
      {creating === 'round' && <StartRoundDialog onSaved={(round) => onOpenRound(round.id)} onClose={() => setCreating(null)} />}
    </div>
  );
}
