import i18next from 'i18next';
import '@/i18n';
import ar from '@/i18n/ar.json';
import { serverMessageInArabic } from '@/i18n/server-messages';
import { serverMessages } from '../../helpers/server-messages';

const LATIN = /[A-Za-z]{2,}/;
const NAMES = /PharmaSys|PDF|PATH|Python|IP|USB|\.backup-key/g; // written like this in Arabic too
const { messages, fields, entities } = serverMessages();
/** Messages with numbers in place of the values, so that any Latin letters left are untranslated text. */
const filled = (text: string) => text.replace(/\{\{(\d+)\}\}/g, (_, n: string) => `70${n}`);
const untranslated = (list: string[]) => list.filter((text) => LATIN.test(serverMessageInArabic(text).replace(NAMES, '')));

describe('server messages in Arabic', () => {
  it('finds the messages in the source code', () => {
    expect(messages.length).toBeGreaterThan(200);
    expect(messages.map((m) => m.text)).toEqual(expect.arrayContaining([
      'Cart cannot be empty', 'Your session has ended. Please log in again.', 'You can only view your own transactions.',
      'Overpayment of {{1}} exceeds remaining balance. Maximum payable: {{2}}',
    ]));
  });

  it('has an Arabic text for each of them', () => {
    const code = 'insufficient_cash_strict'; // compared by the screens, never shown
    expect(untranslated(messages.map((m) => filled(m.text)).filter((t) => t !== code))).toEqual([]);
    expect(serverMessageInArabic(code)).toBe(code);
  });

  it('has the Arabic names of all fields and records in them', () => {
    expect(untranslated(fields.map((f) => `${filled(f)} is required`))).toEqual([]);
    expect(untranslated(entities.flatMap((e) => [`${e} not found`, `${e} with ID 12 not found`]))).toEqual([]);
  });

  it('has the reasons the system gives for its own stock corrections', () => {
    const reasons = ['Invoice line corrected', 'Invoice line deleted', 'Purchase 7001 deleted'];
    expect(untranslated([
      ...reasons, ...reasons.map((r) => `${r}, stock stays as counted`), 'Stock count (7)', 'Stock count opened again (7)', 'Stock count corrected (7)',
      'Reversal of adjustment #7', 'Pack size changed from 10 to 12', 'Purchase item deleted — stock removed', 'Products separated again',
    ])).toEqual([]);
    expect(serverMessageInArabic('Purchase 7001 deleted, stock stays as counted')).toBe('حذف الفاتورة 7001، والمخزون يبقى كما جُرد');
  });

  it('puts the values in their places and leaves names as they are', () => {
    expect(serverMessageInArabic('Insufficient stock for product "Panadol (500 mg)"')).toBe('المخزون غير كافٍ من المنتج «Panadol (500 mg)»');
    expect(serverMessageInArabic('Overpayment of 500 exceeds remaining balance. Maximum payable: 300')).toBe('المبلغ 500 أكبر من المتبقي. أقصى مبلغ يمكن سداده: 300');
    expect(serverMessageInArabic('Line 3 quantity must be a positive integer')).toContain('كمية السطر 3');
    expect(serverMessageInArabic('No available stock for product "A" (all batches are expired)')).toBe('لا يوجد مخزون متاح من المنتج «A» (جميع الدفعات منتهية الصلاحية)');
    expect(serverMessageInArabic('something new')).toBe('something new');
  });
});

describe('Arabic texts of the screens', () => {
  it('are all found under their English text', () => {
    const t = i18next.getFixedT('ar');
    const raw = { interpolation: { prefix: '\u0001', suffix: '\u0002' } }; // leaves {{…}} alone
    expect(Object.entries(ar).filter(([english, arabic]) => t(english, raw) !== arabic)).toEqual([]);
  });
});
