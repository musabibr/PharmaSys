import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { StockCheckDetails, StockDifference, StockMovementKind } from '@/api/types';
import { usePermission } from '@/hooks/usePermission';
import { cn, isolated, unitLabel } from '@/lib/utils';
import { dayText } from '@/lib/when';
import { Button } from '@/components/ui/button';
import { Records } from './Records';
import { movementText, quantity, signed } from './words';

interface ExplanationProps {
  details: StockCheckDetails;
  onLeave: (path: string, state?: object) => void;
}

/** Everything that moved the stock of a product, added up, and what doesn't fit. */
export function Explanation({ details, onLeave }: ExplanationProps) {
  const { t } = useTranslation();
  const canCount = usePermission('inventory.batches.view');
  const canOpenProduct = usePermission('inventory.valuation');
  const [open, setOpen] = useState<StockMovementKind | null>(null);
  const { movements, differences, not_booked, on_hand, unexplained } = details;
  const unit = unitLabel(details.conversion_factor > 1 ? details.child_unit : details.parent_unit, 'unit');
  const expected = movements.reduce((sum, m) => sum + m.units, 0);

  const counted = (d: StockDifference) => {
    const values = { user: isolated(d.username ?? ''), day: isolated(dayText(d.at)), units: quantity(d.units, details) };
    if (!d.username) return d.units < 0 ? t('Counted on {{day}}: {{units}} less than there should be.', values) : t('Counted on {{day}}: {{units}} more than there should be.', values);
    return d.units < 0 ? t('Counted by {{user}} on {{day}}: {{units}} less than there should be.', values) : t('Counted by {{user}} on {{day}}: {{units}} more than there should be.', values);
  };
  const sum = (label: string, units: number, tone = '') => (
    <div className={cn('flex min-h-8 items-center gap-3 ps-6 font-semibold', tone)}>
      <span className="flex-1">{label}</span>
      <span className="tabular-nums"><bdi>{units}</bdi> {unit}</span>
      {details.conversion_factor > 1 && units >= details.conversion_factor && <span className="text-xs font-normal text-muted-foreground">= {quantity(units, details)}</span>}
    </div>
  );

  return (
    <div className="max-w-3xl space-y-3 pb-4 text-sm">
      <div>
        {movements.map((m) => {
          const Arrow = open === m.kind ? ChevronDown : ChevronRight;
          return <div key={m.kind}>
            <button type="button" aria-expanded={open === m.kind} onClick={() => setOpen(open === m.kind ? null : m.kind)} disabled={m.records === 0}
              className="flex min-h-9 w-full items-center gap-2 rounded-md text-start hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <Arrow className="h-4 w-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1">{movementText(m, movements, t)}</span>
              <span className="tabular-nums">{signed(m.units)}</span>
            </button>
            {open === m.kind && <Records product={details} kind={m.kind} shownBelow={m.kind === 'counted' ? differences.reduce((all, d) => all + d.units, 0) : 0} onLeave={onLeave} />}
          </div>;
        })}
        {movements.length === 0 && <p className="ps-6 text-muted-foreground">{t('Nothing has come in or gone yet.')}</p>}
        <div className="mt-1.5 border-t pt-1.5">
          {sum(t('There should be'), expected)}
          {differences.map((d, i) => (
            <div key={i} className={cn('flex min-h-8 items-center gap-3 ps-6', d.units < 0 ? 'text-destructive' : 'text-amber-700 dark:text-amber-400')}>
              <span className="flex-1">{d.units < 0 ? t('Missing in the count of {{day}}', { day: isolated(dayText(d.at)) }) : t('Too many in the count of {{day}}', { day: isolated(dayText(d.at)) })}</span>
              <span className="tabular-nums">{signed(d.units)}</span>
            </div>
          ))}
          {unexplained !== 0 && (
            <div className="flex min-h-8 items-center gap-3 ps-6 text-amber-700 dark:text-amber-400">
              <span className="flex-1">{t('Changed, and nobody wrote down why')}</span>
              <span className="tabular-nums">{signed(unexplained)}</span>
            </div>
          )}
          {sum(t('In stock now'), on_hand)}
        </div>
      </div>

      {(differences.length > 0 || not_booked.length > 0 || unexplained !== 0) && (
        <div className="space-y-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2.5">
          {differences.map((d, i) => <p key={i}>{counted(d)}{d.note && <> <bdi className="text-muted-foreground">“{d.note}”</bdi></>}</p>)}
          {differences.some((d) => d.units < 0) && <p className="font-medium">{t('Nobody knows yet where they went. Look for them. If they turn up, count again.')}</p>}
          {differences.some((d) => d.units > 0) && <p className="font-medium">{t('Perhaps goods came in or came back, and nobody entered it.')}</p>}
          {not_booked.map((d, i) => <p key={`n${i}`}>{counted(d)} {t('The stock was left as it was.')}</p>)}
          {unexplained !== 0 && <p className="font-medium">{t('Count this product. After that the stock is right again.')}</p>}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {canCount && (differences.length > 0 || not_booked.length > 0 || unexplained !== 0) && <Button variant="outline" size="sm" onClick={() => onLeave('/inventory', { tab: 'cycle-counts' })}>{t('Go to the stock count')}</Button>}
        {canOpenProduct && <Button variant="ghost" size="sm" onClick={() => onLeave(`/inventory/product/${details.product_id}`)}>{t('Everything about this product')}</Button>}
      </div>
    </div>
  );
}
