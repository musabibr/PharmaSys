import {
  backupFailedMessage, closingMessage, correctionFailedMessage, correctionMessage, firewallFailedMessage, firewallMessage,
  notConnectedMessage, recoveryMessage, secondServerMessage, startFailedMessage,
} from '@platform/electron/startup-messages';
import type { CorrectionRecord } from '@core/repositories/sql/migrations/past-records-correction';

const record: CorrectionRecord = {
  date: '2026-12-23', sales: 1, sales_difference: 10_000, returns: 0, returns_difference: 0, expenses: 2, prices: 0, to_check: 0,
  backup: '/data/backups/b.bak', report: '/data/backups/r.csv',
};
const nothing = { ...record, sales: 0, sales_difference: 0, expenses: 0, backup: null, report: null };

it('sums up what was corrected and where the backup and the list are', () => {
  const message = correctionMessage(record, 'en')!;
  expect(message.detail).toContain('Sales with a line discount: 1 corrected, 10,000 SDG more in total.');
  expect(message.detail).toContain('Recurring expenses: 2 moved to the day they were due.');
  expect(message.detail).not.toContain('Returns');
  expect(message.detail).toContain('/data/backups/b.bak');
  expect(message.buttons).toEqual(['OK', 'Open the list']);
});

it('has nothing to say if nothing was corrected, and asks for a look if something is unclear', () => {
  expect(correctionMessage(nothing, 'en')).toBeNull();
  expect(correctionMessage({ ...nothing, to_check: 3, report: '/r.csv' }, 'en')!.message).toBe('Some past records need a look.');
});

it('gives the time of the backup in use, and says what to do without one', () => {
  const damaged = '/data/pharmasys.db.corrupted.1';
  const message = recoveryMessage({ damaged, backup: 'pharmasys-backup-2026-12-23T07-15-33-123Z-auto.bak' }, 'en');
  expect(message.message).toMatch(/The backup of 23 Dec 2026, 0\d:15 is in use now\./);
  expect(message.detail).toContain('pharmasys.db.corrupted.1');
  expect(recoveryMessage({ damaged, backup: null }, 'en').detail).toContain('restore it in Settings');
});

it('says why the other devices cannot connect', () => {
  const taken = Object.assign(new Error('listen EADDRINUSE: address already in use'), { code: 'EADDRINUSE' });
  expect(notConnectedMessage(taken, 3001, 'en').detail).toMatch(/^Another program on this computer is using port 3001\./);
  expect(notConnectedMessage(new Error('no network'), 3001, 'en').detail).toMatch(/^no network\n/);
});

it('names who is still working when the main computer is closed, and keeps it open by default', () => {
  const message = closingMessage([{ name: 'TILL-2', user: 'Sara' }], 'en');
  expect(message.detail).toMatch(/^• TILL-2: Sara\n/);
  expect(message.buttons[0]).toBe('Keep it open');
});

it('says that the app could not start, and why', () => {
  const message = startFailedMessage(new Error('unable to open database file'), 'en');
  expect(message.message).toBe('PharmaSys could not start.');
  expect(message.detail).toMatch(/^unable to open database file\n/);
});

it('speaks Arabic when the app does', () => {
  const all = [
    correctionMessage(record, 'ar')!, correctionFailedMessage('disk full', 'ar'), backupFailedMessage('disk full', 'ar'),
    notConnectedMessage({ code: 'EADDRINUSE' }, 3001, 'ar'), startFailedMessage('disk full', 'ar'),
    firewallMessage('ar'), firewallFailedMessage('ar'), secondServerMessage({ name: '1', ip: '2' }, 'ar'), closingMessage([{ name: '1', user: '2' }], 'ar'),
    recoveryMessage({ damaged: 'x', backup: null }, 'ar'), recoveryMessage({ damaged: 'x', backup: 'pharmasys-backup-2026-12-23T07-15-33-123Z-auto.bak' }, 'ar'),
  ];
  for (const m of all) {
    const words = [m.title, m.message, m.detail, ...m.buttons].join(' ').replace(/SDG|PharmaSys|Windows|disk full|\/data\S*|23 Dec 2026| x$/g, '');
    expect(words).not.toMatch(/[a-wyz]{2,}/i);
  }
});
