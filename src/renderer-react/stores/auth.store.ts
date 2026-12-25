import { create } from 'zustand';
import type { User, UserRole } from '@/api/types';
import type { PermissionKey } from '@/lib/permissions';
import { resolvePermissions, hasPermission, hasAnyPermission } from '@/lib/permissions';
import { api } from '@/api';
import { inPractice } from '@/lib/practice';
import { takeUpCart } from '@/lib/kept-cart';
import { useCartStore } from './cart.store';
import { useShiftStore } from './shift.store';


interface AuthState {
  currentUser: User | null;
  isAuthenticated: boolean;
  isFirstLaunch: boolean;
  /** For the login page, which can't read the settings yet. */
  shopName: string;
  isLoading: boolean;
  /** The session ended by itself. The page waits under a password prompt (SessionLock). */
  locked: 'expired' | 'idle' | null;

  login: (username: string, password: string) => Promise<User>;
  /** In practice mode one chooses whom to be. */
  practiseAs: (role: UserRole) => Promise<void>;
  completeLogin: () => void;
  logout: () => Promise<void>;
  endSession: (reason: 'expired' | 'idle') => void;
  /** Carry on after endSession(), as the same user. */
  unlock: (password: string) => Promise<void>;
  checkSession: () => Promise<void>;
  /** Somebody changed users: take over new rights, or stop here if this one may no longer log in. */
  refreshUser: () => Promise<void>;
  loadAppInfo: () => Promise<void>;

  // Permission helpers
  hasRole: (role: UserRole) => boolean;
  hasPermission: (perm: PermissionKey) => boolean;
  hasAnyPermission: (perms: PermissionKey[]) => boolean;
  isAdmin: () => boolean;
}

async function signIn(username: string, password: string): Promise<User> {
  const result = await api.auth.login(username, password);
  if ('error' in result) {
    throw new Error(result.error);
  }
  // IPC returns { success, user } or raw User — extract the user object
  return ('user' in result ? result.user : result) as User;
}

export const useAuthStore = create<AuthState>((set, get) => ({
  currentUser: null,
  isAuthenticated: false,
  isFirstLaunch: false,
  shopName: '',
  isLoading: true,
  locked: null,

  login: async (username: string, password: string) => {
    const user = await signIn(username, password);
    void takeUpCart(user.id);
    set({
      currentUser: user, locked: null,
      // With a password they were given, LoginPage first asks for a new one
      // and then calls completeLogin().
      isAuthenticated: user.must_change_password !== 1 && password !== 'admin123', // which everybody knows
    });
    return user;
  },

  practiseAs: async (role) => {
    const { user } = await api.practice.enter(role);
    void takeUpCart(user.id);
    set({ currentUser: user, locked: null, isAuthenticated: true });
  },

  completeLogin: () => {
    const user = get().currentUser;
    if (user) set({ isAuthenticated: true });
  },

  // Settings are global (not per-user) and stay loaded: resetting them would
  // change language and direction and take the focus from the login page.
  logout: async () => {
    useCartStore.getState().clear();
    useShiftStore.getState().reset();
    set({ currentUser: null, isAuthenticated: false, locked: null });
    // The server may be gone, or have ended the session itself.
    await api.auth.logout().catch(() => {});
  },

  endSession: (reason) => {
    const { currentUser, isAuthenticated, locked } = get();
    if (!currentUser || locked) return;
    if (inPractice()) return void get().logout(); // there is no password to ask for
    // Without a page to keep: the login page, waiting for a new password
    set(isAuthenticated ? { locked: reason } : { currentUser: null });
    if (reason === 'idle') api.auth.logout().catch(() => {});
  },

  unlock: async (password) => {
    const user = await signIn(get().currentUser!.username, password);
    // Given a new password in the meantime, which only the login page can replace
    if (user.must_change_password === 1) return await get().logout();
    set({ currentUser: user, locked: null });
    await useShiftStore.getState().loadCurrentShift();
  },

  checkSession: async () => {
    try {
      const result = await api.auth.getCurrentUser();
      // IPC returns { success, user } or null — extract the user object
      const user = result && typeof result === 'object' && 'user' in result
        ? (result as { user: User | null }).user
        : result;
      const u = user as User | null;
      const authenticated = !!u && u.must_change_password !== 1;
      if (authenticated) void takeUpCart(u.id);
      set({ currentUser: u, isAuthenticated: authenticated, isLoading: false });
    } catch {
      set({ currentUser: null, isAuthenticated: false, isLoading: false });
    }
  },

  refreshUser: async () => {
    const before = get().currentUser;
    if (!before) return;
    const result = await api.auth.getCurrentUser().catch(() => undefined);
    if (result === undefined || get().currentUser?.id !== before.id || get().locked) return;
    const user = (result && 'user' in result ? result.user : result) as User | null;
    if (user) set({ currentUser: user });
    else get().endSession('expired');
  },

  loadAppInfo: async () => {
    try {
      const info = await api.app.info();
      set({ isFirstLaunch: info.isFirstLaunch, shopName: info.businessName ?? '' });
    } catch {
      // Ignore
    }
  },

  hasRole: (role) => get().currentUser?.role === role,
  hasPermission: (perm) => {
    const user = get().currentUser;
    if (!user) return false;
    const perms = resolvePermissions(user);
    return hasPermission(user.role, perms, perm);
  },
  hasAnyPermission: (keys) => {
    const user = get().currentUser;
    if (!user) return false;
    const perms = resolvePermissions(user);
    return hasAnyPermission(user.role, perms, keys);
  },
  isAdmin: () => get().currentUser?.role === 'admin',
}));
