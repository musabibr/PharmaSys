import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Play, Plus } from 'lucide-react';
import { api } from '@/api';
import type { CycleCountSummary } from '@/api/types';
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
import { NewCountDialog } from './NewCountDialog';

const ROWS = 15;

/** Stock counts: the list of them, or the one that is open. */
export function StockCountTab() {
  const [openId, setOpenId] = useState<number | null>(null);
  return openId === null
    ? <CountList onOpen={setOpenId} />
    : <CountSheet key={openId} id={openId} onBack={() => setOpenId(null)} />;
}

function CountList({ onOpen }: { onOpen: (id: number) => void }) {
  const { t } = useTranslation();
  const canCount = useAnyPermission(STOCK_COUNT_PERMISSIONS);
  const canViewCosts = usePermission('inventory.view_costs');
  const [counts, setCounts] = useState<CycleCountSummary[] | null>(null);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);

  const load = useCallback(() => {
    setError('');
    api.cycleCounts.getAll().then(setCounts, (err: Error) => setError(err.message));
  }, []);
  useEffect(load, [load]);

  const handleStart = (id: number) => {
    api.cycleCounts.start(id).then(() => onOpen(id), (err: Error) => { toast.error(err.message); });
  };

  const { rows, page: current, pages } = pageOf(counts ?? [], page, ROWS);

  return (
    <div className="flex h-full flex-col gap-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">{t('Compare what is on the shelves with the system, and correct the stock.')}</p>
        {canCount && <Button className="gap-2" onClick={() => setCreating(true)}><Plus className="h-4 w-4" />{t('New Stock Count')}</Button>}
      </div>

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
              {rows.map((cc) => {
                const started = cc.started_at ?? cc.created_at;
                return (
                  <TableRow key={cc.id} className={cc.status === 'pending' ? undefined : 'cursor-pointer'} onClick={cc.status === 'pending' ? undefined : () => onOpen(cc.id)}>
                    <TableCell className="font-medium">
                      {cc.status === 'pending' ? cc.name : (
                        <button type="button" className="text-start hover:underline" onClick={(e) => { e.stopPropagation(); onOpen(cc.id); }}>{cc.name}</button>
                      )}
                      {cc.notes && <div className="text-xs font-normal text-muted-foreground">{cc.notes}</div>}
                    </TableCell>
                    <TableCell>
                      <Badge variant={cc.status === 'in_progress' ? 'default' : 'secondary'}>{t(COUNT_STATUS_LABELS[cc.status])}</Badge>
                      {cc.status === 'completed' && cc.adjusted === 0 && <div className="mt-1 text-xs text-muted-foreground">{t('Stock not changed')}</div>}
                    </TableCell>
                    <TableCell>
                      {cc.status === 'pending' ? (
                        canCount && <Button size="sm" variant="outline" onClick={() => handleStart(cc.id)}><Play className="me-1 h-4 w-4" />{t('Start')}</Button>
                      ) : (
                        <div className="flex items-center gap-2">
                          <Progress className="w-24" value={cc.products ? (100 * cc.counted) / cc.products : 0} />
                          <span className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">{cc.counted} / {cc.products}</span>
                        </div>
                      )}
                    </TableCell>
                    <TableCell className="text-end tabular-nums">{cc.differences}</TableCell>
                    {canViewCosts && <TableCell className="whitespace-nowrap text-end text-destructive">{cc.shortage_value > 0 && formatCurrency(cc.shortage_value)}</TableCell>}
                    {canViewCosts && <TableCell className="whitespace-nowrap text-end text-success">{cc.overage_value > 0 && formatCurrency(cc.overage_value)}</TableCell>}
                    <TableCell className="whitespace-nowrap">
                      {formatDate(started.slice(0, 10))} {started.slice(11, 16)}
                      <div className="text-xs text-muted-foreground">{cc.created_by_username}</div>
                    </TableCell>
                  </TableRow>
                );
              })}
              {counts === null && !error && [1, 2, 3].map((n) => <TableRow key={n}><TableCell colSpan={7}><Skeleton className="h-8 w-full" /></TableCell></TableRow>)}
              {error && <TableRow><TableCell colSpan={7} className="space-y-3 py-8 text-center text-muted-foreground"><p>{error}</p><Button variant="outline" onClick={load}>{t('Try again')}</Button></TableCell></TableRow>}
              {counts?.length === 0 && <TableRow><TableCell colSpan={7} className="py-8 text-center text-muted-foreground">{t('No stock counts yet')}</TableCell></TableRow>}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      <DataPagination page={current} totalPages={pages} total={counts?.length ?? 0} pageSize={ROWS} onPageChange={setPage} />
      {creating && <NewCountDialog onStarted={onOpen} onClose={() => setCreating(false)} />}
    </div>
  );
}
