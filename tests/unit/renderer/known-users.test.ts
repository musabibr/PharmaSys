/** The names on the login page. */
const saved = new Map<string, string>();
(globalThis as any).localStorage = { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => { saved.set(k, v); }, removeItem: (k: string) => { saved.delete(k); } };

import { byName, clock, knownUsers, rememberUser, updateKnownUsers } from '@/lib/known-users';

const person = (username: string, full_name = username) => ({ username, full_name, role: 'cashier' as const });
const names = () => knownUsers().map((u) => u.username);
const answer = (users: ReturnType<typeof person>[], show_names = true) =>
  updateKnownUsers({ show_names, lock_minutes: 15, users: users.map((u) => ({ ...u, tries_left: 5, locked_seconds: 0 })) });

beforeEach(() => saved.clear());

it('remembers everyone once, the last one first, and no passwords', () => {
  ['sara', 'omar', 'sara'].forEach((name) => rememberUser({ ...person(name), password: 'x' } as any));
  expect(names()).toEqual(['sara', 'omar']);
  expect([...saved.values()].join()).not.toContain('password');
});

it('forgets those who left and takes over a new name', () => {
  rememberUser(person('sara')); rememberUser(person('omar'));
  expect(answer([person('sara', 'Sara Ahmed')])).toEqual([person('sara', 'Sara Ahmed')]);
  expect(names()).toEqual(['sara']);
});

it('shows nobody when the shop has turned names off', () => {
  rememberUser(person('sara'));
  expect(answer([person('sara')], false)).toEqual([]);
});

it('survives a damaged memory', () => {
  saved.set('pharmasys-known-users', '{oops');
  expect(knownUsers()).toEqual([]);
  saved.set('pharmasys-known-users', '[null, {"username": "x"}]');
  expect(knownUsers()).toEqual([]);
});

it('keeps names in the same place', () => {
  expect(byName([person('b', 'Omar'), person('a', 'Huda')]).map((u) => u.full_name)).toEqual(['Huda', 'Omar']);
});

it('counts down in minutes and seconds', () => expect([754, 60, 5].map(clock)).toEqual(['12:34', '1:00', '0:05']));
