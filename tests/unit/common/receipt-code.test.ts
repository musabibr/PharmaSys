import { numberDay, receiptCode, receiptNumber, shortNumber } from '@core/common/receipt-code';

describe('the number of a sale as the barcode of its receipt', () => {
  it.each([
    ['TXN-20261221-0014', '202612210014'],
    ['TXN-20261221-9999', '202612219999'],
    ['TXN-20261221-10000', '20261221010000'],
  ])('%s is scanned as %s, and read back', (number, code) => {
    expect(receiptCode(number)).toBe(code);
    expect(receiptNumber(code)).toBe(number);
  });

  it('has an even number of digits, which is what the narrow barcode needs', () => {
    for (const count of ['0001', '0999', '1000', '12345', '123456']) expect(receiptCode(`TXN-20261221-${count}`)!.length % 2).toBe(0);
  });

  it('is read however it is typed', () => {
    for (const typed of ['TXN-20261221-0014', ' txn-20261221-0014 ', '20261221-0014', '20261221-14', '٢٠٢٦١٢٢١٠٠١٤']) {
      expect([typed, receiptNumber(typed)]).toEqual([typed, typed.includes('-14') ? null : 'TXN-20261221-0014']);
    }
  });

  it('knows the number of a return, which has no barcode of its own', () => {
    expect(receiptNumber('RTN-20261221-0003')).toBe('RTN-20261221-0003');
    expect(receiptCode('RTN-20261221-0003')).toBeNull();
  });

  it('takes nothing else for a receipt', () => {
    const others = [
      '', '14', '0014', 'Panadol 500', '6291100080014', '2026122100141', '249912345678', '202613210014', '202602300014', '202612210000',
      '20261221000014', '20261221001', 'INV-20261221-0014',
    ];
    for (const text of others) expect([text, receiptNumber(text)]).toEqual([text, null]);
    expect(receiptCode('S-14')).toBeNull();
  });

  it('is called by its last digits at the counter', () => {
    expect(shortNumber('TXN-20261221-0014')).toBe('0014');
    expect(shortNumber('TXN-20261221-10000')).toBe('10000');
    expect(shortNumber('S14')).toBe('S14');
    expect([numberDay('TXN-20261221-0014'), numberDay('RTN-20261221-10000')]).toEqual(['2026-12-21', '2026-12-21']);
  });
});
