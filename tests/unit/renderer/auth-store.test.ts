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
  expect(auth()).toMatchObject({ isAuthenticated: false, currentUser: null, locked: null });
  expect(cart()).toEqual([]);
  expect(useShiftStore.getState().currentShift).toBeNull();
});

it('does not wait for the server', () => {
  api.auth.logout.mockReturnValue(new Promise(() => {}));
  void auth().logout();
  expect(auth().isAuthenticated).toBe(false);
});

describe('when a session ends by itself', () => {
  beforeEach(() => auth().endSession('expired'));

  it('keeps the page, the user and the sale, and asks for the password', async () => {
    expect(auth()).toMatchObject({ isAuthenticated: true, currentUser: { id: 1 }, locked: 'expired' });
    expect(cart()).toHaveLength(1);

    api.shifts.getCurrent.mockResolvedValue({ id: 4 });
    await auth().unlock('secret');
    expect(api.auth.login).toHaveBeenLastCalledWith('user1', 'secret');
    expect(auth().locked).toBeNull();
    expect(cart()).toHaveLength(1);
    expect(useShiftStore.getState().currentShift).toEqual({ id: 4 }); // may have been closed meanwhile
  });

  it('stays locked after a wrong password', async () => {
    api.auth.login.mockRejectedValue(new Error('Invalid username or password'));
    await expect(auth().unlock('nope')).rejects.toThrow('Invalid username or password');
    expect(auth().locked).toBe('expired');
  });

  it('uses the rights the user has now', async () => {
    api.auth.login.mockResolvedValue({ success: true, user: user(1, { role: 'pharmacist' }) });
    await auth().unlock('secret');
    expect(auth().currentUser!.role).toBe('pharmacist');
  });

  it('goes to the login page on request, without the sale', async () => {
    await auth().logout();
    expect(auth()).toMatchObject({ isAuthenticated: false, currentUser: null, locked: null });
    await logInAs(2);
    expect(cart()).toEqual([]);
  });

  it('goes to the login page if the user was given a new password meanwhile', async () => {
    api.auth.login.mockResolvedValue({ success: true, user: user(1, { must_change_password: 1 }) });
    await auth().unlock('secret');
    expect(auth()).toMatchObject({ isAuthenticated: false, currentUser: null, locked: null });
    expect(cart()).toEqual([]);
  });
});

it('ends the session on the server too when nobody is there', () => {
  api.auth.logout.mockClear();
  auth().endSession('idle');
  auth().endSession('expired'); // the answer to a late request
  expect(auth().locked).toBe('idle');
  expect(api.auth.logout).toHaveBeenCalledTimes(1);
});

it('ignores the end of a session after logging out', async () => {
  await auth().logout();
  auth().endSession('expired');
  expect(auth().locked).toBeNull();
});

it('lets nobody in before they have changed a password they were given', async () => {
  await logInAs(1, { must_change_password: 1 });
  expect(auth().isAuthenticated).toBe(false);
  auth().endSession('expired'); // meanwhile
  expect(auth().locked).toBeNull();
  auth().completeLogin();
  expect(auth().isAuthenticated).toBe(false);
});
