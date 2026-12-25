/**
 * Event types for the internal event bus.
 * Services emit events; listeners (audit, notifications) subscribe.
 */

export type MutationAction =
  | 'CREATE_PRODUCT'   | 'UPDATE_PRODUCT'   | 'DELETE_PRODUCT' | 'BULK_CREATE_PRODUCTS' | 'CASCADE_CF_CHANGE' | 'MERGE_PRODUCTS' | 'UNMERGE_PRODUCTS'
  | 'CREATE_BATCH'     | 'UPDATE_BATCH'     | 'REPORT_DAMAGE' | 'FOUND_STOCK' | 'DELETE_BATCH' | 'BULK_UPDATE_BATCH_PRICES' | 'BULK_MARGIN_PRICE_UPDATE' | 'BULK_MANUAL_PRICE_UPDATE' | 'RESTORE_BATCH' | 'PROPAGATE_SELLING_PRICE'
  | 'CREATE_USER'      | 'UPDATE_USER'      | 'RESET_PASSWORD' | 'UNLOCK_ACCOUNT'
  | 'CREATE_CATEGORY'  | 'UPDATE_CATEGORY'
  | 'CREATE_EXPENSE'   | 'UPDATE_EXPENSE'   | 'DELETE_EXPENSE'   | 'CREATE_EXPENSE_CATEGORY'
  | 'CREATE_CASH_DROP' | 'CREATE_CASH_EXCHANGE'
  | 'OPEN_SHIFT'      | 'CLOSE_SHIFT'      | 'FORCE_CLOSE_SHIFT' | 'AUTO_CLOSE_SHIFT' | 'UPDATE_OPENING_AMOUNT'
  | 'CREATE_SALE'     | 'CREATE_RETURN'    | 'VOID_TRANSACTION' | 'VOID_STOCK_SKIP'
  | 'HOLD_SALE'        | 'DELETE_HELD_SALE'
  | 'UPDATE_SETTING'
  | 'CONFIRM_CLOCK'
  | 'KEEP_COPY' | 'STOP_COPY' | 'SAVE_COPY_OUTSIDE' | 'GO_ON_FROM_COPY'
  | 'MANUAL_BACKUP'    | 'AUTO_BACKUP' | 'RESTORE_BACKUP'
  | 'CREATE_SUPPLIER'  | 'UPDATE_SUPPLIER' | 'DELETE_SUPPLIER'
  | 'CREATE_PURCHASE'  | 'UPDATE_PURCHASE' | 'DELETE_PURCHASE' | 'ADD_PURCHASE_ITEMS' | 'MARK_PAYMENT_PAID' | 'DELETE_PAYMENT' | 'DELETE_PURCHASE_ITEM'
  | 'UPDATE_PAYMENT_SCHEDULE' | 'REPLACE_PAYMENT_SCHEDULE' | 'PAY_SUPPLIER' | 'UNDO_SUPPLIER_PAYMENT'
  | 'COMPLETE_PENDING_ITEM' | 'DELETE_PENDING_ITEM' | 'UPDATE_PENDING_ITEM' | 'MERGE_PURCHASES'
  | 'CREATE_RECURRING_EXPENSE' | 'UPDATE_RECURRING_EXPENSE' | 'DELETE_RECURRING_EXPENSE' | 'TOGGLE_RECURRING_EXPENSE'
  | 'REVERSE_ADJUSTMENT' | 'CREATE_CYCLE_COUNT' | 'START_CYCLE_COUNT' | 'RECORD_CYCLE_COUNT_ITEM' | 'COMPLETE_CYCLE_COUNT'
  | 'ADD_CYCLE_COUNT_PRODUCTS' | 'CONFIRM_CYCLE_COUNT_ITEM' | 'CLEAR_CYCLE_COUNT_ITEM' | 'CANCEL_CYCLE_COUNT' | 'REOPEN_CYCLE_COUNT'
  | 'ASSIGN_CYCLE_COUNT' | 'CORRECT_CYCLE_COUNT_ITEM' | 'REMOVE_CYCLE_COUNT_ITEM'
  | 'START_COUNT_ROUND' | 'CHANGE_COUNT_ROUND' | 'COUNT_PART_AGAIN' | 'FINISH_COUNT_ROUND' | 'REOPEN_COUNT_ROUND'
  | 'ADD_TO_ORDER_LIST' | 'UPDATE_ORDER_LIST' | 'REMOVE_FROM_ORDER_LIST' | 'ORDER_LIST_ARRIVED';

export interface EntityMutatedEvent {
  action: MutationAction;
  table: string;
  recordId: number | null;
  userId: number | null;
  oldValues?: Record<string, unknown> | null;
  newValues?: Record<string, unknown> | null;
}

export interface TransactionCreatedEvent {
  transactionId: number;
  transactionType: 'sale' | 'return';
  totalAmount: number;
  userId: number;
  shiftId: number | null;
  itemCount: number;
}

export interface StockChangedEvent {
  batchId: number;
  productId: number;
  previousQuantity: number;
  newQuantity: number;
  changeReason: 'sale' | 'return' | 'void' | 'damage' | 'correction' | 'expiry' | 'adjustment' | 'purchase';
  userId: number;
}

export interface ShiftEvent {
  shiftId: number;
  userId: number;
  action: 'opened' | 'closed';
  openingAmount?: number;
  expectedCash?: number;
  actualCash?: number;
  variance?: number;
}

export interface AuthEvent {
  /** Who did it. */
  userId: number | null;
  /** The account it was done to. */
  username: string;
  /** Its id, when that isn't `userId`: an administrator resetting someone's password. */
  targetUserId?: number;
  action:
    | 'login' | 'logout' | 'account_locked'
    | 'password_changed' | 'password_reset'
    | 'account_unlocked' | 'security_question_set'
    | 'emergency_reset';
}

/** Map of event names to their payload types */
export interface EventMap {
  'entity:mutated': EntityMutatedEvent;
  'transaction:created': TransactionCreatedEvent;
  'stock:changed': StockChangedEvent;
  'shift:changed': ShiftEvent;
  'auth:event': AuthEvent;
}

export type EventName = keyof EventMap;
