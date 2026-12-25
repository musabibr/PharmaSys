/** Receipts go to the printer of this computer without a window. One comes after the other, and nobody has to guess whether it arrived. */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { ReceiptPrinter } from '@core/common/receipt-printer';

interface Job { html: string; deviceName: string; pageSize?: { width: number; height: number }; silent: boolean; margins: unknown; done: (isDone: boolean, reason: string) => void }
interface Failed { failed: { message: string; statusCode: number } }

const handlers = new Map<string, (...args: unknown[]) => unknown>();
let jobs: Job[] = [];
let windows: FakeWindow[] = [];
/** How a printer answers; without this it waits for the test. */
let answer: ((job: Job) => [boolean, string]) | null = null;
let printers: Array<{ name: string; displayName: string }> = [];
/** What the commands of Windows answer, and which of them ran. */
let windowsSays: { standard?: string; state?: string } = {};
let asked: Array<[string, NodeJS.ProcessEnv | undefined]> = [];

class FakeWindow {
  isOpen = true;
  html = '';
  file = '';
  /** Its page was still on the disk when it closed. The program may end with its last window. */
  leftSomething = false;
  webContents = {
    executeJavaScript: async () => Number(/height:(\d+)/.exec(this.html)?.[1] ?? 500),
    print: (options: Omit<Job, 'html' | 'done'>, done: Job['done']) => {
      const job = { ...options, html: this.html, done };
      jobs.push(job);
      if (answer) done(...answer(job));
    },
  };
  constructor(readonly options: { show: boolean; webPreferences: Record<string, unknown> }) { windows.push(this); }
  async loadFile(file: string) { this.file = file; this.html = await fs.promises.readFile(file, 'utf-8'); }
  destroy() { this.isOpen = false; this.leftSomething = fs.existsSync(this.file); }
}

jest.mock('electron', () => ({
  BrowserWindow: function (options: never) { return new FakeWindow(options); },
  ipcMain: { handle: (channel: string, fn: () => unknown) => { handlers.set(channel, fn); } },
}));

jest.mock('@platform/electron/windows-command', () => ({
  run: async (program: string) => { asked.push([program, undefined]); if (windowsSays.standard === undefined) throw new Error('not found'); return windowsSays.standard; },
  powershell: async (_command: string, _timeout: number, env?: NodeJS.ProcessEnv) => { asked.push(['powershell', env]); if (windowsSays.state === undefined) throw new Error('blocked'); return windowsSays.state; },
}));

const event = { sender: { getPrintersAsync: async () => printers } };
const call = <T = unknown>(channel: string, ...args: unknown[]) => Promise.resolve(handlers.get(`receipt:${channel}`)!(event, ...args)) as Promise<T>;
const print = (html: string, { printer = 'POS-80', paper = 80, byHand = false } = {}) => call<Failed | undefined>('print', html, printer, paper, byHand);
const until = async (isTrue: () => boolean) => { while (!isTrue()) await new Promise((next) => setImmediate(next)); };

const platform = process.platform;
let folder: string;
beforeEach(() => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'receipt-printer-'));
  jobs = []; windows = []; answer = () => [true, '']; printers = []; windowsSays = {}; asked = [];
  jest.isolateModules(() => { require('@platform/electron/receipt-printer').registerReceiptPrinting(folder); });
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  Object.defineProperty(process, 'platform', { value: platform });
  fs.rmSync(folder, { recursive: true, force: true });
});

describe('the printer of a computer', () => {
  const choice: ReceiptPrinter = { printer: 'POS-80', paper: 58, itself: true };

  it('is asked for once, and kept', async () => {
    expect(await call('getPrinter')).toBeNull();
    await call('savePrinter', choice);
    expect(await call('getPrinter')).toEqual(choice);
    expect(fs.readdirSync(folder)).toEqual(['receipt-printer.json']);
  });

  it('is asked for again when the file is broken', async () => {
    fs.writeFileSync(path.join(folder, 'receipt-printer.json'), '{"printer": "PO');
    expect(await call('getPrinter')).toBeNull();
  });

  it('prints nothing by itself where every receipt asks for a printer', async () => {
    await call('savePrinter', { printer: null, paper: 80, itself: true });
    expect(await call('getPrinter')).toEqual({ printer: null, paper: 80, itself: false });
  });

  it('is chosen from those that print on paper, the one of Windows first', async () => {
    Object.defineProperty(process, 'platform', { value: 'win32' });
    printers = ['Fax', 'Microsoft Print to PDF', 'CutePDF Writer', 'HP LaserJet', 'OneNote (Desktop)', 'Microsoft XPS Document Writer', 'POS-80, till 1'].map((name) => ({ name, displayName: name }));
    windowsSays.standard = '\r\nHKEY_CURRENT_USER\\Software\\Microsoft\\Windows NT\\CurrentVersion\\Windows\r\n    Device    REG_SZ    POS-80, till 1,winspool,Ne01:\r\n\r\n';
    expect(await call('listPrinters')).toEqual([{ name: 'POS-80, till 1', label: 'POS-80, till 1' }, { name: 'HP LaserJet', label: 'HP LaserJet' }]);
  });

  it('is chosen from all of them when Windows does not say which one is its own', async () => {
    Object.defineProperty(process, 'platform', { value: 'win32' });
    printers = ['HP LaserJet', 'POS-80'].map((name) => ({ name, displayName: name }));
    expect(await call('listPrinters')).toEqual([{ name: 'HP LaserJet', label: 'HP LaserJet' }, { name: 'POS-80', label: 'POS-80' }]);
  });
});

describe('a receipt', () => {
  it('goes to the chosen printer without a window, on paper as long as it is', async () => {
    expect(await print('<p>height:960</p>')).toBeUndefined();
    await print('<p>height:960</p>', { paper: 58 });
    expect(jobs.map(({ silent, deviceName, margins, pageSize }) => ({ silent, deviceName, margins, pageSize }))).toEqual([
      { silent: true, deviceName: 'POS-80', margins: { marginType: 'none' }, pageSize: { width: 80_000, height: 254_000 + 5_000 } },
      { silent: true, deviceName: 'POS-80', margins: { marginType: 'none' }, pageSize: { width: 58_000, height: 254_000 + 5_000 } },
    ]);
    // Nobody sees the page, it can't reach the program, and nothing of it stays.
    expect(windows.map((w) => [w.options.show, w.options.webPreferences.sandbox, w.options.webPreferences.preload, w.isOpen])).toEqual([[false, true, undefined, false], [false, true, undefined, false]]);
    expect(windows.map((w) => w.leftSomething)).toEqual([false, false]);
  });

  it('is printed also when Windows does not let go of its page afterwards', async () => {
    const remove = jest.spyOn(fs.promises, 'rm').mockRejectedValue(new Error('EBUSY: resource busy or locked'));
    expect(await print('<p></p>')).toBeUndefined();
    expect(windows[0].isOpen).toBe(false);
    remove.mockRestore();
    fs.rmSync(path.dirname(windows[0].file), { recursive: true });
  });

  // As high as such receipts are on the screen.
  it.each([[1, 416], [25, 1514], [80, 5911]])('with %i products is one piece, with a little paper after the last line', async (_products, height) => {
    await print(`<p>height:${height}</p>`);
    const rest = jobs[0].pageSize!.height / 1000 - height * 25.4 / 96;
    expect(rest).toBeGreaterThan(4.9);
    expect(rest).toBeLessThan(5.1);
  });

  it('comes in equal pieces where Windows can not describe the length of the paper', async () => {
    await print('<p>height:20000</p>');
    // Half of 5.297 m, and a bit more, because no product is cut in two.
    expect(jobs[0].pageSize!.height).toBe(2_648_334 + 30_000);
  });

  it('waits until the one before it is printed, and comes even if that one failed', async () => {
    answer = null;
    const all = Promise.all(['first', 'second', 'third'].map((html) => print(html)));
    await until(() => jobs.length === 1);
    jobs[0].done(true, '');
    await until(() => jobs.length === 2);
    expect(windows.map((w) => w.isOpen)).toEqual([false, true]);
    jobs[1].done(false, 'Invalid deviceName provided');
    await until(() => jobs.length === 3);
    jobs[2].done(true, '');
    expect((await all).map((result) => !result)).toEqual([true, false, true]);
    expect(jobs.map((job) => job.html)).toEqual(['first', 'second', 'third']);
  });

  it('is tried once more with the paper of the printer when it refuses the size', async () => {
    answer = (job) => (job.pageSize ? [false, 'Invalid printer settings'] : [true, '']);
    expect(await print('<p></p>')).toBeUndefined();
    expect(jobs.map((job) => !!job.pageSize)).toEqual([true, false]);
  });

  it('that was not printed says what to do', async () => {
    answer = () => [false, 'Print job failed'];
    expect(await print('<p></p>')).toEqual({ failed: expect.objectContaining({ message: 'The printer "POS-80" does not print. Is it switched on, its cable plugged in, and paper in it?' }) });
    expect(jobs).toHaveLength(2);
    expect(windows[0].isOpen).toBe(false);
  });

  it('says when the printer is gone, and does not try it twice', async () => {
    answer = () => [false, 'Invalid deviceName provided'];
    expect(await print('<p></p>')).toEqual({ failed: expect.objectContaining({ message: 'This computer has no printer "POS-80" any more. Plug it in, or choose another printer.' }) });
    expect(jobs).toHaveLength(1);
  });

  it('gives a printer that never answers half a minute, then the next one comes', async () => {
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] });
    answer = null;
    const first = print('first');
    const second = print('second');
    await until(() => jobs.length === 1);
    jest.advanceTimersByTime(29_000);
    expect(windows[0].isOpen).toBe(true);
    jest.advanceTimersByTime(1_000);
    expect(await first).toEqual({ failed: expect.objectContaining({ message: expect.stringContaining('does not print') }) });
    expect(windows[0].isOpen).toBe(false);
    await until(() => jobs.length === 2);
    jobs[1].done(true, '');
    expect(await second).toBeUndefined();
  });

  it('that is no page is refused', async () => {
    expect(await call('print', { a: 1 }, 'POS-80', 80, true)).toEqual({ failed: expect.objectContaining({ statusCode: 400 }) });
    expect(await call('print', '<p></p>', undefined, 80, true)).toEqual({ failed: expect.objectContaining({ statusCode: 400 }) });
    expect(jobs).toEqual([]);
  });
});

describe('when Windows knows why nothing comes out', () => {
  const after = async (status: number, byHand = true) => {
    windowsSays.state = `${status}\r\n`;
    const result = await print('<p></p>', { byHand });
    return result?.failed.message;
  };
  beforeEach(() => {
    Object.defineProperty(process, 'platform', { value: 'win32' });
    jest.spyOn(global, 'setTimeout').mockImplementation(((done: () => void, ms: number) => { if (ms <= 2_000) setImmediate(done); return 0; }) as never);
  });

  it('it is said to whoever pressed Print', async () => {
    expect(await after(0x10)).toBe('There is no paper in the printer "POS-80". Put in a new roll.');
    expect(await after(0x80)).toContain('does not print');
    expect(await after(0x400000)).toContain('does not print');
    expect(await after(0)).toBeUndefined();
    expect(await after(0x400)).toBeUndefined(); // it is printing
    expect(asked[0]).toEqual(['powershell', { PHARMASYS_PRINTER: 'POS-80' }]);
  });

  it('nothing is said when Windows does not answer', async () => {
    expect(await print('<p></p>', { byHand: true })).toBeUndefined();
    expect(await after(NaN)).toBeUndefined();
  });

  it('Windows is not asked after every sale', async () => {
    expect(await after(0x10, false)).toBeUndefined();
    expect(asked).toEqual([]);
  });

  it('the numbers of other systems are not taken for those of Windows', async () => {
    Object.defineProperty(process, 'platform', { value: 'linux' });
    expect(await after(0x10)).toBeUndefined();
  });
});
