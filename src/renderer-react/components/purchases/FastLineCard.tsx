import { useId, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { CalendarPlus, Check, SlidersHorizontal } from 'lucide-react';
import type { Product } from '@/api/types';
import { howFar, SOON_DAYS } from '@/lib/expiry-words';
import { cn, formatQuantity, isolated, typedExpiry, UNIT_NAMES, unitLabel } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { daysBetweenISO, todayLocalISO } from '../../../core/common/dates';
import { isExpired } from '../../../core/common/expiry';
import { sameProduct, type Finder } from '../inventory/look-alikes';
import {
  amountOf, change, counted, expiryOf, isDivided, marginOf, missing, packCost, packs, packSize, sellPrice, smallPrice, unitName,
  type FastLine, type Field, type Pricing,
} from './fast-invoice';
import { UnitChoice } from './Notice';

type Tone = 'bad' | 'warn' | 'good';
type Hint = { text: string; tone?: Tone } | null;
const TONES: Record<Tone, string> = { bad: 'text-destructive', warn: 'text-amber-700 dark:text-amber-400', good: 'text-success' };

/** A cost this many times the last one, or that part of it, is asked about. */
const FAR_OFF = 3;
const PACKS = ['Box', 'Bottle', 'Tube', 'Piece'];
const SMALL = ['Strip', 'Sachet', 'Ampoule', 'Vial', 'Tablet', 'Piece'];

/** Where Enter goes from a box: to the next one that has to be typed. */
const AFTER: Record<Field, Field | null> = {
  name: 'per', per: 'quantity', quantity: 'price', price: 'expiry', amount: 'expiry', expiry: null, sell: 'small', small: 'margin', margin: null,
};

export const fieldId = (field: Field): string => `fast-${field}`;
/** Goes to a box of the open line. False when it isn't there. */
export function goTo(field: Field): boolean {
  const input = document.getElementById(fieldId(field));
  input?.focus();
  return !!input;
}

interface FastLineCardProps {
  line: FastLine;
  lines: FastLine[];
  pricing: Pricing;
  finder: Finder;
  /** What has to be put right first. */
  problem: { field: Field; text: string } | null;
  onChange: (line: FastLine) => void;
  onIsProduct: (product: Product) => void;
  onAnotherExpiry: () => void;
  onDetails: () => void;
  onCancel: () => void;
  onDone: () => void;
}

/** The line that is being typed. Every box says below it what helps to check it. */
export function FastLineCard({ line, lines, pricing, finder, problem, onChange, onIsProduct, onAnotherExpiry, onDetails, onCancel, onDone }: FastLineCardProps) {
  const { t, i18n } = useTranslation();
  const isNew = line.productId === null;
  const divided = isDivided(line);
  const similar = isNew ? sameProduct(finder, { name: line.name, barcode: line.barcode }, line.others)?.product : undefined;
  const left = missing(line, lines);
  const set = (field: Parameters<typeof change>[1], value: string | boolean) => onChange(change(line, field, value));
  const amount = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 3 });

  function quantityHint(): Hint {
    const { paid, free } = counted(line);
    const parts: string[] = [];
    if (line.wanted?.quantity) parts.push(t('{{quantity}} needed', { quantity: isolated(`${line.wanted.quantity} ${unitLabel(unitName(line, line.wanted.unit))}`) }));
    if (free) parts.push(t('{{n}} free', { n: free }));
    if (!parts.length && paid && line.unit === 'child') parts.push(`= ${isolated(formatQuantity(Math.round(packs(line) * packSize(line)), line.parentUnit, line.childUnit, packSize(line)))}`);
    return parts.length ? { text: parts.join(' · ') } : null;
  }
  function priceHint(): Hint {
    const last = line.known?.cost;
    const typed = Number(line.price) || 0;
    if (!last || !typed) return null;
    const before = line.unit === 'child' ? last / packSize(line) : last;
    if (Math.abs(typed - before) < 1) return { text: t('as last time') };
    if (typed > before * FAR_OFF || typed < before / FAR_OFF) return { text: t('Right? Last: {{amount}}', { amount: amount(before) }), tone: 'bad' };
    return { text: t('last {{amount}}', { amount: amount(before) }), tone: typed > before ? 'warn' : 'good' };
  }
  function expiryHint(): Hint {
    const iso = expiryOf(line);
    if (!iso) return /^(00|1[3-9]|[2-9]\d)/.test(line.expiry) ? { text: t('Month 01–12'), tone: 'bad' } : null;
    if (/\/20$/.test(line.expiry)) return null; // on its way to "06/2028"
    if (isExpired(iso)) return { text: t('Expired!'), tone: 'bad' };
    if (daysBetweenISO(todayLocalISO(), iso) <= SOON_DAYS) return { text: howFar(iso, i18n.language), tone: 'warn' };
    return { text: new Date(`${iso}T12:00`).toLocaleDateString(i18n.language === 'ar' ? 'ar-u-nu-latn' : 'en-GB', { month: 'short', year: 'numeric' }) };
  }
  const was = (now: number, before: number | null | undefined): Hint => (before && now && now !== before ? { text: t('was {{amount}}', { amount: amount(before) }), tone: 'warn' } : null);

  const pack = sellPrice(line, pricing);
  const small = smallPrice(line, pricing);
  const box = (field: Field) => ({
    id: fieldId(field), dir: 'ltr' as const, 'aria-describedby': `${fieldId(field)}-hint`, 'aria-invalid': problem?.field === field || undefined,
    className: cn('h-11 text-base font-medium rtl:text-end', problem?.field === field && 'border-destructive'),
  });
  const part = (field: Field, label: string, input: ReactNode, hint: Hint = null, className = '') => (
    <Labelled field={field} label={label} className={className} hint={problem?.field === field ? { text: t(problem.text), tone: 'bad' } : hint}>{input}</Labelled>
  );
  const money = (field: 'price' | 'amount' | 'sell' | 'small', value: string | number, step = 1) => (
    <Input {...box(field)} type="number" min={0} step={step} value={value || ''} onChange={(e) => set(field, e.target.value)} />
  );
  const units = [{ value: 'parent', label: unitLabel(line.parentUnit) }, ...(divided || line.unit === 'child' ? [{ value: 'child', label: unitLabel(line.childUnit) }] : [])];

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      onCancel();
      return;
    }
    const field = (e.target as HTMLElement).id.replace('fast-', '') as Field;
    if (e.key !== 'Enter' || !(field in AFTER)) return;
    e.preventDefault();
    for (let next = AFTER[field]; next; next = AFTER[next]) if (goTo(next)) return;
    onDone();
  }

  return (
    <section aria-label={line.name || t('New product')} onKeyDown={onKeyDown} className="rounded-md border border-primary/50 bg-primary/5 p-3">
      <div className="mb-2 flex h-8 items-center gap-2">
        <span className="flex h-6 min-w-6 items-center justify-center rounded-full bg-primary px-1.5 text-xs font-semibold text-primary-foreground">{lines.indexOf(line) + 1}</span>
        <h3 className="min-w-0 truncate text-base font-semibold">{isNew ? t('New product') : <bdi>{line.name}</bdi>}</h3>
        <span className="flex-1" />
        {!isNew && <Button size="sm" variant="ghost" className="gap-1.5" onClick={onAnotherExpiry}><CalendarPlus className="h-3.5 w-3.5" />{t('Part of it has another expiry')}</Button>}
        <Button size="sm" variant="ghost" className="gap-1.5" onClick={onDetails}><SlidersHorizontal className="h-3.5 w-3.5" />{t('More details')}</Button>
      </div>

      <div className="grid grid-cols-[minmax(0,1.8fr)_repeat(5,minmax(0,1fr))_minmax(0,0.8fr)] gap-x-3 gap-y-1">
        {isNew && (
          <>
            {part('name', t('Name'), (
              <Input {...box('name')} dir="auto" value={line.name} maxLength={60} autoComplete="off" onChange={(e) => set('name', e.target.value)} />
            ), similar ? { text: '' } : null, 'col-span-3')}
            <div className="col-span-2">
              <PlainLabel text={t('Comes in a')} />
              <div className="flex h-11 rounded-md border border-input">
                <UnitChoice
                  className="w-full" label={t('Comes in a')} value={line.parentUnit} onChange={(unit) => set('parentUnit', unit)}
                  options={[...new Set([...PACKS, ...UNIT_NAMES, line.parentUnit])].map((unit) => ({ value: unit, label: unitLabel(unit) }))}
                />
              </div>
            </div>
            {line.childUnit ? part('per', t('In one {{unit}}', { unit: unitLabel(line.parentUnit) }), (
              <div className={cn('flex h-11 rounded-md border border-input', problem?.field === 'per' && 'border-destructive')}>
                <Input {...box('per')} className="h-full min-w-0 flex-1 border-0 text-base font-medium shadow-none" type="number" min={1} step={1} value={line.per} onChange={(e) => set('per', e.target.value)} />
                <UnitChoice
                  className="border-s" label={t('Small Unit')} value={line.childUnit} onChange={(unit) => set('childUnit', unit)}
                  options={[...new Set([...SMALL, line.childUnit])].map((unit) => ({ value: unit, label: unitLabel(unit) }))}
                />
              </div>
            ), null, 'col-span-2') : <div className="col-span-2" />}
            {similar && (
              <div className="col-span-7 -mt-4 mb-1 flex min-h-9 flex-wrap items-center gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-1 text-sm">
                <span>{t('You already have')} <b><bdi>{similar.name}</bdi></b></span>
                <Button size="sm" onClick={() => onIsProduct(similar)}>{t('It is this one')}</Button>
                <Button size="sm" variant="ghost" onClick={() => onChange({ ...line, others: [...line.others, similar.id] })}>{t('No, it is another product')}</Button>
              </div>
            )}
          </>
        )}
        {part('quantity', t('Quantity'), (
          <div className={cn('flex h-11 rounded-md border border-input focus-within:border-ring', problem?.field === 'quantity' && 'border-destructive')}>
            <Input {...box('quantity')} className="h-full min-w-0 flex-1 rounded-e-none border-0 text-base font-medium shadow-none rtl:text-end" inputMode="numeric" autoComplete="off" title={t('With free ones: 20+2')} value={line.quantity} onChange={(e) => set('quantity', e.target.value)} />
            <UnitChoice className="border-s" label={t('Unit')} value={line.unit} options={units} onChange={(unit) => set('unit', unit)} />
          </div>
        ), quantityHint())}
        {part('price', t('Price per {{unit}}', { unit: unitLabel(unitName(line)) }), money('price', line.price, 0.001), priceHint())}
        {part('expiry', t('Expiry'), (
          <Input {...box('expiry')} inputMode="numeric" autoComplete="off" placeholder={t('MM/YY')} value={line.expiry} onChange={(e) => set('expiry', typedExpiry(e.target.value))} />
        ), expiryHint())}
        {part('amount', t('Amount'), money('amount', amountOf(line)))}
        {part('sell', t('You sell a {{unit}}', { unit: unitLabel(line.parentUnit) }), money('sell', pack), pack && pack < packCost(line) ? { text: t('below cost'), tone: 'bad' } : was(pack, line.known?.price))}
        {divided ? part('small', t('You sell a {{unit}}', { unit: unitLabel(line.childUnit) }), money('small', small), was(small, line.known?.small)) : <div />}
        {part('margin', t('Margin %'), (
          <Input {...box('margin')} type="number" step={1} disabled={!packCost(line)} value={marginOf(line, pricing) ?? ''} onChange={(e) => set('margin', e.target.value)} />
        ))}
      </div>

      <div className="flex min-h-9 items-center gap-3">
        {left && (
          <label className="flex cursor-pointer items-center gap-2 text-sm">
            <input type="checkbox" className="h-4 w-4 accent-primary" checked={line.keep} onChange={(e) => set('keep', e.target.checked)} />
            {t('Keep {{quantity}} on the list', { quantity: isolated(`${left.quantity} ${unitLabel(unitName(line, left.unit))}`) })}
          </label>
        )}
        <span className="flex-1" />
        <Button variant="outline" onClick={onCancel}>{t('Cancel')}</Button>
        <Button className="min-w-24 gap-1.5" onClick={onDone}><Check className="h-4 w-4" />{t('Done')}</Button>
      </div>
    </section>
  );
}

const PlainLabel = ({ text, id, htmlFor }: { text: string; id?: string; htmlFor?: string }) => (
  <label id={id} htmlFor={htmlFor} className="block h-5 truncate text-xs text-muted-foreground" title={text}>{text}</label>
);

function Labelled({ field, label, hint, className, children }: { field: Field; label: string; hint: Hint; className?: string; children: ReactNode }) {
  const key = useId();
  return (
    <div className={cn('min-w-0', className)}>
      <PlainLabel id={key} htmlFor={fieldId(field)} text={label} />
      {children}
      <p id={`${fieldId(field)}-hint`} title={hint?.text} className={cn('h-5 truncate pt-0.5 text-xs text-muted-foreground', hint?.tone && TONES[hint.tone])}>{hint?.text}</p>
    </div>
  );
}
