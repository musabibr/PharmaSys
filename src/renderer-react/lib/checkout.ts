import type { CreateTransactionInput, PaymentMethod } from '../../core/types/models';
import { cartTotals, type CartItem } from '@/stores/cart.store';

/** What the cashier filled in at checkout, in whole SDG. 0 or missing means left empty. */
export interface CheckoutForm {
  paymentMethod: PaymentMethod;
  /** Discount on the whole sale, on top of the line discounts. */
  extraDiscount: number;
  cashReceived?: number;
  /** Mixed payment: the part paid by bank. */
  bankAmount?: number;
  /** Bank transfer: what arrived. Anything above the total is handed back in cash. */
  bankReceived?: number;
  bankName?: string;
  referenceNumber?: string;
  /** The transfer has paid for something else already, and pays for this, too. */
  transferConfirmed?: boolean;
  customerName?: string;
  customerPhone?: string;
  notes?: string;
  adminOverride?: boolean;
}

/** The sale exactly as the till sends it. The server refuses it unless it adds up to `total_amount`. */
export function buildSale(items: CartItem[], form: CheckoutForm, cartId?: string): CreateTransactionInput {
  const { net } = cartTotals(items);
  const total = net - form.extraDiscount;
  const sale: CreateTransactionInput = {
    transaction_type: 'sale',
    cart_id: cartId,
    // The lines carry their own discounts, so only the extra discount is sent
    // here. Sending both took every line discount off twice.
    subtotal: net,
    discount_amount: form.extraDiscount,
    total_amount: total,
    payment_method: form.paymentMethod,
    customer_name: form.customerName?.trim() || undefined,
    customer_phone: form.customerPhone?.trim() || undefined,
    notes: form.notes?.trim() || undefined,
    items: items.map((item) => ({
      product_id: item.product_id,
      quantity: item.quantity,
      unit_type: item.unit_type,
      unit_price: item.unit_price,
      discount_percent: item.discount_percent,
      conversion_factor: item.conversion_factor,
    })),
  };

  if (form.paymentMethod === 'cash') {
    sale.cash_tendered = form.cashReceived || total;
    return sale;
  }

  const bankName = form.bankName ?? '';
  const reference = form.referenceNumber?.trim() ?? '';
  sale.bank_name = bankName;
  sale.reference_number = reference;
  sale.transfer_confirmed = form.transferConfirmed || undefined;
  if (form.paymentMethod === 'mixed') {
    const bank = form.bankAmount ?? 0;
    sale.cash_tendered = total - bank;
    sale.payment = { cash: total - bank, bank };
  } else if (form.bankReceived && form.bankReceived > total) {
    const handedBack = form.bankReceived - total;
    sale.bank_received_amount = form.bankReceived;
    sale.cash_exchange = {
      bank_name: bankName,
      reference_number: reference,
      bank_amount: handedBack,
      cash_amount: handedBack,
      admin_override: form.adminOverride,
    };
  }
  return sale;
}
