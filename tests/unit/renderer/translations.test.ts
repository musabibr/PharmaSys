/**
 * Every text of the interface has an Arabic one. A missing one shows up in
 * English in the middle of an Arabic screen, and nothing else reports it.
 */
import * as fs from 'fs';
import * as path from 'path';
import * as ts from 'typescript';
import ar from '../../../src/renderer-react/i18n/ar.json';
import serverAr from '../../../src/renderer-react/i18n/server-ar.json';
import * as auditLabels from '@/lib/audit-labels';
import * as labels from '@/lib/labels';
import { UNIT_NAMES } from '@/lib/utils';
import { TOURS } from '@/tours/tour-definitions';
import { PRESETS, RIGHTS, RIGHT_GROUPS } from '../../../src/core/common/rights';
import { PRACTICE_TASKS } from '../../../src/core/practice/practice-tasks';
import { MENU } from '../../../src/renderer-react/lib/menu';
import { PERMISSION_REGISTRY } from '@core/common/permissions';

const RENDERER = path.resolve(__dirname, '../../../src/renderer-react');
const missing = (texts: Iterable<string>) => [...new Set(texts)].filter((text) => !(text in ar)).sort();

function sources(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    return entry.isDirectory() ? sources(file) : /\.tsx?$/.test(entry.name) ? [file] : [];
  });
}

/** The texts a t(…) call can get: a plain one, or the two of a condition. */
function textsOf(node: ts.Expression): string[] {
  if (ts.isStringLiteralLike(node)) return [node.text];
  if (ts.isConditionalExpression(node)) return [...textsOf(node.whenTrue), ...textsOf(node.whenFalse)];
  if (ts.isParenthesizedExpression(node)) return textsOf(node.expression);
  return [];
}

/** Texts put together while the app runs: other names of units, and a message with a number in it. */
const AT_RUNTIME = ['Packet', 'Blister', 'At most 10 bands'];

const passedToT: string[] = [];
const allTexts = new Set<string>(AT_RUNTIME);
beforeAll(() => {
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteralLike(node)) allTexts.add(node.text);
    if (ts.isCallExpression(node) && node.arguments.length > 0) {
      const called = node.expression;
      const name = ts.isIdentifier(called) ? called.text : ts.isPropertyAccessExpression(called) ? called.name.text : '';
      if (name === 't') passedToT.push(...textsOf(node.arguments[0]));
    }
    ts.forEachChild(node, visit);
  };
  for (const file of [...sources(RENDERER), ...sources(path.resolve(RENDERER, '../core/common')), ...sources(path.resolve(RENDERER, '../core/practice'))]) {
    visit(ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.ES2020, true));
  }
});

it('of the screens', () => {
  expect(passedToT.length).toBeGreaterThan(2000);
  expect(missing(passedToT)).toEqual([]);
});

it('of the units', () => {
  expect(missing([...AT_RUNTIME, ...UNIT_NAMES])).toEqual([]);
});

it('of the tasks to practise', () => {
  expect(missing(PRACTICE_TASKS.map(({ text }) => text))).toEqual([]);
});

it('and calls a box صندوق everywhere', () => {
  expect(ar.Box).toBe('صندوق');
  expect(Object.values({ ...ar, ...serverAr }).filter((text) => /علب/.test(text))).toEqual([]);
});

it('and there is none for a text that is gone', () => {
  expect(Object.keys(ar).filter((text) => !allTexts.has(text))).toEqual([]);
});

it('of coded values and the audit log', () => {
  const names = [...Object.values(auditLabels), ...Object.values(labels)].flatMap((group) => Object.values<string>(group));
  expect(names.length).toBeGreaterThan(150);
  expect(missing(names)).toEqual([]);
});

it('of the tours', () => {
  expect(missing(TOURS.flatMap((tour) => [tour.name, tour.description, ...tour.steps.flatMap((step) => [step.title, step.text])]))).toEqual([]);
});

it('of the permissions', () => {
  expect(missing([...Object.values(RIGHT_GROUPS), ...PRESETS.map((p) => p.label), ...RIGHTS.flatMap((r) => [r.label, r.about ?? r.label])])).toEqual([]);
  expect(missing(MENU.flatMap((page) => [page.name, page.own?.name ?? page.name]))).toEqual([]);
  expect(missing(PERMISSION_REGISTRY.flatMap((group) => group.permissions.flatMap((p) => [p.label, p.description])))).toEqual([]);
});
