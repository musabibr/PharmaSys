/** Tells the screens of all computers what others have changed. */
import { AsyncResource } from 'async_hooks';
import type { EventBus } from './event-bus';

/** What a screen may have to read again. */
export type Topic = 'products' | 'stock' | 'counts' | 'shifts' | 'users' | 'settings' | 'orders';

const TOPIC_OF: Record<string, Topic> = {
  products: 'products', categories: 'products',
  batches: 'stock', transactions: 'stock', purchases: 'stock', purchase_items: 'stock',
  cycle_counts: 'counts', cycle_count_items: 'counts', count_rounds: 'counts',
  shifts: 'shifts', supplier_payments: 'shifts', users: 'users', settings: 'settings',
  needed_items: 'orders', suppliers: 'orders', purchase_payments: 'orders',
};

/** A sale emits several events, and an import thousands. */
const COLLECT_MS = 300;

/** A computer that is listening right now. */
export interface Device {
  name: string;
  address: string;
  user: string;
  since: string;
}

export class LiveUpdates {
  private readonly listeners = new Map<(topics: Topic[]) => void, Device | null>();
  private readonly changed = new Set<Topic>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** Events come from inside a transaction. This runs outside of it, or it wouldn't wait for its end. */
  private readonly tellOutside = AsyncResource.bind(() => { void this.tell(); });

  /** `saved` resolves once everything that was started so far is in the database: events are sent before that. */
  constructor(bus: EventBus, private readonly saved: () => Promise<unknown>) {
    bus.on('entity:mutated', ({ table, action }) => {
      if (action === 'RESTORE_BACKUP') Object.values(TOPIC_OF).forEach((topic) => this.changed.add(topic));
      else if (TOPIC_OF[table]) this.changed.add(TOPIC_OF[table]);
      this.schedule();
    });
    bus.on('shift:changed', () => { this.changed.add('shifts'); this.schedule(); });
  }

  /** Returns how to stop. `device`: for a computer on the network. */
  subscribe(listener: (topics: Topic[]) => void, device: Device | null = null): () => void {
    this.listeners.set(listener, device);
    return () => { this.listeners.delete(listener); };
  }

  /** The other computers that are logged in, the longest first. */
  get devices(): Device[] {
    return [...this.listeners.values()].filter((device) => device !== null);
  }

  private schedule(): void {
    if (this.timer || this.changed.size === 0 || this.listeners.size === 0) {
      if (this.listeners.size === 0) this.changed.clear();
      return;
    }
    this.timer = setTimeout(this.tellOutside, COLLECT_MS);
    this.timer.unref?.();
  }

  private async tell(): Promise<void> {
    await this.saved().catch(() => {}); // the database may be closed by now
    this.timer = null;
    const topics = [...this.changed];
    this.changed.clear();
    if (topics.length > 0) for (const listener of [...this.listeners.keys()]) listener(topics);
  }
}
