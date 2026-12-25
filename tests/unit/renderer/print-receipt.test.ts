/** Where a receipt goes, and what is said about it. The printing itself: tests/unit/platform/receipt-printer.test.ts */
import type { ReceiptPrinter } from '@core/common/receipt-printer';
import type { Transaction } from '@/api/types';

const bridge = { getChoice: jest.fn(), getPrinters: jest.fn(), save: jest.fn(), print: jest.fn() };
const printWindow = jest.fn();
jest.mock('@/api', () => ({ api: { receiptPrinter: bridge } }));
jest.mock('@/lib/print', () => ({ ...jest.requireActual('@/lib/print'), printPage: (page: unknown) => printWindow(page) }));

import '@/i18n';
import { printAfterSale, printReceipt, usePrinting } from '@/lib/print-receipt';

const sale = (id: number) => ({
  id, transaction_number: `TXN-20261221-000${id}`, transaction_type: 'sale', created_at: '2026-12-21 11:42:00',
  payment_method: 'cash', subtotal: 100, discount_amount: 0, total_amount: 100, cash_tendered: 100, items: [],
}) as unknown as Transaction;
const chosen = (over: Partial<ReceiptPrinter> = {}) => bridge.getChoice.mockResolvedValue({ printer: 'POS-80', paper: 58, itself: true, ...over });
const told = () => usePrinting.getState().told;

beforeAll(() => { (globalThis as { document?: unknown }).document = { documentElement: { dir: 'ltr' } }; });
beforeEach(() => {
  jest.resetAllMocks();
  usePrinting.setState({ busy: null, told: null });
  bridge.getPrinters.mockResolvedValue([{ name: 'POS-80', label: 'POS-80' }]);
  bridge.print.mockResolvedValue(undefined);
});

describe('Print', () => {
  it('goes to the printer of this computer, on its paper', async () => {
    chosen({ itself: false });
    expect(await printReceipt(sale(1))).toBe(true);
    expect(bridge.print).toHaveBeenCalledWith(expect.stringContaining('width: 58mm'), 'POS-80', 58, true);
    expect(printWindow).not.toHaveBeenCalled();
    expect(told()).toBeNull();
  });

  it('asks for a printer the first time, and prints nothing yet', async () => {
    bridge.getChoice.mockResolvedValue(null);
    bridge.getPrinters.mockImplementation(async () => {
      expect(usePrinting.getState().busy).toBe(1); // on Windows the list can take a while
      return [{ name: 'POS-80', label: 'POS-80' }];
    });
    expect(await printReceipt(sale(1))).toBe(false);
    expect(usePrinting.getState().busy).toBeNull();
    expect(bridge.print).not.toHaveBeenCalled();
    expect(printWindow).not.toHaveBeenCalled();
  });

  it('opens the print window where one wants to be asked, where no printer is, and in a browser', async () => {
    chosen({ printer: null });
    expect(await printReceipt(sale(1))).toBe(true);
    expect(printWindow.mock.calls[0][0].source).toContain('width: 58mm');
    bridge.getChoice.mockResolvedValue(null);
    bridge.getPrinters.mockResolvedValue([]);
    expect(await printReceipt(sale(1))).toBe(true);
    for (const answer of [{ success: true }, undefined]) {
      bridge.getChoice.mockResolvedValue(answer);
      bridge.getPrinters.mockResolvedValue(answer);
      expect(await printReceipt(sale(1))).toBe(true);
    }
    bridge.getChoice.mockRejectedValue(new Error('No handler registered'));
    bridge.getPrinters.mockRejectedValue(new Error('No handler registered'));
    expect(await printReceipt(sale(1))).toBe(true);
    expect(printWindow).toHaveBeenCalledTimes(5);
    expect(bridge.print).not.toHaveBeenCalled();
  });

  it('says what went wrong, until this receipt is there', async () => {
    chosen();
    bridge.print.mockRejectedValueOnce(new Error('The printer is gone'));
    await printReceipt(sale(3));
    const problem = { sale: { id: 3 }, text: 'The printer is gone', isError: true };
    expect(told()).toMatchObject(problem);
    await printAfterSale(sale(4));
    expect(told()).toMatchObject(problem);
    await printReceipt(sale(3));
    expect(told()).toBeNull();
  });

  it('says where to look when the same receipt is wanted again', async () => {
    chosen();
    await printAfterSale(sale(1));
    await printReceipt(sale(1));
    expect(told()).toMatchObject({ sale: { id: 1 }, text: expect.stringContaining('Nothing comes out?'), isError: false });
    await printReceipt(sale(2));
    expect(told()).toBeNull();
  });
});

describe('after a sale', () => {
  it('the receipt comes by itself where this was ticked', async () => {
    chosen();
    await printAfterSale(sale(1));
    expect(bridge.print).toHaveBeenCalledWith(expect.stringContaining('0001'), 'POS-80', 58, false);
  });

  it('nothing is printed and nobody is asked otherwise', async () => {
    for (const choice of [null, undefined, { success: true }, { printer: 'POS-80', paper: 80, itself: false }, { printer: null, paper: 80, itself: true }]) {
      bridge.getChoice.mockResolvedValue(choice);
      await printAfterSale(sale(1));
    }
    bridge.getChoice.mockRejectedValue(new Error('No handler registered'));
    await printAfterSale(sale(1));
    expect(bridge.print).not.toHaveBeenCalled();
    expect(printWindow).not.toHaveBeenCalled();
    expect(told()).toBeNull();
  });

  it('a receipt that fails is reported even when the next customer is being served', async () => {
    chosen();
    let fail = (_: Error) => {};
    bridge.print.mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }));
    const first = printAfterSale(sale(1));
    await new Promise((next) => setImmediate(next));
    expect(usePrinting.getState().busy).toBe(1);
    const second = printAfterSale(sale(2));
    fail(new Error('No paper'));
    await first;
    expect(told()).toMatchObject({ sale: { id: 1 }, isError: true });
    await second;
    expect(usePrinting.getState().busy).toBeNull();
  });
});
