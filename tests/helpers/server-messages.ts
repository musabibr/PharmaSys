/** Every message that the server can answer with, read from its source code. */
import * as fs from 'fs';
import * as path from 'path';
import * as ts from 'typescript';

const ROOT = path.resolve(__dirname, '../..');
const FOLDERS = ['src/core', 'src/transport', 'src/platform/electron'];
const THROWS = ['super', 'check', 'apiError', 'onServerOnly']; // functions that throw the text they are given
// PostgreSQL mode refuses to start, and the texts of the two entry points go to a window of their own
const SKIP = /\/pg\/|\/seed|startup-messages/;

export interface ServerMessage {
  /** With {{1}}, {{2}}, … where the code puts in a value. */
  text: string;
  where: string;
}

function sources(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const file = path.join(dir, e.name);
    return e.isDirectory() ? sources(file) : /\.ts$/.test(e.name) && !/\.d\.ts$/.test(e.name) ? [file] : [];
  });
}

/** The texts that an expression can have, or nothing if none of it is written there. */
function texts(node: ts.Expression): string[] {
  let n = 0;
  const parts = (e: ts.Expression): string[] => {
    if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return [e.text];
    if (ts.isParenthesizedExpression(e)) return parts(e.expression);
    if (ts.isConditionalExpression(e)) return [...parts(e.whenTrue), ...parts(e.whenFalse)];
    if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const left = parts(e.left);
      const right = parts(e.right);
      return left.flatMap((l) => right.map((r) => l + r));
    }
    if (ts.isTemplateExpression(e)) {
      return e.templateSpans.reduce<string[]>((before, span) => {
        const value = ts.isConditionalExpression(span.expression) ? parts(span.expression) : [`{{${++n}}}`];
        return before.flatMap((b) => value.map((v) => b + v + span.literal.text));
      }, [e.head.text]);
    }
    return [`{{${++n}}}`];
  };
  return parts(node).filter((t) => /[A-Za-z]{2}/.test(t.replace(/\{\{\d+\}\}/g, '')));
}

export function serverMessages(): { messages: ServerMessage[]; fields: string[]; entities: string[] } {
  const messages = new Map<string, string>();
  const fields = new Set<string>();
  const entities = new Set<string>();
  for (const file of [...FOLDERS.flatMap((f) => sources(path.join(ROOT, f))), path.join(ROOT, 'src/main/preload-rest.js')]) {
    const where = path.relative(ROOT, file);
    if (SKIP.test(`/${where}`)) continue;
    const add = (e: ts.Expression) => texts(e).forEach((t) => { if (!messages.has(t)) messages.set(t, where); });
    const sentence = (e: ts.Expression) => { if (texts(e).some((t) => t.includes(' '))) add(e); };
    const visit = (node: ts.Node): void => {
      if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && /Error$/.test(node.expression.text) && node.arguments?.length) {
        if (node.expression.text === 'NotFoundError') texts(node.arguments[0]).forEach((t) => entities.add(t));
        else add(node.arguments[0]);
      }
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
          && node.expression.expression.getText() === 'Validate' && node.arguments.length > 1) {
        texts(node.arguments[1]).forEach((t) => fields.add(t));
      }
      if (ts.isCallExpression(node) && THROWS.includes(node.expression.getText())) node.arguments.forEach(sentence);
      if (ts.isParameter(node) && node.name.getText() === 'message' && node.initializer) add(node.initializer);
      if (ts.isPropertyAssignment(node) && /^(message|error)$/.test(node.name.getText())) add(node.initializer);
      ts.forEachChild(node, visit);
    };
    visit(ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.ES2020, true));
  }
  return {
    messages: [...messages].map(([text, where]) => ({ text, where })),
    fields: [...fields].sort(),
    entities: [...entities].sort(),
  };
}
