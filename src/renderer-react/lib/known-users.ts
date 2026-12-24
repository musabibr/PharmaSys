/** The people who have logged in on this computer, for the names on its login page. */
import type { LoginUsers, User, UserRole } from '@/api/types';

const KEY = 'pharmasys-known-users';
const MOST = 12;

export interface KnownUser {
  username: string;
  full_name: string;
  role: UserRole;
}

/** The last one who logged in is the first. */
export function knownUsers(): KnownUser[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(saved) ? saved.filter((u) => u?.username && u.full_name) : [];
  } catch {
    return [];
  }
}

function save(users: KnownUser[]): void {
  localStorage.setItem(KEY, JSON.stringify(users.slice(0, MOST)));
}

export function rememberUser({ username, full_name, role }: Pick<User, 'username' | 'full_name' | 'role'>): void {
  save([{ username, full_name, role }, ...knownUsers().filter((u) => u.username !== username)]);
}

/** Leaves out who may no longer log in, and takes over new names. */
export function updateKnownUsers({ show_names, users }: LoginUsers): KnownUser[] {
  const now = knownUsers().flatMap((known) => {
    const user = users.find((u) => u.username === known.username);
    return user ? [{ username: user.username, full_name: user.full_name, role: user.role }] : [];
  });
  save(show_names ? now : []);
  return knownUsers();
}

/** Always in the same place, so that nobody clicks on the name of a colleague out of habit. */
export function byName(users: KnownUser[]): KnownUser[] {
  return [...users].sort((a, b) => a.full_name.localeCompare(b.full_name) || a.username.localeCompare(b.username));
}

/** 754 seconds: "12:34" */
export function clock(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
