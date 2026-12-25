import { useTranslation } from 'react-i18next';
import { Bar, BarChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { ProfitDay } from '@/api/types';
import { formatAmount } from '@/lib/utils';

const SALES = 'hsl(var(--chart-1))';
const LEFT = 'hsl(var(--chart-2))';

/** 1,500,000 as "1.5M", so that the axis stays narrow. */
function short(value: number): string {
  const abs = Math.abs(value);
  const cut = (n: number) => String(Math.round(n * 10) / 10);
  return abs >= 1_000_000 ? `${cut(value / 1_000_000)}M` : abs >= 10_000 ? `${cut(value / 1_000)}K` : formatAmount(value);
}

/** What was sold and what is left of it, day by day or month by month. */
export function ProfitChart({ steps, name }: { steps: ProfitDay[]; name: (date: string) => string }) {
  const { t, i18n } = useTranslation();
  const isRtl = i18n.dir() === 'rtl';
  const series = [{ key: 'sales', label: t('Sales'), color: SALES }, { key: 'left', label: t('Left'), color: LEFT }] as const;

  return (
    <div>
      <ul className="mb-2 flex gap-5 text-sm text-muted-foreground">
        {series.map(({ key, label, color }) => (
          <li key={key} className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: color }} aria-hidden />{label}</li>
        ))}
      </ul>
      {/* The letters of the axes are placed as in a text from left to right; [direction] because the page sets it on every box */}
      <div className="[&_.recharts-wrapper]:![direction:ltr] [&_svg]:![direction:ltr]">
        <ResponsiveContainer width="100%" height={230}>
          <BarChart data={steps} margin={{ top: 4, right: 0, left: 0, bottom: 0 }} barGap={2} barCategoryGap="18%">
            <CartesianGrid stroke="hsl(var(--border))" vertical={false} />
            <XAxis dataKey="date" tickFormatter={(date: string) => (date.length > 7 ? name(date).slice(0, 5) : name(date))} tick={{ fontSize: 12, fill: 'hsl(var(--muted-foreground))' }} tickLine={false} axisLine={false} minTickGap={14} reversed={isRtl} />
            <YAxis tickFormatter={short} tick={{ fontSize: 12, fill: 'hsl(var(--muted-foreground))' }} tickLine={false} axisLine={false} width={48} orientation={isRtl ? 'right' : 'left'} />
            <ReferenceLine y={0} stroke="hsl(var(--muted-foreground))" strokeOpacity={0.6} />
            <Tooltip
              cursor={{ fill: 'hsl(var(--muted))', fillOpacity: 0.6 }}
              content={({ active, payload }) => {
                const step = payload?.[0]?.payload as ProfitDay | undefined;
                if (!active || !step) return null;
                return (
                  <div dir={isRtl ? 'rtl' : 'ltr'} className="rounded-md border bg-popover px-3 py-2 text-sm shadow-md">
                    <p className="text-muted-foreground">{name(step.date)}</p>
                    {series.map(({ key, label, color }) => (
                      <p key={key} className="flex items-center gap-2">
                        <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: color }} aria-hidden />{label}
                        <b className="ms-auto ps-4 tabular-nums" dir="ltr">{formatAmount(step[key])}</b>
                      </p>
                    ))}
                    {step.returned > 0 && <p className="flex items-center gap-2 text-muted-foreground"><span className="w-2.5" />{t('Returns')}<b className="ms-auto ps-4 tabular-nums" dir="ltr">{formatAmount(step.returned)}</b></p>}
                  </div>
                );
              }}
            />
            {series.map(({ key, color }) => <Bar key={key} dataKey={key} fill={color} maxBarSize={22} radius={[3, 3, 0, 0]} isAnimationActive={false} />)}
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
