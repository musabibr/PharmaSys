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

it('changes nothing at the next start', async () => {
  const before = await base.getAll('SELECT * FROM sqlite_master ORDER BY name');
  await new MigrationRepository(base, '/tmp').prepareSchema();
  expect(await base.getAll('SELECT * FROM sqlite_master ORDER BY name')).toEqual(before);
});
