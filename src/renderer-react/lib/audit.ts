/**
 * How entries of the audit log are shown — the same on the audit page, in the
 * batch history and on a product's page. The names are in audit-labels.ts.
 */

import type { AuditEntry } from '@/api/types';
import { formatExpiryMMYY } from '@/lib/utils';
import { ACTION_LABELS, FIELD_LABELS, TABLE_LABELS, VALUE_LABELS } from './audit-labels';

type Translate = (text: string, values?: Record<string, unknown>) => string;
type Values = Record<string, unknown>;

export type AuditBadgeVariant = 'default' | 'secondary' | 'destructive' | 'outline' | 'success' | 'warning';

function parseValues(json: string | null): Values {
  if (!json) return {};
  try {
    const obj: unknown = JSON.parse(json);
    return obj && typeof obj === 'object' ? obj as Values : {};
  } catch { return {}; }
}

/** What an entry is about, by the name people know: "batch #412" tells nobody anything. */
export function resolveEntryName(entry: AuditEntry): string | null {
  if (entry.product_name) return entry.product_name;
  // A deleted batch can't be looked up any more, but its entry kept the name.
  const values = { ...parseValues(entry.old_values), ...parseValues(entry.new_values) };
  for (const key of ['product_name', 'transaction_number', 'purchase_number', 'po_number', 'username', 'name', 'key', 'filename', 'label']) {
    const value = values[key];
    if (typeof value === 'string' && value.trim()) return value;
  }
  return null;
}

/** some_name, someName or SOME_NAME → "Some Name", for what has no label. */
function humanize(code: string): string {
  return code
    .replace(/([a-z])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split('_')
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

export const actionLabel = (action: string): string => (ACTION_LABELS as Record<string, string>)[action] ?? humanize(action);
export const tableLabel = (table: string): string => TABLE_LABELS[table] ?? humanize(table);

/** The actions to filter by: every name once, with all the codes it stands for. */
export const ACTION_FILTERS: Array<{ label: string; codes: string[] }> = [
  ...Object.entries(ACTION_LABELS).reduce((byLabel, [code, label]) => byLabel.set(label, [...(byLabel.get(label) ?? []), code]), new Map<string, string[]>()),
].map(([label, codes]) => ({ label, codes }));

export function actionBadgeVariant(action: string): AuditBadgeVariant {
  if (action.startsWith('CREATE_') || action === 'RESTORE_BATCH') return 'success';
  if (action.startsWith('DELETE_') || action.startsWith('VOID_')) return 'destructive';
  if (action.startsWith('BULK_') || action === 'PROPAGATE_SELLING_PRICE' || action === 'CASCADE_CF_CHANGE') return 'warning';
  if (action.startsWith('UPDATE_') || action === 'REPORT_DAMAGE' || action === 'REVERSE_ADJUSTMENT') return 'secondary';
  if (action === 'LOGIN' || action === 'LOGOUT') return 'outline';
  return 'default';
}

/** Flags are recorded as true/false or 1/0. */
const isFlag = (key: string) => /^(is_|perm_|requires_)|Override$|_changed$|^(backdated|name_merged)$/.test(key);

/** Reads a value the way the rest of the app writes it. A list takes one line per entry. */
function valueText(key: string, value: unknown, t: Translate, products: ReadonlyMap<number, string>): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean' || (isFlag(key) && (value === 0 || value === 1))) return value ? t('Yes') : t('No');
  if (key === 'permissions_json' && typeof value === 'string') {
    try { return valueText('permissions', JSON.parse(value), t, products); } catch { return value; }
  }
  if (key === 'expiry' || key === 'expiry_date') return formatExpiryMMYY(String(value)) || t('No expiry');
  if (key === 'product_id') return products.get(Number(value)) ?? String(value);
  if (Array.isArray(value)) {
    const list = value.map((v) => valueText(key === 'product_ids' ? 'product_id' : key, v, t, products));
    return list.join(value.some((v) => v && typeof v === 'object') ? '\n' : ', ') || '—';
  }
  if (typeof value === 'object') {
    return Object.entries(value as Values)
      .filter(([, v]) => v !== null && v !== undefined)
      .map(([k, v]) => (k === 'product_id' && products.has(Number(v)) ? products.get(Number(v))! : `${t(fieldLabel(k))}: ${valueText(k, v, t, products)}`))
      .join(' · ');
  }
  return typeof value === 'string' && VALUE_LABELS[value] ? t(VALUE_LABELS[value]) : String(value);
}

const fieldLabel = (key: string): string => FIELD_LABELS[key] ?? humanize(key);

/** True when an entry holds product numbers that need their names to be readable. */
export const listsProducts = (entry: AuditEntry): boolean => /"product_ids?":/.test(`${entry.old_values}${entry.new_values}`);

export interface DiffField {
  key: string;
  label: string;
  oldValue: string;
  newValue: string;
  changed: boolean;
}

/** Everything an entry recorded, field by field, before and after. */
export function diffFields(entry: AuditEntry, t: Translate, products: ReadonlyMap<number, string> = new Map()): DiffField[] {
  const before = parseValues(entry.old_values);
  const after = parseValues(entry.new_values);
  // A deletion only has a before
  const keys = [...new Set([...Object.keys(after), ...Object.keys(before)])].filter((k) => k !== 'version');
  return keys.map((key) => {
    const oldValue = valueText(key, before[key], t, products);
    const newValue = valueText(key, after[key], t, products);
    return { key, label: t(fieldLabel(key)), oldValue, newValue, changed: key in before && oldValue !== newValue };
  });
}

/** What a change to many products did to one of them, for the history of that product. */
export function onlyProduct(entry: AuditEntry, productId: number): AuditEntry {
  const part = (json: string | null): string | null => {
    const values = parseValues(json);
    const list = values.products ?? values.items; // `items` in entries of earlier versions
    const own = Array.isArray(list) ? (list as Values[]).find((p) => Number(p?.product_id) === productId) : undefined;
    return own ? JSON.stringify({ ...own, product_id: undefined }) : null;
  };
  const after = entry.record_id === null ? part(entry.new_values) : null;
  return after ? { ...entry, old_values: part(entry.old_values), new_values: after } : entry;
}

/** The fields an entry touched, for a table cell; the values are in the details. */
export function summarizeFieldNames(entry: AuditEntry, t: Translate): string {
  const names = [...new Set(diffFields(entry, t).map((f) => f.label))];
  return names.length > 3 ? `${names.slice(0, 3).join(', ')} +${names.length - 3}` : names.join(', ');
}

export function formatDateTime(dateStr: string): string {
  try {
    const d = new Date(dateStr);
    return d.toLocaleDateString() + ' ' + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch {
    return dateStr;
  }
}
