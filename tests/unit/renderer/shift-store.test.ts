/**
 * The till learns about its shift from what the desktop handlers return, so
 * the store is tested against the real handlers.
 */
import { createTestContext, type TestContext } from '../../helpers/test-db';
import { registerShiftHandlers } from '@transport/ipc/handlers/shift.handler';
import type { UserPublic } from '@core/types/models';

type Handler = (user: UserPublic, payload?: unknown) => Promise<any>;
const handlers = new Map<string, Handler>();
let cashier: UserPublic;
const call = (channel: string, payload?: unknown) => handlers.get(channel)!(cashier, payload);

// As in src/main/preload.js
jest.mock('@/api', () => ({
  api: {
    shifts: {
      open: (openingAmount: number) => call('shifts:open', { openingAmount }),
      close: (shiftId: number, actualCash: number, notes?: string) => call('shifts:close', { shiftId, actualCash, notes }),
      getCurrent: () => call('shifts:getCurrent'),
      updateOpeningAmount: (shiftId: number, openingAmount: number, reason?: string) =>
        call('shifts:updateOpeningAmount', { shiftId, openingAmount, reason }),
    },
  },
}));

import { useShiftStore } from '@/stores/shift.store';

let ctx: TestContext;
const store = () => useShiftStore.getState();

beforeAll(async () => {
  ctx = await createTestContext();
  registerShiftHandlers({ handle: (channel: string, fn: Handler) => { handlers.set(channel, fn); } } as any, ctx.services);
  cashier = await ctx.services.user.create({ username: 'sara', full_name: 'Sara', password: 'password123', role: 'cashier' } as any, 1);
});
afterAll(() => ctx.destroy());

it('knows the shift it has just opened', async () => {
  await store().openShift(1500);
  expect(store().currentShift).toMatchObject({ id: expect.any(Number), opening_amount: 1500, status: 'open', username: 'sara' });
  // The same as after a restart
  const opened = store().currentShift;
  await store().loadCurrentShift();
  expect(store().currentShift).toEqual(opened);
});

it('corrects the opening amount with the reason a cashier has to give', async () => {
  const { id } = store().currentShift!;
  await expect(store().updateOpeningAmount(id, 2000)).rejects.toThrow(/reason/i);
  await store().updateOpeningAmount(id, 2000, 'Counted again');
  expect(store().currentShift).toMatchObject({ id, opening_amount: 2000 });
});

it('does not take another shift for its own when that one is corrected', async () => {
  const { id } = store().currentShift!;
  await store().closeShift(id, 2000);
  expect(store().currentShift).toBeNull();
  await store().openShift(100);
  const current = store().currentShift!;
  await store().updateOpeningAmount(id, 1900, 'Counted again');
  expect(store().currentShift).toEqual(current);
});

it('does not warn about a new shift because the last one was left open', async () => {
  useShiftStore.setState({ isStaleShift: true });
  await store().closeShift(store().currentShift!.id, 100);
  await store().openShift(100);
  expect(store().isStaleShift).toBe(false);
});
