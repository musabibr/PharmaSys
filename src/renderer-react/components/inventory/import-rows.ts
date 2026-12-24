/** The rows of an import file: reading them, matching them to products, and what is sent for them. */
import type { BulkCreateProductInput, CreatePurchaseItemInput, ImportedRow, Product } from '@/api/types';
import { expiryFromCell, numberFromCell, rowNumber } from '@/lib/spreadsheet';
import { isCanonicalISODate, todayLocalISO } from '../../../core/common/dates';
import type { Likeness } from '../../../core/common/product-names';
import { keptUnits, nameKey, productFinder, restateLine, sameUnit, unitKey, usualPrices, type Units } from '../../../core/common/purchase-match';
import { matchColumns } from './productIeSchema';

type Translate = (text: string, values?: Record<string, unknown>) => string;

/** What to do with a product that exists already: add the row's stock, replace its details and price, or both. */
export type ImportAction = 'stock' | 'update' | 'both';

export interface ImportRow {
  /** Its number in Excel. */
  number: number;
  name: string;
  genericName: string;
  category: string;
  barcode: string;
  instructions: string;
  /** What its quantities, cost and prices count: the file's units, or the product's where it gives none. */
  units: Units;
  /** null when the file doesn't say. */
  minStock: number | null;
  batchNumber: string;
  expiryDate: string;
  packs: number;
  smallUnits: number;
  cost: number;
  /** 0 when the file has no price. */
  sellPrice: number;
  sellPriceChild: number;
  /** The product the row is, by barcode or name; null for a new one. */
  product: Product | null;
  /** A product with nearly the same name, for somebody to say whether it is this one. */
  alike: { product: Product; reason: Likeness } | null;
  /** The answer; null as long as there is none. */
  isAlike: boolean | null;
  /** The row anew, as this product or as a new one. */
  as: (product: Product | null) => ImportRow;
  errors: string[];
  /** What is wrong with its stock, when that is added. */
  stockErrors: string[];
  selected: boolean;
  /** Only counts with a product. */
  action: ImportAction;
}

const updates = (row: ImportRow): boolean => !!row.product && row.action !== 'stock';

export const addsStock = (row: ImportRow): boolean => (row.packs > 0 || row.smallUnits > 0) && !(row.product && row.action === 'update');

export const errorsOf = (row: ImportRow): string[] => (addsStock(row) ? [...row.errors, ...row.stockErrors] : row.errors);

export const isImported = (row: ImportRow): boolean => row.selected && errorsOf(row).length === 0;

/** Nobody has said yet whether it is the product it looks like. */
export const isOpen = (row: ImportRow): boolean => !!row.alike && row.isAlike === null;

/** The row with an answer to that, or with the question open again. */
export function answerRow(row: ImportRow, isAlike: boolean | null): ImportRow {
  if (!row.alike) return row;
  return { ...row.as(isAlike ? row.alike.product : null), isAlike, selected: row.selected, action: row.action };
}

/** The row's stock in small units. */
export const baseQuantity = (row: ImportRow): number => Math.round(row.packs * row.units.convFactor + row.smallUnits);

const unitsOf = (product: Product): Units => ({
  parentUnit: product.parent_unit, childUnit: product.child_unit ?? '', convFactor: product.conversion_factor || 1,
});

/** What the file leaves out about units is as the product has it, unless the file counts in another unit. */
function unitsOfRow(file: { parentUnit: string; childUnit: string; packSize: number | null }, product: Product | null): Units {
  const own = product && unitsOf(product);
  if (own && (['', 'unit'].includes(unitKey(file.parentUnit)) || sameUnit(file.parentUnit, own.parentUnit))) {
    return { parentUnit: own.parentUnit, childUnit: file.childUnit || own.childUnit, convFactor: file.packSize ?? own.convFactor };
  }
  return { parentUnit: file.parentUnit || 'Unit', childUnit: file.childUnit, convFactor: file.packSize ?? 1 };
}

/** The rows of a sheet, without the blank ones; null when no column holds product names. */
export function readRows(sheet: Array<Record<string, unknown>>, products: Product[], action: ImportAction, t: Translate): ImportRow[] | null {
  const columns = matchColumns(Object.keys(sheet[0] ?? {}));
  if (!columns.name) return null;
  const { exact, likely } = productFinder(products);

  const read = (cells: Record<string, unknown>, index: number, known?: Product | null): ImportRow => {
    const text = (id: string) => String(cells[columns[id]] ?? '').trim();
    const errors: string[] = [];
    const number = (id: string): number | null => {
      const value = numberFromCell(cells[columns[id]]);
      if (value === null || value >= 0) return value;
      const column = columns[id];
      errors.push(value < 0
        ? t('"{{column}}" cannot be negative', { column })
        : t('"{{value}}" in "{{column}}" is not a number', { value: text(id), column }));
      return null;
    };

    const name = text('name');
    if (!name) errors.push(t('Product name is required'));
    const barcode = text('barcode');
    const product = known === undefined ? exact({ name, barcode }) ?? null : known;
    const [alike = null] = (known === undefined && product) || !name ? [] : likely(name);

    const packSize = number('conversion_factor');
    if (packSize !== null && !(packSize >= 1 && Number.isInteger(packSize))) {
      errors.push(t('Conversion factor must be a whole number of at least 1'));
    }
    const units = unitsOfRow({ ...keptUnits(text('parent_unit'), text('child_unit')), packSize }, product);
    if (units.convFactor > 1 && !units.childUnit) errors.push(t('Small unit is required when conversion factor > 1'));

    const row: ImportRow = {
      number: rowNumber(cells, index), name, barcode, product, alike, isAlike: null, as: (other) => read(cells, index, other),
      units, errors, stockErrors: [], selected: true, action,
      genericName: text('generic_name'), category: text('category'), instructions: text('usage_instructions'),
      minStock: number('min_stock_level'),
      batchNumber: text('batch_number'), expiryDate: expiryFromCell(cells[columns.expiry_date]),
      packs: number('quantity') ?? 0, smallUnits: number('quantity_small') ?? 0,
      cost: number('cost_per_parent') ?? 0,
      sellPrice: Math.round(number('selling_price_parent') ?? 0), sellPriceChild: Math.round(number('selling_price_child') ?? 0),
    };

    const wrong = (error: string) => row.stockErrors.push(error);
    const base = row.packs * units.convFactor + row.smallUnits;
    if (row.smallUnits > 0 && units.convFactor <= 1) wrong(t('Conversion factor is required for a quantity in small units'));
    else if (Math.abs(base - Math.round(base)) > 0.05) wrong(t('Quantity must come to a whole number of units'));
    if (!row.expiryDate) wrong(t('Expiry date is required for stock'));
    else if (!isCanonicalISODate(row.expiryDate)) wrong(t('Invalid date format (use YYYY-MM-DD)'));
    else if (row.expiryDate < todayLocalISO()) wrong(t('Expiry date is in the past'));
    if (!(row.cost > 0)) wrong(t('Cost is required for stock'));
    return row;
  };
  const isBlank = (cells: Record<string, unknown>) => Object.values(columns).every((column) => !String(cells[column] ?? '').trim());
  return sheet.flatMap((cells, index) => (isBlank(cells) ? [] : [read(cells, index)]));
}

/** What a pack of the row will sell for: the file's price, or what the server makes of the cost. 0 without any stock to price. */
export function sellingPrice(row: ImportRow, markup: number): number {
  if (!addsStock(row)) return updates(row) && row.product!.total_stock_base ? row.sellPrice : 0;
  if (row.sellPrice > 0) return row.sellPrice;
  const now = row.product && restateLine(
    { quantity: 1, cost: 0, sellPrice: row.product.selling_price ?? 0, sellPriceChild: row.product.selling_price_child ?? 0 },
    unitsOf(row.product), row.units,
  );
  return usualPrices({ pack: now?.sellPrice, unit: now?.sellPriceChild }, row.cost, markup).pack;
}

/** The numbers of the rows that give a product another price than an earlier or later row does: the last one counts. */
export function priceConflicts(rows: ImportRow[]): Set<number> {
  const byProduct = new Map<number, ImportRow[]>();
  for (const row of rows) {
    if (isImported(row) && updates(row) && row.sellPrice > 0) byProduct.set(row.product!.id, [...(byProduct.get(row.product!.id) ?? []), row]);
  }
  return new Set([...byProduct.values()].filter((same) => same.some((row) => row.sellPrice !== same[0].sellPrice)).flat().map((row) => row.number));
}

const detailsOf = (row: ImportRow) => ({
  // What it is called in the shop stays: only another way of writing it is in the file.
  name: (row.isAlike && row.product?.name) || row.name,
  generic_name: row.genericName || undefined,
  usage_instructions: row.instructions || undefined,
  category_name: row.category || undefined,
  barcode: row.barcode || undefined,
  min_stock_level: row.minStock ?? undefined,
  parent_unit: row.units.parentUnit,
  child_unit: row.units.childUnit || undefined,
  conversion_factor: row.units.convFactor,
});

/** A row as the import takes it. */
export function importItem(row: ImportRow): BulkCreateProductInput {
  return {
    ...detailsOf(row),
    product_id: row.product?.id,
    ...(addsStock(row) && {
      batch_number: row.batchNumber || undefined, expiry_date: row.expiryDate,
      quantity_base: baseQuantity(row), cost_per_parent: row.cost,
    }),
    selling_price_parent: row.sellPrice || undefined,
    selling_price_child: row.sellPriceChild || undefined,
    ...(updates(row) ? { update: true } : { keep_other_prices: true }),
  };
}

/** A row with stock as a line of an invoice. */
export function invoiceLine(row: ImportRow): CreatePurchaseItemInput {
  const { parent_unit, child_unit, conversion_factor, ...details } = detailsOf(row);
  const goods = {
    quantity: row.packs + row.smallUnits / conversion_factor,
    cost_per_parent: row.cost, selling_price_parent: row.sellPrice, selling_price_child: row.sellPriceChild || undefined,
    expiry_date: row.expiryDate, batch_number: row.batchNumber || undefined, keep_other_prices: !updates(row),
  };
  if (!row.product) return { ...goods, new_product: { ...details, parent_unit, child_unit, conversion_factor } };
  const { generic_name, usage_instructions, category_name, barcode } = details;
  return {
    ...goods, generic_name, usage_instructions, category_name, barcode,
    product_id: row.product.id, line_units: { parent_unit, child_unit, conversion_factor },
  };
}

/** What to send for the rows. With an invoice, stock comes in as its lines, and what is left are products without stock and new details. */
export function planImport(rows: ImportRow[], withInvoice: boolean) {
  const onInvoice = (row: ImportRow) => withInvoice && addsStock(row);
  const items = rows.flatMap((row): Array<{ row: ImportRow; item: BulkCreateProductInput }> => {
    if (!onInvoice(row)) return [{ row, item: importItem(row) }];
    return updates(row) ? [{ row, item: { ...detailsOf(row), product_id: row.product?.id, update: true } }] : [];
  });
  return { invoiced: rows.filter(onInvoice), items };
}

export interface ImportReport {
  created: number;
  updated: number;
  batches: number;
  /** Rows of existing products that had no stock to add. */
  unchanged: number;
  failed: Array<{ row: number; message: string }>;
}

/** What became of the rows, once the server has answered for each item of the plan. */
export function reportOf({ invoiced, items }: ReturnType<typeof planImport>, results: ImportedRow[]): ImportReport {
  const seen = new Set<string>();
  const created = invoiced.filter((row) => !row.product).filter(({ name, barcode }) => {
    const isNew = !seen.has(nameKey(name)) && !seen.has(barcode);
    [nameKey(name), barcode].filter(Boolean).forEach((key) => seen.add(key));
    return isNew;
  });
  const report: ImportReport = { created: created.length, updated: 0, batches: invoiced.length, unchanged: 0, failed: [] };
  const updated = new Set<number | undefined>();
  results.forEach((result, i) => {
    const { row, item } = items[i];
    if (!result.success) {
      report.failed.push({ row: row.number, message: result.error ?? '' });
      return;
    }
    if (result.created) report.created++;
    else if (item.update) updated.add(result.id);
    else if (!item.quantity_base) report.unchanged++;
    if (item.quantity_base) report.batches++;
  });
  return { ...report, updated: updated.size };
}

/** One request for a whole file would be too big for the server, and one per row slow. */
const ROWS_PER_REQUEST = 100;

/** Send rows in parts. When a request fails, the rows from there on are reported with its message. */
export async function sendRows(
  items: BulkCreateProductInput[],
  send: (part: BulkCreateProductInput[]) => Promise<ImportedRow[]>,
  onProgress: (done: number) => void = () => {},
): Promise<ImportedRow[]> {
  const results: ImportedRow[] = [];
  while (results.length < items.length) {
    const rest = items.slice(results.length);
    try {
      results.push(...await send(rest.slice(0, ROWS_PER_REQUEST)));
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      return [...results, ...rest.map(({ name }) => ({ success: false, name, error }))];
    }
    onProgress(results.length);
  }
  return results;
}

/** Errors by message, each with its rows: "3–5, 9". */
export function groupErrors(errors: Array<{ row: number; message: string }>): Array<{ rows: string; message: string }> {
  const byMessage = new Map<string, number[]>();
  for (const { row, message } of errors) byMessage.set(message, [...(byMessage.get(message) ?? []), row]);
  return [...byMessage].map(([message, rows]) => {
    const ranges: Array<[number, number]> = [];
    for (const row of rows.sort((a, b) => a - b)) {
      const last = ranges[ranges.length - 1];
      if (last && row === last[1] + 1) last[1] = row;
      else ranges.push([row, row]);
    }
    return { rows: ranges.map(([from, to]) => (from === to ? `${from}` : `${from}–${to}`)).join(', '), message };
  });
}
