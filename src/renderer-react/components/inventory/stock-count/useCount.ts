import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/api';
import type { CycleCount, CycleCountItem } from '@/api/types';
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
    setCount((c) => c && { ...c, items: mergeRows(c.items ?? [], rows) });
    return rows[0];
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
   * Save what was counted, or with `add` what was found in another place.
   * `seen` is the entry (its time) the user had before their eyes. A later one
   * of someone else is not replaced: it comes back as `other`.
   */
  const record = useCallback((itemId: number, quantity: number, add: boolean, seen: string | null) => {
    const send = async (): Promise<{ row: CycleCountItem; other?: boolean }> => {
      const last = known.current.get(itemId) ?? '';
      try {
        const row = await api.cycleCounts.recordCount(itemId, quantity, { add, known: last > (seen ?? '') ? last : seen });
        known.current.set(itemId, row.counted_at ?? '');
        return { row: take([row]) };
      } catch (err) {
        const row = (err as { code?: string }).code === 'CONFLICT' && (await load())?.items?.find((item) => item.id === itemId);
        if (!row || !isCounted(row)) throw err;
        known.current.set(itemId, row.counted_at ?? '');
        return { row, other: true };
      }
    };
    const saved = queue.current.then(send);
    queue.current = saved.catch(() => undefined);
    return saved;
  }, [load, take]);

  return {
    count, error, load, record,
    clear: useCallback(async (itemId: number) => take([await api.cycleCounts.clearCount(itemId)]), [take]),
    addProduct: useCallback(async (productId: number) => take(await api.cycleCounts.addProducts(id, [productId])), [id, take]),
    /** Products nobody counted keep their stock; the screen says how many there are before it asks. */
    finish: async (adjust: boolean) => replace(await api.cycleCounts.complete(id, { adjust, uncounted: 'keep' })),
    cancel: async () => replace(await api.cycleCounts.cancel(id)),
  };
}
