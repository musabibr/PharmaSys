import { correctionMessage } from '@platform/electron/correction-message';
import type { RecordChange } from '@core/repositories/sql/migrations/past-records-correction';

const change = (kind: RecordChange['kind'], before: object, after: object): RecordChange => ({
  kind, table: 'transactions', id: 1, label: 'x', date: '2026-01-01', before: { ...before }, after: { ...after },
});
const outcome = {
  changes: [change('sale', { total_amount: 80_000 }, { total_amount: 90_000 }), change('expense', {}, {})],
  toCheck: [], backup: '/data/backups/b.bak', report: '/data/backups/r.csv',
};

it('sums up what was corrected and where the backup and the list are', () => {
  const message = correctionMessage(outcome, 'en')!;
  expect(message.detail).toContain('Sales with a line discount: 1 corrected, 10,000 SDG more in total.');
  expect(message.detail).toContain('Recurring expenses: 1 moved to the day they were due.');
  expect(message.detail).not.toContain('Returns');
  expect(message.detail).toContain('/data/backups/b.bak');
  expect(message.buttons).toEqual(['OK', 'Open the list']);
});

it('speaks Arabic when the app does', () => {
  const message = correctionMessage(outcome, 'ar')!;
  expect(message.title).toBe('تصحيح السجلات السابقة');
  expect(message.detail).toMatch(/10,000 SDG/);
  expect(message.detail).not.toMatch(/corrected|moved|Backup/);
});

it('says so when it failed, and nothing when there was nothing to do', () => {
  expect(correctionMessage({ error: 'disk full' }, 'en')).toMatchObject({ type: 'warning', detail: expect.stringContaining('disk full') });
  expect(correctionMessage(null, 'en')).toBeNull();
  expect(correctionMessage({ changes: [], toCheck: [], backup: null, report: null }, 'en')).toBeNull();
});
