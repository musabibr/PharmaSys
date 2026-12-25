/** Which licences a computer accepts, on every Windows. The numbers are those that activated computers have today. */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const mockCommands = { execSync: jest.fn(), execFileSync: jest.fn(), execFile: jest.fn() };
jest.mock('child_process', () => mockCommands);

const FULL = '392EDA66-F3D8EDE2-26F71FF4-3905712D';
const NOTHING = 'DB87E582-16783D79-E2C16C12-9FA3126E';

interface Hardware { cpu?: string[]; board?: string[]; disk?: string[] }
const PC: Hardware = { cpu: ['BFEBFBFF000906EA'], board: ['PF1ABCDE'], disk: ['S4EVNX0N123456'] };
const OTHER: Hardware = { cpu: ['BFEBFBFF000906EA'], board: ['PF9ZZZZZ'], disk: ['S4EVNX0N999999'] };

/** What the two commands say. Without an entry the command is missing, blocked, or too slow. */
let windows: { wmic?: Hardware; powershell?: Hardware };
let folder: string;

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'machine-id-'));
  windows = {};
  mockCommands.execSync.mockReset().mockImplementation((command: string) => {
    if (!windows.wmic) throw new Error("'wmic' is not recognized as an internal or external command");
    const [name, values = []] = command.startsWith('wmic cpu ') ? ['ProcessorId', windows.wmic.cpu]
      : command.startsWith('wmic baseboard ') ? ['SerialNumber', windows.wmic.board] : ['SerialNumber', windows.wmic.disk];
    return Buffer.from(`\r\r\n\r\r\n${values.map((value) => `${name}=${value}\r\r\n\r\r\n`).join('')}\r\r\n`);
  });
  mockCommands.execFileSync.mockReset().mockImplementation(() => {
    if (!windows.powershell) throw new Error('ETIMEDOUT');
    const lines = (name: string, values: string[] = []) => values.map((value) => `${name}=${value}\r\n`).join('');
    return Buffer.from(lines('cpu', windows.powershell.cpu) + lines('board', windows.powershell.board) + lines('disk', windows.powershell.disk));
  });
});
afterEach(() => {
  jest.restoreAllMocks();
  fs.rmSync(folder, { recursive: true, force: true });
});

/** The program, started once more. */
function start() {
  jest.resetModules();
  const machine = require('../../../src/license/machine-id') as typeof import('../../../src/license/machine-id');
  const licence = require('../../../src/license/local-license') as typeof import('../../../src/license/local-license');
  machine.setMachineIdCachePath(folder);
  licence.setLicensePath(folder);
  return { ...machine, ...licence };
}
const isValid = () => start().checkLicense().valid;
/** What an earlier version left behind when it was activated. */
const activatedBefore = (number: string, isKept: boolean) => {
  start().createAndSaveLicense('KEY', 0, number);
  if (isKept) fs.writeFileSync(path.join(folder, 'machine-id.cache'), number);
};
const kept = () => (fs.existsSync(path.join(folder, 'machine-id.cache')) ? fs.readFileSync(path.join(folder, 'machine-id.cache'), 'utf-8') : null);
const hasLicence = () => fs.existsSync(path.join(folder, 'pharmasys.license'));
const commands = () => mockCommands.execSync.mock.calls.length + mockCommands.execFileSync.mock.calls.length;

describe('the number of a computer', () => {
  it('is the one that activated computers have', () => {
    windows = { wmic: PC };
    expect(start().getMachineId()).toBe(FULL);
    expect(start().getDisplayMachineId()).toBe(FULL.slice(0, 17));
  });

  it('is the same from PowerShell when wmic is gone', () => {
    windows = { powershell: PC };
    expect(start().getMachineId()).toBe(FULL);
  });

  it.each<[string, Hardware]>([
    ['spaces', { ...PC, disk: ['   S4EV NX0N 123456  '] }],
    ['nothing to tell', { cpu: ['BFEBFBFF000906EA'], board: [''], disk: [] }],
    ['the words of a careless maker', { ...PC, board: ['To Be Filled By O.E.M.'] }],
    ['the same words in small letters', { ...PC, board: ['To be filled by O.E.M.'] }],
    ['two processors, in their order', { ...PC, cpu: ['BFEBFBFF000906EA', 'BFEBFBFF000906EB'] }],
    ['signs that wmic writes in its own way', { ...PC, board: ['A&B<1>='] }],
  ])('is the same from both commands: %s', (_case, hardware) => {
    const asWmicWrites = (values?: string[]) => values?.map((value) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'));
    windows = { wmic: { cpu: hardware.cpu, board: asWmicWrites(hardware.board), disk: hardware.disk } };
    const before = start().getMachineId();
    windows = { powershell: hardware };
    expect(start().getMachineId()).toBe(before);
    expect(before).not.toBe(NOTHING);
  });

  it('is the one of a computer without answers when both commands fail', () => {
    expect(start().getMachineId()).toBe(NOTHING);
  });

  it('is asked without a window, and in a way that restricted computers allow', () => {
    windows = { powershell: PC };
    start().getMachineId();
    expect(mockCommands.execSync.mock.calls.every(([, options]) => options.windowsHide)).toBe(true);
    const [program, args, options] = mockCommands.execFileSync.mock.calls[0];
    expect(program).toMatch(/^[A-Z]:\\.+\\System32\\WindowsPowerShell\\v1\.0\\powershell\.exe$/i);
    expect(args.slice(0, 3)).toEqual(['-NoProfile', '-NonInteractive', '-Command']);
    expect(args[3]).not.toMatch(/\[|New-Object|Add-Type|\.ps1/); // not allowed in the constrained language mode
    expect(options).toMatchObject({ windowsHide: true, timeout: expect.any(Number) });
  });
});

describe('a licence from an earlier version', () => {
  // wmic: Windows 10 and the first Windows 11. Without: new Windows 11, or updated to it.
  it.each<[string, typeof windows, string, boolean, boolean]>([
    ['Windows with wmic, number kept', { wmic: PC, powershell: PC }, FULL, true, true],
    ['Windows with wmic, number lost', { wmic: PC, powershell: PC }, FULL, false, true],
    ['updated to a Windows without wmic, number kept', { powershell: PC }, FULL, true, true],
    ['updated to a Windows without wmic, number lost', { powershell: PC }, FULL, false, true],
    ['number kept, both commands fail', {}, FULL, true, true],
    ['activated without wmic', { powershell: PC }, NOTHING, false, true],
    ['activated without wmic, PowerShell blocked', {}, NOTHING, false, true],
    ['wmic is there and says nothing', { wmic: {}, powershell: PC }, NOTHING, false, true],
    ['another computer with wmic', { wmic: OTHER, powershell: OTHER }, FULL, false, false],
    ['another computer without wmic', { powershell: OTHER }, FULL, false, false],
    ['a licence without a number of its own, on a computer with wmic', { wmic: PC, powershell: PC }, NOTHING, false, false],
  ])('%s', (_case, commands, number, isKept, expected) => {
    activatedBefore(number, isKept);
    windows = commands;
    expect(isValid()).toBe(expected);
    expect(isValid()).toBe(expected); // and the next day
  });

  it('without a number of its own is refused on a computer that has one, as before', () => {
    activatedBefore(NOTHING, false);
    fs.writeFileSync(path.join(folder, 'machine-id.cache'), FULL);
    windows = { powershell: PC };
    expect(isValid()).toBe(false);
  });

  it('stays valid for that version too: a number it would not expect is not written', () => {
    activatedBefore(NOTHING, false);
    windows = { powershell: PC };
    expect(isValid()).toBe(true);
    expect(kept()).toBeNull();
    expect(mockCommands.execFileSync).not.toHaveBeenCalled(); // nor does it wait for PowerShell
  });
});

describe('a new activation', () => {
  it.each<[string, typeof windows, string]>([
    ['Windows with wmic', { wmic: PC, powershell: PC }, FULL],
    ['Windows without wmic', { powershell: PC }, FULL],
    ['neither command works', {}, NOTHING],
  ])('%s', (_case, commands, number) => {
    windows = commands;
    const program = start();
    expect(program.checkLicense()).toMatchObject({ valid: false });
    program.activate('KEY', 0);
    expect(program.loadLicense()!.machineId).toBe(number);
    expect(isValid()).toBe(true);
    expect(kept()).toBe(number === NOTHING ? null : number);
  });

  it('is not kept as the number of the computer before it is done', () => {
    windows = { powershell: PC };
    start().getMachineId();
    expect(kept()).toBeNull();
  });
});

it('no command runs when the number is known', () => {
  activatedBefore(FULL, true);
  windows = { wmic: PC, powershell: PC };
  expect(isValid()).toBe(true);
  expect(commands()).toBe(0);
});

it('the number is found out once, then it is known', () => {
  activatedBefore(FULL, false);
  windows = { powershell: PC };
  expect(isValid()).toBe(true);
  expect(commands()).toBeGreaterThan(0);
  mockCommands.execSync.mockClear();
  mockCommands.execFileSync.mockClear();
  expect(isValid()).toBe(true);
  expect(commands()).toBe(0);
});

it('a licence survives a day on which Windows does not answer', () => {
  activatedBefore(FULL, false);
  expect(isValid()).toBe(false);
  expect(hasLicence()).toBe(true);
  windows = { wmic: PC };
  expect(isValid()).toBe(true);
});

it('a changed or expired licence is removed', () => {
  windows = { wmic: PC };
  activatedBefore(FULL, false);
  const file = path.join(folder, 'pharmasys.license');
  fs.writeFileSync(file, fs.readFileSync(file, 'utf-8').replace('"durationDays": 0', '"durationDays": 9'));
  expect(start().checkLicense()).toMatchObject({ valid: false, reason: 'License file has been tampered with' });
  expect(hasLicence()).toBe(false);
});

it('the number of another licence does not become the number of this computer', () => {
  windows = { powershell: OTHER };
  activatedBefore(FULL, false);
  expect(isValid()).toBe(false);
  expect(kept()).toBeNull();
});
