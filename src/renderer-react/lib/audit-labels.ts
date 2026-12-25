/**
 * What the audit log calls things: actions, tables, fields and coded values, in
 * English. Every text needs an Arabic one in ar.json, which a test checks.
 */
import type { AuthEvent, MutationAction } from '../../core/types/events';
import { PERMISSION_REGISTRY } from '../../core/common/permissions';
import { ADJUSTMENT_LABELS, BATCH_STATUS_LABELS, ROLE_LABELS, PART_ORDER_LABELS } from './labels';

/** Codes that only entries of earlier versions carry. */
type EarlierAction = 'SALE_CREATED' | 'RETURN_CREATED' | 'SHIFT_OPENED' | 'SHIFT_CLOSED' | 'CHANGE_PASSWORD'
  | 'CREATE_PURCHASE_ORDER' | 'UPDATE_PURCHASE_ORDER' | 'SEND_PURCHASE_ORDER' | 'CLOSE_PURCHASE_ORDER' | 'CANCEL_PURCHASE_ORDER';

export type AuditAction = MutationAction | Uppercase<AuthEvent['action']> | EarlierAction | 'CORRECT_PAST_RECORD';

/** Two codes may share a name: the filter offers it once and finds both. */
export const ACTION_LABELS: Record<AuditAction, string> = {
  LOGIN:                    'User Login',
  LOGOUT:                   'User Logout',
  ACCOUNT_LOCKED:           'Account Locked',
  UNLOCK_ACCOUNT:           'Account Unlocked',
  ACCOUNT_UNLOCKED:         'Account Unlocked',
  PASSWORD_CHANGED:         'Password Changed',
  CHANGE_PASSWORD:          'Password Changed',
  RESET_PASSWORD:           'Password Reset',
  PASSWORD_RESET:           'Password Reset',
  EMERGENCY_RESET:          'Emergency Password Reset',
  SECURITY_QUESTION_SET:    'Security Question Set',
  CREATE_USER:              'User Created',
  UPDATE_USER:              'User Updated',

  CREATE_SALE:              'Sale Completed',
  CREATE_RETURN:            'Return Processed',
  // Earlier versions wrote a second entry for every sale and return.
  SALE_CREATED:             'Sale Details',
  RETURN_CREATED:           'Return Details',
  VOID_TRANSACTION:         'Transaction Voided',
  VOID_STOCK_SKIP:          'Stock Not Adjusted (Void)',
  HOLD_SALE:                'Sale Held',
  DELETE_HELD_SALE:         'Held Sale Deleted',

  OPEN_SHIFT:               'Shift Opened',
  SHIFT_OPENED:             'Shift Opened',
  UPDATE_OPENING_AMOUNT:    'Opening Amount Corrected',
  CLOSE_SHIFT:              'Shift Closed',
  SHIFT_CLOSED:             'Shift Closed',
  FORCE_CLOSE_SHIFT:        'Shift Force-Closed',
  AUTO_CLOSE_SHIFT:         'Shift Closed Automatically',
  CREATE_CASH_DROP:         'Cash Withdrawal',
  CREATE_CASH_EXCHANGE:     'Cash Exchange Recorded',

  CREATE_PRODUCT:           'Product Created',
  UPDATE_PRODUCT:           'Product Updated',
  DELETE_PRODUCT:           'Product Deleted',
  BULK_CREATE_PRODUCTS:     'Products Bulk Import',
  CASCADE_CF_CHANGE:        'Conversion Factor Changed',
  CREATE_CATEGORY:          'Category Created',
  UPDATE_CATEGORY:          'Category Updated',
  CREATE_BATCH:             'Stock Batch Added',
  UPDATE_BATCH:             'Stock Batch Updated',
  DELETE_BATCH:             'Stock Batch Deleted',
  RESTORE_BATCH:            'Batch Restored (Return)',
  REPORT_DAMAGE:            'Taken out of stock',
  FOUND_STOCK:              'Stock Found at the Till',
  REVERSE_ADJUSTMENT:       'Adjustment Reversed',
  BULK_UPDATE_BATCH_PRICES: 'Prices Updated by Product',
  BULK_MARGIN_PRICE_UPDATE: 'Bulk Margin Price Update',
  BULK_MANUAL_PRICE_UPDATE: 'Bulk Manual Price Update',
  PROPAGATE_SELLING_PRICE:  'Price Propagated to Older Batches',
  CREATE_CYCLE_COUNT:       'Stock Count Created',
  START_CYCLE_COUNT:        'Stock Count Started',
  ADD_CYCLE_COUNT_PRODUCTS: 'Products Added to Stock Count',
  RECORD_CYCLE_COUNT_ITEM:  'Stock Count Item Counted',
  CONFIRM_CYCLE_COUNT_ITEM: 'Stock Count Entry Checked',
  CLEAR_CYCLE_COUNT_ITEM:   'Stock Count Entry Removed',
  COMPLETE_CYCLE_COUNT:     'Stock Count Completed',
  CANCEL_CYCLE_COUNT:       'Stock Count Cancelled',
  REOPEN_CYCLE_COUNT:       'Stock Count Opened Again',
  ASSIGN_CYCLE_COUNT:       'Stock Count Given to Someone Else',
  CORRECT_CYCLE_COUNT_ITEM: 'Stock Count Entry Corrected',
  REMOVE_CYCLE_COUNT_ITEM:  'Product Removed from Stock Count',
  START_COUNT_ROUND:        'Full Count Started',
  MERGE_PRODUCTS:           'Products Merged',
  UNMERGE_PRODUCTS:         'Products Separated Again',
  CHANGE_COUNT_ROUND:       'Full Count Changed',
  COUNT_PART_AGAIN:         'Part of Full Count to Be Counted Again',
  FINISH_COUNT_ROUND:       'Full Count Finished',
  REOPEN_COUNT_ROUND:       'Full Count Opened Again',

  CREATE_PURCHASE:          'Purchase Created',
  UPDATE_PURCHASE:          'Purchase Updated',
  DELETE_PURCHASE:          'Purchase Deleted',
  MERGE_PURCHASES:          'Purchases Merged',
  ADD_PURCHASE_ITEMS:       'Items Added to Purchase',
  DELETE_PURCHASE_ITEM:     'Purchase Item Deleted',
  UPDATE_PENDING_ITEM:      'Parked Item Updated',
  COMPLETE_PENDING_ITEM:    'Parked Item Completed',
  DELETE_PENDING_ITEM:      'Parked Item Deleted',
  MARK_PAYMENT_PAID:        'Payment Recorded',
  PAY_SUPPLIER:             'Supplier Paid',
  UNDO_SUPPLIER_PAYMENT:    'Supplier Payment Undone',
  DELETE_PAYMENT:           'Payment Deleted',
  UPDATE_PAYMENT_SCHEDULE:  'Installments Changed',
  REPLACE_PAYMENT_SCHEDULE: 'Installments Replaced',
  ADD_TO_ORDER_LIST:        'Written on the Order List',
  UPDATE_ORDER_LIST:        'Order List Changed',
  REMOVE_FROM_ORDER_LIST:   'Taken off the Order List',
  ORDER_LIST_ARRIVED:       'Arrived (Order List)',
  // Orders to one supplier, in earlier versions
  CREATE_PURCHASE_ORDER:    'Purchase Order Created',
  UPDATE_PURCHASE_ORDER:    'Purchase Order Updated',
  SEND_PURCHASE_ORDER:      'Purchase Order Sent',
  CLOSE_PURCHASE_ORDER:     'Purchase Order Closed',
  CANCEL_PURCHASE_ORDER:    'Purchase Order Cancelled',
  CREATE_SUPPLIER:          'Supplier Created',
  UPDATE_SUPPLIER:          'Supplier Updated',
  DELETE_SUPPLIER:          'Supplier Deleted',

  CREATE_EXPENSE:           'Expense Created',
  UPDATE_EXPENSE:           'Expense Updated',
  DELETE_EXPENSE:           'Expense Deleted',
  CREATE_EXPENSE_CATEGORY:  'Expense Category Created',
  CREATE_RECURRING_EXPENSE: 'Recurring Expense Created',
  UPDATE_RECURRING_EXPENSE: 'Recurring Expense Updated',
  TOGGLE_RECURRING_EXPENSE: 'Recurring Expense Switched On or Off',
  DELETE_RECURRING_EXPENSE: 'Recurring Expense Deleted',

  UPDATE_SETTING:           'Setting Updated',
  CONFIRM_CLOCK:            'Date Confirmed',
  KEEP_COPY:                'Copy on a Second Computer Switched On',
  STOP_COPY:                'Copy on a Second Computer Switched Off',
  SAVE_COPY_OUTSIDE:        'Copy Saved on Another Disk',
  GO_ON_FROM_COPY:          'Went on From a Copy',
  MANUAL_BACKUP:            'Backup Created',
  AUTO_BACKUP:              'Automatic Backup Created',
  RESTORE_BACKUP:           'Backup Restored',
  CORRECT_PAST_RECORD:      'Past Record Corrected',
};

export const TABLE_LABELS: Record<string, string> = {
  transactions:           'Transactions',
  held_sales:             'Held Sales',
  shifts:                 'Shifts',
  cash_drops:             'Cash Withdrawals',
  cash_exchanges:         'Cash Exchanges',
  products:               'Products',
  batches:                'Batches',
  categories:             'Categories',
  cycle_counts:           'Stock Counts',
  cycle_count_items:      'Stock Count Items',
  count_rounds:           'Full Counts',
  purchases:              'Purchases',
  purchase_items:         'Purchase Items',
  purchase_pending_items: 'Parked Items',
  purchase_payments:      'Installments',
  supplier_payments:      'Supplier Payments',
  purchase_orders:        'Purchase Orders',
  needed_items:           'Order List',
  suppliers:              'Suppliers',
  expenses:               'Expenses',
  expense_categories:     'Expense Categories',
  recurring_expenses:     'Recurring Expenses',
  users:                  'Users',
  settings:               'Settings',
  backups:                'Backups',
};

export const FIELD_LABELS: Record<string, string> = {
  // What it is about
  name: 'Name', label: 'Record', username: 'Username', full_name: 'Full Name', role: 'Role',
  product_name: 'Product name', merged_product: 'Merged Product', product_id: 'Product No.', product_ids: 'Product Numbers', products: 'Products', items: 'Items',
  batch_number: 'Batch Number', batches: 'Batches', batch_id: 'Batch No.', source_batch_id: 'From Batch No.',
  supplier_name: 'Supplier name', supplier_id: 'Supplier No.', purchase_number: 'Purchase Number', purchase_id: 'Purchase No.',
  transaction_number: 'Transaction Number', linked_transaction_id: 'Transaction No.', po_number: 'Order Number',
  shift_id: 'Shift No.', owner_user_id: 'Held by User No.', original_user_id: 'Shift of User No.', assigned_to: 'Assigned to User No.',
  key: 'Setting', value: 'Value', filename: 'Filename', size: 'Size',

  // Products and stock
  generic_name: 'Generic Name', usage_instructions: 'Usage Instructions', barcode: 'Barcode',
  category: 'Category', category_name: 'Category', category_id: 'Category No.',
  parent_unit: 'Base Unit', child_unit: 'Small Unit', conversion_factor: 'Conversion Factor', rescaleStock: 'Stock After the Change',
  min_stock_level: 'Min Stock Level', requires_expiry: 'Requires Expiry Date', expiry: 'Expiry Date', expiry_date: 'Expiry Date',
  quantity: 'Quantity', quantity_base: 'Quantity (Smallest Unit)', counted_quantity: 'Counted (Smallest Unit)', system_quantity: 'In the System (Smallest Unit)',
  cost_per_parent: 'Cost (Base Unit)', cost_per_child: 'Cost (Small Unit)', cost_per_child_override: 'Own Cost (Small Unit)',
  selling_price_parent: 'Selling Price (Base Unit)', selling_price_child: 'Selling Price (Small Unit)',
  selling_price_parent_override: 'Own Price (Base Unit)', selling_price_child_override: 'Own Price (Small Unit)',
  price_manually_set_at: 'Price Set by Hand On',

  // Changes to many at once
  scope: 'Scope', count: 'Imported', failedCount: 'Not Imported', errors: 'Errors',
  updated_count: 'Batches Changed', batches_updated: 'Batches Changed', updatedBatches: 'Batches Changed', updatedProducts: 'Products Changed',
  options: 'Options', mode: 'Mode', percent: 'Percent', rounding: 'Rounding',
  exclude_product_ids: 'Products Left Out', exclude_category_ids: 'Categories Left Out',

  // Money
  amount: 'Amount', total_amount: 'Total Amount', subtotal: 'Subtotal', discount_amount: 'Discount', cash_tendered: 'Cash Tendered',
  cash_amount: 'Cash Amount', bank_amount: 'Bank Amount', bank_name: 'Bank Name', reference_number: 'Reference Number',
  payment: 'Payment Method', payment_method: 'Payment Method', item_count: 'Number of Items', differences: 'Differences', adjusted: 'Stock Adjusted', left_out: 'Left Out', counted_at: 'Counted At',
  order_by: 'Counting Order', part_size: 'Products per Part', count_again: 'To Be Counted Again',
  computer: 'Computer', folder: 'Folder', copy_from: 'Copy From', broken_computer: 'Computer Before',
  computer_date: 'Date of the Computer', last_sale: 'Last Sale',
  opening_amount: 'Opening Amount', expected_cash: 'Expected Cash', actual_cash: 'Actual Cash', variance: 'Variance', variance_type: 'Result',

  // Purchases
  invoice_reference: 'Invoice Reference', purchase_date: 'Purchase Date', payment_type: 'Payment Plan', payments: 'Installments',
  due_date: 'Due Date', id: 'No.', paid_amount: 'Paid Amount', scheduled_amount: 'Scheduled Amount', adjustment_amount: 'Difference',
  taken_from: 'Money From', invoices: 'Invoices', adjustment_strategy: 'Difference Goes To', is_paid: 'Paid', alert_days_before: 'Alert Before (Days)', lines: 'Lines',
  pending_item_count: 'Parked Items', additional_total: 'Amount Added', new_total: 'New Total', new_status: 'New Status', merged_count: 'Purchases Merged',
  raw_data_changed: 'Invoice Data Changed', source: 'Source', name_merged: 'Matched by Name',

  // Expenses
  date: 'Date', expense_date: 'Date', description: 'Description', backdated: 'Backdated', amount_type: 'Amount Type', day_of_month: 'Day of month',

  // Anything
  status: 'Status', type: 'Type', reason: 'Reason', delete_reason: 'Reason', void_reason: 'Reason', notes: 'Notes', customer_note: 'Customer Note',
  is_active: 'Active', phone: 'Phone', address: 'Address', password_changed: 'Password Changed',
  permissions: 'Permissions', permissions_json: 'Permissions', perm_finance: 'Finance', perm_inventory: 'Inventory', perm_reports: 'Reports',
  closedShiftOverride: 'Although the Shift Was Closed', windowOverride: 'Although the Time Limit Had Passed',
};

/** Coded values. Anything else is shown as it was recorded. */
export const VALUE_LABELS: Record<string, string> = {
  ...ROLE_LABELS, ...BATCH_STATUS_LABELS, ...ADJUSTMENT_LABELS, ...PART_ORDER_LABELS,
  ...Object.fromEntries(PERMISSION_REGISTRY.flatMap(g => g.permissions.map(p => [p.key, p.label]))),
  cash: 'Cash', bank_transfer: 'Bank Transfer', mixed: 'Mixed', drawer: 'The drawer', bank: 'Bank', own: 'Own Pocket',
  pending: 'Pending', in_progress: 'In Progress', completed: 'Completed', open: 'Open', finished: 'Finished',
  draft: 'Draft', sent: 'Sent', closed: 'Closed', cancelled: 'Cancelled',
  paid: 'Paid', partial: 'Partial', unpaid: 'Unpaid',
  shortage: 'Shortage', overage: 'Overage', balanced: 'Balanced',
  full: 'Paid in Full', installments: 'Installments', monthly: 'Monthly', daily: 'Daily',
  next: 'The Next Installment', spread: 'All Remaining Installments', new_installment: 'A New Installment', same_day: 'An Installment on the Same Day',
  keep_units: 'Keep unit count', keep_packs: 'Keep pack count',
  markup_over_cost: 'Markup over cost', increase_current: 'Raise current prices',
  bulk: 'Many at once', purchase_import: 'Purchase invoice',
};
