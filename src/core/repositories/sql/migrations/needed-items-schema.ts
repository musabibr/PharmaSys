/**
 * The list of what is needed. It takes the place of orders to one supplier:
 * what was still expected from those moves onto it, once, and they are closed.
 */
import type { BaseRepository } from '../base.repository';

export const MOVED_REASON = 'Moved to the list of what is needed';

export async function applyNeededItemsSchema(base: BaseRepository): Promise<void> {
  await base.exec(`
    CREATE TABLE IF NOT EXISTS needed_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER REFERENCES products(id),
      name TEXT NOT NULL,
      quantity INTEGER CHECK(quantity IS NULL OR quantity > 0),
      unit TEXT NOT NULL DEFAULT 'parent' CHECK(unit IN ('parent', 'child')),
      unit_name TEXT,
      source TEXT NOT NULL DEFAULT 'list' CHECK(source IN ('list', 'till', 'order')),
      status TEXT NOT NULL DEFAULT 'needed' CHECK(status IN ('needed', 'arrived', 'removed')),
      purchase_id INTEGER,
      rest_of INTEGER,
      user_id INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      closed_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_needed_items_status ON needed_items(status, closed_at);
    CREATE INDEX IF NOT EXISTS idx_needed_items_purchase ON needed_items(purchase_id) WHERE purchase_id IS NOT NULL;
  `);
  await moveOpenOrders(base);
}

async function moveOpenOrders(base: BaseRepository): Promise<void> {
  const open = await base.getOne<{ n: number }>(`SELECT COUNT(*) AS n FROM purchase_orders WHERE status IN ('draft', 'sent')`);
  if (!open?.n) return;
  await base.inTransaction(async () => {
    const rest = await base.getAll<{ product_id: number; name: string; quantity: number; user_id: number; order_date: string }>(
      `SELECT product_id, name, CAST(ROUND(SUM(missing)) AS INTEGER) AS quantity, MIN(user_id) AS user_id, MIN(order_date) AS order_date
       FROM (
         SELECT i.product_id, p.name, po.user_id, po.order_date,
                i.quantity - COALESCE((SELECT SUM(l.quantity_received) FROM purchase_items l WHERE l.po_item_id = i.id), 0) AS missing
         FROM purchase_orders po
         JOIN purchase_order_items i ON i.po_id = po.id
         JOIN products p ON p.id = i.product_id
         WHERE po.status IN ('draft', 'sent') AND p.is_active = 1
           AND NOT EXISTS (SELECT 1 FROM needed_items n WHERE n.product_id = i.product_id AND n.status = 'needed')
       )
       WHERE missing > 0 GROUP BY product_id HAVING ROUND(SUM(missing)) >= 1 ORDER BY order_date, name`
    );
    for (const item of rest) {
      await base.run(
        `INSERT INTO needed_items (product_id, name, quantity, source, user_id, created_at)
         VALUES (?, ?, ?, 'order', (SELECT id FROM users WHERE id = ?), ? || ' 00:00:00')`,
        [item.product_id, item.name, item.quantity, item.user_id, item.order_date]
      );
    }
    await base.run(
      `UPDATE purchase_orders SET
         status = CASE WHEN EXISTS (SELECT 1 FROM purchases pu WHERE pu.purchase_order_id = purchase_orders.id) THEN 'closed' ELSE 'cancelled' END,
         closed_at = datetime('now', 'localtime'), updated_at = datetime('now', 'localtime'), close_reason = ?
       WHERE status IN ('draft', 'sent')`, [MOVED_REASON]
    );
  });
}
