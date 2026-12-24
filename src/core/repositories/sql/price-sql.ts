/** What the till charges for a batch, as SQL: the same rule as packPrice() and unitPrice() in common/batch-prices.ts. */
export const packPriceSql = (batch: string): string =>
  `COALESCE(NULLIF(${batch}.selling_price_parent_override, 0), ${batch}.selling_price_parent, 0)`;

export const unitPriceSql = (batch: string): string =>
  `COALESCE(NULLIF(${batch}.selling_price_child_override, 0), ${batch}.selling_price_child, 0)`;
