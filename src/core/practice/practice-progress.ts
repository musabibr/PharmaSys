import * as fs from 'fs';
import type { EventBus }         from '../events/event-bus';
import type { MutationAction }   from '../types/events';
import type { ServiceContainer } from '../services/index';
import { PRACTICE_TASKS, tasksOfSale, type PracticeTaskId } from './practice-tasks';

const DONE_BY: Partial<Record<MutationAction, PracticeTaskId>> = {
  HOLD_SALE: 'set-aside', CREATE_RETURN: 'goods-back', ADD_TO_ORDER_LIST: 'order-list', CREATE_PURCHASE: 'invoice', CLOSE_SHIFT: 'close-shift',
};

/** Which tasks each person has done. They tick themselves off, and can be ticked by hand. */
export class PracticeProgress {
  private readonly done = new Map<number, Set<PracticeTaskId>>();

  /** `file`: remembers them until the data is made anew. `changed`: somebody has done one. */
  constructor(bus: EventBus, private readonly services: ServiceContainer, private readonly file: string, private readonly changed: (task: PracticeTaskId) => void) {
    try {
      for (const [id, tasks] of JSON.parse(fs.readFileSync(file, 'utf-8')) as Array<[number, PracticeTaskId[]]>) this.done.set(id, new Set(tasks));
    } catch { /* nothing done yet */ }
    bus.on('entity:mutated', ({ action, userId, recordId }) => {
      if (userId === null) return;
      const task = DONE_BY[action];
      if (task) this.tick(userId, task, true);
      if (action === 'CREATE_SALE' && recordId) void this.look(userId, recordId);
    });
  }

  of(userId: number): PracticeTaskId[] {
    return PRACTICE_TASKS.map(({ id }) => id).filter((id) => this.done.get(userId)?.has(id));
  }

  tick(userId: number, task: PracticeTaskId, isDone: boolean): void {
    const done = this.done.get(userId) ?? new Set();
    this.done.set(userId, done);
    if (done.has(task) === isDone || !PRACTICE_TASKS.some(({ id }) => id === task)) return;
    if (isDone) done.add(task);
    else done.delete(task);
    fs.writeFileSync(this.file, JSON.stringify([...this.done].map(([id, tasks]) => [id, [...tasks]])));
    if (isDone) this.changed(task);
  }

  private async look(userId: number, saleId: number): Promise<void> {
    try {
      tasksOfSale(await this.services.transaction.getById(saleId)).forEach((task) => this.tick(userId, task, true));
    } catch (err) {
      console.error('[Practice]', err);
    }
  }
}
