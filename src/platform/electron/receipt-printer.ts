/** Prints receipts without a window, on the printer that was chosen for this computer. Works on every device: nothing of it concerns the server. */
import { ipcMain, type WebContents, type WebContentsPrintOptions } from 'electron';
import * as fs from 'fs';
import * as path from 'path';
import { receiptPrinterFrom, type PaperWidth } from '../../core/common/receipt-printer';
import { BusinessRuleError, ValidationError, type AppError } from '../../core/types/errors';
import { onHiddenPage } from './hidden-page';
import { powershell, run } from './windows-command';

const LARGEST_RECEIPT = 2 * 1024 * 1024;
/** So long may one receipt take, then the next one gets its turn. */
const PATIENCE_MS = 30_000;

const MICRONS_PER_PX = 25_400 / 96;
const END = 5_000; // empty paper after the last line
const LONGEST = 3_200_000; // Windows can't describe more than 3.27 m
const ROW = 30_000; // no product is cut in two, so a piece may end that much earlier

/** These make files, no paper. */
const PAPERLESS = /pdf|xps|onenote|\bfax\b/i;
/** What Electron says about a printer that isn't there. */
const GONE = 'Invalid deviceName provided';

/** What a printer reports to Windows, as bits: no paper; error, jam, offline, not there, needs help, cover open. */
const NO_PAPER = 0x10 | 0x40;
const NOT_READY = 0x2 | 0x8 | 0x80 | 0x1000 | 0x100000 | 0x400000;
const REPORTED_AFTER_MS = 1_500; // PowerShell takes another half second to start

const goneError = (printer: string) => new BusinessRuleError(`This computer has no printer "${printer}" any more. Plug it in, or choose another printer.`);
const silentError = (printer: string) => new BusinessRuleError(`The printer "${printer}" does not print. Is it switched on, its cable plugged in, and paper in it?`);
const emptyError = (printer: string) => new BusinessRuleError(`There is no paper in the printer "${printer}". Put in a new roll.`);

/** One receipt after the other, in the order they came. */
let turn: Promise<unknown> = Promise.resolve();
function inTurn(work: () => Promise<void>): Promise<void> {
  const done = turn.then(work);
  turn = done.catch(() => undefined);
  return done;
}

/** One piece. Where that is too long they are equal: a printer feeds the whole length, also if it is empty. */
function paperLength(height: number): number {
  const whole = Math.round(height * MICRONS_PER_PX) + END;
  const pieces = Math.ceil(whole / LONGEST);
  return pieces > 1 ? Math.ceil(whole / pieces) + ROW : whole;
}

/** Hands the page to a printer. The answer is empty, or what the printer has against it. */
const send = (page: WebContents, options: WebContentsPrintOptions) => new Promise<string>((resolve) => {
  page.print(options, (isDone, reason) => resolve(isDone ? '' : reason || 'failed'));
});

async function print(html: string, printer: string, paper: PaperWidth): Promise<void> {
  const refused = await onHiddenPage(html, async (page) => {
    const height = await page.executeJavaScript('document.body.getBoundingClientRect().height') as number;
    const options: WebContentsPrintOptions = { silent: true, deviceName: printer, margins: { marginType: 'none' } };
    const pageSize = { width: paper * 1000, height: paperLength(height) };
    const reason = await send(page, { ...options, pageSize });
    // Some drivers know only paper of their own. They take it in place of the A4 that Electron asks for then.
    return reason && reason !== GONE ? send(page, options) : reason;
  }, { javascript: true, patience: PATIENCE_MS });
  if (refused) throw new Error(refused);
}

/** Fails if Windows knows by now why a printer that took a receipt doesn't print it. */
async function checkReported(printer: string): Promise<void> {
  if (process.platform !== 'win32') return;
  await new Promise((resolve) => setTimeout(resolve, REPORTED_AFTER_MS));
  const status = Number(await powershell('(Get-CimInstance Win32_Printer | Where-Object Name -eq $env:PHARMASYS_PRINTER).PrinterState', 5000, { PHARMASYS_PRINTER: printer }).catch(() => 0));
  if (status & NO_PAPER) throw emptyError(printer);
  if (status & NOT_READY) throw silentError(printer);
}

/** The printer that Windows takes by itself. */
async function standardPrinter(): Promise<string | undefined> {
  if (process.platform !== 'win32') return undefined;
  const answer = await run('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows NT\\CurrentVersion\\Windows', '/v', 'Device'], 5000).catch(() => '');
  return /REG_SZ\s+(.+),winspool,/.exec(answer)?.[1];
}

export function registerReceiptPrinting(dataPath: string): void {
  const file = path.join(dataPath, 'receipt-printer.json');

  ipcMain.handle('receipt:getPrinter', () => {
    try {
      return receiptPrinterFrom(JSON.parse(fs.readFileSync(file, 'utf-8')));
    } catch {
      return null; // nobody has chosen one yet
    }
  });

  ipcMain.handle('receipt:savePrinter', (_event, choice: unknown) => {
    fs.mkdirSync(dataPath, { recursive: true });
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(receiptPrinterFrom(choice), null, 2));
    fs.renameSync(`${file}.tmp`, file);
  });

  ipcMain.handle('receipt:listPrinters', async (event) => {
    const [printers, standard] = await Promise.all([event.sender.getPrintersAsync(), standardPrinter()]);
    return printers
      .filter(({ name }) => !PAPERLESS.test(name))
      .sort((a, b) => Number(b.name === standard) - Number(a.name === standard))
      .map(({ name, displayName }) => ({ name, label: displayName || name }));
  });

  /** `byHand`: somebody waits for it. Windows is only asked then what the printer reports. */
  ipcMain.handle('receipt:print', async (_event, html: unknown, printer: unknown, paper: unknown, byHand: unknown) => {
    try {
      if (typeof html !== 'string' || html.length > LARGEST_RECEIPT || typeof printer !== 'string') throw new ValidationError('This receipt can not be printed');
      await inTurn(() => print(html, printer, paper === 58 ? 58 : 80)).catch((err: Error) => {
        console.error(`[Receipt] ${printer}:`, err.message);
        throw err.message === GONE ? goneError(printer) : silentError(printer);
      });
      if (byHand) await checkReported(printer);
    } catch (err) {
      const { message, code, statusCode } = err as AppError;
      return { failed: { message, code, statusCode } };
    }
  });
}
