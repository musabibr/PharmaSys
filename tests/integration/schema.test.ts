/** Bringing the tables of an existing database up to date. */
import { BaseRepository } from '@core/repositories/sql/base.repository';
import { MigrationRepository } from '@core/repositories/sql/migration.repository';

let base: BaseRepository;

beforeEach(async () => {
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  base = new BaseRepository(':memory:');
  await new MigrationRepository(base, '/tmp').prepareSchema();
});
afterEach(() => { base.close(); jest.restoreAllMocks(); });

const indexes = async () => await base.getAll<{ name: string; sql: string }>(
  "SELECT name, sql FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL ORDER BY name",
);

it('gives an old database the same indexes as a new one at its first start', async () => {
  const expected = await indexes();
  const complaints = jest.spyOn(console, 'error').mockImplementation(() => undefined);

  // From before purchases and adjustments had these columns, with the indexes of those days
  const purchases = await base.getOne<{ sql: string }>("SELECT sql FROM sqlite_master WHERE name = 'purchases'");
  await base.exec(`
    DROP TABLE purchases;
    ${purchases!.sql.replace('idempotency_key TEXT UNIQUE,', '')};
    DROP TABLE inventory_adjustments;
    CREATE TABLE inventory_adjustments (
      id INTEGER PRIMARY KEY AUTOINCREMENT, product_id INTEGER NOT NULL, batch_id INTEGER NOT NULL,
      quantity_base INTEGER NOT NULL CHECK(quantity_base > 0), reason TEXT, type TEXT NOT NULL,
      user_id INTEGER NOT NULL, created_at TEXT
    );
    DROP INDEX idx_transaction_items_product_txn;
    CREATE INDEX idx_transaction_items_product ON transaction_items(product_id);
    CREATE INDEX idx_transactions_number ON transactions(transaction_number);
  `);
  await new MigrationRepository(base, '/tmp').prepareSchema();

  expect(await indexes()).toEqual(expected);
  expect(complaints).not.toHaveBeenCalled();
});

it('gives products whose unit was another word for a box the usual one', async () => {
  await base.exec(`
    INSERT INTO products (name, parent_unit, child_unit, conversion_factor) VALUES
      ('one', 'علبة', 'شريط', 3), ('two', 'Carton', ' علبه ', 12), ('three', 'صندوق', 'علبة', 10), ('four', 'Bottle', '', 1);
  `);
  await new MigrationRepository(base, '/tmp').prepareSchema();
  expect(await base.getAll('SELECT parent_unit, child_unit FROM products ORDER BY id')).toEqual([
    { parent_unit: 'Box', child_unit: 'شريط' }, { parent_unit: 'Carton', child_unit: 'Box' },
    { parent_unit: 'صندوق', child_unit: 'Pack' }, { parent_unit: 'Bottle', child_unit: '' },
  ]);
});

it('lets an existing database know which payment to a supplier covered an instalment', async () => {
  const { sql } = (await base.getOne<{ sql: string }>("SELECT sql FROM sqlite_master WHERE name = 'purchase_payments'"))!;
  const before = await base.getAll('SELECT name, sql FROM sqlite_master WHERE type = \'index\' ORDER BY name');
  await base.exec(`
    DROP TABLE supplier_payments;
    DROP TABLE purchase_payments;
    ${sql.replace('supplier_payment_id INTEGER REFERENCES supplier_payments(id),', '')};
    INSERT INTO users (id, username, full_name, password_hash, role) VALUES (1, 'boss', 'Boss', 'x', 'admin');
    INSERT INTO purchases (id, purchase_number, purchase_date, total_amount, total_paid, payment_status, user_id) VALUES (1, 'PUR-1', '2026-01-01', 500, 200, 'partial', 1);
    INSERT INTO purchase_payments (purchase_id, due_date, amount, is_paid, paid_date, payment_method) VALUES (1, '2026-01-01', 200, 1, '2026-01-01', 'cash');
  `);
  await new MigrationRepository(base, '/tmp').prepareSchema();
  expect(await base.getAll('SELECT amount, is_paid, supplier_payment_id FROM purchase_payments')).toEqual([{ amount: 200, is_paid: 1, supplier_payment_id: null }]);
  expect(await base.getAll('SELECT * FROM supplier_payments')).toEqual([]);
  expect(await base.getAll('SELECT name, sql FROM sqlite_master WHERE type = \'index\' ORDER BY name')).toEqual(before);
});

it('changes nothing at the next start', async () => {
  const before = await base.getAll('SELECT * FROM sqlite_master ORDER BY name');
  await new MigrationRepository(base, '/tmp').prepareSchema();
  expect(await base.getAll('SELECT * FROM sqlite_master ORDER BY name')).toEqual(before);
});
