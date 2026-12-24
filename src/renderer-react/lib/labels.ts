/** What the interface calls coded values, in English; translate with t(). */
import type { AdjustmentType, BatchStatus, CycleCount, UserRole } from '../../core/types/models';
import type { PartOrder } from '../../core/common/count-parts';

export const ROLE_LABELS: Record<UserRole, string> = { admin: 'Administrator', pharmacist: 'Pharmacist', cashier: 'Cashier' };
export const BATCH_STATUS_LABELS: Record<BatchStatus, string> = { active: 'Active', quarantine: 'Quarantine', sold_out: 'Sold out' };
export const ADJUSTMENT_LABELS: Record<AdjustmentType, string> = { damage: 'Damage', expiry: 'Expiry', correction: 'Correction' };
export const COUNT_STATUS_LABELS: Record<CycleCount['status'], string> = { pending: 'Not started', in_progress: 'In Progress', completed: 'Completed', cancelled: 'Cancelled' };
export const PART_ORDER_LABELS: Record<PartOrder, string> = {
  category: 'By category', name: 'By name, A to Z', value: 'Most valuable first', walk: 'As I walk along the shelves', last: 'In the order of the last count',
};
