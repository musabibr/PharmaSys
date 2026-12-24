import type {
  PurchaseOrderRepository, PurchaseOrder, PurchaseOrderItem, PurchaseOrderFilters, PurchaseOrderStatus, ReceiptStatus,
} from '../repositories/sql/purchase-order.repository';
import type { PaginatedResult } from '../types/models';
import { Validate } from '../common/validation';
import { NotFoundError } from '../types/errors';

export type { PurchaseOrder, PurchaseOrderItem, PurchaseOrderFilters, PurchaseOrderStatus, ReceiptStatus };

export interface PurchaseOrderDetail extends PurchaseOrder {
  /** How far invoices have filled the order. */
  receipt_status: ReceiptStatus;
  /** What people see: draft, sent, partially received, received, closed, cancelled. */
  display_status: 'draft' | 'sent' | 'partially_received' | 'received' | 'closed' | 'cancelled';
  items: PurchaseOrderItem[];
  purchases: Array<{ id: number; purchase_number: string; invoice_reference: string | null; purchase_date: string; total_amount: number }>;
  /** Lines where the invoice differs from the order (quantity short or over, cost changed by more than 1%). */
  discrepancies: Array<{ product_id: number; product_name: string; ordered: number; received: number; expected_cost_parent: number | null; invoiced_cost_parent: number | null; kind: 'short' | 'over' | 'cost' }>;
}

/**
 * The orders of earlier versions, which went to one supplier each. New ones
 * aren't made: what is needed is on the order list. These can be looked up.
 */
export class PurchaseOrderService {
  constructor(private readonly repo: PurchaseOrderRepository) {}

  async list(filters: PurchaseOrderFilters = {}): Promise<PaginatedResult<PurchaseOrder & { display_status: PurchaseOrderDetail['display_status'] }>> {
    if (filters.status !== undefined) Validate.enum(filters.status, ['draft', 'sent', 'closed', 'cancelled'] as const, 'Status');
    const page = await this.repo.list(filters);
    return { ...page, data: page.data.map(po => ({ ...po, display_status: displayStatus(po) })) };
  }

  async getById(id: number): Promise<PurchaseOrderDetail> {
    Validate.id(id, 'Purchase order');
    const po = await this.repo.getById(id);
    if (!po) throw new NotFoundError('Purchase order', id);
    const [items, purchases] = await Promise.all([this.repo.getItems(id), this.repo.getLinkedPurchases(id)]);
    const discrepancies: PurchaseOrderDetail['discrepancies'] = [];
    if (purchases.length > 0) {
      for (const i of items) {
        const received = i.received_quantity ?? 0;
        const base = { product_id: i.product_id, product_name: i.product_name ?? '', ordered: i.quantity, received, expected_cost_parent: i.expected_cost_parent, invoiced_cost_parent: i.invoiced_cost_parent ?? null };
        if (received > i.quantity) discrepancies.push({ ...base, kind: 'over' });
        else if ((po.status === 'closed' || receiptStatus(po) === 'complete' || received > 0) && received < i.quantity) discrepancies.push({ ...base, kind: 'short' });
        if (received > 0 && i.expected_cost_parent && i.invoiced_cost_parent
          && Math.abs(i.invoiced_cost_parent - i.expected_cost_parent) > i.expected_cost_parent * 0.01) {
          discrepancies.push({ ...base, kind: 'cost' });
        }
      }
    }
    return { ...po, receipt_status: receiptStatus(po), display_status: displayStatus(po), items, purchases, discrepancies };
  }
}

function receiptStatus(po: PurchaseOrder): ReceiptStatus {
  const ordered = po.ordered_units ?? 0;
  const received = po.received_units ?? 0;
  return received <= 0 ? 'none' : received >= ordered ? 'complete' : 'partial';
}

function displayStatus(po: PurchaseOrder): PurchaseOrderDetail['display_status'] {
  if (po.status !== 'sent') return po.status;
  const r = receiptStatus(po);
  return r === 'complete' ? 'received' : r === 'partial' ? 'partially_received' : 'sent';
}

