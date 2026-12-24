import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { ArrowLeft } from 'lucide-react';
import { api } from '@/api';
import type { CorrectedCount, CountPartDetails } from '@/api/types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useLiveRefresh } from '@/hooks/useLiveRefresh';
import { usePermission } from '@/hooks/usePermission';
import { useAuthStore } from '@/stores/auth.store';
import { formatDate } from '@/lib/utils';
import { CountRow } from './CountRow';
import { rowsToLookAt } from './round';
import { useCorrection } from './useCorrection';

const REFRESH_SECONDS = 15;
const nothing = () => undefined;

interface Props {
  id: number;
  onBack: () => void;
  onOpenCount: (countId: number) => void;
}

/** For administrators: what was counted in a part and by whom, also while somebody is at it, and every number can be corrected. */
export function PartView({ id, onBack, onOpenCount }: Props) {
  const { t } = useTranslation();
  const me = useAuthStore((s) => s.currentUser?.id);
  const showValue = usePermission('inventory.view_costs');
  const [part, setPart] = useState<CountPartDetails | null>(null);
  const [error, setError] = useState('');
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setPart(await api.countRounds.getPart(id));
      setError('');
    } catch (err) {
      setError((err as Error).message);
    }
  }, [id]);
  useEffect(() => { load(); }, [load]);
  useLiveRefresh(load, REFRESH_SECONDS, !!part && part.to_count > 0);

  const correct = async (itemId: number, quantity: number): Promise<CorrectedCount> => {
    const corrected = await api.cycleCounts.correct(itemId, quantity);
    load();
    return corrected;
  };
  const onCorrect = useCorrection(correct, part?.count_id != null);

  const attempt = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try { await work(); } catch (err) { toast.error((err as Error).message); }
    setBusy(false);
  };

  if (!part) {
    return (
      <div className="flex h-full flex-col gap-4 p-4">
        <Button variant="ghost" className="self-start" onClick={onBack}><ArrowLeft className="me-2 h-4 w-4" />{t('Back to the map')}</Button>
        {error
          ? <div className="space-y-3 py-12 text-center text-sm text-muted-foreground"><p>{error}</p><Button variant="outline" onClick={load}>{t('Try again')}</Button></div>
          : <Skeleton className="h-64 w-full" />}
      </div>
    );
  }

  const isDone = part.count_id === null && part.to_count === 0;
  const { rows, rest } = rowsToLookAt(part.items, isDone, all);
  const differ = rows.filter((item) => item.variance).length;
  const who = [...new Set(part.items.flatMap((item) => (item.counted_by_username && item.counted_at ? item.counted_by_username : [])))].join(', ');
  const days = part.items.flatMap((item) => item.counted_at?.slice(0, 10) ?? []).sort();
  const lastDay = days.length > 0 ? formatDate(days[days.length - 1]).replace(/-/g, '/') : '';

  const takeOver = () => attempt(async () => { onOpenCount((await api.countRounds.openPart(part.round_id, part.id)).id); });
  const letGo = () => attempt(async () => {
    const { count_id: countId, counter_id: before } = part;
    await api.cycleCounts.assign(countId!, null);
    toast.success(t('What is left of this part is free for anyone. What was counted is kept.'), {
      action: { label: t('Undo'), onClick: () => { api.cycleCounts.assign(countId!, before).then(() => toast.success(t('Taken back')), (err: Error) => toast.error(err.message)); } },
    });
    onBack();
  });
  const countAgain = () => attempt(async () => {
    await api.countRounds.countAgain(part.id, true);
    toast.success(t('This part is back on the map. What was counted stays in the report.'), {
      action: { label: t('Undo'), onClick: () => { api.countRounds.countAgain(part.id, false).then(() => toast.success(t('Taken back')), (err: Error) => toast.error(err.message)); } },
    });
    onBack();
  });

  return (
    <div className="flex h-full flex-col gap-3 p-4">
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="ghost" size="icon" onClick={onBack} aria-label={t('Back to the map')} title={t('Back to the map')}><ArrowLeft className="h-5 w-5" /></Button>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h2 className="truncate text-lg font-semibold">{part.title ?? <bdi>{part.first} – {part.last}</bdi>}</h2>
            <Badge variant={isDone ? 'success' : 'default'}>{isDone ? t('Finished') : t('In Progress')}</Badge>
          </div>
          {part.title && <p className="truncate text-xs text-muted-foreground"><bdi>{part.first} – {part.last}</bdi></p>}
        </div>
        {isDone ? (
          <Button variant="outline" disabled={busy} onClick={countAgain}>{t('Have this part counted again')}</Button>
        ) : (
          <>
            {part.counter_id !== null && part.counter_id !== me && <Button variant="outline" disabled={busy} onClick={letGo}>{t('Let someone else count the rest')}</Button>}
            <Button disabled={busy} onClick={takeOver}>{part.to_count > 0 ? t('Count the rest myself ({{n}})', { n: part.to_count }) : t('Finish it myself')}</Button>
          </>
        )}
      </div>

      <p className="text-sm">
        {isDone
          ? who && <>{t('Counted by {{who}}, finished on {{day}}.', { who, day: lastDay })}{' '}
              {t('Products that agree with the system: {{agreed}}, that differ: {{differ}}', { agreed: rows.length - differ + (all ? 0 : rest), differ })}</>
          : <>{part.counter && part.count_id !== null && <>{t('{{name}} is counting this part. Whatever you do here, what was counted is kept.', { name: part.counter })}{' '}</>}
              {t('{{counted}} of {{products}} counted', { counted: part.products - part.to_count, products: part.products })}</>}
      </p>

      <Card className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <CardContent className="min-h-0 flex-1 overflow-auto p-0">
          {rows.length > 0 && (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('Product')}</TableHead>
                  <TableHead className="text-end">{t('In the system')}</TableHead>
                  <TableHead className="w-96">{t('Counted Qty')}</TableHead>
                  <TableHead className="text-end">{t('Difference')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((item) => (
                  <CountRow key={item.id} item={item} open={part.count_id !== null} editable={false} blind={false} showValue={showValue} asks={!isDone}
                    onSave={async () => 'failed'} onClear={nothing} onAnswer={nothing} onScan={(text) => text} onMove={nothing} onCorrect={onCorrect} />
                ))}
              </TableBody>
            </Table>
          )}
          {!all && isDone && rest > 0 && (
            <div className="p-3"><Button variant="outline" size="sm" onClick={() => setAll(true)}>{t('Show those that agree ({{n}})', { n: rest })}</Button></div>
          )}
          {!isDone && rows.length === 0 && <p className="py-8 text-center text-sm text-muted-foreground">{t('Nothing is counted yet.')}</p>}
        </CardContent>
      </Card>
    </div>
  );
}
