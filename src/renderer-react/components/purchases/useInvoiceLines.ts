import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { api } from '@/api';
import { useApiCall } from '@/api/hooks';
import type { CreatePurchaseItemInput, Product } from '@/api/types';
import { nextBatchNumber } from '@/lib/batch-number';
import { loadProducts, requireProducts } from '@/stores/products.store';
import { useNumberSetting } from '@/stores/settings.store';
import type { MatchPick } from '../../../core/common/purchase-match';
import {
  categoryOptions, isComplete, matchLine, newLine, parkedLineToRaw, toPurchaseItem, type ImportItem, type MatchedItem,
} from './lines';
import {
  applyPrices, applyUnits, contextFromProduct, decidedLine, matchLines, matchNewLines, summarize, unknownProducts, withDecisions,
  type KnownProducts, type MatchRules,
} from './match';
import type { KeptLines } from './purchase-draft';
import { usePriceRounding } from './RoundingRules';

const NONE: ReadonlySet<string> = new Set();
/** Shown as the last page there is. */
const LAST_PAGE = Infinity;

/** Matched products as they are today; the product list stands in when the lookup fails. */
async function lookUp(ids: number[]): Promise<KnownProducts> {
  if (ids.length === 0) return {};
  try {
    return Object.fromEntries((await api.purchases.matchContext(ids)).map(row => [row.product_id, row]));
  } catch {
    const products = await loadProducts();
    return Object.fromEntries(products.filter(p => ids.includes(p.id)).map(p => [p.id, contextFromProduct(p)]));
  }
}

export type InvoiceLines = ReturnType<typeof useInvoiceLines>;

/**
 * The lines of an invoice on their way into stock: reviewed, then matched to
 * products (ReviewStep, MatchStep). A new purchase and "Add items" share it.
 * The functions that rows of the tables call stay the same between renders,
 * so typing in one row leaves the others alone.
 */
export function useInvoiceLines() {
  const { t } = useTranslation();
  const usualMarkup = useNumberSetting('default_markup_percent');
  const rounding = usePriceRounding();

  const [lines, setLines] = useState<ImportItem[]>([]);
  const [editedKeys, setEditedKeys] = useState(NONE);
  const [parkedKeys, setParkedKeys] = useState(NONE);
  const [reviewPage, setReviewPage] = useState(1);

  const [matched, setMatched] = useState<MatchedItem[]>([]);
  const [matchPage, setMatchPage] = useState(1);
  const [matching, setMatching] = useState(false);
  /** For prices worked out from the invoice's cost. */
  const [markup, setMarkup] = useState(usualMarkup);
  const [known, setKnown] = useState<KnownProducts>({});
  const requested = useRef(new Set<number>());

  const { data: savedCategories, refetch: reloadCategories } = useApiCall(() => api.categories.getAll(), []);
  const options = categoryOptions(savedCategories ?? [], [...lines, ...matched]);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the same list as long as it has the same names
  const categories = useMemo(() => options, [options.map(o => o.value).join('\n')]);

  // ─── Review ───

  const start = (next: ImportItem[]) => {
    setLines(next);
    setMatched([]);
    setEditedKeys(NONE);
    setParkedKeys(NONE);
    setReviewPage(1);
  };
  const addLine = () => {
    const line = newLine({ batchNumber: nextBatchNumber() });
    setLines(prev => [...prev, line]);
    setReviewPage(LAST_PAGE);
  };
  const changeOne = useCallback((key: string, change: (line: ImportItem) => ImportItem) => {
    setLines(prev => prev.map(line => (line._key === key ? change(line) : line)));
  }, []);
  const removeLine = useCallback((key: string) => setLines(prev => prev.filter(line => line._key !== key)), []);
  const markEdited = useCallback((key: string) => setEditedKeys(prev => new Set(prev).add(key)), []);
  const togglePark = useCallback((key: string) => setParkedKeys(prev => {
    const next = new Set(prev);
    if (!next.delete(key)) next.add(key);
    return next;
  }), []);

  // ─── Match ───

  const rules = useMemo<MatchRules>(
    () => ({ markupPct: markup, packRule: rounding.packRule, childRule: rounding.childRule, importMarkupPct: usualMarkup }),
    [markup, rounding.packRule, rounding.childRule, usualMarkup],
  );

  useEffect(() => {
    const missing = unknownProducts(matched, known).filter(id => !requested.current.has(id));
    if (missing.length === 0) return;
    missing.forEach(id => requested.current.add(id));
    void lookUp(missing).then(found => setKnown(prev => ({ ...prev, ...found })));
  }, [matched, known]);

  // Lines get their starting decision as soon as their product is known. It then stays, also when the markup changes.
  useEffect(() => { setMatched(prev => withDecisions(prev, known, rules)); }, [matched, known, rules]);

  const summary = useMemo(() => summarize(matched, known, rules, parkedKeys), [matched, known, rules, parkedKeys]);

  /** Finds the product each reviewed line is. False when that isn't possible now. */
  const match = async (): Promise<boolean> => {
    setMatching(true);
    try {
      const products = await requireProducts();
      if (matched.length === 0) setMarkup(usualMarkup);
      setMatched(matchLines(lines, matched, products));
      setMatchPage(1);
      return true;
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : t('Failed to load products'));
      return false;
    } finally {
      setMatching(false);
    }
  };

  /** The user's choice: a batch of this product, or a new one. */
  const setMatch = (key: string, product: Product | undefined) =>
    setMatched(prev => prev.map(line => (line._key === key ? matchLine(line, product) : line)));
  const setPick = useCallback((key: string, pick: MatchPick) => {
    setMatched(prev => prev.map(line => (line._key === key ? { ...line, pick } : line)));
  }, []);
  /** An existing product keeps the category it has. */
  const setCategory = useCallback((keys: string[], categoryName: string) => {
    setMatched(prev => prev.map(line => (line.matchType === 'new' && keys.includes(line._key) ? { ...line, categoryName } : line)));
  }, []);

  const setAllUnits = (which: 'product' | 'invoice') => {
    const { lines: next, skipped } = applyUnits(which, matched, known, rules);
    setMatched(next);
    if (skipped > 0) toast.info(t("Kept the product's units where the invoice gives none: {{count}}", { count: skipped }));
  };
  const setAllPrices = (which: 'smart' | 'product' | 'invoice') => setMatched(applyPrices(which, matched, known, rules));

  /** A product was added meanwhile: lines counted as new may be it. */
  const productAdded = async () => {
    void reloadCategories();
    const products = await loadProducts({ force: true });
    setMatched(prev => matchNewLines(prev, products));
  };

  // ─── Saving ───

  /** The lines as the server takes them, in the units decided for them: those received now, and those parked for later. */
  const toSave = async () => {
    const all = { ...known, ...(await lookUp(unknownProducts(matched, known))) };
    const received: CreatePurchaseItemInput[] = [];
    const parked: Array<{ raw_data: string }> = [];
    for (const item of matched) {
      const { line, product_units } = decidedLine(item, all, rules);
      if (parkedKeys.has(item._key)) parked.push({ raw_data: parkedLineToRaw(line) });
      else received.push({ ...toPurchaseItem(line), product_units });
    }
    return { received, parked };
  };

  const kept = useMemo<KeptLines>(
    () => ({ importItems: lines, matchedItems: matched, parkedKeys: [...parkedKeys], editedKeys: [...editedKeys], matchMarkup: markup }),
    [lines, matched, parkedKeys, editedKeys, markup],
  );
  const resume = (draft: KeptLines) => {
    setLines(draft.importItems);
    setMatched(draft.matchedItems);
    setParkedKeys(new Set(draft.parkedKeys));
    setEditedKeys(new Set(draft.editedKeys));
    if (draft.matchMarkup >= 0) setMarkup(draft.matchMarkup);
  };

  return {
    lines, incomplete: lines.filter(line => !isComplete(line)).length, reviewPage, setReviewPage,
    editedKeys, parkedKeys, parkedCount: matched.filter(line => parkedKeys.has(line._key)).length,
    start, addLine, changeOne, removeLine, markEdited, togglePark,
    matched, matching, matchPage, setMatchPage, known, rules, summary, match, setMatch, setPick, setCategory,
    markup, setMarkup, rounding, setAllUnits, setAllPrices, productAdded,
    usualMarkup, categories, toSave, kept, resume,
  };
}
