/**
 * MigrationRepository — the tables, their migrations and indexes, and what a
 * new database starts with. Called once when the app starts, before any
 * service or other repository is used.
 */

import type { BaseRepository } from './base.repository';
import { lostCostSql } from './report.repository';
import { AuditRepository } from './audit.repository';
import { correctPastRecords } from './migrations/past-records-correction';
import { recordPastStock } from './migrations/past-stock-entries';
import { applyNeededItemsSchema } from './migrations/needed-items-schema';
import { applyPurchaseOrderSchema } from './migrations/purchase-orders-schema';
import { clearOpenCounts, updateEarlierCounts } from './migrations/earlier-counts';
import { seedDemoData, seedHistoricalData } from './migrations/demo-data';
import { hashPassword } from '../../common/passwords';
import { keptUnits } from '../../common/purchase-match';

export class MigrationRepository {
  constructor(
    private readonly base: BaseRepository,
    private readonly dataPath: string
  ) {}

  /**
   * Run the full initialisation sequence.
   * Safe to call on every startup — uses IF NOT EXISTS / OR IGNORE throughout.
   *
   * @param seedDemo  If true, seed demo products and historical data. Only for dev mode.
   */
  async initialise(seedDemo = false, seedHistory = true): Promise<{ correctionError: string | null }> {
    await this.prepareSchema();
    const correctionError = await this._correctPastRecords(); // before anything new is written
    await this._seedDefaultData();
    if (seedDemo) {
      const didSeed = await seedDemoData(this.base);
      if (didSeed && seedHistory) await seedHistoricalData(this.base);
    }
    await this._recordPastStock();
    await this._unlockAdminAccounts();

    // Housekeeping — routine audit rows (logins, ...) older than a year
    await new AuditRepository(this.base).purgeOlderThan(365);
    return { correctionError };
  }

  /** Bring the tables up to date without touching what they hold. */
  async prepareSchema(): Promise<void> {
    await this._createSchema();
    await this._runMigrations(); // adds columns that some indexes need
    await this._createIndexes();
  }

  /** Once per database: put right what earlier versions saved wrongly. The app starts either way. */
  private async _correctPastRecords(): Promise<string | null> {
    try {
      const record = await correctPastRecords(this.base, this.dataPath);
      if (record) console.log('[Correction] Past records checked:', JSON.stringify(record));
      return null;
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      console.error('[Correction] Past records were not corrected, nothing was changed:', error);
      return error;
    }
  }

  /** The app starts either way: if it fails, it is tried again at the next start. */
  private async _recordPastStock(): Promise<void> {
    try {
      await recordPastStock(this.base);
    } catch (err) {
      console.error('[Migration] What came in without an invoice was not worked out:', err instanceof Error ? err.message : err);
    }
  }

  // ─── Schema ──────────────────────────────────────────────────────────────────

  private async _createSchema(): Promise<void> {
    const schemas = [
      `CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        full_name TEXT NOT NULL,
        role TEXT NOT NULL CHECK(role IN ('admin', 'pharmacist', 'cashier')),
        perm_finance INTEGER DEFAULT 0,
        perm_inventory INTEGER DEFAULT 0,
        perm_reports INTEGER DEFAULT 0,
        is_active INTEGER DEFAULT 1,
        must_change_password INTEGER DEFAULT 0,
        failed_login_attempts INTEGER DEFAULT 0,
        locked_until TEXT,
        security_question TEXT,
        security_answer_hash TEXT,
        security_answer_failed_attempts INTEGER DEFAULT 0,
        security_answer_locked_until TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime')),
        updated_at TEXT DEFAULT (datetime('now', 'localtime'))
      )`,
      `CREATE TABLE IF NOT EXISTS categories (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT UNIQUE NOT NULL,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      )`,
      `CREATE TABLE IF NOT EXISTS products (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        generic_name TEXT,
        usage_instructions TEXT,
        category_id INTEGER,
        barcode TEXT,
        parent_unit TEXT DEFAULT 'Box',
        child_unit TEXT DEFAULT '',
        conversion_factor INTEGER DEFAULT 1 CHECK(conversion_factor > 0),
        min_stock_level INTEGER DEFAULT 0 CHECK(min_stock_level >= 0),
        requires_expiry INTEGER NOT NULL DEFAULT 1,
        is_active INTEGER DEFAULT 1,
        merged_into INTEGER REFERENCES products(id),
        other_names TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime')),
        updated_at TEXT DEFAULT (datetime('now', 'localtime')),
        FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE SET NULL
      )`,
      // Products that were entered twice. `before` is what it takes to separate them again.
      `CREATE TABLE IF NOT EXISTS product_merges (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        kept_id INTEGER NOT NULL REFERENCES products(id),
        gone_id INTEGER NOT NULL REFERENCES products(id),
        before TEXT NOT NULL,
        user_id INTEGER NOT NULL REFERENCES users(id),
        created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
        undone_by INTEGER REFERENCES users(id),
        undone_at TEXT
      )`,
      `CREATE TABLE IF NOT EXISTS batches (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        product_id INTEGER NOT NULL,
        batch_number TEXT,
        expiry_date TEXT NOT NULL,
        quantity_base INTEGER NOT NULL DEFAULT 0 CHECK(quantity_base >= 0),
        cost_per_parent INTEGER NOT NULL DEFAULT 0 CHECK(cost_per_parent >= 0),
        cost_per_child INTEGER CHECK(cost_per_child >= 0),
        cost_per_child_override INTEGER DEFAULT 0,
        selling_price_parent INTEGER CHECK(selling_price_parent >= 0),
        selling_price_child INTEGER CHECK(selling_price_child >= 0),
        selling_price_parent_override INTEGER DEFAULT 0,
        selling_price_child_override INTEGER DEFAULT 0,
        status TEXT DEFAULT 'active' CHECK(status IN ('active', 'quarantine', 'sold_out')),
        version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT DEFAULT (datetime('now', 'localtime')),
        updated_at TEXT DEFAULT (datetime('now', 'localtime')),
        price_manually_set_at TEXT,
        merged_from INTEGER REFERENCES products(id),
        FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE RESTRICT
      )`,
      `CREATE TABLE IF NOT EXISTS transactions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        transaction_number TEXT UNIQUE NOT NULL,
        user_id INTEGER NOT NULL,
        shift_id INTEGER,
        transaction_type TEXT NOT NULL CHECK(transaction_type IN ('sale', 'return', 'void')),
        subtotal INTEGER NOT NULL DEFAULT 0,
        discount_amount INTEGER DEFAULT 0,
        tax_amount INTEGER DEFAULT 0,
        total_amount INTEGER NOT NULL DEFAULT 0,
        payment_method TEXT CHECK(payment_method IN ('cash', 'bank_transfer', 'mixed')),
        bank_name TEXT,
        reference_number TEXT,
        cash_tendered INTEGER NOT NULL DEFAULT 0 CHECK(cash_tendered >= 0),
        cash_received INTEGER,
        payment TEXT,
        customer_name TEXT,
        customer_phone TEXT,
        notes TEXT,
        is_voided INTEGER DEFAULT 0,
        void_reason TEXT,
        voided_by INTEGER,
        voided_at TEXT,
        parent_transaction_id INTEGER REFERENCES transactions(id),
        cart_id TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime')),
        FOREIGN KEY (user_id) REFERENCES users(id),
        FOREIGN KEY (shift_id) REFERENCES shifts(id),
        FOREIGN KEY (voided_by) REFERENCES users(id)
      )`,
      `CREATE TABLE IF NOT EXISTS transaction_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        transaction_id INTEGER NOT NULL,
        product_id INTEGER NOT NULL,
        batch_id INTEGER NOT NULL,
        quantity_base INTEGER NOT NULL CHECK(quantity_base > 0),
        unit_type TEXT NOT NULL CHECK(unit_type IN ('parent', 'child')),
        unit_price INTEGER NOT NULL DEFAULT 0 CHECK(unit_price >= 0),
        cost_price INTEGER NOT NULL DEFAULT 0 CHECK(cost_price >= 0),
        discount_percent REAL DEFAULT 0 CHECK(discount_percent >= 0 AND discount_percent <= 100),
        line_total INTEGER NOT NULL DEFAULT 0,
        gross_profit INTEGER NOT NULL DEFAULT 0,
        checkout_discount_allocation INTEGER NOT NULL DEFAULT 0,
        conversion_factor_snapshot INTEGER NOT NULL DEFAULT 1 CHECK(conversion_factor_snapshot > 0),
        created_at TEXT DEFAULT (datetime('now', 'localtime')),
        FOREIGN KEY (transaction_id) REFERENCES transactions(id) ON DELETE CASCADE,
        FOREIGN KEY (product_id) REFERENCES products(id),
        FOREIGN KEY (batch_id) REFERENCES batches(id)
      )`,
      `CREATE TABLE IF NOT EXISTS expense_categories (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT UNIQUE NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS recurring_expenses (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        category_id INTEGER NOT NULL,
        amount_type TEXT NOT NULL CHECK(amount_type IN ('monthly', 'daily')),
        amount INTEGER NOT NULL CHECK(amount > 0),
        payment_method TEXT DEFAULT 'cash',
        is_active INTEGER NOT NULL DEFAULT 1,
        created_by INTEGER NOT NULL,
        created_at TEXT DEFAULT (datetime('now', 'localtime')),
        FOREIGN KEY (category_id) REFERENCES expense_categories(id),
        FOREIGN KEY (created_by) REFERENCES users(id)
      )`,
      `CREATE TABLE IF NOT EXISTS expenses (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        category_id INTEGER NOT NULL,
        amount INTEGER NOT NULL DEFAULT 0 CHECK(amount > 0),
        description TEXT,
        expense_date TEXT NOT NULL,
        payment_method TEXT DEFAULT 'cash' CHECK(payment_method IN ('cash', 'bank_transfer')),
        user_id INTEGER NOT NULL,
        shift_id INTEGER,
        is_recurring INTEGER NOT NULL DEFAULT 0,
        recurring_expense_id INTEGER,
        created_at TEXT DEFAULT (datetime('now', 'localtime')),
        FOREIGN KEY (category_id) REFERENCES expense_categories(id),
        FOREIGN KEY (user_id) REFERENCES users(id),
        FOREIGN KEY (shift_id) REFERENCES shifts(id),
        FOREIGN KEY (recurring_expense_id) REFERENCES recurring_expenses(id)
      )`,
      `CREATE TABLE IF NOT EXISTS shifts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        opened_at TEXT NOT NULL,
        closed_at TEXT,
        opening_amount INTEGER NOT NULL DEFAULT 0 CHECK(opening_amount >= 0),
        expected_cash INTEGER,
        actual_cash INTEGER,
        variance INTEGER,
        variance_type TEXT CHECK(variance_type IN ('shortage', 'overage', 'balanced')),
        notes TEXT,
        status TEXT DEFAULT 'open' CHECK(status IN ('open', 'closed')),
        FOREIGN KEY (user_id) REFERENCES users(id)
      )`,
      `CREATE TABLE IF NOT EXISTS cash_drops (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        shift_id INTEGER NOT NULL,
        amount INTEGER NOT NULL CHECK(amount > 0),
        reason TEXT,
        user_id INTEGER NOT NULL,
        created_at TEXT DEFAULT (datetime('now', 'localtime')),
        FOREIGN KEY (shift_id) REFERENCES shifts(id),
        FOREIGN KEY (user_id) REFERENCES users(id)
      )`,
      `CREATE TABLE IF NOT EXISTS cash_exchanges (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        linked_transaction_id INTEGER UNIQUE,
        shift_id INTEGER,
        user_id INTEGER NOT NULL,
        bank_name TEXT NOT NULL,
        reference_number TEXT NOT NULL,
        bank_amount INTEGER NOT NULL CHECK(bank_amount > 0),
        cash_amount INTEGER NOT NULL CHECK(cash_amount > 0),
        customer_name TEXT,
        customer_phone TEXT,
        notes TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime')),
        FOREIGN KEY (linked_transaction_id) REFERENCES transactions(id),
        FOREIGN KEY (shift_id) REFERENCES shifts(id),
        FOREIGN KEY (user_id) REFERENCES users(id)
      )`,
      `CREATE TABLE IF NOT EXISTS held_sales (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        customer_note TEXT,
        items_json TEXT NOT NULL,
        total_amount INTEGER NOT NULL DEFAULT 0,
        cart_json TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime')),
        FOREIGN KEY (user_id) REFERENCES users(id)
      )`,
      // Two records that may be the same: sales saved twice, products entered twice. user_id: who has decided.
      `CREATE TABLE IF NOT EXISTS look_alikes (
        kind TEXT NOT NULL,
        first_id INTEGER NOT NULL,
        second_id INTEGER NOT NULL,
        user_id INTEGER,
        PRIMARY KEY (kind, first_id, second_id)
      )`,
      `CREATE TABLE IF NOT EXISTS saved_requests (
        number TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL,
        answer TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
      )`,
      `CREATE TABLE IF NOT EXISTS inventory_adjustments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        product_id INTEGER NOT NULL,
        batch_id INTEGER NOT NULL,
        quantity_base INTEGER NOT NULL,
        reason TEXT,
        type TEXT NOT NULL CHECK(type IN ('damage', 'expiry', 'correction')),
        user_id INTEGER NOT NULL,
        created_at TEXT DEFAULT (datetime('now', 'localtime')),
        reverses_adjustment_id INTEGER REFERENCES inventory_adjustments(id),
        cycle_count_id INTEGER REFERENCES cycle_counts(id),
        corrects_batch_id INTEGER REFERENCES batches(id),
        cost INTEGER,
        FOREIGN KEY (product_id) REFERENCES products(id),
        FOREIGN KEY (batch_id) REFERENCES batches(id),
        FOREIGN KEY (user_id) REFERENCES users(id)
      )`,
      `CREATE TABLE IF NOT EXISTS stock_entries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        product_id INTEGER NOT NULL REFERENCES products(id),
        batch_id INTEGER REFERENCES batches(id) ON DELETE CASCADE,
        quantity_base INTEGER NOT NULL,
        kind TEXT NOT NULL CHECK(kind IN ('entered', 'found', 'earlier', 'changed', 'unknown')),
        user_id INTEGER REFERENCES users(id),
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      )`,
      `CREATE TABLE IF NOT EXISTS audit_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER,
        action TEXT NOT NULL,
        table_name TEXT,
        record_id INTEGER,
        old_values TEXT,
        new_values TEXT,
        ip_address TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      )`,
      `CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT,
        updated_at TEXT DEFAULT (datetime('now', 'localtime'))
      )`,
      // ─── Purchase Management ───
      `CREATE TABLE IF NOT EXISTS suppliers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        phone TEXT,
        address TEXT,
        notes TEXT,
        is_active INTEGER DEFAULT 1,
        created_at TEXT DEFAULT (datetime('now', 'localtime')),
        updated_at TEXT DEFAULT (datetime('now', 'localtime'))
      )`,
      `CREATE TABLE IF NOT EXISTS purchases (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        purchase_number TEXT UNIQUE NOT NULL,
        supplier_id INTEGER,
        invoice_reference TEXT,
        purchase_date TEXT NOT NULL,
        total_amount INTEGER NOT NULL DEFAULT 0,
        total_paid INTEGER NOT NULL DEFAULT 0,
        payment_status TEXT NOT NULL DEFAULT 'unpaid'
          CHECK(payment_status IN ('unpaid', 'partial', 'paid')),
        alert_days_before INTEGER NOT NULL DEFAULT 7,
        notes TEXT,
        user_id INTEGER NOT NULL,
        idempotency_key TEXT UNIQUE,
        created_at TEXT DEFAULT (datetime('now', 'localtime')),
        updated_at TEXT DEFAULT (datetime('now', 'localtime')),
        FOREIGN KEY (supplier_id) REFERENCES suppliers(id) ON DELETE SET NULL,
        FOREIGN KEY (user_id) REFERENCES users(id)
      )`,
      `CREATE TABLE IF NOT EXISTS purchase_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        purchase_id INTEGER NOT NULL,
        product_id INTEGER NOT NULL,
        batch_id INTEGER,
        quantity_received INTEGER NOT NULL DEFAULT 0,
        cost_per_parent INTEGER NOT NULL DEFAULT 0,
        selling_price_parent INTEGER NOT NULL DEFAULT 0,
        line_total INTEGER NOT NULL DEFAULT 0,
        expiry_date TEXT,
        batch_number TEXT,
        notes TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime')),
        conversion_factor_snapshot INTEGER NOT NULL DEFAULT 1,
        FOREIGN KEY (purchase_id) REFERENCES purchases(id) ON DELETE CASCADE,
        FOREIGN KEY (product_id) REFERENCES products(id),
        FOREIGN KEY (batch_id) REFERENCES batches(id)
      )`,
      `CREATE TABLE IF NOT EXISTS purchase_payments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        purchase_id INTEGER NOT NULL,
        due_date TEXT NOT NULL,
        amount INTEGER NOT NULL DEFAULT 0,
        is_paid INTEGER NOT NULL DEFAULT 0,
        paid_date TEXT,
        payment_method TEXT CHECK(payment_method IN ('cash', 'bank_transfer')),
        expense_id INTEGER,
        paid_by_user_id INTEGER,
        reference_number TEXT,
        notes TEXT,
        supplier_payment_id INTEGER REFERENCES supplier_payments(id),
        created_at TEXT DEFAULT (datetime('now', 'localtime')),
        updated_at TEXT DEFAULT (datetime('now', 'localtime')),
        FOREIGN KEY (purchase_id) REFERENCES purchases(id) ON DELETE CASCADE,
        FOREIGN KEY (expense_id) REFERENCES expenses(id),
        FOREIGN KEY (paid_by_user_id) REFERENCES users(id)
      )`,
      // Money given to a supplier at one time, for one or more invoices. `invoices` also has what it takes to undo it.
      `CREATE TABLE IF NOT EXISTS supplier_payments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        supplier_id INTEGER REFERENCES suppliers(id) ON DELETE SET NULL,
        amount INTEGER NOT NULL CHECK(amount > 0),
        taken_from TEXT NOT NULL CHECK(taken_from IN ('drawer', 'bank', 'own')),
        shift_id INTEGER REFERENCES shifts(id),
        bank_name TEXT,
        reference_number TEXT,
        invoices TEXT NOT NULL,
        user_id INTEGER NOT NULL REFERENCES users(id),
        created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
        undone_by INTEGER REFERENCES users(id),
        undone_at TEXT
      )`,
      `CREATE TABLE IF NOT EXISTS purchase_pending_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        purchase_id INTEGER NOT NULL,
        raw_data TEXT NOT NULL,
        notes TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime')),
        FOREIGN KEY (purchase_id) REFERENCES purchases(id) ON DELETE CASCADE
      )`,
      `CREATE TABLE IF NOT EXISTS count_rounds (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        order_by TEXT NOT NULL,
        part_size INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open', 'finished')),
        created_by INTEGER NOT NULL,
        created_at TEXT DEFAULT (datetime('now', 'localtime')),
        finished_at TEXT,
        FOREIGN KEY (created_by) REFERENCES users(id)
      )`,
      `CREATE TABLE IF NOT EXISTS count_parts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        round_id INTEGER NOT NULL,
        title TEXT,
        FOREIGN KEY (round_id) REFERENCES count_rounds(id) ON DELETE CASCADE
      )`,
      `CREATE TABLE IF NOT EXISTS count_round_products (
        round_id INTEGER NOT NULL,
        product_id INTEGER NOT NULL,
        part_id INTEGER NOT NULL,
        position INTEGER NOT NULL,
        not_found INTEGER,
        outdated INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (round_id, product_id),
        FOREIGN KEY (round_id) REFERENCES count_rounds(id) ON DELETE CASCADE,
        FOREIGN KEY (product_id) REFERENCES products(id),
        FOREIGN KEY (part_id) REFERENCES count_parts(id)
      )`,
      `CREATE TABLE IF NOT EXISTS cycle_counts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        status TEXT DEFAULT 'pending' CHECK(status IN ('pending', 'in_progress', 'completed', 'cancelled')),
        created_by INTEGER NOT NULL,
        assigned_to INTEGER,
        started_at TEXT,
        completed_at TEXT,
        notes TEXT,
        adjusted INTEGER,
        round_id INTEGER REFERENCES count_rounds(id),
        part_id INTEGER REFERENCES count_parts(id),
        kind TEXT,
        assigned_at TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime')),
        FOREIGN KEY (created_by) REFERENCES users(id),
        FOREIGN KEY (assigned_to) REFERENCES users(id)
      )`,
      `CREATE TABLE IF NOT EXISTS cycle_count_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        cycle_count_id INTEGER NOT NULL,
        product_id INTEGER NOT NULL,
        batch_id INTEGER,
        expected_quantity INTEGER NOT NULL DEFAULT 0,
        counted_quantity INTEGER,
        system_quantity INTEGER,
        variance INTEGER,
        status TEXT DEFAULT 'pending' CHECK(status IN ('pending', 'counted', 'verified')),
        counted_by INTEGER,
        counted_at TEXT,
        entered_at TEXT,
        unit_cost REAL,
        moved_between INTEGER,
        confirmed_variance INTEGER,
        last_transaction_id INTEGER,
        last_batch_id INTEGER,
        last_adjustment_id INTEGER,
        first_quantity INTEGER,
        corrected_by INTEGER REFERENCES users(id),
        corrected_at TEXT,
        outdated INTEGER NOT NULL DEFAULT 0,
        FOREIGN KEY (cycle_count_id) REFERENCES cycle_counts(id) ON DELETE CASCADE,
        FOREIGN KEY (product_id) REFERENCES products(id),
        FOREIGN KEY (batch_id) REFERENCES batches(id)
      )`
    ];

    for (const sql of schemas) {
      await this.base.rawRun(sql);
    }
  }

  private async _createIndexes(): Promise<void> {
    const indexes = [
      'CREATE INDEX IF NOT EXISTS idx_batches_product_expiry ON batches(product_id, expiry_date)',
      'CREATE INDEX IF NOT EXISTS idx_batches_expiry ON batches(expiry_date)',
      'CREATE INDEX IF NOT EXISTS idx_transactions_created ON transactions(created_at)',
      'CREATE INDEX IF NOT EXISTS idx_transactions_shift ON transactions(shift_id)',
      'CREATE UNIQUE INDEX IF NOT EXISTS idx_transactions_cart ON transactions(cart_id) WHERE cart_id IS NOT NULL',
      // With the quantity, the stock check can add up every line without reading the table.
      'CREATE INDEX IF NOT EXISTS idx_transaction_items_product_txn ON transaction_items(product_id, transaction_id, quantity_base)',
      'CREATE INDEX IF NOT EXISTS idx_transaction_items_batch ON transaction_items(batch_id)',
      'CREATE UNIQUE INDEX IF NOT EXISTS idx_batches_product_batch ON batches(product_id, lower(trim(batch_number))) WHERE batch_number IS NOT NULL AND trim(batch_number) != \'\'',
      'CREATE INDEX IF NOT EXISTS idx_products_barcode ON products(barcode)',
      'CREATE INDEX IF NOT EXISTS idx_products_name ON products(name)',
      // G6: findByName matches on LOWER(TRIM(p.name)), which no plain column
      // index can serve — verified with EXPLAIN QUERY PLAN, that query full-
      // scans products without an expression index. PurchaseService calls it
      // once per invoice line inside one open transaction, so a 200-line
      // invoice meant 200 full scans while holding the write lock.
      //
      // _migrateUniqueProductName already creates a UNIQUE expression index
      // that WOULD serve this — but it cannot be created on a database that
      // already contains duplicate names, and that failure is swallowed. The
      // result is that the databases most likely to be large and messy are
      // exactly the ones left with no usable index, silently and permanently.
      // This non-unique twin always succeeds, so the lookup is indexed
      // regardless of data state; the unique one keeps its constraint value.
      'CREATE INDEX IF NOT EXISTS idx_products_name_norm ON products(LOWER(TRIM(name)))',
      'CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at)',
      'CREATE INDEX IF NOT EXISTS idx_shifts_user_status ON shifts(user_id, status)',
      'CREATE INDEX IF NOT EXISTS idx_cash_drops_shift ON cash_drops(shift_id)',
      'CREATE INDEX IF NOT EXISTS idx_cash_exchanges_shift ON cash_exchanges(shift_id)',
      'CREATE INDEX IF NOT EXISTS idx_cash_exchanges_created ON cash_exchanges(created_at)',
      'CREATE INDEX IF NOT EXISTS idx_transactions_reference ON transactions(reference_number) WHERE reference_number IS NOT NULL',
      'CREATE INDEX IF NOT EXISTS idx_inventory_adjustments_batch ON inventory_adjustments(batch_id)',
      'CREATE INDEX IF NOT EXISTS idx_stock_entries_product ON stock_entries(product_id)',
      'CREATE INDEX IF NOT EXISTS idx_stock_entries_batch ON stock_entries(batch_id)',
      'CREATE INDEX IF NOT EXISTS idx_inventory_adjustments_product ON inventory_adjustments(product_id)',
      'CREATE INDEX IF NOT EXISTS idx_transactions_user_date ON transactions(user_id, created_at)',
      'CREATE INDEX IF NOT EXISTS idx_transactions_type_voided ON transactions(transaction_type, is_voided, created_at)',
      'CREATE INDEX IF NOT EXISTS idx_audit_user_date ON audit_logs(user_id, created_at)',
      // Powers "history of this product/batch" (record_id filter — I1). Without
      // it, filtering by record_id full-scans a table that grows every sale.
      'CREATE INDEX IF NOT EXISTS idx_audit_record ON audit_logs(table_name, record_id, created_at DESC)',
      'CREATE INDEX IF NOT EXISTS idx_transactions_parent ON transactions(parent_transaction_id)',
      // Purchase indexes
      'CREATE UNIQUE INDEX IF NOT EXISTS idx_purchases_idempotency_key ON purchases(idempotency_key) WHERE idempotency_key IS NOT NULL',
      'CREATE INDEX IF NOT EXISTS idx_purchases_supplier ON purchases(supplier_id)',
      'CREATE INDEX IF NOT EXISTS idx_purchases_status ON purchases(payment_status)',
      'CREATE INDEX IF NOT EXISTS idx_purchases_date ON purchases(purchase_date)',
      'CREATE INDEX IF NOT EXISTS idx_purchase_items_purchase ON purchase_items(purchase_id)',
      'CREATE INDEX IF NOT EXISTS idx_purchase_items_product ON purchase_items(product_id)',
      'CREATE INDEX IF NOT EXISTS idx_purchase_payments_paid_due ON purchase_payments(is_paid, due_date)',
      'CREATE INDEX IF NOT EXISTS idx_purchase_payments_purchase_paid ON purchase_payments(purchase_id, is_paid)',
      'CREATE INDEX IF NOT EXISTS idx_supplier_payments_supplier ON supplier_payments(supplier_id)',
      'CREATE INDEX IF NOT EXISTS idx_supplier_payments_shift ON supplier_payments(shift_id) WHERE shift_id IS NOT NULL',
      'CREATE INDEX IF NOT EXISTS idx_purchase_pending_items_purchase ON purchase_pending_items(purchase_id)',
      'CREATE INDEX IF NOT EXISTS idx_cycle_count_items_ccid ON cycle_count_items(cycle_count_id)',
      'CREATE INDEX IF NOT EXISTS idx_cycle_count_items_product ON cycle_count_items(product_id, counted_at)',
      'CREATE INDEX IF NOT EXISTS idx_cycle_counts_round ON cycle_counts(round_id) WHERE round_id IS NOT NULL',
      'CREATE INDEX IF NOT EXISTS idx_count_round_products_part ON count_round_products(part_id)',
      'CREATE INDEX IF NOT EXISTS idx_adjustments_count ON inventory_adjustments(cycle_count_id) WHERE cycle_count_id IS NOT NULL',
      // What was voided since a product was counted, without reading every sale.
      'CREATE INDEX IF NOT EXISTS idx_transactions_voided_at ON transactions(voided_at) WHERE is_voided = 1',
      'CREATE INDEX IF NOT EXISTS idx_purchases_created ON purchases(created_at)',
      'CREATE INDEX IF NOT EXISTS idx_products_active_name ON products(is_active, name)',
      'CREATE INDEX IF NOT EXISTS idx_products_merged ON products(merged_into) WHERE merged_into IS NOT NULL',
      'CREATE INDEX IF NOT EXISTS idx_product_merges_gone ON product_merges(gone_id)',
      // Report performance indexes
      'CREATE INDEX IF NOT EXISTS idx_expenses_date_method ON expenses(expense_date, payment_method)',
      'CREATE INDEX IF NOT EXISTS idx_batches_product_status_expiry ON batches(product_id, status, expiry_date)',
      'CREATE INDEX IF NOT EXISTS idx_transaction_items_txn_product ON transaction_items(transaction_id, product_id)',
      'CREATE INDEX IF NOT EXISTS idx_transactions_type_date ON transactions(transaction_type, created_at)',
      'CREATE INDEX IF NOT EXISTS idx_expenses_category ON expenses(category_id)',
      'CREATE INDEX IF NOT EXISTS idx_expenses_shift ON expenses(shift_id)',
      'CREATE INDEX IF NOT EXISTS idx_expenses_recurring ON expenses(recurring_expense_id) WHERE recurring_expense_id IS NOT NULL',
      // B6: makes a double-reverse impossible at the DB level, not just in
      // application code — a second insert with the same
      // reverses_adjustment_id violates this before it can ever be committed.
      'CREATE UNIQUE INDEX IF NOT EXISTS idx_adjustments_reverses ON inventory_adjustments(reverses_adjustment_id) WHERE reverses_adjustment_id IS NOT NULL',
    ];

    // From earlier versions. Another index starts with the same columns, or no
    // query ever used them; every sale had to keep them up to date.
    const superfluous = [
      'idx_transactions_number',
      'idx_transaction_items_txn', 'idx_transaction_items_product',
      'idx_batches_product', 'idx_batches_status', 'idx_expenses_date',
      'idx_purchase_payments_purchase', 'idx_purchase_payments_due',
    ];

    for (const sql of [...indexes, ...superfluous.map((name) => `DROP INDEX IF EXISTS ${name}`)]) {
      try {
        await this.base.rawRun(sql);
      } catch (err: any) {
        if (!err.message?.includes('already exists')) {
          console.error(`[Index] Failed: ${sql}`, err.message);
        }
      }
    }
  }

  // ─── Migrations ──────────────────────────────────────────────────────────────

  private async _runMigrations(): Promise<void> {
    // Each migration checks whether the column/fix exists before altering.
    // On a fresh install all columns are already declared in _createSchema,
    // so most migrations are no-ops.  On upgraded databases they fill the gaps.

    await this._migrateColumn('transaction_items', 'conversion_factor_snapshot',
      'ALTER TABLE transaction_items ADD COLUMN conversion_factor_snapshot INTEGER NOT NULL DEFAULT 1');

    await this._migrateColumn('batches', 'version',
      'ALTER TABLE batches ADD COLUMN version INTEGER NOT NULL DEFAULT 1');

    await this._migrateColumn('users', 'failed_login_attempts',
      'ALTER TABLE users ADD COLUMN failed_login_attempts INTEGER DEFAULT 0',
      'ALTER TABLE users ADD COLUMN locked_until TEXT');

    await this._migrateColumn('batches', 'selling_price_parent_override',
      'ALTER TABLE batches ADD COLUMN selling_price_parent_override INTEGER DEFAULT 0',
      'ALTER TABLE batches ADD COLUMN selling_price_child_override INTEGER DEFAULT 0');

    await this._migrateColumn('batches', 'cost_per_child_override',
      'ALTER TABLE batches ADD COLUMN cost_per_child_override INTEGER DEFAULT 0');

    // Per-product flag: does this product require an expiry date? (default yes)
    await this._migrateColumn('products', 'requires_expiry',
      'ALTER TABLE products ADD COLUMN requires_expiry INTEGER NOT NULL DEFAULT 1');

    // Pillar 3: quantity_base on batches and transaction_items
    await this._migrateQuantityBase();

    // Pillar 1: Banking columns
    await this._migrateColumn('transactions', 'bank_name',
      'ALTER TABLE transactions ADD COLUMN bank_name TEXT',
      'ALTER TABLE transactions ADD COLUMN reference_number TEXT');
    await this._migrateColumn('transactions', 'payment',
      'ALTER TABLE transactions ADD COLUMN payment TEXT');
    await this._migrateInventoryAdjustmentsConstraint();
    await this._migrateCashTendered();
    await this._migrateOldPaymentMethods();
    await this._migrateColumn('expenses', 'payment_method',
      "ALTER TABLE expenses ADD COLUMN payment_method TEXT DEFAULT 'cash'");

    // Pillar 2: cash_drops user_id
    await this._migrateCashDropUserId();

    // Cash exchanges deliberately live outside transactions: a later invoice
    // return or void must never erase the completed bank-to-cash operation.
    await this.base.rawRun(`CREATE TABLE IF NOT EXISTS cash_exchanges (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      linked_transaction_id INTEGER UNIQUE,
      shift_id INTEGER,
      user_id INTEGER NOT NULL,
      bank_name TEXT NOT NULL,
      reference_number TEXT NOT NULL,
      bank_amount INTEGER NOT NULL CHECK(bank_amount > 0),
      cash_amount INTEGER NOT NULL CHECK(cash_amount > 0),
      customer_name TEXT,
      customer_phone TEXT,
      notes TEXT,
      created_at TEXT DEFAULT (datetime('now', 'localtime')),
      FOREIGN KEY (linked_transaction_id) REFERENCES transactions(id),
      FOREIGN KEY (shift_id) REFERENCES shifts(id),
      FOREIGN KEY (user_id) REFERENCES users(id)
    )`);

    // Pillar 4: batch status
    await this._migrateBatchStatus();

    // Security questions
    await this._migrateColumn('users', 'security_question',
      'ALTER TABLE users ADD COLUMN security_question TEXT',
      'ALTER TABLE users ADD COLUMN security_answer_hash TEXT',
      'ALTER TABLE users ADD COLUMN security_answer_failed_attempts INTEGER DEFAULT 0',
      'ALTER TABLE users ADD COLUMN security_answer_locked_until TEXT');

    // Return transactions
    await this._migrateColumn('transactions', 'parent_transaction_id',
      'ALTER TABLE transactions ADD COLUMN parent_transaction_id INTEGER REFERENCES transactions(id)');

    // Micro-permissions JSON column
    await this._migrateColumn('users', 'permissions_json',
      'ALTER TABLE users ADD COLUMN permissions_json TEXT DEFAULT NULL');

    // Default markup setting
    await this.base.rawRun(
      "INSERT OR IGNORE INTO settings (key, value) VALUES ('default_markup_percent', '20')"
    );

    // Backfill usage_instructions for demo products that don't have them yet
    await this._migrateUsageInstructions();

    await this._renameBoxes();

    // Unique index on product name (case-insensitive) to prevent duplicates
    await this._migrateUniqueProductName();

    // Purchase alert days before due date
    await this._migrateColumn('purchases', 'alert_days_before',
      'ALTER TABLE purchases ADD COLUMN alert_days_before INTEGER NOT NULL DEFAULT 7');

    // Bank reference number on purchase payments
    await this._migrateColumn('purchase_payments', 'reference_number',
      'ALTER TABLE purchase_payments ADD COLUMN reference_number TEXT');

    // Actual paid amount on purchase payments (for flexible payments)
    await this._migrateColumn('purchase_payments', 'paid_amount',
      'ALTER TABLE purchase_payments ADD COLUMN paid_amount INTEGER');

    // The payment to the supplier that covered an instalment
    await this._migrateColumn('purchase_payments', 'supplier_payment_id',
      'ALTER TABLE purchase_payments ADD COLUMN supplier_payment_id INTEGER REFERENCES supplier_payments(id)');

    // Fix YYYY-MM expiry dates (missing day) → YYYY-MM-01
    await this._migrateExpiryDates();

    // Clean up orphaned supplier payment expenses (from before decoupling fix)
    await this._cleanupSupplierPaymentExpenses();

    // Fix return date attribution: returns get parent sale's created_at and shift_id
    // _migrateReturnDates() used to run here on every boot, unconditionally
    // re-syncing every return's created_at/shift_id back to the ORIGINAL
    // sale's values. That was consistent with the old (buggy) design where
    // a return inherited the sale's shift/date; now that a return is
    // stamped with its own current shift/date (A2 — see
    // TransactionService.createReturn), this migration would silently undo
    // that fix on the very next app restart. Removed; historical rows are
    // deliberately left as they were rather than rewritten again.

    // Recurring expenses table (for existing databases that don't have it yet)
    await this.base.rawRun(`CREATE TABLE IF NOT EXISTS recurring_expenses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      category_id INTEGER NOT NULL,
      amount_type TEXT NOT NULL CHECK(amount_type IN ('monthly', 'daily')),
      amount INTEGER NOT NULL CHECK(amount > 0),
      is_active INTEGER NOT NULL DEFAULT 1,
      created_by INTEGER NOT NULL,
      created_at TEXT DEFAULT (datetime('now', 'localtime')),
      FOREIGN KEY (category_id) REFERENCES expense_categories(id),
      FOREIGN KEY (created_by) REFERENCES users(id)
    )`);

    // Add recurring columns to expenses table
    await this._migrateColumn('expenses', 'is_recurring',
      'ALTER TABLE expenses ADD COLUMN is_recurring INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE expenses ADD COLUMN recurring_expense_id INTEGER REFERENCES recurring_expenses(id)');

    // Payment method on recurring expenses (defaults to 'cash')
    await this._migrateColumn('recurring_expenses', 'payment_method',
      "ALTER TABLE recurring_expenses ADD COLUMN payment_method TEXT DEFAULT 'cash'");

    // Soft-delete flag for recurring expense entries (prevents regeneration after user revokes)
    await this._migrateColumn('expenses', 'is_revoked',
      'ALTER TABLE expenses ADD COLUMN is_revoked INTEGER NOT NULL DEFAULT 0');

    // Day of month for monthly recurring expenses (1–28; daily rules ignore this)
    await this._migrateColumn('recurring_expenses', 'day_of_month',
      'ALTER TABLE recurring_expenses ADD COLUMN day_of_month INTEGER NOT NULL DEFAULT 1');

    // Idempotency key for purchases
    await this._migrateColumn('purchases', 'idempotency_key',
      'ALTER TABLE purchases ADD COLUMN idempotency_key TEXT');

    // Checkout discount allocation for transaction_items
    await this._migrateColumn('transaction_items', 'checkout_discount_allocation',
      'ALTER TABLE transaction_items ADD COLUMN checkout_discount_allocation INTEGER NOT NULL DEFAULT 0');

    // B6: reverseAdjustment used to detect "already reversed" by matching the
    // free-text reason string 'Reversal of adjustment #<id>' — any edit to
    // that literal (translation, a user typing the same text) silently broke
    // the double-reverse guard, and the sign-based "is this a reversal"
    // check misfired on a legitimate cycle-count overage (also stored
    // negative), permanently blocking it from ever being reversed. An
    // explicit FK replaces both the sign heuristic and the string match.
    await this._migrateColumn('inventory_adjustments', 'reverses_adjustment_id',
      'ALTER TABLE inventory_adjustments ADD COLUMN reverses_adjustment_id INTEGER REFERENCES inventory_adjustments(id)');

    // D2: receiving a purchase (or creating a new batch) cascades its
    // selling price to every other active batch of the same product, so
    // FIFO doesn't delay a price change until old stock clears. That cascade
    // was unconditional — a manually discounted near-expiry batch, or a
    // price a pharmacist set deliberately last week, got silently
    // overwritten by whatever price was typed on the next invoice line
    // (including a typo), with no record of what it was before. Batches
    // with a manual price edit now opt out of future automatic cascades
    // until someone clears the flag by re-pricing them again through a
    // cascade-eligible path.
    await this._migrateColumn('batches', 'price_manually_set_at',
      'ALTER TABLE batches ADD COLUMN price_manually_set_at TEXT');

    // E3: reconciliation compared purchase quantities (parent units x
    // TODAY'S conversion factor) against sale quantities (already stored in
    // base units at the CF that was true when each sale happened). Any CF
    // change (B2) made the two sides use different scales, producing a
    // permanent phantom variance no physical count could ever clear —
    // mirrors the same conversion_factor_snapshot pattern transaction_items
    // already proved works. Existing rows have no real history to recover,
    // so they're backfilled from the product's CURRENT cf — the best
    // available guess, and no worse than what the unpatched query did.
    await this._migrateColumn('purchase_items', 'conversion_factor_snapshot',
      'ALTER TABLE purchase_items ADD COLUMN conversion_factor_snapshot INTEGER NOT NULL DEFAULT 1',
      `UPDATE purchase_items SET conversion_factor_snapshot = (
         SELECT COALESCE(NULLIF(p.conversion_factor, 0), 1) FROM products p WHERE p.id = purchase_items.product_id
       )`);

    // Cycle counts
    await this._migrateColumn('cycle_count_items', 'system_quantity',
      'ALTER TABLE cycle_count_items ADD COLUMN system_quantity INTEGER');
    await this._migrateColumn('cycle_count_items', 'counted_at',
      'ALTER TABLE cycle_count_items ADD COLUMN counted_by INTEGER',
      'ALTER TABLE cycle_count_items ADD COLUMN counted_at TEXT',
      'ALTER TABLE cycle_count_items ADD COLUMN unit_cost REAL');
    await this._migrateColumn('cycle_counts', 'adjusted',
      'ALTER TABLE cycle_counts ADD COLUMN adjusted INTEGER');
    await this._migrateColumn('inventory_adjustments', 'cycle_count_id',
      'ALTER TABLE inventory_adjustments ADD COLUMN cycle_count_id INTEGER REFERENCES cycle_counts(id)');
    await this._migrateColumn('inventory_adjustments', 'corrects_batch_id',
      'ALTER TABLE inventory_adjustments ADD COLUMN corrects_batch_id INTEGER REFERENCES batches(id)');
    // What thrown-away goods had cost that day, so that a new cost or pack size doesn't change the profit of the past.
    await this._migrateColumn('inventory_adjustments', 'cost',
      'ALTER TABLE inventory_adjustments ADD COLUMN cost INTEGER',
      `UPDATE inventory_adjustments SET cost = ${lostCostSql('inventory_adjustments.batch_id', 'inventory_adjustments.quantity_base')} WHERE type IN ('damage', 'expiry')`);
    await this._migrateCountMoments();
    // Full counts, cut into parts: which one a count belongs to, and who corrected an entry later.
    await this._migrateColumn('cycle_counts', 'round_id',
      'ALTER TABLE cycle_counts ADD COLUMN round_id INTEGER REFERENCES count_rounds(id)',
      'ALTER TABLE cycle_counts ADD COLUMN part_id INTEGER REFERENCES count_parts(id)',
      'ALTER TABLE cycle_counts ADD COLUMN kind TEXT',
      'ALTER TABLE cycle_counts ADD COLUMN assigned_at TEXT');
    await this._migrateColumn('cycle_count_items', 'outdated',
      'ALTER TABLE cycle_count_items ADD COLUMN first_quantity INTEGER',
      'ALTER TABLE cycle_count_items ADD COLUMN corrected_by INTEGER REFERENCES users(id)',
      'ALTER TABLE cycle_count_items ADD COLUMN corrected_at TEXT',
      'ALTER TABLE cycle_count_items ADD COLUMN outdated INTEGER NOT NULL DEFAULT 0');

    // Merged products: into which one, under what it is found since, and which batches came along.
    await this._migrateColumn('products', 'merged_into',
      'ALTER TABLE products ADD COLUMN merged_into INTEGER REFERENCES products(id)',
      'ALTER TABLE products ADD COLUMN other_names TEXT');
    await this._migrateColumn('transactions', 'cart_id', 'ALTER TABLE transactions ADD COLUMN cart_id TEXT');
    await this._migrateColumn('held_sales', 'cart_json', 'ALTER TABLE held_sales ADD COLUMN cart_json TEXT');
    await this._migrateColumn('batches', 'merged_from',
      'ALTER TABLE batches ADD COLUMN merged_from INTEGER REFERENCES products(id)');

    await this._migrateCashReceived();

    // Purchase orders (L4): orders to suppliers, received by invoices.
    await applyPurchaseOrderSchema(this.base);
    await applyNeededItemsSchema(this.base);

  }

  /** Products whose unit was typed as another word for a box get the usual one (see keptUnits). */
  private async _renameBoxes(): Promise<void> {
    const products = await this.base.getAll<{ id: number; parent_unit: string | null; child_unit: string | null }>(
      `SELECT id, parent_unit, child_unit FROM products WHERE parent_unit LIKE '%علب%' OR child_unit LIKE '%علب%'`
    );
    for (const p of products) {
      const { parentUnit, childUnit } = keptUnits(p.parent_unit ?? '', p.child_unit ?? '');
      await this.base.rawRun('UPDATE products SET parent_unit = ?, child_unit = ? WHERE id = ?', [parentUnit, childUnit, p.id]);
    }
  }

  /** Populate usage_instructions on existing demo products (idempotent). */
  private async _migrateUsageInstructions(): Promise<void> {
    const usageMap: Record<string, string> = {
      '6001234000011': 'Take 1 capsule 3 times daily after meals for 7 days. Complete the full course.',
      '6001234000028': 'Take 1-2 tablets every 4-6 hours as needed. Max 8 tablets per day.',
      '6001234000035': 'Take 1 tablet 3 times daily after meals. Not for use on empty stomach.',
      '6001234000042': 'Take 2 tablets on day 1, then 1 tablet daily for 4 days. Take 1 hour before meals.',
      '6001234000059': 'Take 1 capsule daily before breakfast. Swallow whole, do not crush or chew.',
      '6001234000066': 'Take 1 tablet twice daily with meals. Monitor blood sugar regularly.',
      '6001234000073': 'Take 1 tablet once daily at the same time each day. Can be taken with or without food.',
      '6001234000080': 'Take 1 tablet daily with water. Best taken with a meal.',
      '6001234000097': 'Take 1 tablet once daily. May cause drowsiness, avoid driving.',
      '6001234000103': 'Apply to affected area 2-3 times daily. For external use only.',
      '6001234000110': 'Inhale 1-2 puffs as needed for breathlessness. Shake well before each use.',
      '6001234000127': 'Take 1 tablet twice daily with plenty of water. Avoid dairy products within 2 hours.',
      '6001234000134': 'Apply a thin layer to affected area 3-4 times daily. Massage gently. For external use only.',
      '6001234000141': 'Take 1 tablet daily with breakfast. Do not exceed recommended dose.',
      '6001234000158': 'Take 1 tablet once daily. Monitor blood pressure regularly.',
    };
    for (const [barcode, usage] of Object.entries(usageMap)) {
      await this.base.rawRun(
        'UPDATE products SET usage_instructions = ? WHERE barcode = ? AND usage_instructions IS NULL',
        [usage, barcode]
      );
    }
  }

  /** Add unique index on product name (case-insensitive) to prevent duplicates. */
  private async _migrateUniqueProductName(): Promise<void> {
    try {
      await this.base.rawRun(
        `CREATE UNIQUE INDEX IF NOT EXISTS idx_products_name_unique
         ON products (LOWER(TRIM(name))) WHERE is_active = 1`
      );
    } catch {
      // SQLite partial indexes (WHERE clause) require >= 3.8.0. If this
      // fails (e.g. on an older sql.js build), fall back to a non-partial index.
      try {
        await this.base.rawRun(
          `CREATE UNIQUE INDEX IF NOT EXISTS idx_products_name_unique
           ON products (LOWER(TRIM(name)))`
        );
      } catch {
        // Index already exists or cannot be created (duplicate names already
        // present). Service-level check is the fallback safety net.
      }
    }
  }

  /** Remove the strict CHECK constraint on inventory_adjustments to allow negative quantities */
  private async _migrateInventoryAdjustmentsConstraint(): Promise<void> {
    try {
      const tblInfo = await this.base.getOne<{ sql: string }>(
        "SELECT sql FROM sqlite_master WHERE type='table' AND name='inventory_adjustments'"
      );
      if (tblInfo?.sql.includes('CHECK(quantity_base > 0)')) {
        await this.base.rawRun('PRAGMA foreign_keys=off;');
        await this.base.rawRun(`
          CREATE TABLE inventory_adjustments_new (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            product_id INTEGER NOT NULL,
            batch_id INTEGER NOT NULL,
            quantity_base INTEGER NOT NULL,
            reason TEXT,
            type TEXT NOT NULL CHECK(type IN ('damage', 'expiry', 'correction')),
            user_id INTEGER NOT NULL,
            created_at TEXT DEFAULT (datetime('now', 'localtime')),
            FOREIGN KEY (product_id) REFERENCES products(id),
            FOREIGN KEY (batch_id) REFERENCES batches(id),
            FOREIGN KEY (user_id) REFERENCES users(id)
          );
        `);
        await this.base.rawRun(`INSERT INTO inventory_adjustments_new SELECT * FROM inventory_adjustments;`);
        await this.base.rawRun(`DROP TABLE inventory_adjustments;`);
        await this.base.rawRun(`ALTER TABLE inventory_adjustments_new RENAME TO inventory_adjustments;`);
        await this.base.rawRun('PRAGMA foreign_keys=on;');
        console.log('[Migration] Removed CHECK constraint from inventory_adjustments');
      }
    } catch (err: any) {
      console.error('[Migration] Failed to migrate inventory_adjustments constraint:', err.message);
    }
  }

  /** Safely add column(s) if missing. */
  private async _migrateColumn(table: string, checkColumn: string, ...alterStatements: string[]): Promise<void> {
    try {
      await this.base.rawRun(`SELECT ${checkColumn} FROM ${table} LIMIT 0`);
    } catch {
      const sp = `migration_${table}_${checkColumn}`;
      try {
        await this.base.rawRun(`SAVEPOINT ${sp}`);
        for (const sql of alterStatements) {
          await this.base.rawRun(sql);
        }
        await this.base.rawRun(`RELEASE ${sp}`);
        console.log(`[Migration] Added ${checkColumn} to ${table}`);
      } catch (err: any) {
        console.error(`[Migration] ${table}.${checkColumn} failed:`, err.message);
        try {
          await this.base.rawRun(`ROLLBACK TO ${sp}`);
          await this.base.rawRun(`RELEASE ${sp}`);
        } catch {}
      }
    }
  }

  /**
   * When each row of a stock count was counted, as the last sale, batch and
   * adjustment there were by then. The shop goes on selling during a count, so
   * neither the stock at its start nor at its end can stand in for that.
   */
  private async _migrateCountMoments(): Promise<void> {
    const columns = await this.base.getAll<{ name: string }>('PRAGMA table_info(cycle_count_items)');
    if (columns.some(({ name }) => name === 'last_adjustment_id')) return;
    const upgrade = (update: (base: BaseRepository) => Promise<void>) => this.base.inTransaction(async () => {
      for (const column of [
        'entered_at TEXT', 'moved_between INTEGER', 'confirmed_variance INTEGER',
        'last_transaction_id INTEGER', 'last_batch_id INTEGER', 'last_adjustment_id INTEGER',
      ]) await this.base.rawRun(`ALTER TABLE cycle_count_items ADD COLUMN ${column}`);
      await update(this.base);
    });
    try {
      await upgrade(updateEarlierCounts);
      console.log('[Migration] Stock counts know when each product was counted');
    } catch (err: any) {
      // The shop has to open. What an open count has so far is counted again.
      console.error('[Migration] Earlier stock counts could not be read:', err.message);
      await upgrade(clearOpenCounts);
    }
  }

  private async _migrateQuantityBase(): Promise<void> {
    // Batches
    let hasBatchQtyBase = false;
    try { await this.base.rawRun('SELECT quantity_base FROM batches LIMIT 0'); hasBatchQtyBase = true; } catch {}

    if (!hasBatchQtyBase) {
      let hasOldCol = false;
      try { await this.base.rawRun('SELECT quantity_parent FROM batches LIMIT 0'); hasOldCol = true; } catch {}

      if (hasOldCol) {
        await this.base.rawRun('ALTER TABLE batches ADD COLUMN quantity_base INTEGER NOT NULL DEFAULT 0');
        await this.base.rawRun(`
          UPDATE batches SET quantity_base = quantity_parent * (
            SELECT COALESCE(p.conversion_factor, 1) FROM products p WHERE p.id = batches.product_id
          )
        `);
      }
    }

    // Transaction items
    let hasTiQtyBase = false;
    try { await this.base.rawRun('SELECT quantity_base FROM transaction_items LIMIT 0'); hasTiQtyBase = true; } catch {}

    if (!hasTiQtyBase) {
      await this.base.rawRun('ALTER TABLE transaction_items ADD COLUMN quantity_base INTEGER NOT NULL DEFAULT 0');
      try {
        await this.base.rawRun(`
          UPDATE transaction_items SET quantity_base =
            CASE WHEN unit_type = 'child' THEN quantity
                 ELSE quantity * conversion_factor_snapshot END
        `);
      } catch {}
    }

    // Legacy quantity column on fresh installs
    try { await this.base.rawRun('SELECT quantity FROM transaction_items LIMIT 0'); } catch {
      await this.base.rawRun('ALTER TABLE transaction_items ADD COLUMN quantity INTEGER NOT NULL DEFAULT 0');
    }
  }

  private async _migrateCashTendered(): Promise<void> {
    try { await this.base.rawRun('SELECT cash_tendered FROM transactions LIMIT 0'); } catch {
      await this.base.rawRun('ALTER TABLE transactions ADD COLUMN cash_tendered INTEGER NOT NULL DEFAULT 0');
      await this.base.rawRun(`
        UPDATE transactions SET cash_tendered =
          CASE WHEN payment_method = 'cash' THEN total_amount ELSE 0 END
      `);
    }
  }

  /**
   * `cash_tendered` was being used for two different things: the money the
   * cashier actually handed over (for the receipt's "change given" line) and
   * the money kept in the drawer (for shift/report reconciliation). When a
   * cash sale took a note larger than the total, the raw amount handed over
   * was stored, inflating every downstream cash total and making shifts
   * close short by the change given.
   *
   * `cash_received` now holds the raw amount handed over (receipt display
   * only); `cash_tendered` is clamped to never exceed `total_amount` so it
   * always means "cash retained". Existing rows are backfilled: the
   * already-inflated `cash_tendered` becomes `cash_received`, then
   * `cash_tendered` is corrected down to `total_amount`.
   */
  private async _migrateCashReceived(): Promise<void> {
    try { await this.base.rawRun('SELECT cash_received FROM transactions LIMIT 0'); } catch {
      await this.base.rawRun('ALTER TABLE transactions ADD COLUMN cash_received INTEGER');
      await this.base.rawRun(`
        UPDATE transactions SET cash_received = cash_tendered
        WHERE transaction_type = 'sale' AND payment_method = 'cash' AND cash_tendered > total_amount
      `);
      await this.base.rawRun(`
        UPDATE transactions SET cash_tendered = total_amount
        WHERE transaction_type = 'sale' AND payment_method = 'cash' AND cash_tendered > total_amount
      `);
      console.log('[Migration] Added cash_received and clamped historical cash_tendered to total_amount');
    }
  }

  private async _migrateOldPaymentMethods(): Promise<void> {
    try {
      const rows = await this.base.getAll<{ payment_method: string }>(
        "SELECT DISTINCT payment_method FROM transactions WHERE payment_method IN ('card', 'mobile', 'credit')"
      );
      if (rows.length > 0) {
        await this.base.rawRun(
          "UPDATE transactions SET payment_method = 'bank_transfer' WHERE payment_method IN ('card', 'mobile', 'credit')"
        );
      }
    } catch {}
  }

  private async _migrateCashDropUserId(): Promise<void> {
    try { await this.base.rawRun('SELECT user_id FROM cash_drops LIMIT 0'); } catch {
      await this.base.rawRun('ALTER TABLE cash_drops ADD COLUMN user_id INTEGER');
      await this.base.rawRun(`
        UPDATE cash_drops SET user_id = (SELECT user_id FROM shifts WHERE shifts.id = cash_drops.shift_id)
      `);
      await this.base.rawRun('UPDATE cash_drops SET user_id = 1 WHERE user_id IS NULL');
    }
  }

  private async _migrateBatchStatus(): Promise<void> {
    try { await this.base.rawRun('SELECT status FROM batches LIMIT 0'); } catch {
      await this.base.rawRun("ALTER TABLE batches ADD COLUMN status TEXT DEFAULT 'active'");
      await this.base.rawRun("UPDATE batches SET status = 'sold_out' WHERE quantity_base = 0");
    }
  }

  /** Fix non-ISO expiry dates that break SQLite date() comparisons (idempotent). */
  private async _migrateExpiryDates(): Promise<void> {
    try {
      // Fix DD/MM/YYYY → YYYY-MM-DD
      const fixed1 = await this.base.runAndGetChanges(
        `UPDATE batches
         SET expiry_date = substr(expiry_date, 7, 4) || '-' || substr(expiry_date, 4, 2) || '-' || substr(expiry_date, 1, 2)
         WHERE expiry_date GLOB '??/??/????'`
      );
      const fixed2 = await this.base.runAndGetChanges(
        `UPDATE purchase_items
         SET expiry_date = substr(expiry_date, 7, 4) || '-' || substr(expiry_date, 4, 2) || '-' || substr(expiry_date, 1, 2)
         WHERE expiry_date IS NOT NULL AND expiry_date GLOB '??/??/????'`
      );
      // Fix YYYY-MM → YYYY-MM-01
      const fixed3 = await this.base.runAndGetChanges(
        `UPDATE batches SET expiry_date = expiry_date || '-01'
         WHERE length(expiry_date) = 7 AND expiry_date GLOB '????-??'`
      );
      const fixed4 = await this.base.runAndGetChanges(
        `UPDATE purchase_items SET expiry_date = expiry_date || '-01'
         WHERE expiry_date IS NOT NULL AND length(expiry_date) = 7 AND expiry_date GLOB '????-??'`
      );
      // Snap all real (non-sentinel) ISO expiry dates to END OF MONTH.
      // Idempotent: rows already at end-of-month are skipped by the <> guard;
      // the far-future "no expiry" sentinel (>= 2099) is excluded.
      const fixed5 = await this.base.runAndGetChanges(
        `UPDATE batches
         SET expiry_date = date(expiry_date, 'start of month', '+1 month', '-1 day')
         WHERE expiry_date GLOB '????-??-??' AND expiry_date < '2099-01-01'
           AND expiry_date <> date(expiry_date, 'start of month', '+1 month', '-1 day')`
      );
      const fixed6 = await this.base.runAndGetChanges(
        `UPDATE purchase_items
         SET expiry_date = date(expiry_date, 'start of month', '+1 month', '-1 day')
         WHERE expiry_date IS NOT NULL AND expiry_date GLOB '????-??-??' AND expiry_date < '2099-01-01'
           AND expiry_date <> date(expiry_date, 'start of month', '+1 month', '-1 day')`
      );
      const total = fixed1 + fixed2 + fixed3 + fixed4 + fixed5 + fixed6;
      if (total > 0) {
        console.log(`[Migration] Normalized expiry dates: ${fixed1 + fixed3 + fixed5} batches, ${fixed2 + fixed4 + fixed6} purchase_items`);
      }
    } catch (err: any) {
      console.error('[Migration] expiry date normalization failed:', err.message);
    }
  }

  // ─── Seed Data ───────────────────────────────────────────────────────────────

  private async _seedDefaultData(): Promise<void> {
    // Create admin user if missing
    const admin = await this.base.getOne<{ id: number }>('SELECT id FROM users WHERE username = ?', ['admin']);
    if (!admin) {
      const hash = hashPassword('admin123');
      await this.base.rawRun(
        `INSERT INTO users (username, password_hash, full_name, role,
         perm_finance, perm_inventory, perm_reports, must_change_password)
         VALUES (?, ?, ?, ?, 1, 1, 1, 1)`,
        ['admin', hash, 'System Administrator', 'admin']
      );
      console.log('='.repeat(60));
      console.log('Default admin password: admin123');
      console.log('='.repeat(60));
    }

    // Seed expense categories
    const categories = ['Salaries', 'Utilities', 'Rent', 'Maintenance', 'Supplies', 'Transport', 'Other'];
    for (const name of categories) {
      await this.base.rawRun('INSERT OR IGNORE INTO expense_categories (name) VALUES (?)', [name]);
    }

    // Seed default settings
    const defaults: Record<string, string> = {
      currency: 'SDG',
      currency_symbol: 'SDG',
      business_name: 'PharmaSys Pharmacy',
      auto_backup_hours: '2',
      expiry_warning_days: '90',
      default_markup_percent: '20',
      shifts_enabled: 'true',
      // How far back a cashier/admin may return or void a transaction —
      // configurable so an owner can loosen or tighten these per their own
      // policy instead of the previous hardcoded 2 shifts / 7 days / no
      // limit at all for voids.
      return_window_shifts: '2',
      return_window_days: '7',
      void_window_hours: '24',
      bank_config: JSON.stringify([
        { id: 'bok', name: 'Bank of Khartoum (BoK)', account_number: '', enabled: true },
        { id: 'fawry', name: 'Fawry', account_number: '', enabled: true },
        { id: 'ocash', name: 'OCash', account_number: '', enabled: true },
      ]),
    };
    for (const [key, value] of Object.entries(defaults)) {
      await this.base.rawRun('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)', [key, value]);
    }
  }

  // ─── Housekeeping ────────────────────────────────────────────────────────────

  private async _cleanupSupplierPaymentExpenses(): Promise<void> {
    try {
      // Delete expenses that are linked to purchase_payments (supplier payments should not be expenses)
      const linked = await this.base.getAll<{ id: number }>(
        'SELECT e.id FROM expenses e JOIN purchase_payments pp ON pp.expense_id = e.id'
      );
      if (linked.length === 0) return;
      const ids = linked.map(r => r.id);
      await this.base.rawRun('UPDATE purchase_payments SET expense_id = NULL WHERE expense_id IS NOT NULL');
      await this.base.rawRun(`DELETE FROM expenses WHERE id IN (${ids.join(',')})`);
      console.log(`[Migration] Cleaned up ${ids.length} orphaned supplier payment expense(s)`);
    } catch { /* table may not exist yet */ }
  }

  /** An administrator locked out by failed logins gets back in by restarting the app. */
  private async _unlockAdminAccounts(): Promise<void> {
    await this.base.rawRun(
      "UPDATE users SET locked_until = NULL, failed_login_attempts = 0 WHERE role = 'admin'"
    );
  }
}
