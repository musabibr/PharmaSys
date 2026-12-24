/**
 * Shows what the one-time correction of past records would change, without
 * changing anything:
 *
 *   npm run preview:corrections -- "C:\path\to\pharmasys.db"
 *
 * It works on its own temporary copy of the file and writes the full list next
 * to it (…-corrections.csv, opens in Excel). Backups (.bak) work as well.
 * npm runs it inside Electron, because the database driver is built for that.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const { createRepositories } = require('../dist-ts/core/repositories/sql/index');
const { MigrationRepository } = require('../dist-ts/core/repositories/sql/migration.repository');
const { planCorrections, reportCsv, summarize } = require('../dist-ts/core/repositories/sql/migrations/past-records-correction');
const { CORRECTION_FLAG } = require('../dist-ts/core/common/constants');

async function main() {
  const source = process.argv[2];
  if (!source || !fs.existsSync(source)) {
    console.error(source ? `File not found: ${source}` : 'Usage: npm run preview:corrections -- "path to pharmasys.db"');
    return 1;
  }

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pharmasys-preview-'));
  const log = console.log;
  let repos;
  try {
    const copy = path.join(dir, 'pharmasys.db');
    fs.copyFileSync(source, copy);
    // The latest entries may still be in the write-ahead log beside it.
    if (fs.existsSync(`${source}-wal`)) fs.copyFileSync(`${source}-wal`, `${copy}-wal`);

    console.log = () => {}; // migration messages
    repos = createRepositories(copy, dir);
    await new MigrationRepository(repos.base, dir).prepareSchema();
    console.log = log;
    if (await repos.settings.get(CORRECTION_FLAG)) {
      log('This database has already been corrected.');
      return 0;
    }

    const plan = await planCorrections(repos.base);
    const n = summarize(plan);
    const money = (amount) => `${amount.toLocaleString('en-US')} SDG`;
    log(`\nWhat would be corrected in ${source}\n`);
    log(`  Sales with a line discount:  ${n.sales}   (${money(n.sales_difference)} more in total)`);
    log(`  Returns of these sales:      ${n.returns}   (${money(n.returns_difference)} more in total)`);
    log(`  Recurring expenses to move:  ${n.expenses}   (one day later)`);
    log(`  Prices with decimals:        ${n.prices}`);
    log(`  Left alone, please check:    ${n.to_check}`);

    const list = `${source.replace(/\.[^.\\/]+$/, '')}-corrections.csv`;
    fs.writeFileSync(list, reportCsv(plan));
    log(`\nThe full list: ${list}\nNothing in your database was changed.\n`);
    return 0;
  } finally {
    console.log = log;
    if (repos) repos.base.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

main().then((code) => process.exit(code), (err) => {
  console.error('The preview failed:', err.message);
  process.exit(1);
});
