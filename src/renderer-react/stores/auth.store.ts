import { create } from 'zustand';
import type { User, UserRole } from '@/api/types';
import type { PermissionKey } from '@/lib/permissions';
import { resolvePermissions, hasPermission, hasAnyPermission } from '@/lib/permissions';
import { api } from '@/api';
import { useCartStore } from './cart.store';
import { useShiftStore } from './shift.store';


interface AuthState {
  currentUser: User | null;
  isAuthenticated: boolean;
  isFirstLaunch: boolean;
  isLoading: boolean;
  /** Set on the login page if the user didn't choose to log out. */
  endedBecause: 'expired' | null;
  /** Whose sale is in the cart. */
  cartOwnerId: number | null;

  login: (username: string, password: string) => Promise<User>;
  completeLogin: () => void;
  logout: () => Promise<void>;
  /** Back to the login page without being asked. The cart waits for the same user. */
  endSession: (reason: 'expired') => void;
  checkSession: () => Promise<void>;
  loadAppInfo: () => Promise<void>;

  // Permission helpers
  hasRole: (role: UserRole) => boolean;
  hasPermission: (perm: PermissionKey) => boolean;
  hasAnyPermission: (perms: PermissionKey[]) => boolean;
  isAdmin: () => boolean;
}

export const useAuthStore = create<AuthState>((set, get) => ({
  currentUser: null,
  isAuthenticated: false,
  isFirstLaunch: false,
  isLoading: true,
  endedBecause: null,
  cartOwnerId: null,

  login: async (username: string, password: string) => {
    const result = await api.auth.login(username, password);
    if ('error' in result) {
      throw new Error(result.error);
    }
    // IPC returns { success, user } or raw User — extract the user object
    const user = ('user' in result ? result.user : result) as User;
    if (user.id !== get().cartOwnerId) useCartStore.getState().clear();
    set({
      currentUser: user, cartOwnerId: user.id, endedBecause: null,
      // With a password they were given, LoginPage first asks for a new one
      // and then calls completeLogin().
      isAuthenticated: user.must_change_password !== 1,
    });
    return user;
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
    set({ currentUser: null, isAuthenticated: false, endedBecause: null });
    // The server may be gone, or have ended the session itself.
    await api.auth.logout().catch(() => {});
  },

  endSession: (reason) => {
    if (!get().currentUser) return;
    useShiftStore.getState().reset();
    set({ currentUser: null, isAuthenticated: false, endedBecause: reason });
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
      set({ currentUser: u, cartOwnerId: u?.id ?? null, isAuthenticated: authenticated, isLoading: false });
    } catch {
      set({ currentUser: null, isAuthenticated: false, isLoading: false });
    }
  },

  loadAppInfo: async () => {
    try {
      const info = await api.app.info();
      set({ isFirstLaunch: info.isFirstLaunch });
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
