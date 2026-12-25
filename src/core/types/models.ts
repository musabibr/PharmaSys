/**
 * Domain model interfaces — derived from the database schema.
 * All money values are INTEGER whole SDG (SDG has no minor units).
 * All quantities are INTEGER base units (smallest unit).
 */

import type { PartOrder } from '../common/count-parts';
import type { PermissionKey } from '../common/permissions';
import type { Likeness } from '../common/product-names';
import type { FoundHow, SearchedProduct } from '../common/product-search';
import type { ToBuy } from '../common/to-buy';

// ─── Enums ───

export type UserRole = 'admin' | 'pharmacist' | 'cashier';

export type BatchStatus = 'active' | 'quarantine' | 'sold_out';

export type TransactionType = 'sale' | 'return' | 'void';

export type PaymentMethod = 'cash' | 'bank_transfer' | 'mixed';

export type ExpensePaymentMethod = 'cash' | 'bank_transfer';

export type UnitType = 'parent' | 'child';

export type ShiftStatus = 'open' | 'closed';

export type VarianceType = 'shortage' | 'overage' | 'balanced';

export type AdjustmentType = 'damage' | 'expiry' | 'correction';

export type RecurringAmountType = 'monthly' | 'daily';

// ─── User ───

export interface User {
  id: number;
  username: string;
  password_hash: string;
  full_name: string;
  role: UserRole;
  perm_finance: number;
  perm_inventory: number;
  perm_reports: number;
  permissions_json: string | null;
  is_active: number;
  must_change_password: number;
  failed_login_attempts: number;
  locked_until: string | null;
  security_question: string | null;
  security_answer_hash: string | null;
  security_answer_failed_attempts: number;
  security_answer_locked_until: string | null;
  created_at: string;
  updated_at: string;
}

/** User as returned to the client (no password hash) */
export interface UserPublic {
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

// ─── Category ───

export interface Category {
  id: number;
  name: string;
  created_at: string;
}

// ─── Product ───

export interface Product {
  id: number;
  name: string;
  generic_name: string | null;
  usage_instructions: string | null;
  category_id: number | null;
  category_name?: string; // Joined from categories table
  barcode: string | null;
  parent_unit: string;
  child_unit: string;
  conversion_factor: number;
  min_stock_level: number;
  requires_expiry: number;     // 1 = needs an expiry date (default), 0 = never expires
  is_active: number;
  total_stock_base?: number;   // Aggregated from active batches
  selling_price?: number;      // Effective price of FIFO batch (parent unit), for display
  selling_price_child?: number; // Effective price of FIFO batch (child unit), for display
  /** Names and barcodes of the products merged into this one, one a line. It is found by them, too. */
  other_names?: string | null;
  /** In which unit it was mostly sold lately. Only where products are looked up. */
  usual_unit?: UnitType;
  /** The product it was merged into: the one that has its stock and its sales now. */
  merged_into?: number | null;
  created_at: string;
  updated_at: string;
}

/** What the active products are searched and put in order by. */
export interface ProductNames extends SearchedProduct {
  id: number;
  category_id: number | null;
  created_at: string;
}

/** How often a product was sold lately, and how often of these as whole packs. */
export interface SoldLately {
  product_id: number;
  times: number;
  packs: number;
}

/** Two products that look like one. */
export interface LookAlikePair {
  /** How their names differ, or that their barcodes are the same; null for two that somebody has picked. */
  reason: Likeness | 'barcode' | null;
  /** The one that is probably right: sold more often, or with a barcode. */
  keep_id: number;
  products: [LookAlikeProduct, LookAlikeProduct];
  /** The last count found so many units too few of one and too many of the other. */
  count_difference: number | null;
}

export interface LookAlikeProduct extends Pick<Product,
  'id' | 'name' | 'barcode' | 'parent_unit' | 'child_unit' | 'conversion_factor' | 'selling_price' | 'selling_price_child'> {
  /** Everything there is of it, also what is expired or in quarantine. */
  on_hand: number;
  /** How often it was sold, and when last. */
  sales: number;
  last_sold_at: string | null;
}

/** A product that was merged into another one. */
export interface ProductMerge {
  id: number;
  kept_id: number;
  kept_name: string;
  gone_id: number;
  gone_name: string;
  username: string;
  created_at: string;
  /** What there is of the product now, in its units. */
  on_hand: number;
  parent_unit: string;
  child_unit: string;
  conversion_factor: number;
}

export interface MergeOptions {
  /** Whose units are right, when they differ. */
  units?: 'kept' | 'gone';
}

// ─── Batch ───

/** A product with what lies on its shelf. */
export interface StockOverviewRow extends Product {
  /** Base units of all batches, also expired ones and those set aside. */
  on_shelf: number;
  /** Expiry of the batch that expires first, or has expired already. */
  next_expiry: string | null;
  /** Numbers of all batches, one a line. */
  batch_numbers: string | null;
}

export interface Batch {
  id: number;
  product_id: number;
  batch_number: string | null;
  expiry_date: string;
  quantity_base: number;
  cost_per_parent: number;
  cost_per_child: number | null;
  cost_per_child_override: number;
  selling_price_parent: number | null;
  selling_price_child: number | null;
  selling_price_parent_override: number;
  selling_price_child_override: number;
  /** When its price was set by hand; new deliveries then leave it alone (D2). */
  price_manually_set_at?: string | null;
  status: BatchStatus;
  version: number;
  created_at: string;
  updated_at: string;
  // Joined fields
  product_name?: string;
  parent_unit?: string;
  child_unit?: string;
  conversion_factor?: number;
}

// ─── Transaction ───

export interface Transaction {
  id: number;
  transaction_number: string;
  user_id: number;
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
  // display only). May exceed total_amount. Null for non-cash/legacy rows.
  // cash_tendered is always clamped to total_amount — it means cash retained.
  cash_received: number | null;
  payment: string | null; // JSON
  customer_name: string | null;
  customer_phone: string | null;
  notes: string | null;
  is_voided: number;
  void_reason: string | null;
  voided_by: number | null;
  voided_at: string | null;
  parent_transaction_id: number | null;
  created_at: string;
  // Joined fields
  username?: string;
  items?: TransactionItem[];
  // Computed: sum of non-voided child return totals
  returned_amount?: number;
  // Populated by getById for sale transactions
  returns?: Transaction[];
  /** Of returned goods: the number of their sale. Filled by getById. */
  parent_number?: string | null;
  /** Separately-accounted bank-to-cash exchange, if this sale created one. */
  cash_exchange?: CashExchange;
}

export interface TransactionItem {
  id: number;
  transaction_id: number;
  product_id: number;
  batch_id: number;
  quantity_base: number;
  unit_type: UnitType;
  unit_price: number;
  cost_price: number;
  discount_percent: number;
  line_total: number;
  gross_profit: number;
  checkout_discount_allocation: number;
  conversion_factor_snapshot: number;
  created_at: string;
  // Joined fields
  product_name?: string;
  parent_unit?: string;
  child_unit?: string;
  barcode?: string | null;
  product_is_active?: number;
  batch_number?: string | null;
  /** The batch it was sold from was deleted. */
  batch_missing?: number;
  batch_status?: BatchStatus | null;
  expiry_date?: string | null;
}

/** Two sales that look like one that was saved twice. */
export interface DoubledSale {
  first: DoubledSaleRecord;
  second: DoubledSaleRecord;
  /** Between the two. */
  seconds: number;
  /** Hardly anything else explains it. The others can also be two customers with the same wish. */
  likely: boolean;
  username: string;
  total_amount: number;
  items: Array<{ product_name: string; quantity: number; unit: string }>;
}

export interface DoubledSaleRecord {
  id: number;
  transaction_number: string;
  created_at: string;
}

// ─── Sales History ───

export interface ProductSaleRecord {
  item_id:                    number;
  transaction_id:             number;
  transaction_number:         string;
  transaction_type:           TransactionType;
  created_at:                 string;
  quantity_base:              number;
  unit_type:                  UnitType;
  unit_price:                 number;
  line_total:                 number;
  conversion_factor_snapshot: number;
  username:                   string;
  customer_name:              string | null;
  payment_method:             PaymentMethod | null;
  batch_id:                   number;
  batch_number:               string | null;
  product_id:                 number;
  product_name:               string;
  parent_unit:                string;
  child_unit:                 string;
}

export interface ProductSaleFilters {
  product_ids?:      number[];   // multi-product filter
  batch_id?:         number;
  user_id?:          number;
  start_date?:       string;
  end_date?:         string;
  transaction_type?: 'sale' | 'return';
  page?:             number;
  limit?:            number;
}

// ─── Shift ───

export interface Shift {
  id: number;
  user_id: number;
  opened_at: string;
  closed_at: string | null;
  opening_amount: number;
  expected_cash: number | null;
  actual_cash: number | null;
  variance: number | null;
  variance_type: VarianceType | null;
  notes: string | null;
  status: ShiftStatus;
  // Joined fields
  username?: string;
  // Computed from transactions
  total_cash_sales?: number;
  total_cash_returns?: number;
  total_cash_exchanges?: number;
  total_supplier_payments?: number;
  total_bank_sales?: number;
  total_bank_returns?: number;
  total_bank_exchanges?: number;
  total_sales?: number;
  total_returns?: number;
  /** Paid from the drawer */
  total_cash_expenses?: number;
  total_cash_drops?: number;
}

/** A computer that keeps a copy of the data. */
export interface CopyKeeper {
  id: string;
  name: string;
  since: string;
  /** When the copy that it has was made; null until the first has arrived. */
  last: string | null;
}

/** Where the data of the shop is. */
export interface CopyPlaces {
  main: string;
  keepers: CopyKeeper[];
  /** The last copy that was saved on another disk, such as a USB stick. */
  outside: { at: string; folder: string } | null;
  /** When the newest of all these copies was made. */
  newest: string | null;
  /** If this computer broke now, too much would be lost. */
  due: boolean;
}

/** The date of the main computer and the day of the last sale, when the two can't both be right. */
export interface ClockDoubt {
  now: string;
  last_sale: string;
}

// ─── Expense ───

export interface ExpenseCategory {
  id: number;
  name: string;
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
  /** The full count it belongs to, and the part of it that it is for. */
  round_id: number | null;
  part_id: number | null;
  /**
   * 'walk': no list, whatever is scanned along the shelves joins it. 'absent':
   * what nobody found in a full count. 'daily': the few products of a day.
   */
  kind: 'walk' | 'absent' | 'daily' | null;
  /** When `assigned_to` began with it or took it over. */
  assigned_at: string | null;
  created_at: string;
  created_by_username?: string;
  assigned_to_username?: string;
  round_name?: string | null;
  round_status?: CountRound['status'] | null;
  part_title?: string | null;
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
  other_names?: string | null;
  batch_number?: string;
  parent_unit?: string;
  child_unit?: string;
  conversion_factor?: number;
  counted_by_username?: string | null;
  /** The product that has the stock now: another one if it was merged. */
  stock_product_id?: number;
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
  /** What was entered at first, when somebody corrected the number later, and who that was. */
  first_quantity?: number | null;
  corrected_at?: string | null;
  corrected_by_username?: string | null;
  /** 1 when a full count wants the product counted again all the same. */
  outdated?: number;
  /** The part of the full count that the product is in. */
  part_id?: number | null;
  part_title?: string | null;
  /** In an open count: what the same full count has found of the product before, in another place or on another day. */
  before?: EarlierEntry | null;
}

/** A corrected entry, and by how many units the stock has changed with it. */
export interface CorrectedCount {
  item: CycleCountItem;
  stock_change: number;
}

/** What somebody has counted of a product before, elsewhere (see inTwoPlaces). */
export interface EarlierEntry {
  id: number;
  quantity: number;
  /** What was in the system at that time. */
  system_quantity: number;
  counted_at: string;
  username: string | null;
  /** Units that went out between that entry and the one that has this before it. */
  sold_between: number;
  /** Units that came in since then. */
  received_since: number;
}

/** Everything in stock, counted in parts by several people over several days. Each part is a stock count of its own. */
export interface CountRound {
  id: number;
  name: string;
  order_by: PartOrder;
  part_size: number;
  status: 'open' | 'finished';
  created_by: number;
  created_by_username?: string;
  created_at: string;
  finished_at: string | null;
}

/** A full count in the list, valued at cost. */
export interface CountRoundSummary extends CountRound {
  counted: number;
  differences: number;
  shortage_value: number;
  overage_value: number;
}

export interface CountPart {
  id: number;
  /** The category, when the parts follow the categories. */
  title: string | null;
  /** The names of its first and last product. */
  first: string;
  last: string;
  products: number;
  /** Not counted yet. A product that was sold out meanwhile needs no counting. */
  to_count: number;
  /** Not on the shelf, although the system has some. */
  not_found: number;
  /** The count that is open for it, who is at it, and when that began or something was entered last. */
  count_id: number | null;
  counter_id: number | null;
  counter: string | null;
  active_at: string | null;
}

export interface CountRoundDetails extends CountRound {
  products: number;
  to_count: number;
  parts: CountPart[];
  /** Other open counts that belong to it, such as those of people who scan along the shelves. */
  counts: Array<Pick<CycleCount, 'id' | 'name' | 'kind'> & { counter_id: number | null; counter: string | null; counted: number }>;
  /** Products nobody found on their shelf. */
  missing: MissingProduct[];
  /** Counted products that agree with the system, and those there were less or more of. */
  right: number;
  less: number;
  more: number;
}

export interface MissingProduct {
  product_id: number;
  name: string;
  parent_unit: string;
  child_unit: string;
  conversion_factor: number;
  part_id: number;
  /** What the system had when the shelf was searched, and what it has now: something else means that it was sold or received since. */
  not_found: number;
  stock_now: number;
  /** Somebody has decided that there is none. */
  is_absent: boolean;
}

/** One part with everything that was counted of it, by whom, and what is left. */
export interface CountPartDetails extends CountPart {
  round_id: number;
  items: CycleCountItem[];
}

export interface CountRoundInput {
  name: string;
  order_by: PartOrder;
  part_size: number;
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
  /**
   * Products nobody counted keep their stock, or are not there. Has to be said
   * when there are any. In a part of a full count 'missing' says that they
   * weren't on the shelf: whether there are none is decided at the end.
   */
  uncounted?: 'keep' | 'zero' | 'missing';
  /** Rows that keep their stock although they were counted. */
  leave_out?: number[];
}

/** Changing or deleting what an invoice brought in: products whose stock stays, because they were counted since. */
export interface StockKept {
  stock_kept: string[];
}

/** A product as the start of a stock count needs it. */
export interface CountableProduct {
  id: number;
  name: string;
  generic_name: string | null;
  barcode: string | null;
  other_names: string | null;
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

export interface CreateCycleCountInput {
  name: string;
  notes?: string | null;
  assigned_to?: number | null;
  /** What to count. With a list, also an empty one, the count starts at once. */
  product_ids?: number[];
}

export interface Expense {
  id: number;
  category_id: number;
  amount: number;
  description: string | null;
  expense_date: string;
  payment_method: ExpensePaymentMethod;
  user_id: number;
  shift_id: number | null;
  is_recurring: number;
  recurring_expense_id: number | null;
  is_revoked: number;
  created_at: string;
  // Joined fields
  category_name?: string;
  username?: string;
}

// ─── Recurring Expense ───

export interface RecurringExpense {
  id: number;
  name: string;
  category_id: number;
  amount_type: RecurringAmountType;
  amount: number;
  payment_method: ExpensePaymentMethod;
  is_active: number;
  day_of_month: number;   // 1–28; only used when amount_type = 'monthly'
  created_by: number;
  created_at: string;
  // Joined fields
  category_name?: string;
  created_by_username?: string;
  // Computed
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
  day_of_month?: number;  // 1–28; only used when amount_type = 'monthly'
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

// ─── Cash Drop ───

export interface CashDrop {
  id: number;
  shift_id: number;
  amount: number;
  reason: string | null;
  user_id: number;
  created_at: string;
  // Joined fields
  username?: string;
}

// ─── Cash Exchange ───

/**
 * A bank-to-cash exchange that is separate from sales. It changes bank and
 * drawer balances only; it must never alter invoice totals, revenue, stock,
 * returns, or profit.
 */
export interface CashExchange {
  id: number;
  /** Null for a standalone exchange. */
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
  // Joined fields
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
  /** Assigned only by trusted server code for exchanges created from a sale. */
  linked_transaction_id?: number | null;
  /** Admin override flag to bypass cash availability validation */
  admin_override?: boolean;
  /** The transfer was taken for something else already, and pays for this, too. */
  transfer_confirmed?: boolean;
}

/** What a bank transfer was taken for already: a sale, or cash that was handed out. */
export interface TransferUse {
  /** Null for cash that was handed out without a sale. */
  transaction_number: string | null;
  amount: number;
  created_at: string;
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

// ─── Held Sale ───

export interface HeldSale {
  id: number;
  user_id: number;
  customer_note: string | null;
  items_json: string;
  total_amount: number;
  created_at: string;
  // Parsed field
  items?: unknown[];
  /** Null in records of earlier versions. */
  cart?: HeldCart | null;
  username?: string;
}

/** What belongs to a cart besides its goods. It gets its id back, so that it can't be sold twice. */
export interface HeldCart {
  id: string;
  /** Discount on the whole sale. */
  discount?: number;
  customer?: string;
  phone?: string;
  notes?: string;
}

// ─── Inventory Adjustment ───

export interface InventoryAdjustment {
  id: number;
  product_id: number;
  batch_id: number;
  quantity_base: number;
  reason: string | null;
  type: AdjustmentType;
  user_id: number;
  created_at: string;
  /** Set when this adjustment reverses an earlier one (B6) — replaces the
   *  old sign-based heuristic and string-matched "already reversed" check. */
  reverses_adjustment_id?: number | null;
  /** The stock count that booked it, or that keeps the stock as it is although an invoice from before was corrected. */
  cycle_count_id?: number | null;
  /** Booked because the invoice line that brought in this batch was corrected or deleted. */
  corrects_batch_id?: number | null;
  // Joined fields
  product_name?: string;
  batch_number?: string;
  username?: string;
}

// ─── Stock Entry ───

/**
 * `entered` in a form or a file, `found` at the till, `earlier`: from before this was written down, so it
 * was worked out, `changed` by an earlier version that didn't say why, `unknown`: a difference that nobody can explain.
 */
export type StockEntryKind = 'entered' | 'found' | 'earlier' | 'changed' | 'unknown';

/** Units that came into stock without an invoice. */
export interface StockEntry {
  id: number;
  product_id: number;
  /** Null for what came in with batches that were deleted. */
  batch_id: number | null;
  quantity_base: number;
  kind: StockEntryKind;
  user_id: number | null;
  created_at: string | null;
}

// ─── Stock Check ───

/** Why the stock of a product has changed. `counted`: by stock counts, `corrected`: by hand or by the program, `unknown`: nobody wrote it down. */
export type StockMovementKind =
  | 'entered' | 'bought' | 'sold' | 'returned' | 'damaged' | 'expired' | 'found' | 'corrected' | 'counted' | 'unknown';

export interface StockCheckRow {
  product_id: number;
  name: string;
  generic_name: string | null;
  other_names: string | null;
  barcode: string | null;
  parent_unit: string;
  child_unit: string;
  conversion_factor: number;
  is_active: number;
  on_hand: number;
  /** Bought, or entered without an invoice. These four add up to what there should be. */
  came_in: number;
  sold: number;
  came_back: number;
  /** Less than 0 was taken out: broken, expired, or put right. */
  adjusted: number;
  /** What stock counts found: less than 0 is missing, more than 0 too many. */
  difference: number;
  /** Units on hand that nobody can explain, more or less than there should be: the product has to be counted. */
  unexplained: number;
  /** What the difference cost. Only for users who may see costs. */
  worth?: number;
}

/** A difference that is still open. */
export interface StockDifference {
  units: number;
  at: string;
  count_id: number | null;
  count_name: string | null;
  note: string | null;
  username: string | null;
  worth?: number;
}

export interface StockCheckDetails extends StockCheckRow {
  /** They add up to what there should be. */
  movements: Array<{ kind: StockMovementKind; units: number; records: number; first_at: string | null }>;
  differences: StockDifference[];
  /** Counts that found something else, but left the stock as it was. */
  not_booked: StockDifference[];
}

/** One invoice, sale, report, … that has changed the stock of a product. */
export interface StockRecord {
  kind: StockMovementKind;
  at: string | null;
  units: number;
  username: string | null;
  /** Number of the invoice or receipt, name of the count. */
  number: string | null;
  /** The supplier, the reason, or how an entry came about. */
  note: string | null;
  purchase_id: number | null;
  transaction_id: number | null;
}

// ─── Audit Log ───

export interface AuditLog {
  id: number;
  user_id: number | null;
  action: string;
  table_name: string | null;
  record_id: number | null;
  old_values: string | null; // JSON
  new_values: string | null; // JSON
  ip_address: string | null;
  created_at: string;
  // Joined fields
  username?: string;
  // Resolved display name of the affected row — a product name directly for
  // table_name='products', or the product that owns the batch for
  // table_name='batches' (record_id is a batch id there, which means
  // nothing to a pharmacist/cashier reading the history — see I4/UX).
  product_name?: string | null;
  batch_number?: string | null;
}

// ─── Settings ───

export interface Setting {
  key: string;
  value: string | null;
  updated_at: string;
}

/**
 * Cash exchange validation settings to control drawer balance checks
 */
export interface CashExchangeValidationSettings {
  /** Whether to validate cash availability in drawer before allowing exchanges */
  enabled: boolean;
  /** 'warning' shows a warning but allows proceed, 'strict' blocks entirely */
  mode: 'warning' | 'strict';
  /** Minimum cash threshold (SDG) - allow exchanges if drawer cash >= this amount */
  min_cash_threshold: number;
  /** Whether admins can override strict validation */
  allow_admin_override: boolean;
  /** Whether to use real-time expected cash calculation vs opening amount */
  use_realtime_calculation: boolean;
  /** Cash calculation template: 'shift_only' or 'shift_with_reserve' */
  cash_calculation_mode: 'shift_only' | 'shift_with_reserve';
  /** Cash reserve amount (SDG) - added to shift cash when using 'shift_with_reserve' */
  cash_reserve_amount: number;
}

// ─── Input Types (for create/update operations) ───

export interface CreateUserInput {
  username: string;
  password: string;
  full_name: string;
  role: UserRole;
  perm_finance?: boolean;
  perm_inventory?: boolean;
  perm_reports?: boolean;
  permissions?: PermissionKey[];
}

export interface UpdateUserInput {
  full_name?: string;
  role?: UserRole;
  perm_finance?: boolean;
  perm_inventory?: boolean;
  perm_reports?: boolean;
  permissions?: PermissionKey[];
  is_active?: boolean;
}

export interface CreateProductInput {
  name: string;
  generic_name?: string;
  usage_instructions?: string;
  category_id?: number;
  barcode?: string;
  parent_unit?: string;
  child_unit?: string;
  conversion_factor?: number;
  min_stock_level?: number;
  requires_expiry?: boolean;
}

export interface UpdateProductInput {
  name?: string;
  generic_name?: string;
  usage_instructions?: string;
  category_id?: number;
  barcode?: string;
  parent_unit?: string;
  child_unit?: string;
  conversion_factor?: number;
  min_stock_level?: number;
  requires_expiry?: boolean;
  is_active?: boolean;
  /**
   * When conversion_factor changes on a product that already has stock, decides
   * what happens to existing quantities:
   *   'keep_units' (default) — physical unit count is preserved (no rescale).
   *   'keep_packs'           — pack/box count is preserved (quantity_base is
   *                            recomputed as base × newCf/oldCf, rounded).
   * Not persisted; only read by ProductService.update.
   */
  rescaleStock?: 'keep_units' | 'keep_packs';
}

export interface CreateBatchInput {
  product_id: number;
  batch_number?: string;
  expiry_date: string;
  quantity_base: number;
  cost_per_parent: number;
  cost_per_child?: number;
  /** Left out or 0: the cost plus the usual markup. */
  selling_price_parent?: number;
  selling_price_child?: number;
  selling_price_parent_override?: number;
  cost_per_child_override?: number;
  selling_price_child_override?: number;
  /** B7: a batch created with an already-past/-today expiry must start in
   *  quarantine, not active — the caller computes this against expiry_date. */
  status?: BatchStatus;
  /** Its price also goes to batches whose price was set by hand. */
  replace_own_prices?: boolean;
}

export interface UpdateBatchInput {
  batch_number?: string;
  expiry_date?: string;
  quantity_base?: number;
  cost_per_parent?: number;
  cost_per_child?: number;
  selling_price_parent?: number;
  selling_price_child?: number;
  selling_price_parent_override?: number;
  cost_per_child_override?: number;
  selling_price_child_override?: number;
  status?: BatchStatus;
  version: number; // Required for optimistic locking
  /** Required whenever quantity_base is being changed (B5) — captured on the correction adjustment. */
  reason?: string;
  /** Set by BatchService.update when a caller manually edits a selling
   *  price — opts the batch out of future automatic price cascades (D2). */
  price_manually_set_at?: string | null;
  /** The other batches keep their price, also when this is the latest delivery. */
  only_this_batch?: boolean;
}

export interface CreateTransactionInput {
  transaction_type: TransactionType;
  /** The cart this sale is made of. A cart is sold once: sent again, it gets the sale from the first time. */
  cart_id?: string;
  /** Sum of the lines after their own discounts. */
  subtotal: number;
  /** Discount on the whole sale only; line discounts are already in the lines. */
  discount_amount?: number;
  tax_amount?: number;
  /** What the till showed. A sale that doesn't add up to it is refused. */
  total_amount: number;
  payment_method: PaymentMethod;
  bank_name?: string;
  reference_number?: string;
  /** The transfer has paid for something else already, and pays for this, too. */
  transfer_confirmed?: boolean;
  /** Gross amount received in the bank for a pure bank-transfer sale. */
  bank_received_amount?: number;
  cash_tendered?: number;
  payment?: string | Record<string, number>; // JSON string or object for mixed payments
  /** Excess bank payment, persisted as an independent linked exchange record. */
  cash_exchange?: CreateCashExchangeInput;
  customer_name?: string;
  customer_phone?: string;
  notes?: string;
  items: CreateTransactionItemInput[];
}

export interface CreateTransactionItemInput {
  product_id: number;
  batch_id?: number; // Optional — FIFO auto-selects if not provided
  quantity: number; // Display units (not base)
  unit_type: UnitType;
  unit_price?: number; // Optional — the batch's own price if not provided
  discount_percent?: number;
  /** Small units to a pack, as the till knows it. The sale is refused if that has changed meanwhile. */
  conversion_factor?: number;
}

/** What a search for the sale of returned goods finds. */
export interface FoundSales {
  /** The one sale that has this number. */
  sale_id: number | null;
  /** Or else those it could be, the newest first. */
  sales: SoldSale[];
  /** How well the names of their products fit, if they were found by them. */
  how?: FoundHow;
}

export interface SoldSale {
  id: number;
  transaction_number: string;
  created_at: string;
  username: string;
  customer_name: string | null;
  total_amount: number;
  returned_amount: number;
  is_voided: number;
  /** What was searched for comes first. */
  goods: SoldGoods[];
}

/** A product of a sale, all batches together. */
export interface SoldGoods {
  product_id: number;
  product_name: string | null;
  quantity_base: number;
  unit_type: UnitType;
  conversion_factor_snapshot: number;
  parent_unit: string | null;
  child_unit: string | null;
}

/** A sale whose goods come back, without what they cost. */
export interface SaleForReturn
  extends Pick<Transaction, 'id' | 'transaction_number' | 'created_at' | 'username' | 'customer_name' | 'payment_method' | 'bank_name' | 'total_amount' | 'discount_amount' | 'cash_tendered'> {
  items: Array<Omit<TransactionItem, 'cost_price' | 'gross_profit'>>;
  /** Small units that came back earlier, by batch. */
  returned: ReturnedQuantityMap;
  returns: Array<Pick<Transaction, 'id' | 'transaction_number' | 'created_at' | 'username' | 'total_amount' | 'cash_tendered'>>;
  /** Why it can't come back, for the person at the counter. */
  problem: string | null;
  /** This user has to open a shift first. */
  needs_shift: boolean;
  /** What is in the drawer of this user's shift. */
  drawer: number | null;
}

export interface CreateReturnInput {
  original_transaction_id: number;
  items: CreateReturnItemInput[];
  notes?: string;
}

export interface CreateReturnItemInput {
  batch_id: number;
  unit_type: UnitType;
  quantity: number; // Display units
}

export interface CreateExpenseInput {
  category_id: number;
  amount: number; // Minor units
  description?: string;
  expense_date: string;
  payment_method?: ExpensePaymentMethod;
  is_recurring?: number;
  recurring_expense_id?: number;
}

export interface CreateCashDropInput {
  amount: number; // Minor units
  reason?: string;
}

/** A product as an invoice line, a file or quick entry describes it. */
export interface ProductDetails {
  name: string;
  generic_name?: string;
  usage_instructions?: string;
  category_name?: string;
  barcode?: string;
  parent_unit?: string;
  child_unit?: string;
  conversion_factor?: number;
  min_stock_level?: number;
}

export interface BulkCreateProductInput extends ProductDetails {
  /** This existing product, instead of the one with the row's barcode or name. */
  product_id?: number;
  /** For an existing product: replace its generic name, instructions, minimum stock and price with the row's. */
  update?: boolean;
  /** The product's other batches keep their prices, instead of taking the one of these goods. */
  keep_other_prices?: boolean;
  batch_number?: string;
  expiry_date?: string;
  /** In small units. 0 or left out: the product only. */
  quantity_base?: number;
  cost_per_parent?: number;
  /** Optional explicit small-unit cost; derived from the parent cost when omitted. */
  cost_per_child?: number;
  /** Left out or 0: as much as now, or the cost plus the usual markup (see usualPrices). */
  selling_price_parent?: number;
  /** Optional explicit small-unit price; derived from the parent price when omitted. */
  selling_price_child?: number;
}

/** What became of a row, in the order the rows were sent. */
export interface ImportedRow {
  success: boolean;
  name: string;
  /** The product it went to. */
  id?: number;
  /** Whether there was no such product before. */
  created?: boolean;
  error?: string;
}

// ─── Bulk Price Update ───

// D3: this was named 'margin_over_cost' but the formula below (basis * (1 +
// pct/100)) is a MARKUP, not a margin — at cost 1000 and "25%" it produces
// 1250, a 25% markup that is only a 20% margin. Renamed to match what it
// actually computes rather than changing the arithmetic (markup-on-cost is
// the more common retail pricing intent); true margin % is still shown
// correctly elsewhere (BulkPriceUpdatePage's marginPct()) — only this mode's
// name was wrong.
export type BulkPriceUpdateMode = 'markup_over_cost' | 'increase_current';
export type BulkPriceUpdateRounding = 1 | 50 | 100;

export interface BulkPriceUpdateOptions {
  /** 'markup_over_cost' = latest batch cost x (1+percent); 'increase_current' = current sell x (1+percent). */
  mode: BulkPriceUpdateMode;
  percent: number;
  rounding: BulkPriceUpdateRounding;
  exclude_product_ids?: number[];
  exclude_category_ids?: number[];
}

/** One row per active product that has at least one in-stock, unexpired active batch. */
export interface LatestBatchPricing {
  product_id: number;
  product_name: string;
  category_id: number | null;
  category_name: string | null;
  conversion_factor: number;
  latest_cost: number;
  current_sell: number;
  current_sell_child: number;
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

/** One product's explicit new prices for the manual (selected-products) update. */
export interface ManualPriceUpdateItem {
  product_id: number;
  selling_price_parent: number;
  /** Small-unit price; derived by floor division from the parent when omitted. */
  selling_price_child?: number | null;
  /** The price of a pack that was on the screen: refused if somebody has changed it since. */
  before?: number;
}

// ─── Filter Types ───

export interface TransactionFilters {
  start_date?: string;
  end_date?: string;
  transaction_type?: TransactionType;
  payment_method?: PaymentMethod;
  is_voided?: boolean;
  user_id?: number;
  shift_id?: number;
  search?: string;
  min_amount?: number;
  max_amount?: number;
  page?: number;
  limit?: number;
}

export interface ShiftFilters {
  start_date?: string;
  end_date?: string;
  user_id?: number;
  status?: ShiftStatus;
  page?: number;
  limit?: number;
}

export interface ExpenseFilters {
  start_date?: string;
  end_date?: string;
  category_id?: number;
  search?: string;
  is_recurring?: number; // 0 = manual only, 1 = recurring only
  page?: number;
  limit?: number;
}

export interface ProductFilters {
  search?: string;
  category_id?: number;
  /** 'sold': what was sold most often lately comes first. A search puts what fits best first, unless it is 'created_at'. */
  sort_by?: 'name' | 'created_at' | 'sold';
  sort_dir?: 'asc' | 'desc';
  page?: number;
  limit?: number;
}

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

/** What the filters of that list go by. */
export interface ShelfFacts {
  id: number;
  /** What can be sold, and what lies there. */
  stock: number;
  on_shelf: number;
  next_expiry: string | null;
  /** The next expiry from today on. */
  expires: string | null;
  price: number;
  is_slow: number;
}

/** A line of an invoice, and the batch its goods went into. */
export interface BatchDelivery {
  batch_id: number;
  units: number;
  purchase_id: number;
  purchase_number: string;
  invoice_reference: string | null;
  purchase_date: string;
  supplier_id: number | null;
  supplier_name: string | null;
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

export interface AuditLogFilters {
  start_date?: string;
  end_date?: string;
  user_id?: number;
  action?: string;
  table_name?: string;
  /** Show only events for this exact row (requires table_name — record_id is not unique across tables). */
  record_id?: number;
  /** Free-text filter over action, username, and the JSON old/new values (server-side; I5). */
  search?: string;
  page?: number;
  limit?: number;
}

export interface BatchFilters {
  status?: BatchStatus;
  category_id?: number;
  search?: string;
  page?: number;
  limit?: number;
}

export interface InventoryValuationFilters {
  category_id?: number;
  search?: string;
  page?: number;
  limit?: number;
}

export interface AdjustmentFilters {
  batch_id?: number;
  product_id?: number;
  type?: AdjustmentType;
  start_date?: string;
  end_date?: string;
  /** Text search across product name, batch number, and reason (G7). */
  search?: string;
  page?: number;
  limit?: number;
}

// ─── Report Types ───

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

export interface InventoryValuationItem {
  product_id: number;
  name: string;
  category_name: string | null;
  parent_unit: string;
  child_unit: string;
  conversion_factor: number;
  /** Raw stock count across every batch status — kept so a product whose
   *  entire stock is expired/quarantined still appears in the report. */
  total_stock_base: number;
  /** Sellable-only (status='active', not expired) — matches the Dashboard's
   *  inventory value exactly (E1). */
  cost_value: number;
  retail_value: number;
  /** Expired or quarantined stock, valued separately so the write-off
   *  exposure is visible instead of silently inflating cost_value/retail_value. */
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

/** The first page. What is missing isn't for the person who asks. */
export interface Today {
  /** Sales without what came back. */
  sold?: {
    today: number;
    sales: number;
    /** What is sold on such a weekday, or null if that isn't known yet. */
    usual: number | null;
    month: number;
    /** On the same days of the month before; null if nothing was sold then. */
    month_before: { from: string; to: string; amount: number } | null;
    /** The last two weeks, today last, also days without sales. */
    days: Array<{ date: string; amount: number }>;
    /** What brought in most in the last seven days. */
    best: Array<{ name: string; amount: number }>;
  };
  /** What is left after the cost of the goods, losses and expenses, as on the profit page. */
  left?: { today: number; month: number };
  /** The cash that should be in the drawers now. */
  drawers?: { cash: number; open: number };
  /** To all suppliers together. */
  owed?: number;
  /** What the goods that can be sold have cost, and what they will bring in. */
  stock?: { cost: number; retail: number };
  /** What expires within the days of the settings, what has to be bought and isn't on the order list, and what has to be paid: how much, and the first of it. */
  expiring?: { batches: number; days: number; first: ExpiringBatch[] };
  to_buy?: { products: number; first: ProductToBuy[] };
  payments?: { payments: number; amount: number; first: OpenPayment[] };
  todo: ToDo;
}

/** What somebody should do. It is there until it is done. */
export interface ToDo {
  /** Batches that still lie in stock, with what they cost. */
  expired?: { batches: number; worth?: number };
  /** Suppliers whose money is due by tomorrow or late, the longest wait first. */
  debts?: DueDebt[];
  drawers?: WrongDrawer[];
  forgotten_shifts?: ForgottenShift[];
  /** Products on the shelf that the till can't sell, because they have no price. */
  no_price?: number;
  /** Lines of invoices that are kept for later: not in stock yet. */
  parked?: { lines: number; invoices: number };
  /** Products that sell and end within a week, and that nobody has put on the order list. */
  running_out?: { products: number; sold_out: number };
  doubled_sales?: number;
  full_count?: { name: string; counted: number; to_count: number };
  /** Products of today's small count that are left. */
  daily_count?: number;
  /** Other counts that nobody has finished since yesterday or longer. */
  forgotten_counts?: number;
  /** How often the till had goods in the hand lately that the records didn't know, and the entry of the last time. */
  found?: { times: number; last: number };
  /** The newest copy on another computer or disk is too old, or there is none. */
  old_copy?: { last: string | null };
}

export type ExpiringBatch = Pick<Batch, 'id' | 'product_id' | 'product_name' | 'batch_number' | 'expiry_date' | 'quantity_base' | 'parent_unit' | 'child_unit' | 'conversion_factor'>;

/** One payment that is still open: an instalment, or what is owed on an invoice without any. */
export interface OpenPayment {
  purchase_id: number;
  purchase_number: string;
  invoice_reference: string | null;
  /** Null for invoices that name none. */
  supplier_id: number | null;
  supplier: string | null;
  due: string;
  amount: number;
  alert_days_before: number;
}

export interface DueDebt {
  /** Null for invoices that name none. */
  supplier_id: number | null;
  supplier: string | null;
  /** The oldest day that was missed, or the next one. */
  due: string;
  amount: number;
}

/** A shift that was closed with more (or, below 0, less) in the drawer than expected. */
export interface WrongDrawer {
  shift_id: number;
  username: string;
  closed_at: string;
  variance: number;
  notes: string | null;
}

export interface ForgottenShift {
  shift_id: number;
  username: string;
  opened_at: string;
}

export interface ShiftExpectedCash {
  opening_amount: number;
  total_cash_sales: number;
  total_cash_returns: number;
  total_cash_expenses: number;
  total_cash_drops: number;
  total_cash_exchanges: number;
  /** Taken out of the drawer for suppliers. */
  total_supplier_payments: number;
  expected_cash: number;
  // Bank summary
  total_bank_sales: number;
  total_bank_returns: number;
  total_bank_exchanges: number;
  // Combined totals
  total_sales: number;
  total_returns: number;
}

export interface ShiftReport {
  shift: Shift;
  transactions: Transaction[];
  expenses: Expense[];
  cash_drops: CashDrop[];
  cash_exchanges: CashExchange[];
  supplier_payments: Array<{ id: number; supplier_name: string | null; amount: number; username: string; created_at: string }>;
  summary: {
    total_sales: number;
    total_returns: number;
    total_expenses: number;
    total_cash_drops: number;
    total_cash_exchanges: number;
    total_supplier_payments: number;
    transaction_count: number;
  };
}

/** Small units that came back, by batch. */
export type ReturnedQuantityMap = Record<string, number>;

// ─── Purchase Management ───

export type PurchasePaymentStatus = 'unpaid' | 'partial' | 'paid';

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
  /** The order of an earlier version that this invoice delivered. */
  purchase_order_id?: number | null;
  created_at: string;
  updated_at: string;
  // Joined fields
  supplier_name?: string;
  po_number?: string | null;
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
  /** Pack size when the line was received; the product's own can change later. */
  conversion_factor_snapshot: number;
  // Joined fields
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
  /** The payment to the supplier that covered it, maybe together with others. */
  supplier_payment_id: number | null;
  // Joined fields
  purchase_number?: string;
  supplier_name?: string;
  paid_by_username?: string;
  taken_from?: PaidFrom | null;
  bank_name?: string | null;
}

// ─── Paying a supplier ───

/** The drawer of a shift, the bank, or the pocket of whoever paid. */
export type PaidFrom = 'drawer' | 'bank' | 'own';

/** A part of a debt, and the day it is due. */
export interface DuePart {
  due_date: string;
  amount: number;
}

export interface OpenInvoice {
  id: number;
  purchase_number: string;
  invoice_reference: string | null;
  supplier_id: number | null;
  purchase_date: string;
  alert_days_before: number;
  total_amount: number;
  /** What is still owed on it. */
  open: number;
  /** When that is due, the oldest first. Adds up to `open`. */
  due: DuePart[];
}

/** What is owed to a supplier. `later` to `late_more` add up to `owed`. */
export interface SupplierDebt {
  /** Null for invoices that name none. */
  supplier: Supplier | null;
  open_invoices: number;
  owed: number;
  later: number;
  /** Due within the days that an invoice is announced before. */
  soon: number;
  late_15: number;
  late_30: number;
  late_more: number;
  /** The oldest day that was missed. */
  late_since: string | null;
  /** The next day from today on, with everything that is due then. */
  next: DuePart | null;
}

/** A drawer that money can be taken out of. */
export interface Drawer {
  shift_id: number;
  user_id: number;
  username: string;
  expected_cash: number;
}

export interface PaySupplierInput {
  /** What each invoice gets. `open` is what was owed on it when the person decided. */
  invoices: Array<{ id: number; open: number; amount: number }>;
  taken_from: PaidFrom;
  /** An administrator can take it out of somebody else's drawer. */
  shift_id?: number;
  bank_name?: string;
  reference_number?: string;
}

export interface SupplierPayment {
  /** Null for one that was recorded on the invoice itself, without saying where the money came from. */
  id: number | null;
  supplier_id: number | null;
  supplier_name: string | null;
  /** With the time, if it is known. */
  paid_at: string;
  amount: number;
  payment_method: ExpensePaymentMethod;
  taken_from: PaidFrom | null;
  /** Whose drawer it was. */
  drawer_of: string | null;
  bank_name: string | null;
  reference_number: string | null;
  username: string | null;
  invoices: Array<{ id: number; number: string; reference: string | null; amount: number }>;
  /** Why it can't be undone, if it can't. */
  undo_blocked: string | null;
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

// ─── Purchase Input Types ───

export interface CreateSupplierInput {
  name: string;
  phone?: string;
  address?: string;
  notes?: string;
}

export interface UpdateSupplierInput {
  name?: string;
  phone?: string;
  address?: string;
  notes?: string;
  is_active?: boolean;
}

export interface UpdatePurchaseInput {
  supplier_id?: number | null;
  invoice_reference?: string | null;
  purchase_date?: string;
  notes?: string | null;
  alert_days_before?: number;
  total_amount?: number;
}

export interface CreatePurchaseItemInput {
  product_id?: number;
  /** The entry of the order list this line brings. Others of the same product are ticked off with it. */
  needed_id?: number;
  /** Less came than was wanted, and this much stays on the list. */
  keep_needed?: { quantity: number; unit?: NeededUnit };
  barcode?: string;
  /** Details from the invoice: an existing product takes them only when it has none. */
  generic_name?: string;
  usage_instructions?: string;
  category_name?: string;
  new_product?: ProductDetails;
  quantity: number;             // in parent units
  cost_per_parent: number;
  selling_price_parent: number;
  selling_price_child?: number;
  expiry_date: string;
  batch_number?: string;
  /** The product's other batches keep their prices. */
  keep_other_prices?: boolean;
  /**
   * The units the quantity, cost and prices above are given in (product_id
   * lines; new_product has its own). Where the product's differ, the line is
   * restated in the product's.
   */
  line_units?: {
    parent_unit: string;
    child_unit?: string | null;
    conversion_factor?: number;
  };
  /**
   * Match step: give the matched product (product_id) the invoice's units
   * before this line is received. `rescale_stock` says what existing stock
   * keeps when the conversion factor changes: its unit count (default) or its
   * pack count.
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

/** One entry of the list of what is needed. */
export type NeededUnit = 'parent' | 'child';
export type NeededSource = 'list' | 'till' | 'order';

export interface NeededItem {
  id: number;
  /** Null for something the shop never had. */
  product_id: number | null;
  name: string;
  /** In `unit`. Null: not decided. */
  quantity: number | null;
  unit: NeededUnit;
  parent_unit: string;
  child_unit: string;
  conversion_factor: number;
  source: NeededSource;
  user_id: number | null;
  username: string | null;
  created_at: string;
  /** Sellable stock, in small units. */
  stock_base: number;
  /** Small units it sells a day: see core/common/to-buy.ts. */
  daily: number;
}

export interface NeededItemInput {
  product_id?: number | null;
  /** For something without a product. If a product has the name, it is that one. */
  name?: string;
  quantity?: number | null;
  unit?: NeededUnit;
  unit_name?: string | null;
  source?: 'list' | 'till';
}

export interface ArrivedItem {
  id: number;
  product_id: number | null;
  name: string;
  arrived_at: string;
  parent_unit: string | null;
  child_unit: string | null;
  conversion_factor: number;
  quantity_base: number;
  purchase_id: number;
  purchase_number: string;
  invoice_reference: string | null;
  supplier_name: string | null;
}

/** A product that should be bought. */
export interface LowProduct {
  product_id: number;
  name: string;
  parent_unit: string;
  child_unit: string;
  conversion_factor: number;
  stock_base: number;
  /** How many packs to buy. */
  packs: number;
}

/** A product that should be bought, and why. See core/common/to-buy.ts. */
export interface ProductToBuy extends LowProduct, ToBuy {
  min_stock_level: number;
  /** Its entry on the order list. */
  needed_id: number | null;
  /** Only for people who may see costs; null if it is on no invoice. */
  last_bought?: { supplier_name: string | null; cost_per_parent: number; purchase_date: string } | null;
}

export interface ToBuyList {
  days: number;
  products: ProductToBuy[];
}

/** A product that goes on the order list, with a number of packs if somebody knows it. */
export interface ToBuyItem {
  product_id: number;
  quantity?: number | null;
}

export interface CreatePaymentPlanInput {
  type: 'full' | 'installments';
  payment_method?: ExpensePaymentMethod;
  reference_number?: string;
  installments?: Array<{
    due_date: string;
    amount: number;
  }>;
}

export interface PurchasePendingItem {
  id: number;
  purchase_id: number;
  raw_data: string; // JSON blob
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
  supplier_id?: number;
  invoice_reference?: string;
  purchase_date: string;
  total_amount: number;
  alert_days_before?: number;
  notes?: string;
  items?: CreatePurchaseItemInput[];
  payment_plan: CreatePaymentPlanInput;
  initial_payment?: {
    amount: number;
    payment_method: ExpensePaymentMethod;
    reference_number?: string;
  };
  pending_items?: Array<{ raw_data: string; notes?: string }>;
  force_confirm_mismatch?: boolean;
  idempotency_key?: string;
}

export interface PurchaseFilters {
  start_date?: string;
  end_date?: string;
  supplier_id?: number;
  payment_status?: PurchasePaymentStatus;
  payment_status_exclude?: PurchasePaymentStatus;
  search?: string;
  has_pending?: boolean;
  /** Something should have been paid before today. */
  late?: boolean;
  /** What is due first on top, instead of the newest. */
  by_due?: boolean;
  page?: number;
  limit?: number;
}

// ─── Products by Supplier (smart inventory view) ───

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
  | 'approaching_expiry';

export type SupplierProductSort =
  | 'last_purchased_desc'
  | 'name_asc'
  | 'total_qty_desc'
  | 'total_spent_desc'
  | 'avg_cost_desc'
  | 'last_cost_desc';

export interface SupplierProductFilters {
  start_date?: string;          // YYYY-MM-DD; omit for "all time"
  end_date?: string;            // YYYY-MM-DD; omit for today
  search?: string;              // matches name / generic_name / barcode
  stock_status?: SupplierProductStockStatus;
  preset?: SupplierProductPreset;
  min_cost?: number;            // last_cost lower bound
  max_cost?: number;            // last_cost upper bound
  include_inactive?: boolean;   // default false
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

  // Aggregates from this supplier within the recency window
  first_purchase_date: string;
  last_purchase_date: string;
  total_qty_bought: number;
  total_spent: number;
  purchase_count: number;
  last_cost: number;
  previous_cost: number | null;

  // Lifetime / cross-supplier signals (window-independent)
  purchase_count_total: number;
  supplier_count: number;

  // Cross-system signals
  current_stock: number;
  last_sale_date: string | null;
  batch_min_expiry: string | null;
  current_sell_price: number;
}

// ─── Suppliers by Product (reverse lookup — product-first view) ───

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

export interface PurchaseReportFilters {
  start_date: string;
  end_date: string;
  supplier_id?: number;
  payment_status?: PurchasePaymentStatus;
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
    payment_status: PurchasePaymentStatus;
    item_count: number;
    created_by: string;
  }>;
}

// ─── Paginated Result ───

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

/** `how`: how well they fit what was searched. */
export interface ProductPage extends PaginatedResult<Product> {
  how?: FoundHow;
}

// ─── App Info ───

export interface AppInfo {
  version: string;
  isDev: boolean;
  isFirstLaunch: boolean;
  businessName: string;
}

/** What moved the stock of one product. */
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
    created_at: string; type: string; reason: string | null;
    quantity_base: number; batch_id: number | null; username: string | null;
  }>;
}
