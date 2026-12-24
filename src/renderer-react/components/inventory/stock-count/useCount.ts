import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/api';
import type { CycleCount, CycleCountItem, FinishCount } from '@/api/types';
import { useLiveRefresh } from '@/hooks/useLiveRefresh';
import { isCounted, mergeRows } from './count';

/** How often an open count looks for what others have entered. */
const REFRESH_SECONDS = 15;

/** One stock count and what can be done to it. Every change is saved at once; those of others show up by themselves. */
export function useCount(id: number) {
  const [count, setCount] = useState<CycleCount | null>(null);
  const [error, setError] = useState('');
  /** Changes made here so far: an answer that was asked for before the last one is out of date. */
  const changes = useRef(0);

  const load = useCallback(async () => {
    const asked = changes.current;
    try {
      const fresh = await api.cycleCounts.getById(id);
      if (asked === changes.current) setCount(fresh);
      setError('');
      return fresh;
    } catch (err) {
      setError((err as Error).message);
      return null;
    }
  }, [id]);
  useEffect(() => { load(); }, [load]);
  useLiveRefresh(load, REFRESH_SECONDS, count?.status === 'in_progress');

  const take = useCallback((rows: CycleCountItem[]) => {
    changes.current++;
    setCount((c) => c && { ...c, items: mergeRows(c.items ?? [], rows, !c.part_id && !c.kind) });
    return rows[0];
  }, []);
  const drop = useCallback((itemId: number) => {
    changes.current++;
    setCount((c) => c && { ...c, items: (c.items ?? []).filter((item) => item.id !== itemId) });
  }, []);
  const replace = (closed: CycleCount) => {
    changes.current++;
    setCount(closed);
  };

  /** Entries are sent one after the other, however fast they come. */
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  /** The latest entry of each row the user knows of: their own, or one they were told about. */
  const known = useRef(new Map<number, string>());

  /**
   * Save what was counted, or with `add` what was found in another place; `at`
   * is the time on a paper list. `seen` is the entry (when it was made) the user
   * had before their eyes. A later one of someone else is not replaced: it
   * comes back as `other`.
   */
  const record = useCallback((itemId: number, quantity: number, { add, seen, at }: { add: boolean; seen: string | null; at?: string }) => {
    const send = async (): Promise<{ row: CycleCountItem; other?: boolean }> => {
      const last = known.current.get(itemId) ?? '';
      try {
        const row = await api.cycleCounts.recordCount(itemId, quantity, { add, at, known: last > (seen ?? '') ? last : seen });
        known.current.set(itemId, row.entered_at ?? '');
        return { row: take([row]) };
      } catch (err) {
        const row = (err as { code?: string }).code === 'CONFLICT' && (await load())?.items?.find((item) => item.id === itemId);
        if (!row || !isCounted(row)) throw err;
        known.current.set(itemId, row.entered_at ?? '');
        return { row, other: true };
      }
    };
    const saved = queue.current.then(send);
    queue.current = saved.catch(() => undefined);
    return saved;
  }, [load, take]);

  return {
    count, error, load, record,
    /** Answer a question about an entry: what was there when it was counted. */
    confirm: useCallback(async ({ id: itemId, entered_at }: CycleCountItem, quantity: number) => {
      const row = await api.cycleCounts.confirmCount(itemId, quantity, { known: entered_at });
      known.current.set(itemId, row.entered_at ?? '');
      return take([row]);
    }, [take]),
    clear: useCallback(async (itemId: number) => take([await api.cycleCounts.clearCount(itemId)]), [take]),
    /** Take a row off the list. */
    remove: useCallback(async (itemId: number) => { await api.cycleCounts.removeItem(itemId); drop(itemId); }, [drop]),
    /** Put what was found on top of what the full count has of the product already. Returns that entry. */
    addToEarlier: useCallback(async (itemId: number) => {
      const { item } = await api.cycleCounts.addToEarlier(itemId);
      drop(itemId);
      return item;
    }, [drop]),
    /** Administrators: put a number right, whenever and by whomever it was entered. */
    correct: useCallback(async (itemId: number, quantity: number) => {
      const corrected = await api.cycleCounts.correct(itemId, quantity);
      take([corrected.item]);
      return corrected;
    }, [take]),
    addProduct: useCallback(async (productId: number) => take(await api.cycleCounts.addProducts(id, [productId])), [id, take]),
    finish: async (how: FinishCount) => replace(await api.cycleCounts.complete(id, how)),
    cancel: async () => replace(await api.cycleCounts.cancel(id)),
    reopen: async () => replace(await api.cycleCounts.reopen(id)),
  };
}
