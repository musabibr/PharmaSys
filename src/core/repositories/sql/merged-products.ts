/**
 * `holder`, for a WITH clause: the products that the goods of `product` were
 * kept under, and from when until when. Products that were entered twice are
 * merged, and can be separated again; a stock count covers what its product
 * was when it was finished. `since` is NULL for the product itself.
 */
export const holderSql = (product: string): string => `RECURSIVE holder(product_id, since, until) AS (
    SELECT ${product}, NULL, '9999'
    UNION
    SELECT m.kept_id, MAX(COALESCE(h.since, ''), m.created_at), MIN(h.until, COALESCE(m.undone_at, '9999'))
    FROM holder h JOIN product_merges m ON m.gone_id = h.product_id
    WHERE MAX(COALESCE(h.since, ''), m.created_at) < MIN(h.until, COALESCE(m.undone_at, '9999'))
  )`;

/** Whether a finished count (`count`) that has product `product` covers those goods. */
export const coversSql = (product: string, count: string): string =>
  `EXISTS (SELECT 1 FROM holder h WHERE h.product_id = ${product} AND (h.since IS NULL OR (${count}.completed_at >= h.since AND ${count}.completed_at < h.until)))`;
