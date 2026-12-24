import { useId, useState, type ReactNode } from 'react';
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
  const markup = price > 0 ? markupPct(price, cost) : null;
  return (
    <Input
      type="number"
      step={1}
      value={markup === null ? '' : Math.round(markup)}
      onChange={(e) => {
        if (e.target.value) onPrice(Math.max(0, priceFromMarkup(cost, Number(e.target.value))));
      }}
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
  const pack = unitLabel(parentUnit, 'unit');
  const small = unitLabel(childUnit, 'unit');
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

interface BriefPricesProps extends Omit<PriceFieldsProps, 'canLink'> {
  /** What a pack of the product normally sells for. */
  usual?: number;
  /** Costs are only for those who may see them. */
  withCost: boolean;
}

/** What a pack costs and sells for. The amounts of a small unit follow, unless somebody wants to set them. */
export function BriefPrices({ typed, onChange, rules, parentUnit, childUnit, disabled, usual, withCost }: BriefPricesProps) {
  const { t } = useTranslation();
  const id = useId();
  const [small, setSmall] = useState(!!typed.unitPrice || !!typed.unitCost);
  const prices = workOutPrices(typed, rules);
  const units = { pack: unitLabel(parentUnit, 'unit'), small: unitLabel(childUnit, 'unit') };
  const sold = rules.packSize > 1;

  const box = (field: PriceField, label: string, note?: ReactNode) => (
    <div>
      <Label htmlFor={`${id}-${field}`} className="mb-1.5 block">{label}</Label>
      <Input
        id={`${id}-${field}`}
        type="number"
        min={0}
        step={field === 'cost' || field === 'unitCost' ? 0.001 : 1}
        value={prices[field] || ''}
        onChange={(e) => onChange(typePrice(typed, field, (field === 'cost' || field === 'unitCost' ? cost : wholePrice)(e.target.value), rules.packSize))}
        disabled={disabled}
      />
      {note && <p className="mt-1.5 text-xs text-muted-foreground">{note}</p>}
    </div>
  );

  return (
    <>
      {withCost && box('cost', t('Cost per {{unit}}', { unit: units.pack }))}
      {box('price', t('Price per {{unit}}', { unit: units.pack }), (
        <>
          {usual ? <span className="block">{prices.price === usual ? t('This is the usual price') : t('The usual price is {{price}}', { price: formatCurrency(usual) })}</span> : null}
          {withCost && prices.cost > 0 && prices.price > 0 && <MarginNote cost={prices.cost} price={prices.price} usual={rules.markup} unit={units.pack} />}
        </>
      ))}
      {sold && small && (
        <>
          {withCost && box('unitCost', t('Cost per {{unit}}', { unit: units.small }))}
          {box('unitPrice', t('Price per {{unit}}', { unit: units.small }))}
        </>
      )}
      {sold && !small && prices.unitPrice > 0 && (
        <p className="col-span-full text-xs text-muted-foreground">
          {t('One {{unit}} then sells for {{price}}.', { unit: units.small, price: formatCurrency(prices.unitPrice) })}{' '}
          <button type="button" className="text-primary underline-offset-2 hover:underline" onClick={() => setSmall(true)}>{t('Set it yourself')}</button>
        </p>
      )}
    </>
  );
}
