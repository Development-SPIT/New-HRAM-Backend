import * as fs from 'fs';
import * as path from 'path';
import * as ts from 'typescript';

/**
 * NA-4112: fails if a list or export method loses its column name check.
 * [file under src/, method, number of checks]
 */
const CHECKED: Array<[string, string, number]> = [
  ['organizational-profile/services/branch.service.ts', 'exportOrganizationBranchesExcel', 5],
];

function methodText(file: string, method: string): string {
  const source = fs.readFileSync(path.join(__dirname, '../..', file), 'utf8');
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  let found = '';
  const visit = (node: ts.Node) => {
    if (ts.isMethodDeclaration(node) && node.name.getText() === method) {
      found = node.getText();
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return found;
}

describe('NA-4112 checks are in place', () => {
  it.each(CHECKED)('%s %s', (file, method, count) => {
    const calls =
      methodText(file, method).match(/assert(Known)?Column\(/g) ?? [];
    expect(calls.length).toBeGreaterThanOrEqual(count);
  });
});
