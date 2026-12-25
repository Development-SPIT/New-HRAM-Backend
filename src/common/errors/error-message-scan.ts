import * as fs from 'fs';
import * as path from 'path';
import * as ts from 'typescript';

export interface ErrorMessageUse {
  key: string; // "<relative file>::<enclosing method>::<code>"
  line: number;
}

const CATCH_VARS = /^(error|err|e|ex|exception|e2|error2)$/;
const LOGGING = /^(console\.(log|error|warn|info|debug|trace)|(this\.)?[A-Za-z_]*[lL]og(ger)?\.(log|error|warn|debug|verbose|info|fatal))$/;

function walk(dir: string, out: string[]) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === 'node_modules' || e.name === 'dist') continue;
      walk(p, out);
    } else if (e.name.endsWith('.ts') && !e.name.endsWith('.spec.ts') && !e.name.endsWith('.d.ts')) out.push(p);
  }
}

function isCatchVariable(node: ts.Node, name: string): boolean {
  for (let n: ts.Node | undefined = node.parent; n; n = n.parent) {
    if (ts.isFunctionLike(n) && (n as any).parameters?.some((p: ts.ParameterDeclaration) => ts.isIdentifier(p.name) && p.name.text === name)) {
      const c = n.parent;
      return !!c && ts.isCallExpression(c) && ts.isPropertyAccessExpression(c.expression) && /^(catch|onError|error)$/.test(c.expression.name.text);
    }
    if (ts.isCatchClause(n) && n.variableDeclaration && ts.isIdentifier(n.variableDeclaration.name) && n.variableDeclaration.name.text === name) return true;
  }
  return false;
}

function inLogging(node: ts.Node): boolean {
  for (let n: ts.Node | undefined = node.parent; n; n = n.parent) {
    if (ts.isCallExpression(n) && LOGGING.test(n.expression.getText())) return true;
    if (ts.isCatchClause(n) || ts.isFunctionLike(n) || ts.isClassDeclaration(n)) break;
  }
  return false;
}

function enclosingName(node: ts.Node): string {
  for (let n: ts.Node | undefined = node.parent; n; n = n.parent) {
    if ((ts.isMethodDeclaration(n) || ts.isFunctionDeclaration(n)) && n.name) return n.name.getText();
  }
  return '(top)';
}

/**
 * Every place where a caught error's raw `.message` is used as a VALUE (response text, thrown
 * exception text, stored text), outside logging and outside safeErrorMessage(). Comparisons and
 * method calls on the message (error.message.includes(...)) are internal logic and are not listed.
 */
export function scanRawErrorMessages(srcDir: string): ErrorMessageUse[] {
  const files: string[] = [];
  walk(srcDir, files);
  files.sort();
  const result: ErrorMessageUse[] = [];
  for (const f of files) {
    const rel = path.relative(srcDir, f).split(path.sep).join('/');
    if (rel.startsWith('common/errors/')) continue;
    const text = fs.readFileSync(f, 'utf8');
    if (!/\.message\b/.test(text)) continue;
    const sf = ts.createSourceFile(f, text, ts.ScriptTarget.Latest, true);
    const visit = (node: ts.Node) => {
      if (
        ts.isPropertyAccessExpression(node) &&
        node.name.text === 'message' &&
        ts.isIdentifier(node.expression) &&
        CATCH_VARS.test(node.expression.text) &&
        isCatchVariable(node, node.expression.text) &&
        !inLogging(node)
      ) {
        const p = node.parent;
        const isReceiver = ts.isPropertyAccessExpression(p) && p.expression === node;
        const isComparison = ts.isBinaryExpression(p) && /^(===|!==|==|!=)$/.test(p.operatorToken.getText());
        if (!isReceiver && !isComparison) {
          result.push({
            key: `${rel}::${enclosingName(node)}::${node.getText()}`,
            line: sf.getLineAndCharacterOfPosition(node.getStart()).line + 1,
          });
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  return result;
}
