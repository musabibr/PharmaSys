/** How fast something sells, in words. */
import { formatQuantity, isolated } from './utils';

type Translate = (text: string, values?: Record<string, unknown>) => string;
interface Units { parent_unit: string; child_unit: string; conversion_factor: number }

/** "sells 2 Box a day", or a week or a month where a day would be less than one. */
export function paceText(daily: number, { parent_unit, child_unit, conversion_factor }: Units, t: Translate): string {
  const quantity = (base: number) => isolated(formatQuantity(Math.max(1, Math.round(base)), parent_unit, child_unit || parent_unit, conversion_factor));
  if (daily >= 1) return t('sells {{quantity}} a day', { quantity: quantity(daily) });
  if (daily * 7 >= 1) return t('sells {{quantity}} a week', { quantity: quantity(daily * 7) });
  return t('sells {{quantity}} a month', { quantity: quantity(daily * 30) });
}
