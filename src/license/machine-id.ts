/**
 * The number of this computer. A licence belongs to it.
 *
 * It is made of what Windows says about processor, main board and first disk,
 * and stays the same until one of them is replaced. `wmic` is asked as ever.
 * New versions of Windows no longer have it: there PowerShell gives the same
 * values. Every case is listed in docs/building.md.
 */

import { execFileSync, execSync } from 'child_process';
import * as crypto  from 'crypto';
import * as fs      from 'fs';
import * as path    from 'path';
import { POWERSHELL, powershellArgs } from '../platform/electron/windows-command';

const UNKNOWN = 'unknown';

/** Hides the window, and what a missing command complains about. */
const QUIET = { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] as ['pipe', 'pipe', 'ignore'] };

const numberOf = (values: string[]): string => {
  const hash = crypto.createHash('sha256').update(values.join('|')).digest('hex').toUpperCase();
  return [0, 8, 16, 24].map((i) => hash.slice(i, i + 8)).join('-');
};

/** The number of every computer that tells nothing about itself. */
const NOTHING_KNOWN = numberOf([UNKNOWN, UNKNOWN, UNKNOWN]);

/** The values of lines like "SerialNumber=PF1ABC". Licences depend on every detail of this: never change it. */
function valueIn(lines: string[]): string {
  const values = lines
    .map((line) => {
      const eqIdx = line.indexOf('=');
      return eqIdx >= 0 ? line.slice(eqIdx + 1).trim() : '';
    })
    .filter((v) => v.length > 0 && v !== '(null)' && v !== 'To Be Filled By O.E.M.')
    .join('');
  return values.replace(/\s+/g, '') || UNKNOWN;
}

function askWmic(query: string): string {
  try {
    return valueIn(execSync(`wmic ${query} /value`, { ...QUIET, timeout: 4000 }).toString().split(/\r?\n/));
  } catch {
    return UNKNOWN;
  }
}

const fromWmic = (): string => numberOf([
  askWmic('cpu get ProcessorId'),
  askWmic('baseboard get SerialNumber'),
  askWmic('diskdrive where "Index=0" get SerialNumber'),
]);

/** One start for all three, because PowerShell needs a second for it. */
const QUESTIONS = [
  "Get-CimInstance Win32_Processor | ForEach-Object { 'cpu=' + $_.ProcessorId }",
  "Get-CimInstance Win32_BaseBoard | ForEach-Object { 'board=' + $_.SerialNumber }",
  "Get-CimInstance Win32_DiskDrive -Filter 'Index=0' | ForEach-Object { 'disk=' + $_.SerialNumber }",
  'exit 0', // one that fails doesn't take the others with it
].join('; ');

function fromPowerShell(): string {
  let lines: string[] = [];
  try {
    lines = execFileSync(POWERSHELL, powershellArgs(QUESTIONS), { ...QUIET, timeout: 15_000 }).toString()
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') // as wmic writes them
      .split(/\r?\n/);
  } catch { /* blocked, or too slow */ }
  return numberOf(['cpu=', 'board=', 'disk='].map((name) => valueIn(lines.filter((line) => line.startsWith(name)))));
}

/** Windows is asked at most once in each way while the program runs. */
function once(ask: () => string): () => string {
  let answer: string | undefined;
  return () => (answer ??= ask());
}
const wmicNumber = once(fromWmic);
const powershellNumber = once(fromPowerShell);

// Set once from main.ts before any licence is looked at.
let cacheFile: string | null = null;

export function setMachineIdCachePath(dir: string): void {
  cacheFile = path.join(dir, 'machine-id.cache');
}

function keptNumber(): string | null {
  try {
    const id = fs.readFileSync(cacheFile!, 'utf-8').trim();
    return /^[0-9A-F]{8}(-[0-9A-F]{8}){3}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

/** Keeps the number of a valid licence, so that Windows isn't asked again. */
export function keepMachineId(id: string): void {
  if (!cacheFile || id === NOTHING_KNOWN || id === keptNumber()) return;
  try {
    fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
    fs.writeFileSync(cacheFile, id, 'utf-8');
  } catch { /* then Windows is asked at the next start, too */ }
}

/** The number for a new activation. */
export function getMachineId(): string {
  const kept = keptNumber();
  if (kept) return kept;
  return wmicNumber() !== NOTHING_KNOWN ? wmicNumber() : powershellNumber();
}

/** Whether a licence for this number belongs to this computer. */
export function isThisComputer(id: string): boolean {
  const kept = keptNumber();
  if (id === kept) return true;
  // Activated while wmic was missing. All such computers have this number, so it counts only where wmic is still missing.
  if (id === NOTHING_KNOWN) return !kept && wmicNumber() === NOTHING_KNOWN;
  return id === wmicNumber() || id === powershellNumber();
}

/**
 * Shorter display version for the user to read aloud / send via WhatsApp.
 * Returns the first two groups only: A3F2B7C1-D4E5F6A7 (17 chars)
 */
export function getDisplayMachineId(): string {
  return getMachineId().split('-').slice(0, 2).join('-');
}
