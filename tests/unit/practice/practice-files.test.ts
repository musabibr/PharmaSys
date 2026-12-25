/** Practice mode never touches a file of the shop, and says no to whatever would leave it. */
import * as fs from 'fs';
import * as path from 'path';
import { assertPracticeData, isPractice, isRefusedInPractice, isStillGood, practiceArguments, practiceFiles, practiceStart, REFUSED_CHANNELS } from '@core/practice/practice-files';

const root = path.resolve(__dirname, '../../..');
const source = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');
const program = path.join('/home', 'shop', 'PharmaSys');

describe('the files of practice mode', () => {
  it('are in a folder of their own, beside the data of the shop', () => {
    const { folder, ...files } = practiceFiles(program);
    const shop = path.join(program, 'data') + path.sep;
    expect(path.dirname(folder)).toBe(program);
    for (const file of Object.values(files)) {
      expect(file.startsWith(folder + path.sep)).toBe(true);
      expect((file + path.sep).startsWith(shop)).toBe(false);
    }
  });

  it('may be emptied, and nothing else', () => {
    expect(() => assertPracticeData(practiceFiles(program).data)).not.toThrow();
    for (const folder of [program, path.join(program, 'data'), path.join(program, 'practice'), path.join(program, 'data', 'practice'), path.join(program, 'practice', 'data', 'backups'), '/']) {
      expect(() => assertPracticeData(folder)).toThrow();
    }
  });

  it('are made anew on another day, by another version, and in another language', () => {
    const made = { day: '2026-12-24', version: '1.0.0', language: 'ar' as const };
    expect(isStillGood(made, made)).toBe(true);
    for (const other of [{ day: '2026-12-25' }, { version: '1.0.1' }, { language: 'en' as const }]) expect(isStillGood(made, { ...made, ...other })).toBe(false);
    for (const broken of [null, undefined, {}, 'x', 1]) expect(isStillGood(broken, made)).toBe(false);
  });
});

describe('how it is started', () => {
  it('is understood as it was meant', () => {
    const start = { parent: 4711, language: 'ar' as const, theme: 'dark' as const };
    const argv = ['PharmaSys.exe', ...practiceArguments(start)];
    expect(isPractice(argv)).toBe(true);
    expect(practiceStart(argv)).toEqual(start);
  });

  it('is never by mistake, and never without the program it belongs to', () => {
    for (const argv of [[], ['PharmaSys.exe'], ['--practice-of=5'], ['--practice=1'], ['practice'], ['--server']]) expect(isPractice(argv)).toBe(false);
    for (const parent of ['', '0', '-1', 'x', '1.5']) expect(practiceStart([`--practice-of=${parent}`]).parent).toBe(0);
    expect(practiceStart([])).toEqual({ parent: 0, language: 'en', theme: 'light' });
  });

  it('loads nothing that knows the shop', () => {
    expect(JSON.parse(source('package.json')).main).toBe('dist-ts/platform/electron/start.js');
    const start = source('src/platform/electron/start.ts');
    expect(start.match(/^import .*/gm)).toEqual(["import { isPractice } from '../../core/practice/practice-files';"]);
    const imports = (file: string) => [...source(file).matchAll(/from '(\.[^']+)'/g)].map(([, name]) => name);
    const known = /license|lan-server|copy-keeper|discovery|transport\/rest|backup-dialogs|firewall|\.\/main/;
    expect(imports('src/platform/electron/practice.ts').filter((name) => known.test(name))).toEqual([]);
    expect(imports('src/platform/electron/main.ts').filter((name) => known.test(name)).length).toBeGreaterThan(4);
  });

  it('chooses its own folder before anything else', () => {
    const code = source('src/platform/electron/practice.ts');
    const first = code.indexOf("app.setPath('userData', files.folder)");
    expect(first).toBeGreaterThan(0);
    for (const later of ['requestSingleInstanceLock', 'whenReady', 'openPractice(', 'keepErrors(path']) expect(code.indexOf(later)).toBeGreaterThan(first);
    expect(code.match(/getPath\('userData'\)/g)).toHaveLength(1);
  });
});

describe('what it refuses', () => {
  it('is whatever concerns copies, other computers, and sending', () => {
    for (const channel of ['backup:create', 'backup:restore', 'copies:getPlaces', 'copy:takeOver', 'device:saveConfig', 'discovery:scan', 'whatsapp:open', 'app:restart', 'practice:start']) {
      expect(isRefusedInPractice(channel)).toBe(true);
    }
    for (const channel of ['device:getConfig', 'transactions:create', 'app:info', 'app:ready', 'practice:enter', 'settings:getAll', 'receipt:print']) expect(isRefusedInPractice(channel)).toBe(false);
  });

  it('leaves no call of the screens without an answer', () => {
    const asked = [...source('src/main/preload.js').matchAll(/(?:invoke|ipcRenderer\.invoke)\(\s*'([^']+)'/g)].map(([, channel]) => channel);
    expect(asked.length).toBeGreaterThan(150);
    const files = (dir: string) => fs.readdirSync(path.join(root, dir)).filter((name) => name.endsWith('.ts')).map((name) => `${dir}/${name}`);
    const answering = [...files('src/transport/ipc/handlers'), 'src/transport/ipc/register.ts',
      ...['practice', 'pdf-file', 'pdf-parser', 'receipt-printer', 'window-bar'].map((name) => `src/platform/electron/${name}.ts`)];
    const answered = new Set([...REFUSED_CHANNELS, ...answering.flatMap((file) => [...source(file).matchAll(/\.handle(?:<[^(]*>)?\(\s*'([^']+)'/g)].map(([, channel]) => channel))]);
    expect([...new Set(asked)].filter((channel) => !answered.has(channel))).toEqual([]);
    expect(REFUSED_CHANNELS.filter((channel) => !isRefusedInPractice(channel))).toEqual([]);
  });
});
