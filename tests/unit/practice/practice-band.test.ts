/** The band that says where one is: always there, before anybody chose whom to be, and whatever page is open. */
import * as fs from 'fs';
import * as path from 'path';
import * as ts from 'typescript';
import { PRESETS } from '@core/common/rights';

const globals = globalThis as unknown as { window?: unknown; localStorage?: unknown };
const { window: before, localStorage: storage } = globals;
beforeEach(() => {
  jest.resetModules();
  globals.window = { api: new Proxy({}, { get: () => new Proxy({}, { get: () => () => undefined }) }), addEventListener: () => undefined };
  globals.localStorage = { getItem: () => null, setItem: () => undefined, removeItem: () => undefined };
});
afterAll(() => { globals.window = before; globals.localStorage = storage; });

const renderer = path.resolve(__dirname, '../../../src/renderer-react');

/** The tests know no screens, so this one is translated here. */
function screen(file: string): Record<string, React.FunctionComponent> {
  const { outputText } = ts.transpileModule(fs.readFileSync(path.join(renderer, file), 'utf8'), {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  });
  const exported = {};
  new Function('require', 'exports', outputText)((name: string) => require(name.replace(/^(\.\.\/)+core\//, '@core/')), exported);
  return exported;
}

async function band(role: 'cashier' | 'admin' | null): Promise<string> {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { useAuthStore } = await import('@/stores/auth.store');
  // Rendered without a browser, a store shows its first state.
  Object.assign(useAuthStore.getInitialState(), { isAuthenticated: role !== null, currentUser: role && { id: 1, role, permissions_json: JSON.stringify([...PRESETS.find(({ id }) => id === 'cashier')!.permissions]) } });
  const { PracticeBand } = screen('components/layout/PracticeBand.tsx');
  return renderToStaticMarkup(createElement(PracticeBand)).replace(/&#x27;/g, "'");
}

it.each([null, 'cashier', 'admin'] as const)('says that nothing is real, and has the two ways out (%s)', async (role) => {
  const page = await band(role);
  expect(page).toContain('<strong class="shrink-0 text-base">PRACTICE. Nothing here is real.</strong>');
  expect(page).toContain('Start again from the beginning');
  expect(page).toContain('Close');
  expect(page.includes('Try this')).toBe(role !== null);
});

it('counts only the tasks this person may do', async () => {
  expect(await band('cashier')).toContain('0/8');
  expect(await band('admin')).toContain('0/10');
});

it('stands outside the pages, so that no page and no fault of one takes it away', () => {
  const main = fs.readFileSync(path.join(renderer, 'main.tsx'), 'utf8');
  expect(main.indexOf('{inPractice() && <PracticeBand />}')).toBeGreaterThan(-1);
  expect(main.match(/<ErrorBoundary[\s\S]*<\/ErrorBoundary>/)?.[0] ?? '').not.toContain('PracticeBand');
});

it('has a colour that nothing else has', () => {
  const files = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : [path.join(dir, e.name)]));
  const used = files(renderer).filter((file) => /\.(tsx?|css)$/.test(file) && /a21caf|fuchsia-/i.test(fs.readFileSync(file, 'utf8')));
  expect(used.map((file) => path.basename(file)).sort()).toEqual(['PracticeBand.tsx', 'PracticeEntry.tsx', 'globals.css']);
});
