/**
 * Once per database: what came in without an invoice before that was written
 * down with every batch. The audit log knows it for batches typed by hand; for
 * the others it is what is there and what is gone.
 *
 * Earlier versions also changed the stock of a batch without a word. What can
 * be read from the audit log is kept as a change by hand, with who and when.
 * What nobody can explain stays a difference: the shelf has to be counted.
 */

import type { BaseRepository } from '../base.repository';
import { UNEXPLAINED_SQL } from '../batch.repository';
import type { StockEntry } from '../../../types/models';
import { STOCK_RECORDED_FLAG } from '../../../common/constants';
import { nowLocal, todayLocalISO } from '../../../common/dates';

/** The audit log, with what was sent as JSON or as nothing. */
const LOGS = '(SELECT *, CASE WHEN json_valid(new_values) THEN new_values END AS sent FROM audit_logs)';

type Entry = Omit<StockEntry, 'id'>;
type Who = Pick<Entry, 'user_id' | 'created_at'>;

interface PastBatch {
  id: number;
  product_id: number;
  merged_from: number | null;
  created_at: string;
  /** Null without an invoice line. */
  invoiced: number | null;
  unexplained: number;
}

/** What happened to a batch: it moved with a record, an invoice line set it to its quantity, or somebody typed how many there are. */
interface Step extends Who {
  batch_id: number;
  what: 'moved' | 'set' | 'typed';
  units: number;
}

export async function recordPastStock(base: BaseRepository): Promise<void> {
  if (await base.getOne('SELECT 1 FROM settings WHERE key = ?', [STOCK_RECORDED_FLAG])) return;
  await base.inTransaction(async () => {
    for (const e of [...await ofBatches(base), ...await ofDeletedBatches(base)]) {
      if (e.quantity_base === 0) continue;
      await base.run(
        'INSERT INTO stock_entries (product_id, batch_id, quantity_base, kind, user_id, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        [e.product_id, e.batch_id, e.quantity_base, e.kind, e.user_id, e.created_at]
      );
    }
    await adaptMerges(base);
    await base.run('INSERT INTO settings (key, value) VALUES (?, ?)', [STOCK_RECORDED_FLAG, todayLocalISO()]);
  });
}

async function ofBatches(base: BaseRepository): Promise<Entry[]> {
  const batches = await base.getAll<PastBatch>(
    `SELECT b.id, b.product_id, b.merged_from, b.created_at, ${UNEXPLAINED_SQL} AS unexplained,
            (SELECT SUM(ROUND(quantity_received * conversion_factor_snapshot)) FROM purchase_items WHERE batch_id = b.id) AS invoiced
     FROM batches b
     WHERE NOT EXISTS (SELECT 1 FROM stock_entries WHERE batch_id = b.id)`
  );
  const typed = new Map((await base.getAll<Who & { batch_id: number; units: number }>(
    `SELECT record_id AS batch_id, user_id, created_at, json_extract(sent, '$.quantity') AS units
     FROM ${LOGS} WHERE action = 'CREATE_BATCH' AND json_type(sent, '$.quantity') = 'integer'`
  )).map((log) => [log.batch_id, log]));
  // Since then, everything is counted in other units.
  const resized = await base.getAll<Who & { product_id: number; created_at: string }>(
    `SELECT record_id AS product_id, user_id, created_at
     FROM ${LOGS} WHERE action = 'CASCADE_CF_CHANGE' AND COALESCE(json_extract(sent, '$.rescaleStock'), '') <> 'keep_units' ORDER BY id DESC`
  );

  const entries: Entry[] = [];
  const open: Array<PastBatch & { came: number }> = [];
  for (const batch of batches) {
    const { product_id, id: batch_id } = batch;
    const by = typed.get(batch.id);
    const size = resized.find((log) => [batch.product_id, batch.merged_from].includes(log.product_id) && log.created_at >= batch.created_at);
    const first = { product_id, batch_id, user_id: by?.user_id ?? null, created_at: batch.created_at };
    let rest = batch.unexplained;
    if (batch.invoiced === null) {
      const came = by && !size ? by.units : Math.max(0, rest);
      entries.push({ ...first, kind: by && !size ? 'entered' : 'earlier', quantity_base: came });
      rest -= came;
    }
    if (rest !== 0 && size) entries.push({ product_id, batch_id, kind: 'changed', quantity_base: rest, user_id: size.user_id, created_at: size.created_at });
    else if (rest !== 0) open.push({ ...batch, unexplained: rest, came: batch.invoiced ?? by?.units ?? 0 });
  }
  return [...entries, ...await explain(base, open)];
}

/** Follows each batch through its records: where the quantity that somebody typed isn't what was there, it was changed by hand. */
async function explain(base: BaseRepository, batches: Array<PastBatch & { came: number }>): Promise<Entry[]> {
  const ids = JSON.stringify(batches.map((b) => b.id));
  const steps = new Map<number, Step[]>(batches.map((b) => [b.id, []]));
  for (const step of await base.getAll<Step>(
    `WITH chosen AS (SELECT value AS id FROM json_each(?)),
     lines AS (
       SELECT ti.batch_id, t.created_at, COALESCE(t.voided_at, t.created_at) AS voided_at, t.is_voided,
              CASE t.transaction_type WHEN 'sale' THEN -ti.quantity_base ELSE ti.quantity_base END AS units
       FROM transaction_items ti JOIN transactions t ON t.id = ti.transaction_id
       WHERE ti.batch_id IN (SELECT id FROM chosen) AND t.transaction_type IN ('sale', 'return')
     )
     SELECT batch_id, 'moved' AS what, units, NULL AS user_id, created_at, 1 AS turn FROM lines
     UNION ALL SELECT batch_id, 'moved', -units, NULL, voided_at, 1 FROM lines WHERE is_voided = 1
     UNION ALL SELECT batch_id, 'moved', -quantity_base, NULL, created_at, 1 FROM inventory_adjustments WHERE batch_id IN (SELECT id FROM chosen)
     UNION ALL SELECT pi.batch_id, 'set', 0, a.user_id, a.created_at, 2
       FROM ${LOGS} a JOIN purchase_items pi ON pi.id = a.record_id
       WHERE a.table_name = 'purchase_items' AND a.action = 'UPDATE_PURCHASE' AND a.old_values IS NULL
         AND json_extract(a.sent, '$.quantity_received') IS NOT NULL AND pi.batch_id IN (SELECT id FROM chosen)
     UNION ALL SELECT record_id, 'typed', json_extract(sent, '$.quantity_base'), user_id, created_at, 3
       FROM ${LOGS}
       WHERE table_name = 'batches' AND action = 'UPDATE_BATCH' AND json_type(sent, '$.quantity_base') = 'integer' AND record_id IN (SELECT id FROM chosen)
     ORDER BY 5, 6`, [ids]
  )) steps.get(step.batch_id)!.push(step);

  return batches.flatMap(({ id: batch_id, product_id, came, unexplained }) => {
    let there = came;
    let changes: Entry[] = [];
    for (const { what, units, user_id, created_at } of steps.get(batch_id)!) {
      if (what === 'moved') there += units;
      else if (what === 'set') [there, changes] = [came, []];
      else if (units !== there) {
        changes.push({ product_id, batch_id, kind: 'changed', quantity_base: units - there, user_id, created_at });
        there = units;
      }
    }
    const unknown = changes.reduce((rest, change) => rest - change.quantity_base, unexplained);
    return [...changes, { product_id, batch_id, kind: 'unknown', quantity_base: unknown, user_id: null, created_at: nowLocal() }];
  });
}

/** Very old versions could delete a batch that had been sold from: its records are still there. */
async function ofDeletedBatches(base: BaseRepository): Promise<Entry[]> {
  const products = await base.getAll<{ product_id: number; units: number; since: string }>(
    `SELECT product_id, SUM(units) AS units, MIN(at) AS since
     FROM (
       SELECT ti.product_id, t.created_at AS at, CASE t.transaction_type WHEN 'sale' THEN ti.quantity_base ELSE -ti.quantity_base END AS units
       FROM transaction_items ti JOIN transactions t ON t.id = ti.transaction_id
       WHERE ti.batch_id NOT IN (SELECT id FROM batches) AND t.is_voided = 0 AND t.transaction_type IN ('sale', 'return')
       UNION ALL
       SELECT product_id, created_at, quantity_base FROM inventory_adjustments WHERE batch_id NOT IN (SELECT id FROM batches)
       UNION ALL
       SELECT product_id, created_at, -ROUND(quantity_received * conversion_factor_snapshot)
       FROM purchase_items WHERE batch_id IS NULL OR batch_id NOT IN (SELECT id FROM batches)
     )
     GROUP BY product_id`
  );
  return products.map(({ product_id, units, since }) => ({
    product_id, batch_id: null, quantity_base: units, user_id: null, ...units > 0 ? { kind: 'earlier', created_at: since } : { kind: 'changed', created_at: null },
  }));
}

/** Merges with other units remember what nothing explained: those are entries now, and are put back like all records that were restated. */
async function adaptMerges(base: BaseRepository): Promise<void> {
  for (const { id, before } of await base.getAll<{ id: number; before: string }>('SELECT id, before FROM product_merges WHERE undone_at IS NULL')) {
    const state = JSON.parse(before) as { unexplained: Array<[number, number]>; restated: object[] };
    for (const known of state.unexplained ?? []) {
      const entries = await base.getAll<{ id: number; quantity_base: number }>('SELECT id, quantity_base FROM stock_entries WHERE batch_id = ?', [known[0]]);
      if (entries.length === 1) state.restated.push({ table: 'stock_entries', before: { id: entries[0].id, quantity_base: known[1] }, after: entries[0] });
      if (entries.length > 0) known[1] = 0;
    }
    await base.run('UPDATE product_merges SET before = ? WHERE id = ?', [JSON.stringify(state), id]);
  }
}
