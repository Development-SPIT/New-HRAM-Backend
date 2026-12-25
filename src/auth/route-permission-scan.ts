import * as fs from 'fs';
import * as path from 'path';
import * as ts from 'typescript';

export interface RouteInfo {
  key: string; // "<relative controller path>::<handler name>"
  verb: string;
  path: string;
  isPublic: boolean;
  guards: string;
}

const PERMISSION_DECORATORS = new Set(['RequirePermission', 'RequireAnyPermission']);
const VERBS = new Set(['Get', 'Post', 'Put', 'Patch', 'Delete', 'All', 'Options', 'Head']);

function decoratorsOf(node: ts.Node): ts.Decorator[] {
  return [...((ts.canHaveDecorators(node) ? ts.getDecorators(node) : undefined) ?? [])];
}
function nameOf(d: ts.Decorator): string {
  const e = d.expression;
  if (ts.isCallExpression(e)) return e.expression.getText();
  return e.getText();
}
function firstArg(d: ts.Decorator): string {
  const e = d.expression;
  if (ts.isCallExpression(e) && e.arguments.length) {
    return e.arguments[0].getText().replace(/^['"`]|['"`]$/g, '');
  }
  return '';
}
function guardsOf(ds: ts.Decorator[]): string[] {
  const out: string[] = [];
  for (const d of ds) {
    if (nameOf(d) === 'UseGuards' && ts.isCallExpression(d.expression)) {
      d.expression.arguments.forEach((a) => out.push(a.getText()));
    }
  }
  return out;
}

function walk(dir: string, out: string[]) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.name.endsWith('.controller.ts')) out.push(p);
  }
}

/** Every HTTP route in src/**\/*.controller.ts that has NO @RequirePermission / @RequireAnyPermission (method or class level). */
export function scanRoutesWithoutPermission(srcDir: string): RouteInfo[] {
  const files: string[] = [];
  walk(srcDir, files);
  files.sort();
  const result: RouteInfo[] = [];
  for (const f of files) {
    const rel = path.relative(srcDir, f).split(path.sep).join('/');
    const sf = ts.createSourceFile(f, fs.readFileSync(f, 'utf8'), ts.ScriptTarget.Latest, true);
    sf.forEachChild((node) => {
      if (!ts.isClassDeclaration(node)) return;
      const cds = decoratorsOf(node);
      if (!cds.some((d) => nameOf(d) === 'Controller')) return;
      const classPerm = cds.some((d) => PERMISSION_DECORATORS.has(nameOf(d)));
      const classPublic = cds.some((d) => nameOf(d) === 'Public');
      const classGuards = guardsOf(cds);
      for (const m of node.members) {
        if (!ts.isMethodDeclaration(m)) continue;
        const mds = decoratorsOf(m);
        const http = mds.find((d) => VERBS.has(nameOf(d)));
        if (!http) continue;
        const hasPerm = classPerm || mds.some((d) => PERMISSION_DECORATORS.has(nameOf(d)));
        if (hasPerm) continue;
        const handler = m.name.getText();
        result.push({
          key: `${rel}::${handler}`,
          verb: nameOf(http),
          path: firstArg(http),
          isPublic: classPublic || mds.some((d) => nameOf(d) === 'Public'),
          guards: [...classGuards, ...guardsOf(mds)].join(' | '),
        });
      }
    });
  }
  return result;
}
