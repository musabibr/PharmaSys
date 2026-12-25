import type { FoundHow } from '../../core/common/product-search';
import type { PaperWidth, ReceiptPrinter } from '../../core/common/receipt-printer';
import type { WindowAction } from '../../core/common/window-bar';
import type { PracticeTaskId } from '../../core/practice/practice-tasks';
import type {
  Batch, BulkCreateProductInput, CorrectedCount, CountableProduct, CountEntry, CountPart, CountPartDetails, CountRound, CountRoundDetails,
  CountRoundInput, CountRoundSummary, CreateBatchInput, CycleCount, CycleCountItem, CycleCountSummary, EarlierEntry, FinishCount, ImportedRow,
  LookAlikePair, LookAlikeProduct, MergeOptions, MissingProduct, ProductMerge, UpdateBatchInput,
  ArrivedItem, ClockDoubt, CopyPlaces, LowProduct, ProductToBuy, ToBuyItem, ToBuyList, DueDebt, ExpiringBatch, OpenPayment, ToDo, Today, WrongDrawer, NeededItem, NeededItemInput, NeededUnit, TransferUse, HeldCart,
  Drawer, OpenInvoice, PaidFrom, PaySupplierInput, SupplierDebt, SupplierPayment,
  CreateReturnInput, FoundSales, SaleForReturn, StockCheckDetails, StockCheckRow, StockDifference, StockMovementKind, StockRecord,
} from '../../core/types/models';
export type { ExpiringBatch, OpenPayment, ToDo, Today, WrongDrawer, ArrivedItem, Batch, BulkCreateProductInput, ClockDoubt, CopyPlaces, FoundSales, ImportedRow, LowProduct, ProductToBuy, ToBuyItem, ToBuyList, NeededItem, NeededItemInput, NeededUnit, LookAlikePair, LookAlikeProduct, MergeOptions, ProductMerge, SaleForReturn, TransferUse };
export type { StockCheckDetails, StockCheckRow, StockDifference, StockMovementKind, StockRecord };
export type { Drawer, OpenInvoice, PaidFrom, PaySupplierInput, SupplierDebt, SupplierPayment };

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
  current_sell_child: number;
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
  before?: number;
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

/** What the login page is told about the people it remembers. */
export interface LoginUsers {
  /** Off in Settings: every user types their name. */
  show_names: boolean;
  lock_minutes: number;
  users: Array<{ username: string; full_name: string; role: UserRole; tries_left: number; locked_seconds: number }>;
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
  /** Names and barcodes of products that were merged into this one, one a line. */
  other_names?: string | null;
  /** In which unit it was mostly sold lately. Only where products are looked up. */
  usual_unit?: 'parent' | 'child';
}

/** A product with what lies on its shelf. */
export interface StockOverviewRow extends Product {
  /** Base units of all batches, also expired ones and those set aside. */
  on_shelf: number;
  /** Expiry of the batch that expires first, or has expired already. */
  next_expiry: string | null;
  /** Numbers of all batches, one a line. */
  batch_numbers: string | null;
}

/** Goods that expire soon, as they came on one invoice. */
export interface ReturnItem {
  batch_id: number;
  batch_number: string | null;
  product_id: number;
  product_name: string;
  parent_unit: string;
  child_unit: string;
  conversion_factor: number;
  expiry_date: string;
  /** What is left of that delivery, in small units. */
  quantity_base: number;
  purchase_id: number | null;
  purchase_number: string | null;
  /** The number the supplier gave it. */
  invoice_reference: string | null;
  purchase_date: string | null;
  /** What the goods have cost. Only for those who may see costs. */
  cost?: number;
}

/** What could go back to one supplier. Without a name nobody knows who sold it. */
export interface SupplierReturns {
  supplier_id: number | null;
  supplier_name: string | null;
  items: ReturnItem[];
}

/** What a saved change answers, for "Undo". */
export interface Undoable {
  undo_id: string;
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
  /** Of returned goods: the number of their sale. */
  parent_number?: string | null;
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
  /** The transfer was taken for something else already, and pays for this, too. */
  transfer_confirmed?: boolean;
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
  /** Paid from the drawer */
  total_cash_expenses?: number;
  total_cash_drops?: number;
  /** Given to customers for a bank transfer */
  total_cash_exchanges?: number;
  /** Paid to suppliers out of the drawer */
  total_supplier_payments?: number;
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
  /** Null in records of earlier versions. */
  cart: HeldCart | null;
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

/** What was earned, always the same four steps down to what is left. */
export interface ProfitSums {
  /** Without what came back. */
  sales: number;
  /** What customers got back for it. */
  returned: number;
  /** What the sold goods cost. */
  cost: number;
  /** What broken and expired goods had cost. */
  losses: number;
  /** Without deleted ones, and without payments to suppliers: those are in the cost of the goods. */
  expenses: number;
  /** sales − cost − losses − expenses */
  left: number;
}

export interface ProfitDay extends ProfitSums { date: string }

export interface ProfitProduct {
  product_id: number;
  name: string;
  parent_unit: string;
  child_unit: string;
  conversion_factor: number;
  /** In small units, without what came back. */
  sold_base: number;
  sales: number;
  cost: number;
  /** What the sales below cost have lost. */
  lost: number;
}

/** What came in, or went out when it is negative. */
export interface MoneyMoved { cash: number; bank: number }

export interface Profit extends ProfitSums {
  from: string;
  to: string;
  /** The days before that it is compared with, or null if there was nothing yet. */
  before: { from: string; to: string; sales: number; left: number } | null;
  /** Only days on which something happened. With the right to see "Profit & Loss", like the next two. */
  days?: ProfitDay[];
  products?: ProfitProduct[];
  expense_kinds?: Array<{ category: string; count: number; amount: number }>;
  /** With the right to see "Cash Flow". */
  money?: Record<'sales' | 'returns' | 'expenses' | 'suppliers' | 'exchanges', MoneyMoved>;
  payments?: Array<{ payment_method: PaymentMethod; count: number; amount: number }>;
}

/** What is worth telling about a day. A part is missing if this user may not see it. */
export interface DayReport {
  date: string;
  /** The time of now, while the day isn't over. */
  until: string | null;
  sold?: {
    /** Without what came back, like the next two. */
    amount: number;
    cash: number;
    banks: Array<{ name: string | null; amount: number }>;
    sales: number;
    came_back: number;
    /** What is sold on such a weekday, until the same time if the day isn't over; null if that isn't known yet. */
    usual: number | null;
    /** The three products that brought in most. */
    best: Array<{ name: string; amount: number }>;
  };
  expenses?: Array<{ name: string; amount: number }>;
  /** What is left of the day, as on the profit page. */
  left?: number;
  drawers?: Array<{ username: string; is_open: boolean; variance: number; notes: string | null }>;
  below_cost?: Array<{ name: string; lost: number }>;
  found?: Array<{ name: string; username: string }>;
  thrown_away?: Array<{ name: string; type: 'damage' | 'expiry'; cost?: number }>;
  /** These three only for today and yesterday. */
  bills?: DueDebt[];
  sold_out?: string[];
  /** Can still be sold today, but not after this month. */
  expiring?: string[];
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

/** Drill-down movement history for a single product (the page of a product). */
export interface ProductMovements {
  purchases: Array<{
    purchase_number: string; invoice_reference: string | null; purchase_date: string;
    supplier_name: string | null; quantity_received: number; cost_per_parent?: number;
    line_total?: number; expiry_date: string | null; batch_number: string | null;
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
  total_supplier_payments: number;
  expected_cash: number;
  total_bank_sales: number;
  total_bank_returns: number;
  total_bank_exchanges: number;
  total_sales: number;
  total_returns: number;
}

export interface AppInfo {
  isFirstLaunch: boolean;
  businessName: string;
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
  /** The day of the first instalment that isn't paid, in lists. */
  next_due?: string | null;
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

export type PaymentAdjustmentStrategy = 'next' | 'spread' | 'new_installment' | 'same_day';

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
  /** Null if it was marked as paid without saying where the money came from. */
  taken_from?: PaidFrom | null;
  bank_name?: string | null;
}

export interface CreatePurchaseItemInput {
  /** The entry of the order list this line brings. Others of the same product are ticked off with it. */
  needed_id?: number;
  /** Less came than was wanted, and this much stays on the list. */
  keep_needed?: { quantity: number; unit?: NeededUnit };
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

export interface PurchaseOrderFilters {
  supplier_id?: number;
  status?: PurchaseOrderStatus;
  search?: string;
  page?: number;
  limit?: number;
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

export type SupplierProductStockStatus = 'all' | 'in_stock' | 'out_of_stock' | 'expired';

export type SupplierProductPreset =
  | 'all'
  | 'out_of_stock'
  | 'never_reordered'
  | 'sole_source'
  | 'price_increased'
  | 'price_decreased'
  | 'slow_movers'
  | 'best_margin'
  | 'worst_margin'
  | 'approaching_expiry';

// ─── Stock counts ─────────────────────────────────────────────────────────────

export type {
  CorrectedCount, CountableProduct, CountEntry, CountPart, CountPartDetails, CountRound, CountRoundDetails, CountRoundInput, CountRoundSummary,
  CycleCount, CycleCountItem, CycleCountSummary, EarlierEntry, FinishCount, MissingProduct,
};

/** Changing or deleting what an invoice brought in: products whose stock stays, because they were counted since. */
export interface StockKept {
  stock_kept: string[];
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
    getLoginUsers(usernames: string[]): Promise<LoginUsers>;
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
    getList(filters?: ProductFilters): Promise<ProductPage>;
    /** The list of the stock: with filters, their numbers, and the nearest expiry. */
    getStockList(filters?: StockListFilters): Promise<StockListPage>;
    getById(id: number): Promise<Product>;
    create(productData: Partial<Product>): Promise<Product>;
    update(id: number, data: Partial<Product> & { rescaleStock?: 'keep_units' | 'keep_packs' }): Promise<Product>;
    delete(id: number): Promise<{ success: boolean }>;
    search(query: string): Promise<Product[]>;
    findByBarcode(barcode: string): Promise<Product | null>;
    /** What can be sold instead of a product that is sold out: the same active ingredient, in stock. */
    getReplacements(id: number): Promise<Product[]>;
    bulkCreate(items: BulkCreateProductInput[]): Promise<ImportedRow[]>;
    getDeleteInfo(id: number): Promise<{ has_stock: boolean; batch_count: number; txn_count: number } | undefined>;
    bulkDelete(ids: number[]): Promise<{ deleted: number[]; errors: Array<{ id: number; reason: string }> }>;
    getLookAlikes(ids?: [number, number]): Promise<{ total: number; pairs: LookAlikePair[] }>;
    markDifferent(firstId: number, secondId: number, different: boolean): Promise<{ success: boolean }>;
    getMerges(): Promise<ProductMerge[]>;
    merge(keepId: number, goneId: number, options?: MergeOptions): Promise<ProductMerge>;
    unmerge(mergeId: number): Promise<{ success: boolean }>;
  };

  batches: {
    getByProduct(productId: number): Promise<Batch[]>;
    getAvailable(productId: number): Promise<Batch[]>;
    getAllAvailable(filters?: unknown): Promise<Batch[]>;
    create(batchData: CreateBatchInput): Promise<Batch & Undoable>;
    update(id: number, data: Partial<UpdateBatchInput> & { before?: Record<string, unknown> }): Promise<Batch & Undoable>;
    getOverview(): Promise<StockOverviewRow[]>;
    /** Take back what the same user has just saved. */
    undo(undoId: string): Promise<{ success: boolean }>;
    /** In the hand, although the records say that there is none. Fails with EXPIRY_NEEDED when the date on the box is needed. */
    addFound(productId: number, units: number, expiry?: string | null): Promise<Batch & Undoable>;
    /** What expires within so many months, by the supplier it came from. */
    getReturns(months: number): Promise<SupplierReturns[]>;
    getExpiring(days: number): Promise<(Batch & { product_name: string; parent_unit: string; child_unit: string; conversion_factor: number })[]>;
    getExpired(): Promise<Batch[]>;
    updatePricesByProduct(data: { productId: number; sellingPriceParent: number; sellingPriceChild?: number }): Promise<{ updated: number } & Undoable>;
    previewBulkPriceUpdate(opts: BulkPriceUpdateOptions): Promise<BulkPriceUpdatePreviewRow[]>;
    applyBulkPriceUpdate(opts: BulkPriceUpdateOptions): Promise<BulkPriceUpdateResult>;
    applyManualPriceUpdate(items: ManualPriceUpdateItem[]): Promise<BulkPriceUpdateResult & { undo_id: string }>;
    getDeleteInfo(id: number): Promise<{ quantity_base: number; txn_count: number; adj_count: number } | undefined>;
    bulkDelete(ids: number[]): Promise<{ deleted: number[]; errors: Array<{ id: number; reason: string }> }>;
  };

  inventory: {
    reportDamage(batchId: number, quantity: number, reason: string, type: AdjustmentType): Promise<Undoable>;
    takeOut(items: Array<{ batch_id: number; quantity_base: number }>, reason: string | undefined, type: AdjustmentType): Promise<Undoable>;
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
    /** What a bank transfer was taken for already, or null. */
    getTransferUse(number: string, bank: string): Promise<TransferUse | null>;
    validateCashAvailability(data: { amount: number; shiftId: number | null; adminOverride?: boolean }): Promise<CashAvailabilityValidation>;
  };

  transactions: {
    create(transactionData: unknown): Promise<Transaction>;
    getAll(filters?: unknown): Promise<PaginatedResult<Transaction>>;
    getById(id: number): Promise<Transaction>;
    /** The sale a cart of one's own became, or null. */
    getByCart(cartId: string): Promise<Transaction | null>;
    void(id: number, reason: string, force?: boolean): Promise<{ success: boolean }>;
    /** The sale that goods may have come from, whatever its day: by its receipt, its number, its goods or the customer. */
    findForReturn(text: string): Promise<FoundSales>;
    getForReturn(id: number): Promise<SaleForReturn>;
    createReturn(returnData: CreateReturnInput): Promise<Transaction>;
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
    getReport(shiftId: number): Promise<{ shift?: Shift }>;
    getAll(filters?: unknown): Promise<PaginatedResult<Shift>>;
    forceClose(shiftId: number, actualCash: number, notes?: string): Promise<Shift & { success: boolean }>;
    updateOpeningAmount(shiftId: number, openingAmount: number, reason?: string): Promise<Shift>;
  };

  held: {
    save(items: unknown[], customerNote?: string, cart?: HeldCart): Promise<HeldSale>;
    getAll(): Promise<HeldSale[]>;
    delete(id: number): Promise<{ success: boolean }>;
  };

  reports: {
    getProfit(from: string, to: string): Promise<Profit>;
    /** Without a day: the last one on which something happened. */
    getDay(date?: string): Promise<DayReport>;
    deadCapital(days: number): Promise<DeadCapitalItem[]>;
    inventoryValuation(filters?: unknown): Promise<InventoryValuationResult>;
    purchaseReport(startDate: string, endDate: string, supplierId?: number, paymentStatus?: string): Promise<PurchaseReport>;
    /** `days`: how far back differences count. */
    stockCheck(days: number): Promise<StockCheckRow[]>;
    stockCheckOf(productId: number, days: number): Promise<StockCheckDetails>;
    stockRecords(productId: number, kind: StockMovementKind, page: number): Promise<{ data: StockRecord[]; total: number }>;
    productMovements(productId: number): Promise<ProductMovements>;
  };

  dashboard: {
    getToday(): Promise<Today>;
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

  copies: {
    /** Where the data is. Administrators only, like everything else here but the last. */
    getPlaces(): Promise<CopyPlaces>;
    /** That computer gets no more copies. */
    remove(id: string): Promise<CopyPlaces>;
    /** On a USB stick or another disk, chosen in a window of Windows. Only on the main computer. */
    saveOutside(): Promise<{ saved: string | null; sameDisk?: boolean }>;
    /** The copy that this computer keeps. Null on the main computer. */
    getHere(): Promise<CopyHere | null>;
    keepHere(): Promise<CopyHere>;
    refreshHere(): Promise<CopyHere | null>;
    /** Also deletes what is here. */
    stopHere(id: string): Promise<CopyHere | null>;
    /** The main computer is broken: go on with the copy here. The app starts again, as the main computer. */
    takeOver(username: string, password: string): Promise<void>;
  };

  suppliers: {
    getAll(includeInactive?: boolean): Promise<Supplier[]>;
    getById(id: number): Promise<Supplier>;
    create(data: Partial<Supplier>): Promise<Supplier>;
    update(id: number, data: Partial<Supplier>): Promise<Supplier>;
    delete(id: number): Promise<{ success: boolean }>;
    /** What is owed to every supplier, and on invoices that name none. */
    getDebts(): Promise<SupplierDebt[]>;
    /** Every single payment that is still open, what is due first on top. */
    getDuePayments(): Promise<OpenPayment[]>;
    /** Null: the invoices that name no supplier. */
    getOpenInvoices(supplierId: number | null): Promise<OpenInvoice[]>;
    getPayments(supplierId: number | null, page?: number, limit?: number): Promise<PaginatedResult<SupplierPayment>>;
    /** The open drawers one can take money out of, the own one first. */
    getDrawers(): Promise<Drawer[]>;
    pay(data: PaySupplierInput): Promise<SupplierPayment>;
    undoPayment(paymentId: number): Promise<{ success: boolean }>;
  };

  purchases: {
    /** Every invoice line for a product, with summary and supplier comparison. */
    getProductHistory(productId: number, filters?: ProductPurchaseHistoryFilters): Promise<ProductPurchaseHistory>;
    /** Units, stock, price and last cost of matched products, for the Match step. */
    /** With a supplier, the last cost is what they asked, if they ever brought the product. */
    matchContext(productIds: number[], supplierId?: number | null): Promise<PurchaseMatchContext[]>;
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

  /** What is needed, whoever may bring it. Everybody may write on it. */
  orderList: {
    getAll(): Promise<NeededItem[]>;
    /** What isn't enough for so many days, or for as many as the shop has chosen. */
    getToBuy(days?: number): Promise<ToBuyList>;
    getLow(): Promise<LowProduct[]>;
    /** Needs purchases.view or purchases.manage. */
    getArrived(filters?: { page?: number; limit?: number }): Promise<PaginatedResult<ArrivedItem>>;
    /** `already`: it was on the list, and is returned as it is. */
    add(input: NeededItemInput): Promise<{ item: NeededItem; already: boolean }>;
    addMany(items: ToBuyItem[]): Promise<{ ids: number[] }>;
    /** One's own entries, or any with purchases.manage. The same for the two below. */
    update(id: number, change: { quantity?: number | null; unit?: NeededUnit; unit_name?: string | null }): Promise<NeededItem>;
    remove(id: number): Promise<{ success: boolean }>;
    restore(id: number): Promise<NeededItem>;
  };

  /** Orders of earlier versions. */
  purchaseOrders: {
    list(filters?: PurchaseOrderFilters): Promise<PaginatedResult<PurchaseOrder>>;
    getById(id: number): Promise<PurchaseOrderDetail>;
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
    /** The few products of today; the same count for everybody who asks for it. */
    startDaily(name: string): Promise<CycleCount>;
    removeItem(itemId: number): Promise<void>;
    /** The product was counted in another place before: put both together in that entry. */
    addToEarlier(itemId: number): Promise<CorrectedCount>;
    /** Administrators: put a number right, also in a finished count. The stock changes by the difference. */
    correct(itemId: number, quantity: number): Promise<CorrectedCount>;
    /** Administrators: who goes on with an open count; null for whoever opens it next. */
    assign(id: number, to: number | null): Promise<CycleCount>;
  };

  /** Full counts of everything in stock, cut into parts. */
  countRounds: {
    getAll(): Promise<CountRoundSummary[]>;
    getById(id: number): Promise<CountRoundDetails>;
    getPart(partId: number): Promise<CountPartDetails>;
    /** Everything that was entered. */
    getItems(id: number): Promise<CycleCountItem[]>;
    create(data: CountRoundInput): Promise<CountRoundDetails>;
    /** Cut what nobody has begun yet in another way. */
    change(id: number, data: CountRoundInput): Promise<CountRoundDetails>;
    /** Count a part, or with null the next one. */
    openPart(id: number, partId: number | null): Promise<CycleCount>;
    /** Scan along the shelves without a list. */
    walk(id: number): Promise<CycleCount>;
    /** Administrators: have a part counted again, or not after all. */
    countAgain(partId: number, again: boolean): Promise<void>;
    /** Decide that there is nothing left of products nobody found, or take that back. */
    setAbsent(id: number, productIds: number[], absent: boolean): Promise<CountRoundDetails>;
    /** Put them back into their parts to look once more, or not after all. */
    lookAgain(id: number, productIds: number[], again: boolean): Promise<CountRoundDetails>;
    finish(id: number): Promise<CountRoundDetails>;
    reopen(id: number): Promise<CountRoundDetails>;
  };

  pdf: {
    parsePython(buffer: ArrayBuffer): Promise<PythonPdfParsedRow[]>;
    /** Asks where to save the page. `saved` is false when the user changed their mind. */
    save(html: string, name: string): Promise<{ saved: boolean; path?: string }>;
    /** Opens WhatsApp, or its page in the browser. The text has to be pasted there. */
    openWhatsApp(): Promise<void>;
  };

  /** The printer of the receipts, on this computer. */
  receiptPrinter: {
    /** Null if nobody has chosen yet. */
    getChoice(): Promise<ReceiptPrinter | null>;
    /** Those that print on paper, the one of Windows first. */
    getPrinters(): Promise<Array<{ name: string; label: string }>>;
    save(choice: ReceiptPrinter): Promise<void>;
    /** Fails if the receipt was not printed. `byHand`: somebody waits for it, and is also told what the printer reports. */
    print(html: string, printer: string, paper: PaperWidth, byHand: boolean): Promise<void>;
  };

  /** Practice mode: an invented pharmacy, in a window of its own. */
  practice: {
    /** Is this the window with the invented pharmacy? The rest below `start` only works there. */
    isOn(): boolean;
    /** Can it be opened from here? */
    isOffered(): boolean;
    /** Opens it, or brings it to the front. */
    start(language: string, theme: string): Promise<{ success: true }>;
    /** Whom to be. There are no passwords. */
    enter(role: UserRole): Promise<{ success: true; user: User }>;
    getDone(): Promise<PracticeTaskId[]>;
    tick(task: PracticeTaskId, isDone: boolean): Promise<PracticeTaskId[]>;
    /** One of the tasks was done just now. Returns how to stop. */
    onDone(callback: (task: PracticeTaskId) => void): () => void;
    /** Everything that was done is forgotten. */
    restart(): Promise<void>;
    close(): Promise<void>;
  };

  /** The window of this program, on this computer. */
  windowBar: {
    /** The screens draw the top edge of the window themselves. */
    isOurs(): boolean;
    act(action: WindowAction): Promise<void>;
    /** The colours of the bar, for the buttons of Windows in it. */
    setColors(background: string, text: string): Promise<void>;
  };

  app: {
    info(): Promise<AppInfo>;
    restart(): Promise<void>;
  };

  device: {
    getConfig(): Promise<DeviceConfig>;
    /** Takes effect at once, in a new window. */
    saveConfig(config: Pick<DeviceConfig, 'mode' | 'serverHost' | 'serverPort'>): Promise<{ success: true }>;
    /** Only on the main computer. `autostart` is null where that can't be set. */
    getMainStatus(): Promise<{ reachable: boolean; autostart: boolean | null }>;
    /** Windows asks for permission. Returns whether the others get through now. */
    makeReachable(): Promise<boolean>;
    setAutostart(on: boolean): Promise<boolean>;
  };

  connection: {
    /** Called at once, and whenever the server stops answering or is back. Returns how to stop. */
    onChange(callback: (connected: boolean, reason: LostReason | null) => void): () => void;
    /** What was changed, here or on another computer; null after the connection was lost. Returns how to stop. */
    onChanges(callback: (topics: LiveTopic[] | null) => void): () => void;
    /** The other computers that are logged in. Administrators only. */
    getDevices(): Promise<ConnectedDevice[]>;
    /** How far the clock of the main device is ahead of this one, in milliseconds. */
    getClockOffset(): Promise<number>;
    /** The date of the main device and the last sale, if both can't be right. */
    getClockDoubt(): Promise<ClockDoubt | null>;
    /** The date of the main device is right. Administrators only. */
    confirmClock(): Promise<ClockDoubt | null>;
    /** The clock settings of Windows on this computer. */
    openClock(): Promise<void>;
  };

  discovery: {
    scan(): Promise<DiscoveredServer[]>;
  };

  notifyReady(): void;
  onStartupRecurringGenerated(callback: (data: { count: number }) => void): void;

}

/** As in platform/electron/copy-keeper.ts */
export interface CopyHere {
  id: string | null;
  /** The moment the copy is from. */
  from: string | null;
  problem: string | null;
}

/** `silent`: no answer. `another`: a different main device has its address. `…-old`: its version or this one has to be updated. */
export type LostReason = 'silent' | 'another' | 'server-old' | 'client-old';

/** As in core/events/live-updates.ts */
export type LiveTopic = 'products' | 'stock' | 'counts' | 'shifts' | 'users' | 'settings' | 'orders';

export interface ConnectedDevice {
  name: string;
  address: string;
  user: string;
  since: string;
}

export interface DiscoveredServer {
  app: string;
  /** Missing from versions before December 2026. */
  id?: string;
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
  /** Which main device this client belongs to. */
  serverId?: string;
  lanIp: string;
  allLanIps?: Array<{ name: string; address: string }>;
}

// ─── Filter types ────────────────────────────────────────────────────────────

export interface ProductFilters {
  search?: string;
  category_id?: number;
  /** `sold`: what is sold most first. */
  sort_by?: 'name' | 'created_at' | 'sold';
  sort_dir?: 'asc' | 'desc';
  page?: number;
  limit?: number;
}

/** `how`: whether what was typed is in there, or only something that looks or sounds like it. */
export interface ProductPage extends PaginatedResult<Product> { how?: FoundHow }

/** A product in the list of the stock, with what lies on its shelf. */
export type StockListRow = Product & Pick<StockOverviewRow, 'on_shelf' | 'next_expiry'>;

/** Which products the list shows: those without anything to sell, with goods that expire soon, that hardly sell, or that are in stock without a price. */
export type StockFilter = 'sold-out' | 'soon' | 'slow' | 'no-price';

export interface StockListFilters extends Omit<ProductFilters, 'sort_by' | 'sort_dir'> {
  show?: StockFilter;
  sort_by?: 'name' | 'created_at';
}

export interface StockListPage extends PaginatedResult<StockListRow> {
  how?: FoundHow;
  /** How many of the products found each filter has. `slow` only for those who may see what hardly sells. */
  counts: { all: number } & Partial<Record<StockFilter, number>>;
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
