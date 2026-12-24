import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { cn, formatCurrency, parseCost, unitLabel } from '@/lib/utils';
import { priceFromMarkup } from '../../../core/common/batch-prices';
import { markupPct } from '../../../core/common/purchase-match';
import { typePrice, workOutPrices, type PriceField, type PriceRules, type TypedPrices } from './price-entry';

const wholePrice = (text: string) => Math.max(0, parseInt(text, 10) || 0);
const cost = (text: string) => Math.max(0, parseCost(text));

/** The markup of a price over its cost. Typing one sets the price. */
export function MarkupInput({ cost, price, onPrice, disabled, className }: {
  cost: number; price: number; onPrice: (price: number) => void; disabled?: boolean; className?: string;
}) {
  const { t } = useTranslation();
  // Kept as typed until the field is left: 25 % of a cost of 3 makes a price of 4, which is 33 %.
  const [typed, setTyped] = useState<string | null>(null);
  const markup = price > 0 ? markupPct(price, cost) : null;
  return (
    <Input
      type="number"
      step={1}
      value={typed ?? (markup === null ? '' : Math.round(markup))}
      onChange={(e) => {
        setTyped(e.target.value);
        const percent = Number(e.target.value);
        if (e.target.value && Number.isFinite(percent)) onPrice(Math.max(0, priceFromMarkup(cost, percent)));
      }}
      onBlur={() => setTyped(null)}
      placeholder="%"
      disabled={disabled || cost <= 0}
      title={t('Markup %')}
      aria-label={t('Markup %')}
      className={className}
    />
  );
}

/** How much a price earns, coloured by how that compares with the usual markup. */
export function MarginNote({ cost, price, usual, unit, className }: {
  cost: number; price: number; usual: number; unit?: string; className?: string;
}) {
  const { t } = useTranslation();
  const percent = Math.round(markupPct(price, cost) ?? 0);
  const colour = percent >= usual ? 'text-green-600' : percent >= usual / 2 ? 'text-yellow-600' : 'text-destructive';
  return (
    <span className={cn(colour, className)}>
      {t('Margin')}: {percent}% ({formatCurrency(price - cost)}{unit && ` ${t('profit per')} ${unit}`})
    </span>
  );
}

interface PriceFieldsProps {
  typed: TypedPrices;
  onChange: (typed: TypedPrices) => void;
  rules: PriceRules;
  parentUnit: string;
  childUnit: string;
  disabled?: boolean;
  /** Offers to link the price of a small unit to the pack's, so that typing one sets the other. */
  canLink?: boolean;
}

/** Cost and selling price of a pack and, if it is sold in parts, of a small unit. */
export function PriceFields({ typed, onChange, rules, parentUnit, childUnit, disabled, canLink }: PriceFieldsProps) {
  const { t } = useTranslation();
  const id = useId();
  const prices = workOutPrices(typed, rules);
  const linked = !!canLink && !typed.unitPrice;
  const pack = unitLabel(parentUnit, t, t('unit'));
  const small = unitLabel(childUnit, t, t('unit'));
  const change = (field: PriceField, amount: number) => onChange(typePrice(typed, field, amount, rules.packSize, linked));

  const amount = (field: PriceField, label: string, read: (text: string) => number, step: number, required = false) => (
    <Input
      id={`${id}-${field}`}
      type="number"
      min={0}
      step={step}
      value={prices[field] || ''}
      onChange={(e) => change(field, read(e.target.value))}
      placeholder={String(workOutPrices({ ...typed, [field]: undefined }, rules)[field])}
      disabled={disabled}
      aria-label={label}
      aria-required={required}
      className="flex-1"
    />
  );

  return (
    <>
      <div className="space-y-2">
        <Label htmlFor={`${id}-cost`}>{t('Cost (Base Unit)')} (SDG) <span className="text-destructive">*</span></Label>
        {amount('cost', t('Cost (Base Unit)'), cost, 0.001, true)}
      </div>

      <div className="space-y-2">
        <Label htmlFor={`${id}-price`}>{t('Selling Price (Base Unit)')} (SDG)</Label>
        <div className="flex gap-2">
          {amount('price', t('Selling Price (Base Unit)'), wholePrice, 1)}
          <MarkupInput className="w-20 shrink-0" cost={prices.cost} price={prices.price} disabled={disabled}
            onPrice={(price) => change('price', price)} />
        </div>
      </div>

      {rules.packSize > 1 && (
        <>
          <Separator />
          <div className="flex items-center justify-between">
            <p className="text-xs text-muted-foreground">
              {t('Small unit prices')} (1 {pack} = {rules.packSize} {small})
            </p>
            {canLink && (
              <label className="flex cursor-pointer select-none items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={linked}
                  onChange={(e) => onChange({ ...typed, unitPrice: e.target.checked ? undefined : prices.unitPrice || undefined })}
                  disabled={disabled}
                  className="h-3.5 w-3.5 rounded border-gray-300 accent-primary"
                />
                <span className="text-xs text-muted-foreground">{t('Link prices')}</span>
              </label>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor={`${id}-unitCost`}>{t('Cost (Small Unit)')} (SDG)</Label>
            {amount('unitCost', t('Cost (Small Unit)'), cost, 0.001)}
          </div>

          <div className="space-y-2">
            <Label htmlFor={`${id}-unitPrice`}>{t('Selling Price (Small Unit)')} (SDG)</Label>
            <div className="flex gap-2">
              {amount('unitPrice', t('Selling Price (Small Unit)'), wholePrice, 1)}
              <MarkupInput className="w-20 shrink-0" cost={prices.unitCost} price={prices.unitPrice} disabled={disabled}
                onPrice={(price) => change('unitPrice', price)} />
            </div>
          </div>
        </>
      )}

      {prices.cost > 0 && (
        <div className="space-y-1 rounded-lg bg-muted/50 px-4 py-2.5">
          <MarginNote className="block text-sm font-semibold" cost={prices.cost} price={prices.price} usual={rules.markup} unit={pack} />
          {prices.unitCost > 0 && (
            <MarginNote className="block text-xs font-semibold" cost={prices.unitCost} price={prices.unitPrice} usual={rules.markup} unit={small} />
          )}
        </div>
      )}
    </>
  );
}
