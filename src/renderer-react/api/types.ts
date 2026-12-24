import type { Batch, BulkCreateProductInput, CreateBatchInput, ImportedRow, UpdateBatchInput } from '../../core/types/models';
export type { Batch, BulkCreateProductInput, ImportedRow };

// ─── Domain types (public-facing subset from core/types/models.ts) ──────────
// These are duplicated from the backend to decouple the Vite build pipeline.

export type UserRole = 'admin' | 'pharmacist' | 'cashier';
export type BatchStatus = 'active' | 'quarantine' | 'sold_out';
export type TransactionType = 'sale' | 'return' | 'void';
export type PaymentMethod = 'cash' | 'bank_transfer' | 'mixed';
export type ShiftStatus = 'open' | 'closed';
export type AdjustmentType = 'damage' | 'expiry' | 'correction';

// ─── Product purchase lookup ───
export interface ProductPurchaseHistoryFilters {
  start_date?: string;
  end_date?: string;
  supplier_id?: number;
  payment_status?: 'unpaid' | 'partial' | 'paid';
  in_stock_only?: boolean;
  limit?: number;
}

export interface ProductPurchaseLine {
  purchase_item_id: number;
  purchase_id: number;
  purchase_number: string;
  invoice_reference: string | null;
  purchase_date: string;
  supplier_id: number | null;
  supplier_name: string | null;
  payment_status: 'unpaid' | 'partial' | 'paid';
  entered_by: string | null;
  quantity_received: number;
  bonus_qty: number;
  conversion_factor: number;
  cost_per_parent: number;
  discount_pct: number;
  line_total: number;
  allocated_adjustment: number;
  effective_cost_per_parent: number;
  selling_price_parent: number;
  batch_id: number | null;
  batch_number: string | null;
  expiry_date: string | null;
  shelf_life_days: number | null;
  batch_remaining_base: number | null;
  batch_status: string | null;
  source_name: string | null;
  previous_cost: number | null;
  change_pct: number | null;
}

export interface SupplierCostComparison {
  supplier_id: number | null;
  supplier_name: string | null;
  lines: number;
  received: number;
  spend: number;
  last_cost: number;
  last_effective_cost: number;
  last_date: string;
  age_days: number;
  avg_effective_cost: number;
  lowest_effective_cost: number;
  gap_to_cheapest_pct: number;
  is_cheapest: boolean;
}

export interface ProductPurchaseHistory {
  product: {
    id: number; name: string; generic_name: string | null; barcode: string | null;
    parent_unit: string | null; child_unit: string | null; conversion_factor: number;
    on_hand_base: number; selling_price: number; is_active: number;
  };
  summary: {
    invoices: number; suppliers: number; lines: number; quantity: number; bonus: number; received: number;
    spend: number; stock_cost: number; first_date: string | null; last_date: string | null;
    last_cost: number | null; last_effective_cost: number | null; avg_effective_cost: number | null;
    lowest_effective_cost: number | null; lowest_cost_date: string | null;
    change_since_first_pct: number | null; margin_at_current_price_pct: number | null;
  };
  suppliers: SupplierCostComparison[];
  lines: ProductPurchaseLine[];
  parked: Array<{ pending_item_id: number; purchase_id: number; purchase_number: string; purchase_date: string; supplier_name: string | null; raw_data: string }>;
}

// ─── Bulk price update ───
export interface BulkPriceUpdateOptions {
  /** D3: named 'markup_over_cost' — the formula is a markup on cost, not a margin. */
  mode: 'markup_over_cost' | 'increase_current';
  percent: number;
  rounding: 1 | 50 | 100;
  exclude_product_ids?: number[];
  exclude_category_ids?: number[];
}
export interface BulkPriceUpdatePreviewRow {
  product_id: number;
  product_name: string;
  category_name: string | null;
  conversion_factor: number;
  basis_cost: number;
  current_sell: number;
  new_sell_parent: number;
  new_sell_child: number;
  change_pct: number;
}
export interface BulkPriceUpdateResult {
  updatedProducts: number;
  updatedBatches: number;
}
export interface ManualPriceUpdateItem {
  product_id: number;
  selling_price_parent: number;
  selling_price_child?: number | null;
}

export interface InventoryAdjustment {
  id: number;
  product_id: number;
  batch_id: number;
  quantity_base: number;
  reason: string | null;
  type: AdjustmentType;
  user_id: number;
  created_at: string;
  product_name?: string;
  batch_number?: string;
  username?: string;
}

export interface User {
  id: number;
  username: string;
  full_name: string;
  role: UserRole;
  perm_finance: number;
  perm_inventory: number;
  perm_reports: number;
  permissions_json: string | null;
  is_active: number;
  must_change_password: number;
  created_at: string;
  updated_at: string;
}

export interface Category {
  id: number;
  name: string;
}

export interface Product {
  id: number;
  name: string;
  generic_name: string | null;
  category_id: number;
  category_name?: string;
  barcode: string | null;
  parent_unit: string;
  child_unit: string;
  conversion_factor: number;
  min_stock_level: number;
  requires_expiry: number;
  usage_instructions: string | null;
  is_active: number;
  created_at: string;
  updated_at: string;
  total_stock_base?: number;
  /** Effective parent selling price from FIFO batch (override > base) */
  selling_price?: number;
  /** Effective child selling price from FIFO batch (override > base) */
  selling_price_child?: number;
}

export interface Transaction {
  id: number;
  transaction_number: string;
  user_id: number;
  username?: string;
  shift_id: number | null;
  transaction_type: TransactionType;
  subtotal: number;
  discount_amount: number;
  tax_amount: number;
  total_amount: number;
  payment_method: PaymentMethod | null;
  bank_name: string | null;
  reference_number: string | null;
  cash_tendered: number;
  // Raw amount physically handed over for a cash sale (receipt "change given"
  // display). cash_tendered is clamped to total_amount (cash retained).
  cash_received: number | null;
  customer_name: string | null;
  customer_phone: string | null;
  notes: string | null;
  parent_transaction_id: number | null;
  is_voided: number;
  voided_at: string | null;
  voided_by: number | null;
  void_reason: string | null;
  created_at: string;
  items?: TransactionItem[];
  returned_amount?: number;
  returns?: Transaction[];
  cash_exchange?: CashExchange;
}

export interface CashExchange {
  id: number;
  linked_transaction_id: number | null;
  shift_id: number | null;
  user_id: number;
  bank_name: string;
  reference_number: string;
  bank_amount: number;
  cash_amount: number;
  customer_name: string | null;
  customer_phone: string | null;
  notes: string | null;
  created_at: string;
  username?: string;
  transaction_number?: string | null;
  linked_transaction_is_voided?: number | null;
  transaction_customer_name?: string | null;
  transaction_customer_phone?: string | null;
}

export interface CreateCashExchangeInput {
  bank_name: string;
  reference_number: string;
  bank_amount: number;
  cash_amount: number;
  customer_name?: string | null;
  customer_phone?: string | null;
  notes?: string | null;
  admin_override?: boolean;
}

export interface CashExchangeValidationSettings {
  enabled: boolean;
  mode: 'warning' | 'strict';
  min_cash_threshold: number;
  allow_admin_override: boolean;
  use_realtime_calculation: boolean;
  cash_calculation_mode: 'shift_only' | 'shift_with_reserve';
  cash_reserve_amount: number;
}

export interface CashAvailabilityValidation {
  valid: boolean;
  availableCash: number;
  requiredCash: number;
  warning?: string;
}

export interface CashExchangeFilters {
  start_date?: string;
  end_date?: string;
  user_id?: number;
  shift_id?: number;
  linked_transaction_id?: number;
  bank_name?: string;
  customer_name?: string;
  search?: string;
  page?: number;
  limit?: number;
}

export interface TransactionItem {
  id: number;
  transaction_id: number;
  product_id: number;
  product_name?: string;
  batch_id: number;
  batch_number?: string;
  quantity_base: number;
  unit_type: 'parent' | 'child';
  unit_price: number;
  cost_price: number;
  discount_percent: number;
  line_total: number;
  gross_profit: number;
  parent_unit?: string;
  child_unit?: string;
  /** From product join in getItems() query */
  conversion_factor?: number;
  conversion_factor_snapshot?: number;
  /** 1 = active, 0 = soft-deleted. null/undefined if product row missing. */
  product_is_active?: number;
}

export interface Shift {
  id: number;
  user_id: number;
  username?: string;
  opening_amount: number;
  actual_cash: number | null;
  expected_cash: number | null;
  variance: number | null;
  variance_type: string | null;
  notes: string | null;
  status: ShiftStatus;
  opened_at: string;
  closed_at: string | null;
  // Computed from transactions
  total_cash_sales?: number;
  total_cash_returns?: number;
  total_bank_sales?: number;
  total_bank_returns?: number;
  total_sales?: number;
  total_returns?: number;
  total_expenses?: number;
}

export interface Expense {
  id: number;
  category_id: number;
  category_name?: string;
  amount: number;
  description: string | null;
  payment_method: string | null;
  expense_date: string;
  user_id: number;
  username?: string;
  shift_id: number | null;
  is_recurring?: number;
  recurring_expense_id?: number | null;
  created_at: string;
}

export interface ExpenseCategory {
  id: number;
  name: string;
}

export type RecurringAmountType = 'monthly' | 'daily';

export type ExpensePaymentMethod = 'cash' | 'bank_transfer';

export interface RecurringExpense {
  id: number;
  name: string;
  category_id: number;
  amount_type: RecurringAmountType;
  amount: number;
  day_of_month: number;
  payment_method: ExpensePaymentMethod;
  is_active: number;
  created_by: number;
  created_at: string;
  category_name?: string;
  created_by_username?: string;
  daily_amount?: number;
  monthly_amount?: number;
  last_generated_date?: string | null;
}

export interface CreateRecurringExpenseInput {
  name: string;
  category_id: number;
  amount_type: RecurringAmountType;
  amount: number;
  payment_method?: ExpensePaymentMethod;
  day_of_month?: number;
}

export interface GenerationPreviewItem {
  itemId: number;
  itemName: string;
  categoryName: string;
  amount: number;
  paymentMethod: ExpensePaymentMethod;
  dates: string[];
  alreadyGenerated: string[];
  type: RecurringAmountType;
}

export interface HeldSale {
  id: number;
  user_id: number;
  username?: string;
  items: unknown; // Parsed array from backend, or JSON string
  customer_note: string | null;
  total_amount: number;
  created_at: string;
}

export interface AuditEntry {
  id: number;
  user_id: number;
  username?: string;
  action: string;
  table_name: string | null;
  record_id: number | null;
  old_values: string | null;
  new_values: string | null;
  created_at: string;
  // Resolved product name for the affected row (product directly, or the
  // product a batch belongs to) — record_id alone is a meaningless internal
  // id to an end user. Null for a hard-deleted batch; the UI falls back to
  // old_values.product_name for those (captured at delete time).
  product_name?: string | null;
  batch_number?: string | null;
}

// ─── Report types ───────────────────────────────────────────────────────────

export interface CashFlowReport {
  total_sales: number;
  total_returns: number;
  net_sales: number;
  cost_of_goods_sold: number;
  gross_profit: number;
  gross_margin: number;
  operational_expenses: number;
  supplier_payments: number;
  net_profit: number;
  net_margin: number;
  cash_sales: number;
  bank_sales: number;
  cash_returns: number;
  cash_expenses: number;
  bank_expenses: number;
  sales_by_payment: Array<{ payment_method: string; total: number; count: number }>;
}

export interface ProfitLossReport {
  dailyData: Array<{
    date: string;
    sales: number;
    returns: number;
    profit: number;
  }>;
  expensesByCategory: Array<{ category: string; total: number }>;
  topProducts: Array<{ name: string; total_sold: number; revenue: number; profit: number }>;
}

export interface DashboardStats {
  today_sales: number;
  today_returns: number;
  today_net_sales: number;
  today_transactions: number;
  month_sales: number;
  month_returns: number;
  month_net_sales: number;
  month_transactions: number;
  inventory_cost_value: number;
  inventory_retail_value: number;
  low_stock_count: number;
  expiring_soon_count: number;
  expired_count: number;
  open_shifts: number;
}

export interface ProductSaleFilters {
  product_ids?: number[];
  batch_id?: number;
  user_id?: number;
  start_date?: string;
  end_date?: string;
  transaction_type?: 'sale' | 'return';
  page?: number;
  limit?: number;
}

interface DoubledSaleRecord {
  id: number;
  transaction_number: string;
  created_at: string;
}

export interface DoubledSale {
  first: DoubledSaleRecord;
  second: DoubledSaleRecord;
  seconds: number;
  likely: boolean;
  username: string;
  total_amount: number;
  items: Array<{ product_name: string; quantity: number; unit: string }>;
}

export interface ProductSaleRecord {
  item_id: number;
  transaction_id: number;
  transaction_number: string;
  transaction_type: TransactionType;
  created_at: string;
  quantity_base: number;
  unit_type: string;
  unit_price: number;
  line_total: number;
  conversion_factor_snapshot: number;
  username: string;
  customer_name: string | null;
  payment_method: PaymentMethod | null;
  batch_id: number;
  batch_number: string | null;
  product_id: number;
  product_name: string;
  parent_unit: string;
  child_unit: string;
}

export interface ReorderRecommendation {
  id: number;
  name: string;
  parent_unit: string;
  child_unit: string;
  conversion_factor: number;
  min_stock_level: number;
  current_stock_base: number;
  daily_velocity_base: number;
  recommended_order: number;
}

export interface DeadCapitalItem {
  id: number;
  name: string;
  parent_unit: string;
  child_unit: string;
  conversion_factor: number;
  last_sold: string | null;
  days_since_sale: number;
  stock_value: number;
  stock_quantity: number;
  oldest_batch_date: string | null;
  days_in_inventory: number;
}

/** One row of the per-product stock reconciliation ledger (all base units). */
export interface ProductStockLedgerRow {
  product_id: number;
  name: string;
  parent_unit: string;
  child_unit: string;
  conversion_factor: number;
  purchased_base: number;
  sold_base: number;
  returned_base: number;
  adjusted_removed_base: number;
  on_hand_base: number;
  expected_base: number;
  variance_base: number;
}

/** Drill-down movement history for a single product (Stock Ledger detail). */
export interface ProductMovements {
  purchases: Array<{
    purchase_number: string; invoice_reference: string | null; purchase_date: string;
    supplier_name: string | null; quantity_received: number; cost_per_parent: number;
    line_total: number; expiry_date: string | null; batch_number: string | null;
  }>;
  sales: Array<{
    transaction_number: string; transaction_type: string; created_at: string;
    is_voided: number; quantity_base: number; unit_type: string;
    unit_price: number; line_total: number;
  }>;
  adjustments: Array<{
    created_at: string; type: AdjustmentType; reason: string | null;
    quantity_base: number; batch_id: number | null; username: string | null;
  }>;
}

export interface InventoryValuationItem {
  product_id: number;
  name: string;
  category_id: number | null;
  category_name: string | null;
  parent_unit: string;
  child_unit: string;
  conversion_factor: number;
  total_stock_base: number;
  cost_value: number;
  retail_value: number;
  unsellable_cost_value: number;
  unsellable_retail_value: number;
  batch_count: number;
}

export interface InventoryValuationResult {
  data: InventoryValuationItem[];
  total: number;
  page: number;
  limit: number;
  total_cost: number;
  total_retail: number;
  total_unsellable_cost: number;
  total_unsellable_retail: number;
}

export interface ShiftExpectedCash {
  opening_amount: number;
  total_cash_sales: number;
  total_cash_returns: number;
  total_cash_expenses: number;
  total_cash_drops: number;
  total_cash_exchanges: number;
  expected_cash: number;
  total_bank_sales: number;
  total_bank_returns: number;
  total_bank_exchanges: number;
  total_sales: number;
  total_returns: number;
}

export interface AppInfo {
  isFirstLaunch: boolean;
  version?: string;
  platform?: string;
  arch?: string;
  electronVersion?: string;
  nodeVersion?: string;
}

// ─── Purchase Management ─────────────────────────────────────────────────────

export type PurchasePaymentStatus = 'unpaid' | 'partial' | 'paid';
// (ExpensePaymentMethod is declared once in the Expenses section above.)

export interface Supplier {
  id: number;
  name: string;
  phone: string | null;
  address: string | null;
  notes: string | null;
  is_active: number;
  created_at: string;
  updated_at: string;
}

export interface Purchase {
  id: number;
  purchase_number: string;
  supplier_id: number | null;
  invoice_reference: string | null;
  purchase_date: string;
  total_amount: number;
  total_paid: number;
  payment_status: PurchasePaymentStatus;
  alert_days_before: number;
  notes: string | null;
  user_id: number;
  created_at: string;
  updated_at: string;
  /** The purchase order this invoice delivers. */
  purchase_order_id?: number | null;
  po_number?: string | null;
  supplier_name?: string;
  username?: string;
  items?: PurchaseItem[];
  payments?: PurchasePayment[];
  items_count?: number;
  pending_items_count?: number;
}

export interface PurchaseItem {
  id: number;
  purchase_id: number;
  product_id: number;
  batch_id: number | null;
  quantity_received: number;
  cost_per_parent: number;
  selling_price_parent: number;
  line_total: number;
  expiry_date: string | null;
  batch_number: string | null;
  notes: string | null;
  created_at: string;
  product_name?: string;
  parent_unit?: string;
  child_unit?: string;
  conversion_factor?: number;
}

export type PaymentAdjustmentStrategy = 'next' | 'spread' | 'new_installment';

export interface PurchasePayment {
  id: number;
  purchase_id: number;
  due_date: string;
  amount: number;
  paid_amount: number | null;
  is_paid: number;
  paid_date: string | null;
  payment_method: ExpensePaymentMethod | null;
  expense_id: number | null;
  paid_by_user_id: number | null;
  reference_number: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
  purchase_number?: string;
  supplier_name?: string;
  paid_by_username?: string;
}

export interface CreatePurchaseItemInput {
  product_id?: number;
  /** Given to an existing product that has no barcode yet. */
  barcode?: string;
  /** Details: an existing product takes them only when it has none. */
  generic_name?: string;
  usage_instructions?: string;
  category_name?: string;
  new_product?: {
    name: string;
    generic_name?: string;
    usage_instructions?: string;
    category_name?: string;
    barcode?: string;
    parent_unit?: string;
    child_unit?: string;
    conversion_factor?: number;
    min_stock_level?: number;
  };
  quantity: number;
  cost_per_parent: number;
  selling_price_parent: number;
  selling_price_child?: number;
  expiry_date: string;
  batch_number?: string;
  /** The product's other batches keep their prices. */
  keep_other_prices?: boolean;
  /** The units the numbers above are in (product_id lines); restated on the server where the product's differ. */
  line_units?: {
    parent_unit: string;
    child_unit?: string | null;
    conversion_factor?: number;
  };
  /**
   * Received in the invoice's units: the matched product takes these units
   * first (needs inventory.products.manage). `rescale_stock` says what its
   * stock keeps when the pack size changes: the unit count or the pack count.
   */
  product_units?: {
    parent_unit: string;
    child_unit?: string | null;
    conversion_factor?: number;
    rescale_stock?: 'keep_units' | 'keep_packs';
  };
}

/** A matched product as the purchase Match step compares it with an invoice line. */
export interface PurchaseMatchContext {
  product_id: number;
  parent_unit: string;
  child_unit: string;
  conversion_factor: number;
  /** Units on hand in every batch (any status). */
  stock_base: number;
  /** Price charged now (FIFO sellable batch), else the last batch's price; null if never priced. */
  price: number | null;
  price_child: number | null;
  price_source: 'current' | 'last' | null;
  /** Last invoice cost per pack, scaled to today's pack size. */
  last_cost_parent: number | null;
  last_cost_date: string | null;
  last_cost_supplier: string | null;
}

export interface PurchasePendingItem {
  id: number;
  purchase_id: number;
  raw_data: string;
  notes: string | null;
  created_at: string;
}

export interface EnrichedPendingItem extends PurchasePendingItem {
  purchase_number: string;
  invoice_reference: string | null;
  supplier_name: string | null;
  supplier_id: number | null;
}

export interface CreatePurchaseInput {
  purchase_date: string;
  supplier_id?: number | null;
  invoice_reference?: string | null;
  total_amount: number;
  alert_days_before?: number;
  notes?: string | null;
  items?: CreatePurchaseItemInput[];
  payment_plan: {
    type: 'full' | 'installments';
    payment_method?: ExpensePaymentMethod;
    reference_number?: string;
    installments?: Array<{ due_date: string; amount: number }>;
  };
  initial_payment?: {
    amount: number;
    payment_method: ExpensePaymentMethod;
    reference_number?: string;
  };
  pending_items?: Array<{ raw_data: string; notes?: string }>;
  /** Receive against this sent purchase order; the supplier must match. */
  purchase_order_id?: number | null;
  force_confirm_mismatch?: boolean;
  idempotency_key?: string;
}

// ─── Purchase orders ───
export type PurchaseOrderStatus = 'draft' | 'sent' | 'closed' | 'cancelled';
export type PurchaseOrderDisplayStatus = 'draft' | 'sent' | 'partially_received' | 'received' | 'closed' | 'cancelled';

export interface PurchaseOrder {
  id: number;
  po_number: string;
  supplier_id: number;
  status: PurchaseOrderStatus;
  display_status: PurchaseOrderDisplayStatus;
  order_date: string;
  expected_date: string | null;
  notes: string | null;
  user_id: number;
  created_at: string;
  updated_at: string;
  sent_at: string | null;
  closed_at: string | null;
  close_reason: string | null;
  supplier_name?: string;
  supplier_phone?: string | null;
  username?: string | null;
  lines?: number;
  ordered_units?: number;
  received_units?: number;
  expected_value?: number;
  invoices?: number;
}

export interface PurchaseOrderItem {
  id: number;
  po_id: number;
  product_id: number;
  quantity: number;
  expected_cost_parent: number | null;
  notes: string | null;
  product_name?: string;
  parent_unit?: string | null;
  child_unit?: string | null;
  conversion_factor?: number;
  received_quantity?: number;
  invoiced_cost_parent?: number | null;
  sellable_base?: number;
}

export interface PurchaseOrderDetail extends PurchaseOrder {
  receipt_status: 'none' | 'partial' | 'complete';
  items: PurchaseOrderItem[];
  purchases: Array<{ id: number; purchase_number: string; invoice_reference: string | null; purchase_date: string; total_amount: number }>;
  discrepancies: Array<{
    product_id: number; product_name: string; ordered: number; received: number;
    expected_cost_parent: number | null; invoiced_cost_parent: number | null; kind: 'short' | 'over' | 'cost';
  }>;
}

export interface PurchaseOrderInput {
  supplier_id: number;
  order_date?: string | null;
  expected_date?: string | null;
  notes?: string | null;
  items: Array<{ product_id: number; quantity: number; expected_cost_parent?: number | null; notes?: string | null }>;
}

export interface PurchaseOrderFilters {
  supplier_id?: number;
  status?: PurchaseOrderStatus;
  search?: string;
  page?: number;
  limit?: number;
}

export interface PurchaseOrderReceivePrefill {
  purchase_order_id: number;
  supplier_id: number;
  items: Array<{ product_id: number; quantity: number; cost_parent: number | null }>;
}

export interface PurchaseReport {
  total_purchases: number;
  total_amount: number;
  total_paid: number;
  total_outstanding: number;
  paid_count: number;
  partial_count: number;
  unpaid_count: number;
  purchases: Array<{
    id: number;
    purchase_number: string;
    purchase_date: string;
    supplier_name: string | null;
    invoice_reference: string | null;
    total_amount: number;
    total_paid: number;
    payment_status: string;
    item_count: number;
    created_by: string;
  }>;
}

export interface UpcomingPayment {
  payment_id: number;
  purchase_id: number;
  purchase_number: string;
  supplier_name: string | null;
  invoice_reference: string | null;
  due_date: string;
  amount: number;
  days_until_due: number;
}

export interface AgingPayment {
  payment_id: number;
  purchase_id: number;
  purchase_number: string;
  supplier_name: string | null;
  invoice_reference: string | null;
  due_date: string;
  amount: number;
  days_overdue: number;
  purchase_date: string;
}

// ─── Products by Supplier (smart inventory view) ────────────────────────────

export type SupplierProductStockStatus = 'all' | 'in_stock' | 'low_stock' | 'out_of_stock' | 'expired';

export type SupplierProductPreset =
  | 'all'
  | 'out_of_stock'
  | 'low_stock'
  | 'never_reordered'
  | 'sole_source'
  | 'price_increased'
  | 'price_decreased'
  | 'slow_movers'
  | 'best_margin'
  | 'worst_margin'
  | 'approaching_expiry';

// ─── Cycle Counts ─────────────────────────────────────────────────────────────

export interface CycleCountItem {
  id: number;
  cycle_count_id: number;
  product_id: number;
  batch_id: number | null;
  /** Stock when the count was started. */
  expected_quantity: number;
  counted_quantity: number | null;
  /**
   * What was in stock when it was counted; the variance is measured against
   * this. While the count is open it follows the records: an invoice of that
   * time that is corrected today counts as it is now.
   */
  system_quantity: number | null;
  variance: number | null;
  /** 'verified': the stock was set to what was counted. */
  status: 'pending' | 'counted' | 'verified';
  counted_by: number | null;
  /**
   * When the shelf was counted: when it was entered, or the time on a paper
   * list. Still 'pending' although it is set? The pack size has changed since,
   * so the product has to be counted again.
   */
  counted_at: string | null;
  /** When it was typed in. Null for a product that finishing the count set to 0. */
  entered_at: string | null;
  /** Units that came in (or, negative, went out) between the entries: those that were added up, or the last and the one it replaced. */
  moved_between: number | null;
  /** The variance somebody looked at again and found right. */
  confirmed_variance: number | null;
  /** What a base unit cost when it was counted; null for counts of earlier versions. */
  unit_cost: number | null;
  product_name?: string;
  generic_name?: string | null;
  barcode?: string | null;
  batch_number?: string;
  parent_unit?: string;
  child_unit?: string;
  conversion_factor?: number;
  counted_by_username?: string | null;
  /** Stock on hand now, and how much of it is expired or in quarantine. */
  stock_now?: number;
  unsellable_now?: number;
  /** Whether there is a batch that found stock can go to. */
  has_batch?: number;
  /**
   * In an open count, where there is a variance: units that came in after it was
   * counted (a delivery, a cancelled sale), were reported as damaged, or were
   * taken out by hand.
   */
  received_since?: number;
  damaged_since?: number;
  corrected_since?: number;
  /** In an open count: a finished one that has counted the product later than this. This entry no longer counts. */
  later_count?: string | null;
  /** 1 in a finished count that has set the stock, when this difference was not booked. */
  left_out?: number;
}

/** How an entry of a stock count is meant. */
export interface CountEntry {
  /** Comes on top of what is there already: the product was found in another place too. */
  add?: boolean;
  /** Replaces the one the user knows of (its `entered_at`, null for none), but not a later one by someone else. */
  known?: string | null;
  /** When the shelf was counted (YYYY-MM-DD HH:MM), for entries from a paper list. Else now. */
  at?: string | null;
}

/** How a stock count is finished. */
export interface FinishCount {
  /** Set the stock to what was counted. Else the count is only kept on record. */
  adjust: boolean;
  /** Products nobody counted keep their stock, or are not there. Has to be said when there are any. */
  uncounted?: 'keep' | 'zero';
  /** Rows that keep their stock although they were counted. */
  leave_out?: number[];
}

/** Changing or deleting what an invoice brought in: products whose stock stays, because they were counted since. */
export interface StockKept {
  stock_kept: string[];
}

export interface CycleCount {
  id: number;
  name: string;
  status: 'pending' | 'in_progress' | 'completed' | 'cancelled';
  created_by: number;
  assigned_to: number | null;
  started_at: string | null;
  completed_at: string | null;
  notes: string | null;
  /** Whether completing it booked the differences; null while open, and unknown for counts of earlier versions. */
  adjusted: number | null;
  created_at: string;
  created_by_username?: string;
  assigned_to_username?: string;
  items?: CycleCountItem[];
}

/** A stock count in the list: how far it got and what it found, valued at cost. */
export interface CycleCountSummary extends CycleCount {
  products: number;
  counted: number;
  differences: number;
  shortage_value: number;
  overage_value: number;
}

/** A product as the start of a stock count needs it. */
export interface CountableProduct {
  id: number;
  name: string;
  generic_name: string | null;
  barcode: string | null;
  category_name: string | null;
  parent_unit: string;
  child_unit: string;
  conversion_factor: number;
  /** Everything not sold out, also what is expired or in quarantine. */
  on_hand: number;
  last_counted_at: string | null;
  /** The open count it is in: a product is only counted in one at a time. */
  open_count_id: number | null;
}

export type SupplierProductSort =
  | 'last_purchased_desc'
  | 'name_asc'
  | 'total_qty_desc'
  | 'total_spent_desc'
  | 'avg_cost_desc'
  | 'last_cost_desc';

export interface SupplierProductFilters {
  start_date?: string;
  end_date?: string;
  search?: string;
  stock_status?: SupplierProductStockStatus;
  preset?: SupplierProductPreset;
  min_cost?: number;
  max_cost?: number;
  include_inactive?: boolean;
  sort_by?: SupplierProductSort;
  page?: number;
  limit?: number;
}

export interface SupplierProductRecord {
  product_id: number;
  product_name: string;
  generic_name: string | null;
  barcode: string | null;
  parent_unit: string;
  child_unit: string | null;
  conversion_factor: number;
  min_stock_level: number;
  is_active: 0 | 1;
  first_purchase_date: string;
  last_purchase_date: string;
  total_qty_bought: number;
  total_spent: number;
  purchase_count: number;
  last_cost: number;
  previous_cost: number | null;
  purchase_count_total: number;
  supplier_count: number;
  current_stock: number;
  last_sale_date: string | null;
  batch_min_expiry: string | null;
  current_sell_price: number;
}

export interface ProductSupplierRecord {
  supplier_id: number;
  supplier_name: string;
  supplier_phone: string | null;
  first_purchase_date: string;
  last_purchase_date: string;
  total_qty_bought: number;
  total_spent: number;
  purchase_count: number;
  last_cost: number;
  previous_cost: number | null;
  avg_cost: number;
}

// ─── Python PDF parser result ────────────────────────────────────────────────

export interface PythonPdfParsedRow {
  row_number: number;
  name: string;
  generic_name: string;
  /** From a Category column, when the file has one. */
  category?: string;
  code: string;
  expiry_date: string;
  parent_unit: string;
  child_unit: string;
  conversion_factor: number;
  quantity: number;
  cost_per_parent: number;
  line_total: number;
  validation_error: boolean;
}

// ─── API interface matching preload.js exactly ──────────────────────────────

export interface PharmaSysApi {
  auth: {
    login(username: string, password: string): Promise<User | { error: string }>;
    logout(): Promise<void>;
    getCurrentUser(): Promise<(User & { must_change_password: number }) | null>;
    changePassword(currentPassword: string, newPassword: string): Promise<{ success: boolean; error?: string }>;
    getSecurityQuestion(username: string): Promise<{ question: string } | null>;
    resetPasswordWithSecurityAnswer(username: string, answer: string, newPassword: string): Promise<{ success: boolean; error?: string }>;
    setSecurityQuestion(question: string, answer: string): Promise<{ success: boolean; error?: string }>;
    /** Returns a function that stops listening. */
    onSessionExpired(callback: () => void): () => void;
  };

  users: {
    getAll(): Promise<User[]>;
    getById(id: number): Promise<User>;
    create(userData: Partial<User> & { password: string }): Promise<User>;
    update(id: number, data: Partial<User>): Promise<User>;
    resetPassword(userId: number, newPassword: string): Promise<{ success: boolean }>;
    unlockAccount(userId: number): Promise<{ success: boolean }>;
  };

  categories: {
    getAll(): Promise<Category[]>;
    create(name: string): Promise<Category>;
    update(id: number, name: string): Promise<Category>;
  };

  products: {
    getAll(): Promise<Product[]>;
    getList(filters?: ProductFilters): Promise<PaginatedResult<Product>>;
    getById(id: number): Promise<Product>;
    create(productData: Partial<Product>): Promise<Product>;
    update(id: number, data: Partial<Product> & { rescaleStock?: 'keep_units' | 'keep_packs' }): Promise<Product>;
    delete(id: number): Promise<{ success: boolean }>;
    search(query: string): Promise<Product[]>;
    findByBarcode(barcode: string): Promise<Product | null>;
    bulkCreate(items: BulkCreateProductInput[]): Promise<ImportedRow[]>;
    getDeleteInfo(id: number): Promise<{ has_stock: boolean; batch_count: number; txn_count: number } | undefined>;
    bulkDelete(ids: number[]): Promise<{ deleted: number[]; errors: Array<{ id: number; reason: string }> }>;
  };

  batches: {
    getByProduct(productId: number): Promise<Batch[]>;
    getAvailable(productId: number): Promise<Batch[]>;
    getAllAvailable(filters?: unknown): Promise<Batch[]>;
    create(batchData: CreateBatchInput): Promise<Batch>;
    update(id: number, data: Partial<UpdateBatchInput>): Promise<Batch>;
    getExpiring(days: number): Promise<(Batch & { product_name: string; parent_unit: string; child_unit: string; conversion_factor: number })[]>;
    getExpired(): Promise<Batch[]>;
    updatePricesByProduct(data: { productId: number; sellingPriceParent: number; sellingPriceChild?: number }): Promise<number>;
    previewBulkPriceUpdate(opts: BulkPriceUpdateOptions): Promise<BulkPriceUpdatePreviewRow[]>;
    applyBulkPriceUpdate(opts: BulkPriceUpdateOptions): Promise<BulkPriceUpdateResult>;
    applyManualPriceUpdate(items: ManualPriceUpdateItem[]): Promise<BulkPriceUpdateResult>;
    getDeleteInfo(id: number): Promise<{ quantity_base: number; txn_count: number; adj_count: number } | undefined>;
    bulkDelete(ids: number[]): Promise<{ deleted: number[]; errors: Array<{ id: number; reason: string }> }>;
  };

  inventory: {
    reportDamage(batchId: number, quantity: number, reason: string, type: AdjustmentType): Promise<{ success: boolean }>;
    /** G7: paginated server-side — no longer loads the entire adjustment history at once. */
    getAdjustments(filters?: unknown): Promise<PaginatedResult<InventoryAdjustment>>;
    reverseAdjustment(id: number): Promise<{ success: boolean }>;
  };

  cashDrops: {
    create(amount: number, reason: string): Promise<unknown>;
    getByShift(shiftId: number): Promise<unknown[]>;
  };

  cashExchanges: {
    getAll(filters?: CashExchangeFilters): Promise<PaginatedResult<CashExchange>>;
    getById(id: number): Promise<CashExchange>;
    create(data: CreateCashExchangeInput): Promise<CashExchange>;
    getValidationSettings(): Promise<CashExchangeValidationSettings>;
    validateCashAvailability(data: { amount: number; shiftId: number | null; adminOverride?: boolean }): Promise<CashAvailabilityValidation>;
  };

  transactions: {
    create(transactionData: unknown): Promise<Transaction>;
    getAll(filters?: unknown): Promise<PaginatedResult<Transaction>>;
    getById(id: number): Promise<Transaction>;
    void(id: number, reason: string, force?: boolean): Promise<{ success: boolean }>;
    getReturnedQty(originalTxnId: number): Promise<Record<string, number>>;
    createReturn(returnData: unknown): Promise<Transaction>;
    getSalesByProduct(filters?: ProductSaleFilters): Promise<PaginatedResult<ProductSaleRecord>>;
    /** Sales that look as if they had been saved twice, admins only. Pairs are [first id, second id]. */
    getDoubled(): Promise<DoubledSale[]>;
    cancelDoubled(pairs: Array<[number, number]>): Promise<{ cancelled: number; left: string[] }>;
    setReal(pairs: Array<[number, number]>, real: boolean): Promise<{ success: boolean }>;
  };

  expenses: {
    getCategories(): Promise<ExpenseCategory[]>;
    createCategory(name: string): Promise<ExpenseCategory>;
    updateCategory(id: number, name: string): Promise<ExpenseCategory>;
    deleteCategory(id: number): Promise<{ success: boolean }>;
    getAll(filters?: unknown): Promise<PaginatedResult<Expense>>;
    create(expenseData: Partial<Expense>): Promise<Expense>;
    update(id: number, data: Partial<Expense>): Promise<Expense>;
    delete(id: number, reason: string): Promise<{ success: boolean }>;
  };

  recurringExpenses: {
    getAll(): Promise<RecurringExpense[]>;
    create(data: CreateRecurringExpenseInput): Promise<RecurringExpense>;
    update(id: number, data: CreateRecurringExpenseInput): Promise<RecurringExpense>;
    delete(id: number): Promise<{ success: boolean }>;
    toggleActive(id: number): Promise<RecurringExpense>;
    preview(): Promise<{ items: GenerationPreviewItem[]; capped: boolean }>;
    generate(itemIds?: number[]): Promise<{ count: number }>;
  };

  shifts: {
    open(openingAmount: number): Promise<Shift>;
    getLastCash(): Promise<number | null>;
    getExpectedCash(shiftId: number): Promise<ShiftExpectedCash>;
    close(shiftId: number, actualCash: number, notes?: string): Promise<Shift & { success: boolean }>;
    getCurrent(): Promise<Shift | null>;
    getReport(shiftId: number): Promise<unknown>;
    getAll(filters?: unknown): Promise<PaginatedResult<Shift>>;
    forceClose(shiftId: number, actualCash: number, notes?: string): Promise<Shift & { success: boolean }>;
    updateOpeningAmount(shiftId: number, openingAmount: number, reason?: string): Promise<Shift>;
  };

  held: {
    save(items: unknown[], customerNote?: string): Promise<HeldSale>;
    getAll(): Promise<HeldSale[]>;
    delete(id: number): Promise<{ success: boolean }>;
  };

  reports: {
    cashFlow(startDate: string, endDate: string): Promise<CashFlowReport>;
    profitLoss(startDate: string, endDate: string): Promise<ProfitLossReport>;
    reorderRecommendations(): Promise<ReorderRecommendation[]>;
    deadCapital(days: number): Promise<DeadCapitalItem[]>;
    inventoryValuation(filters?: unknown): Promise<InventoryValuationResult>;
    purchaseReport(startDate: string, endDate: string, supplierId?: number, paymentStatus?: string): Promise<PurchaseReport>;
    inventoryReconciliation(): Promise<any[]>;
    productStockLedger(opts?: { page?: number; limit?: number; search?: string; onlyVariance?: boolean }): Promise<PaginatedResult<ProductStockLedgerRow> & { varianceCount: number }>;
    productMovements(productId: number): Promise<ProductMovements>;
  };

  dashboard: {
    stats(): Promise<DashboardStats>;
  };

  audit: {
    getAll(filters?: unknown): Promise<PaginatedResult<AuditEntry>>;
    /** Full audit trail for one product: its own edits + events on its batches (I4). */
    getProductHistory(productId: number): Promise<AuditEntry[]>;
  };

  settings: {
    get(key: string): Promise<string | null>;
    getAll(): Promise<Record<string, string>>;
    set(key: string, value: string): Promise<{ success: boolean }>;
  };

  backup: {
    create(): Promise<{ success: boolean; filename: string; path: string }>;
    list(): Promise<Array<{ filename: string; size: number; created_at: string }>>;
    restore(filename: string): Promise<{ success: boolean; restartRequired: boolean }>;
    saveAs(sourcePath: string): Promise<{ success: boolean; savedPath?: string }>;
    restoreFromFile(): Promise<{ success: boolean; restartRequired?: boolean; error?: string }>;
  };

  suppliers: {
    getAll(includeInactive?: boolean): Promise<Supplier[]>;
    getById(id: number): Promise<Supplier>;
    create(data: Partial<Supplier>): Promise<Supplier>;
    update(id: number, data: Partial<Supplier>): Promise<Supplier>;
    delete(id: number): Promise<{ success: boolean }>;
  };

  purchases: {
    /** Every invoice line for a product, with summary and supplier comparison. */
    getProductHistory(productId: number, filters?: ProductPurchaseHistoryFilters): Promise<ProductPurchaseHistory>;
    /** Units, stock, price and last cost of matched products, for the Match step. */
    matchContext(productIds: number[]): Promise<PurchaseMatchContext[]>;
    getAll(filters?: unknown): Promise<PaginatedResult<Purchase>>;
    getById(id: number): Promise<Purchase>;
    getItems(purchaseId: number): Promise<PurchaseItem[]>;
    getPayments(purchaseId: number): Promise<PurchasePayment[]>;
    create(data: CreatePurchaseInput): Promise<Purchase>;
    update(id: number, data: {
      supplier_id?: number | null;
      invoice_reference?: string | null;
      purchase_date?: string;
      notes?: string | null;
      alert_days_before?: number;
      total_amount?: number;
    }): Promise<Purchase>;
    delete(id: number, force?: boolean): Promise<{ success: boolean } & StockKept>;
    addItems(purchaseId: number, data: { items: CreatePurchaseItemInput[] }): Promise<Purchase>;
    unmarkPaymentPaid(paymentId: number): Promise<PurchasePayment>;
    markPaymentPaid(paymentId: number, paymentMethod: ExpensePaymentMethod, referenceNumber?: string, paidAmount?: number, adjustmentStrategy?: PaymentAdjustmentStrategy): Promise<PurchasePayment>;
    updatePaymentSchedule(purchaseId: number, payments: Array<{ id: number; amount: number; due_date: string }>): Promise<Purchase>;
    replaceUnpaidSchedule(purchaseId: number, payments: Array<{ amount: number; due_date: string }>): Promise<Purchase>;
    getAgingPayments(): Promise<AgingPayment[]>;
    getOverdueSummary(): Promise<{ count: number; total: number }>;
    getUpcomingPayments(): Promise<UpcomingPayment[]>;
    getUpcomingSummary(): Promise<{ count: number; total: number }>;
    getPendingItems(purchaseId: number): Promise<PurchasePendingItem[]>;
    completePendingItem(pendingItemId: number, itemData: CreatePurchaseItemInput): Promise<Purchase>;
    deletePendingItem(pendingItemId: number): Promise<{ success: boolean }>;
    updatePendingItem(pendingItemId: number, rawData: string, notes?: string | null): Promise<PurchasePendingItem>;
    updatePayment(paymentId: number, data: { amount?: number; due_date?: string; payment_method?: string; reference_number?: string | null }): Promise<PurchasePayment>;
    deletePayment(paymentId: number): Promise<{ success: boolean }>;
    updateItem(itemId: number, data: { quantity_received?: number; cost_per_parent?: number; selling_price_parent?: number }): Promise<PurchaseItem & StockKept>;
    deleteItem(itemId: number): Promise<{ success: boolean } & StockKept>;
    merge(targetId: number, sourceIds: number[]): Promise<Purchase>;
    getAllPendingItems(filters?: { search?: string; supplier_id?: number; page?: number; limit?: number }): Promise<PaginatedResult<EnrichedPendingItem>>;
    getProductsBySupplier(supplierId: number, filters?: SupplierProductFilters): Promise<PaginatedResult<SupplierProductRecord>>;
    getSuppliersByProduct(productId: number, page?: number, limit?: number): Promise<PaginatedResult<ProductSupplierRecord>>;
  };

  purchaseOrders: {
    list(filters?: PurchaseOrderFilters): Promise<PaginatedResult<PurchaseOrder>>;
    getById(id: number): Promise<PurchaseOrderDetail>;
    /** Needs purchases.manage. Missing expected costs are filled from the last invoice. */
    create(input: PurchaseOrderInput): Promise<PurchaseOrderDetail>;
    /** Needs purchases.manage. Drafts only. */
    update(id: number, input: PurchaseOrderInput): Promise<PurchaseOrderDetail>;
    /** Needs purchases.manage. Marks the draft sent and returns a message to share. */
    send(id: number): Promise<PurchaseOrderDetail>;
    /** Needs purchases.manage. Closed when partly received, cancelled otherwise. */
    close(id: number, reason: string): Promise<PurchaseOrderDetail>;
    /** Needs purchases.manage. Quantities still to come, for a new invoice. */
    receivePrefill(id: number): Promise<PurchaseOrderReceivePrefill>;
  };

  cycleCounts: {
    getAll(): Promise<CycleCountSummary[]>;
    getProducts(): Promise<CountableProduct[]>;
    getById(id: number): Promise<CycleCount>;
    /** With `product_ids`, also an empty list, the count starts at once. */
    create(data: { name: string; assigned_to?: number; notes?: string; product_ids?: number[] }): Promise<CycleCount>;
    start(id: number, productIds?: number[]): Promise<CycleCount>;
    /** Returns the rows of these products, also of those the count already had. */
    addProducts(id: number, productIds: number[]): Promise<CycleCountItem[]>;
    recordCount(itemId: number, counted_quantity: number, entry?: CountEntry): Promise<CycleCountItem>;
    /** What was there when it was counted, looked at again: the same number, or a corrected one. */
    confirmCount(itemId: number, counted_quantity: number, entry?: Pick<CountEntry, 'known'>): Promise<CycleCountItem>;
    clearCount(itemId: number): Promise<CycleCountItem>;
    complete(id: number, how: FinishCount): Promise<CycleCount>;
    cancel(id: number): Promise<CycleCount>;
    /** Also takes back what it has changed in stock. */
    reopen(id: number): Promise<CycleCount>;
  };

  pdf: {
    parsePython(buffer: ArrayBuffer): Promise<PythonPdfParsedRow[]>;
  };

  app: {
    info(): Promise<AppInfo>;
    restart(): Promise<void>;
  };

  device: {
    getConfig(): Promise<DeviceConfig>;
    /** Takes effect at once, in a new window. */
    saveConfig(config: Pick<DeviceConfig, 'mode' | 'serverHost' | 'serverPort'>): Promise<{ success: true }>;
  };

  connection: {
    /** Called at once, and whenever the server stops answering or is back. Returns how to stop. */
    onChange(callback: (connected: boolean) => void): () => void;
  };

  discovery: {
    scan(): Promise<DiscoveredServer[]>;
  };

  notifyReady(): void;
  onStartupRecurringGenerated(callback: (data: { count: number }) => void): void;

}

export interface DiscoveredServer {
  app: string;
  ip: string;
  port: number;
  name: string;
  version: string;
}

export type DeviceMode = 'standalone' | 'server' | 'client';

export interface DeviceConfig {
  mode: DeviceMode;
  /** False until someone has chosen the mode. */
  chosen: boolean;
  serverHost: string;
  serverPort: number;
  lanIp: string;
  allLanIps?: Array<{ name: string; address: string }>;
}

// ─── Filter types ────────────────────────────────────────────────────────────

export interface ProductFilters {
  search?: string;
  category_id?: number;
  sort_by?: 'name' | 'created_at';
  sort_dir?: 'asc' | 'desc';
  page?: number;
  limit?: number;
}

// ─── Paginated result wrapper ────────────────────────────────────────────────

export interface PaginatedResult<T> {
  data: T[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  agg_sales?: number;
  agg_returns?: number;
  totalAmount?: number;
}

// ─── Global declaration ─────────────────────────────────────────────────────

declare global {
  interface Window {
    api: PharmaSysApi;
  }
}
