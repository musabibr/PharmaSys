/** What the interface calls coded values, in English; translate with t(). */
import type { AdjustmentType, BatchStatus, CycleCount, PaidFrom, UserRole } from '../../core/types/models';
import type { PartOrder } from '../../core/common/count-parts';
import type { Likeness } from '../../core/common/product-names';

export const ROLE_LABELS: Record<UserRole, string> = { admin: 'Administrator', pharmacist: 'Pharmacist', cashier: 'Cashier' };
export const BATCH_STATUS_LABELS: Record<BatchStatus, string> = { active: 'Active', quarantine: 'Quarantine', sold_out: 'Sold out' };
export const ADJUSTMENT_LABELS: Record<AdjustmentType, string> = { damage: 'Damage', expiry: 'Expiry', correction: 'Correction' };
export const COUNT_STATUS_LABELS: Record<CycleCount['status'], string> = { pending: 'Not started', in_progress: 'In Progress', completed: 'Completed', cancelled: 'Cancelled' };
export const PART_ORDER_LABELS: Record<PartOrder, string> = {
  category: 'By category', name: 'By name, A to Z', value: 'Most valuable first', walk: 'As I walk along the shelves', last: 'In the order of the last count',
};
/** Why two products look like one, or one is the same as what is typed. */
export const LIKENESS_LABELS: Record<Likeness | 'barcode' | 'same', string> = {
  space: 'Only spaces or capital letters are different.', short: 'The same words, one is shortened.', letter: 'Only one letter is different.',
  barcode: 'They have the same barcode.', same: 'It is already in the system.',
};
/** How long goods last, and what is said below an expiry while it is typed (lib/expiry-words.ts). */
export const EXPIRY_NOTES = {
  until: 'End of {{month}}, {{when}}', passed: 'End of {{month}}: this date has passed',
  expired: 'expired {{when}}', lasts: '{{when}}', noMonth: 'There is no month {{month}}. Example: 09/28', example: 'Month and year, for example 09/28',
};
/** When an invoice has to be paid (components/purchases/due.ts). */
export const DUE_NOTES = { due: 'Due {{when}}', late: '{{days}} late' };
/** Where the money for a supplier came from, as others read it. */
export const PAID_FROM_LABELS: Record<PaidFrom, string> = { drawer: 'The drawer', bank: 'Bank', own: 'Own pocket' };
/** When a product was last sold. */
export const SOLD_LABELS = { never: 'never sold', today: 'sold today', yesterday: 'sold yesterday', before: 'last sold in {{month}}' };
