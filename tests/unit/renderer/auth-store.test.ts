/** Logging out, by choice or not, and what happens to the sale on the screen. */
const api = { auth: { login: jest.fn(), logout: jest.fn(), getCurrentUser: jest.fn() }, shifts: { getCurrent: jest.fn() } };
jest.mock('@/api', () => ({ api }));

import { useAuthStore } from '@/stores/auth.store';
import { useCartStore } from '@/stores/cart.store';
import { useShiftStore } from '@/stores/shift.store';
import { cartLine } from '../../helpers/till';

const auth = () => useAuthStore.getState();
const cart = () => useCartStore.getState().items;
const user = (id: number, over = {}) => ({ id, username: `user${id}`, role: 'cashier', must_change_password: 0, ...over });
const logInAs = async (id: number, over = {}) => {
  api.auth.login.mockResolvedValue({ success: true, user: user(id, over) });
  await auth().login(`user${id}`, 'secret');
};

beforeEach(async () => {
  api.auth.logout.mockResolvedValue({ success: true });
  await auth().logout();
  await logInAs(1);
  useCartStore.getState().addItem(cartLine(7));
  useShiftStore.setState({ currentShift: { id: 3 } as any });
});

it('logs out even if the server is gone or no longer knows the device', async () => {
  api.auth.logout.mockRejectedValue(new Error('Cannot reach server'));
  await auth().logout();
  expect(auth()).toMatchObject({ isAuthenticated: false, currentUser: null, endedBecause: null });
  expect(cart()).toEqual([]);
  expect(useShiftStore.getState().currentShift).toBeNull();
});

it('does not wait for the server', () => {
  api.auth.logout.mockReturnValue(new Promise(() => {}));
  void auth().logout();
  expect(auth().isAuthenticated).toBe(false);
});

it('keeps the sale on the screen when a session ends, for the same person', async () => {
  auth().endSession('expired');
  expect(auth()).toMatchObject({ isAuthenticated: false, currentUser: null, endedBecause: 'expired' });
  expect(useShiftStore.getState().currentShift).toBeNull();
  await logInAs(1);
  expect(cart()).toHaveLength(1);
  expect(auth().endedBecause).toBeNull();
});

it('does not hand the sale to somebody else', async () => {
  auth().endSession('expired');
  await logInAs(2);
  expect(cart()).toEqual([]);
});

it('ignores the end of a session after logging out', async () => {
  await auth().logout();
  auth().endSession('expired');
  expect(auth().endedBecause).toBeNull();
});

it('lets nobody in before they have changed a password they were given', async () => {
  await logInAs(1, { must_change_password: 1 });
  expect(auth().isAuthenticated).toBe(false);
  auth().endSession('expired'); // meanwhile
  auth().completeLogin();
  expect(auth().isAuthenticated).toBe(false);
});
