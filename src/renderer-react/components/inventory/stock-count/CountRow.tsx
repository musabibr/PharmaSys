import { memo, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowDown, ArrowUp, Check, Plus, RotateCcw } from 'lucide-react';
import type { CycleCountItem } from '@/api/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { TableCell, TableRow } from '@/components/ui/table';
import { cn, formatCurrency } from '@/lib/utils';
import {
  addMore, asTyped, BLANK, differenceValue, draftQuantity, isCounted, isQuantity, packName, packSize, plain, quantityText, systemQuantity,
  unitName, type Draft, type Typed,
} from './count';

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
        {quantityText(Math.abs(item.variance), item, t)}
      </span>
      {showValue && value > 0 && <div className="text-xs">{formatCurrency(value)}</div>}
    </div>
  );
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
  /** `seen`: when the entry was made that the user had before their eyes. */
  onSave: (item: CycleCountItem, quantity: number, add: boolean, seen: string | null) => Promise<Outcome>;
  onClear: (item: CycleCountItem) => void;
  /** Something else than a quantity went into a field: goes to the product with that barcode. Returns what had been typed before it. */
  onScan: (text: string) => string;
  /** To the next or previous row; `done` after Enter. */
  onMove: (item: CycleCountItem, step: 1 | -1, done: boolean) => void;
}

export const CountRow = memo(function CountRow({ item, open, editable, blind, showValue, onSave, onClear, onScan, onMove }: CountRowProps) {
  const { t } = useTranslation();
  const expected = systemQuantity(item, open);
  const blocked = open && !isCounted(item) ? item.unsellable_now ?? 0 : 0;
  return (
    <TableRow data-row={item.id}>
      <TableCell className="font-medium">
        {item.product_name}
        {item.batch_number && <span className="font-normal text-muted-foreground"> · {item.batch_number}</span>}
        {item.counted_by_username && item.counted_at && (
          <div className="text-xs font-normal text-muted-foreground">{item.counted_by_username} · {item.counted_at.slice(11, 16)}</div>
        )}
      </TableCell>
      {!blind && (
        <TableCell className="whitespace-nowrap text-end">
          {quantityText(expected, item, t)}
          {blocked > 0 && (
            <div className="text-xs text-muted-foreground">{t('incl. {{quantity}} expired or in quarantine', { quantity: quantityText(blocked, item, t) })}</div>
          )}
        </TableCell>
      )}
      <TableCell className="whitespace-nowrap">
        {editable
          ? <Entry item={item} onSave={onSave} onClear={onClear} onScan={onScan} onMove={onMove} />
          : isCounted(item) ? quantityText(item.counted_quantity!, item, t) : <span className="text-muted-foreground">{t('Not counted')}</span>}
      </TableCell>
      {!blind && <TableCell className="whitespace-nowrap text-end"><Difference item={item} showValue={showValue} /></TableCell>}
    </TableRow>
  );
});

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
      seen.current = item.counted_at;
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
        onFocus={(e) => e.target.select()}
        // Not onChange: it says nothing when the same number is typed again, which is a new count all the same.
        onInput={(e) => {
          const other = draft ?? (item.counted_at === seen.current ? start : BLANK);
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
      onFocus={(e) => { if (!draft && !e.currentTarget.contains(e.relatedTarget)) seen.current = item.counted_at; }}
      onBlur={(e) => { if (problem !== 'taken' && !e.currentTarget.contains(e.relatedTarget)) save(draft); }}
    >
      {adding && (
        <span className="text-sm font-medium">{quantityText((draft.add ? item.counted_quantity ?? 0 : 0) + (draft.before ?? 0), item, t)} +</span>
      )}
      {field('packs', packName(item, t))}
      {size > 1 && <><span className="text-muted-foreground">+</span>{field('units', unitName(item, t))}</>}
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
