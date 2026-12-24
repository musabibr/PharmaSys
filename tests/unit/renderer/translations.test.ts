/**
 * Every text of the interface has an Arabic one. A missing one shows up in
 * English in the middle of an Arabic screen, and nothing else reports it.
 */
import * as fs from 'fs';
import * as path from 'path';
import * as ts from 'typescript';
import ar from '../../../src/renderer-react/i18n/ar.json';
import { ACTION_LABELS, FIELD_LABELS, TABLE_LABELS, VALUE_LABELS } from '@/lib/audit-labels';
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

it('of the screens', () => {
  const texts: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && node.arguments.length > 0) {
      const called = node.expression;
      const name = ts.isIdentifier(called) ? called.text : ts.isPropertyAccessExpression(called) ? called.name.text : '';
      if (name === 't') texts.push(...textsOf(node.arguments[0]));
    }
    ts.forEachChild(node, visit);
  };
  for (const file of sources(RENDERER)) {
    visit(ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.ES2020, true));
  }
  expect(texts.length).toBeGreaterThan(2000);
  expect(missing(texts)).toEqual([]);
});

it('of the audit log', () => {
  expect(missing([ACTION_LABELS, TABLE_LABELS, FIELD_LABELS, VALUE_LABELS].flatMap((labels) => Object.values(labels)))).toEqual([]);
});

it('of the permissions', () => {
  expect(missing(PERMISSION_REGISTRY.flatMap((group) => [group.label, ...group.permissions.flatMap((p) => [p.label, p.description])]))).toEqual([]);
});
