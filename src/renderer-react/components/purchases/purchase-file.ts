/** Reading an invoice file, as "Export" of a purchase writes it (PurchaseDetailDialog). */
import { nextBatchNumber } from '@/lib/batch-number';
import { newLine, readExpiry, type ImportItem } from './lines';
import { newInstallment, type PurchaseDetails } from './purchase-details';

interface PurchaseFile {
  _type: 'pharmasys_purchase';
  supplier_name?: string | null;
  invoice_reference?: string | null;
  purchase_date?: string;
  alert_days_before?: number;
  notes?: string | null;
  items?: Array<{
    product_name?: string; generic_name?: string; category_name?: string; usage_instructions?: string;
    parent_unit?: string; child_unit?: string; conversion_factor?: number;
    quantity?: number; cost_per_parent?: number; selling_price_parent?: number; selling_price_child?: number;
    expiry_date?: string;
  }>;
  payment_plan?: { type?: string; installments?: Array<{ due_date?: string; amount?: number }> };
}

/** What a file holds; null for a file of another kind. Throws when it isn't readable at all. */
export function readPurchaseFile(text: string): { lines: ImportItem[]; details: Partial<PurchaseDetails>; supplierName: string | null } | null {
  const file = JSON.parse(text) as PurchaseFile | null;
  if (file?._type !== 'pharmasys_purchase') return null;
  const lines = (file.items ?? []).map(item => newLine({
    name: item.product_name ?? '',
    genericName: item.generic_name ?? '',
    expiryDate: readExpiry(item.expiry_date ?? ''),
    parentUnit: item.parent_unit ?? 'Unit',
    childUnit: item.child_unit ?? '',
    convFactor: item.conversion_factor ?? 1,
    quantity: item.quantity ?? 0,
    costPerParent: item.cost_per_parent ?? 0,
    sellPrice: item.selling_price_parent ?? 0,
    sellPriceChild: item.selling_price_child ?? 0,
    batchNumber: nextBatchNumber(),
    categoryName: item.category_name ?? '',
    usageInstructions: item.usage_instructions ?? '',
  }));

  const details: Partial<PurchaseDetails> = {};
  if (file.invoice_reference) details.invoiceRef = file.invoice_reference;
  if (file.purchase_date) details.purchaseDate = file.purchase_date;
  if (file.alert_days_before !== undefined) details.alertDays = file.alert_days_before;
  if (file.notes) details.notes = file.notes;
  if (file.payment_plan?.type === 'installments' && file.payment_plan.installments?.length) {
    details.paymentType = 'installments';
    details.installments = file.payment_plan.installments.map(i => newInstallment({ dueDate: i.due_date ?? '', amount: i.amount ?? 0 }));
  }
  return { lines, details, supplierName: file.supplier_name ?? null };
}
