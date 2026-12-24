import { memo, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, ArrowDown, ArrowUp, Check, Plus, RotateCcw } from 'lucide-react';
import type { CycleCountItem } from '@/api/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { TableCell, TableRow } from '@/components/ui/table';
import { cn, formatCurrency, formatDate } from '@/lib/utils';
import { todayLocalISO } from '../../../../core/common/dates';
import { Correction } from './Correction';
import { differenceValue, isCounted, systemQuantity } from './count';
import { doubtOf, questionOf, type Answer, type Doubt } from './doubts';
import {
  addMore, asTyped, BLANK, draftQuantity, isQuantity, packName, packSize, plain, quantityText, unitName, type Draft, type Typed,
} from './quantities';

/** What was missing or found, in units and, for those who may see costs, in money. */
export function Difference({ item, showValue }: { item: CycleCountItem; showValue: boolean }) {
  const { t } = useTranslation();
  if (!isCounted(item)) return <span className="text-muted-foreground">—</span>;
  if (!item.variance) return <Check className="ms-auto h-4 w-4 text-success" aria-label={t('No difference')} />;
  const short = item.variance < 0;
  const Arrow = short ? ArrowDown : ArrowUp;
  const value = differenceValue(item);
  return (
    <div className={short ? 'text-destructive' : 'text-success'}>
      <span className="inline-flex items-center gap-1 font-medium">
        <Arrow className="h-3.5 w-3.5" aria-label={short ? t('Shortage') : t('Overage')} />
        {quantityText(Math.abs(item.variance), item)}
      </span>
      {showValue && value > 0 && <div className="text-xs">{formatCurrency(value)}</div>}
    </div>
  );
}

/** When it was counted: the time, and the day unless it was today. */
function countedAt(at: string): string {
  const day = at.slice(0, 10);
  return `${day === todayLocalISO() ? '' : `${formatDate(day).replace(/-/g, '/')} `}${at.slice(11, 16)}`;
}

/** What became of an entry. 'taken': someone else has counted the product too, most likely in another place. */
export type Outcome = 'done' | 'failed' | 'taken';

export interface CountRowProps {
  item: CycleCountItem;
  /** The count is still going on. */
  open: boolean;
  /** The user may enter what is on the shelf. */
  editable: boolean;
  /** Don't show what the system expects, so that nobody just confirms it. */
  blind: boolean;
  showValue: boolean;
  /** Ask about entries that may be wrong. */
  asks: boolean;
  /** Tell which part of the full count the product is in. */
  showPart?: boolean;
  /** `seen`: when the entry was made that the user had before their eyes. */
  onSave: (item: CycleCountItem, quantity: number, add: boolean, seen: string | null) => Promise<Outcome>;
  onClear: (item: CycleCountItem) => void;
  onAnswer: (item: CycleCountItem, answer: Answer) => void;
  /** To add a batch for something the system has never had in stock; missing without the permission. */
  onAddBatch?: (item: CycleCountItem) => void;
  /** Something else than a quantity went into a field: goes to the product with that barcode. Returns what had been typed before it. */
  onScan: (text: string) => string;
  /** To the next or previous row; `done` after Enter. */
  onMove: (item: CycleCountItem, step: 1 | -1, done: boolean) => void;
  /** Administrators can put the numbers of others right where they don't count themselves. */
  onCorrect?: (item: CycleCountItem, quantity: number) => Promise<boolean>;
}

export const CountRow = memo(function CountRow(props: CountRowProps) {
  const { item, open, editable, blind, showValue, asks, showPart, onSave, onClear, onScan, onMove, onCorrect } = props;
  const { t } = useTranslation();
  const expected = systemQuantity(item, open);
  const blocked = open && !isCounted(item) ? item.unsellable_now ?? 0 : 0;
  const doubt = open && asks ? doubtOf(item) : null;
  const marked = doubt && 'border-b-0 bg-warning/10 hover:bg-warning/10';
  return (
    <>
      <TableRow data-row={item.id} className={cn(marked)}>
        <TableCell className="font-medium">
          {item.product_name}
          {item.batch_number && <span className="font-normal text-muted-foreground"> · {item.batch_number}</span>}
          {item.counted_by_username && item.counted_at && (
            <div className="text-xs font-normal text-muted-foreground">{item.counted_by_username} · <bdi>{countedAt(item.counted_at)}</bdi></div>
          )}
          {showPart && isCounted(item) && item.part_id && (
            <div className="text-xs font-normal text-muted-foreground">{t('Ticked off in: {{part}}', { part: item.part_title ?? t('Other products') })}</div>
          )}
          {open && item.later_count && (
            <div className="text-xs font-normal text-muted-foreground">
              {t('Counted again later in "{{name}}", so this number is no longer used.', { name: item.later_count })}
            </div>
          )}
        </TableCell>
        {!blind && (
          <TableCell className="whitespace-nowrap text-end">
            {quantityText(expected, item)}
            {blocked > 0 && (
              <div className="text-xs text-muted-foreground">{t('incl. {{quantity}} expired or in quarantine', { quantity: quantityText(blocked, item) })}</div>
            )}
          </TableCell>
        )}
        <TableCell className="whitespace-nowrap">
          {editable
            ? <Entry item={item} onSave={onSave} onClear={onClear} onScan={onScan} onMove={onMove} />
            : onCorrect && isCounted(item) ? <Correction item={item} onCorrect={onCorrect} />
            : isCounted(item) ? quantityText(item.counted_quantity!, item) : <span className="text-muted-foreground">{t('Not counted')}</span>}
        </TableCell>
        {!blind && (
          <TableCell className="whitespace-nowrap text-end">
            <Difference item={item} showValue={showValue} />
            {!!item.left_out && <div className="text-xs text-muted-foreground">{t('Stock not changed')}</div>}
          </TableCell>
        )}
      </TableRow>
      {doubt && <TableRow className={cn(marked, 'border-b')}><TableCell colSpan={blind ? 2 : 4} className="pt-0"><Ask doubt={doubt} {...props} /></TableCell></TableRow>}
    </>
  );
});

/** What is asked about an entry, and the answers to click. */
function Ask({ doubt, item, editable, blind, onAnswer, onAddBatch }: { doubt: Doubt } & Pick<CountRowProps, 'item' | 'editable' | 'blind' | 'onAnswer' | 'onAddBatch'>) {
  const { t } = useTranslation();
  const { text, answers } = questionOf(doubt, item, blind, t);
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
      <AlertTriangle className="h-4 w-4 shrink-0 text-warning" />
      <span>{text}</span>
      {editable && answers.map((answer) => (
        <Button key={answer.label} size="sm" variant="outline" className="h-7 shrink-0" onClick={() => onAnswer(item, answer)}>{answer.label}</Button>
      ))}
      {editable && doubt.kind === 'no-batch' && onAddBatch && (
        <Button size="sm" variant="outline" className="h-7 shrink-0" onClick={() => onAddBatch(item)}>{t('Add Batch')}</Button>
      )}
    </div>
  );
}

/** The fields of a row. What was typed is saved as one entry with Enter, or when the row is left. */
function Entry({ item, onSave, onClear, onScan, onMove }: Pick<CountRowProps, 'item' | 'onSave' | 'onClear' | 'onScan' | 'onMove'>) {
  const { t } = useTranslation();
  const size = packSize(item);
  const first = useRef<HTMLInputElement>(null);
  /** null while the fields show the entry. */
  const [draft, setDraft] = useState<Draft | null>(null);
  const [problem, setProblem] = useState<Exclude<Outcome, 'done'> | null>(null);
  /** When the entry was made that was here when the user came to this row. One that arrives later may go unnoticed. */
  const seen = useRef<string | null>(null);
  /** The draft on its way to the server: Enter also leaves the row, which must not save it again. */
  const sending = useRef<Draft | null>(null);

  /** What was typed comes on top of something. */
  const adding = draft !== null && (draft.add || draft.before !== null);
  const start = adding ? BLANK : asTyped(item.counted_quantity, size);
  const shown = draft ?? start;

  // What is typed replaces the entry, also when it has changed under the cursor.
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!draft && box.current?.contains(document.activeElement)) (document.activeElement as HTMLInputElement).select?.();
  }, [draft, item.counted_quantity]);

  const reset = () => { setDraft(null); setProblem(null); };

  const save = async (typed: Draft | null) => {
    const quantity = typed && draftQuantity(typed, size);
    if (!typed || quantity === null) { reset(); return; }
    if (Number.isNaN(quantity) || typed === sending.current) return;
    sending.current = typed;
    const outcome = await onSave(item, quantity, typed.add, seen.current);
    sending.current = null;
    setProblem(outcome === 'done' ? null : outcome);
    // Unless more was typed meanwhile. What someone else counted at the same time is added to, not replaced.
    setDraft((now) => (now !== typed ? now : outcome === 'done' ? null : { ...typed, add: typed.add || outcome === 'taken' }));
  };

  const more = () => {
    setDraft(addMore(draft, isCounted(item), size));
    first.current?.focus();
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!(e.target instanceof HTMLInputElement)) return;
    const field = e.target.name as keyof Typed;
    if (e.key === 'Enter' && isQuantity(shown[field])) {
      save(draft);
      onMove(item, 1, true);
    } else if (e.key === 'Enter' && draft) {
      // What was typed before the barcode, or in the other field, still counts.
      const typed = { ...draft, [field]: onScan(shown[field]) || start[field] };
      if (typed.before === null && typed.packs === start.packs && typed.units === start.units) reset();
      else { setDraft(typed); save(typed); }
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      onMove(item, e.key === 'ArrowDown' ? 1 : -1, false);
    } else if (e.key === 'Escape') {
      e.stopPropagation(); // for the page it means: leave the field
      seen.current = item.entered_at;
      reset();
    } else if (e.key === '+') {
      e.preventDefault();
      more();
    }
  };

  const field = (name: keyof Typed, label: string) => (
    <>
      <Input
        ref={name === 'packs' ? first : undefined}
        name={name}
        inputMode="numeric"
        autoComplete="off"
        className={cn('w-16 text-end', (problem || !isQuantity(shown[name])) && 'border-destructive')}
        aria-label={`${item.product_name}: ${label}`}
        value={shown[name]}
        // Not onChange: it says nothing when the same number is typed again, which is a new count all the same.
        onInput={(e) => {
          const other = draft ?? (item.entered_at === seen.current ? start : BLANK);
          setDraft({ before: null, add: false, ...other, [name]: plain(e.currentTarget.value) });
        }}
      />
      <span className="text-xs text-muted-foreground">{label}</span>
    </>
  );

  return (
    <div
      ref={box}
      className="flex items-center gap-1.5"
      onKeyDown={onKeyDown}
      onFocus={(e) => { if (!draft && !e.currentTarget.contains(e.relatedTarget)) seen.current = item.entered_at; }}
      onBlur={(e) => { if (problem !== 'taken' && !e.currentTarget.contains(e.relatedTarget)) save(draft); }}
    >
      {adding && (
        <span className="text-sm font-medium">{quantityText((draft.add ? item.counted_quantity ?? 0 : 0) + (draft.before ?? 0), item)} +</span>
      )}
      {field('packs', packName(item))}
      {size > 1 && <><span className="text-muted-foreground">+</span>{field('units', unitName(item))}</>}
      {isCounted(item) && !adding && (
        <>
          <Button variant="ghost" size="icon" className="h-7 w-7" tabIndex={-1} onClick={more}
            title={t('Found more in another place')} aria-label={t('Found more in another place')}>
            <Plus className="h-4 w-4" />
          </Button>
          <Button variant="ghost" size="icon" className="h-7 w-7" tabIndex={-1} onClick={() => { reset(); onClear(item); }}
            title={t('Remove this entry')} aria-label={t('Remove this entry')}>
            <RotateCcw className="h-3.5 w-3.5" />
          </Button>
        </>
      )}
    </div>
  );
}
