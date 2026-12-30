// S10 R27.8 guard. In fast-check 5, fc.assert returns a promise even for a synchronous property, and a failing
// property rejects it. A call that is neither awaited nor returned lets the test finish before the rejection, so the
// failure can be lost. This scan parses every TypeScript file in the workspaces with the TypeScript compiler (no type
// checking, as the backend's architecture scans do) and requires each fast-check assert call to be awaited or
// returned. It stands in for @typescript-eslint/no-floating-promises, which needs a type-aware lint run (D5).
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
const REPO_ROOT: string = path.resolve(__dirname, "..", "..");
const SCANNED_ROOTS: readonly string[] = ["backend", "frontend", "infrastructure", "packages", "scripts"];
const SKIPPED_DIRS: ReadonlySet<string> = new Set(["node_modules", "dist", "cdk.out", "coverage"]);
const TS_EXTENSIONS: readonly string[] = [".ts", ".tsx", ".mts", ".cts"];
function typeScriptFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full: string = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return SKIPPED_DIRS.has(entry.name) || entry.name.startsWith(".") ? [] : typeScriptFiles(full);
    }
    return entry.isFile() && TS_EXTENSIONS.some((ext) => entry.name.endsWith(ext)) ? [full] : [];
  });
}
interface AssertCall {
  readonly line: number;
  readonly settled: boolean;
}
/** Every fast-check assert call in `text`, whether imported as a namespace (`fc.assert`) or by name (`assert`). */
function fastCheckAssertCalls(fileName: string, text: string): AssertCall[] {
  const source: ts.SourceFile = ts.createSourceFile(fileName, text, ts.ScriptTarget.ES2022, true);
  const namespaces = new Set<string>();
  const assertNames = new Set<string>();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    if (statement.moduleSpecifier.text !== "fast-check") continue;
    const clause: ts.ImportClause | undefined = statement.importClause;
    if (clause?.name !== undefined) namespaces.add(clause.name.text);
    const bindings: ts.NamedImportBindings | undefined = clause?.namedBindings;
    if (bindings !== undefined && ts.isNamespaceImport(bindings)) namespaces.add(bindings.name.text);
    if (bindings !== undefined && ts.isNamedImports(bindings)) {
      for (const element of bindings.elements) {
        if ((element.propertyName ?? element.name).text === "assert") assertNames.add(element.name.text);
      }
    }
  }
  const calls: AssertCall[] = [];
  const isAssert = (callee: ts.Expression): boolean =>
    (ts.isPropertyAccessExpression(callee) &&
      callee.name.text === "assert" &&
      ts.isIdentifier(callee.expression) &&
      namespaces.has(callee.expression.text)) ||
    (ts.isIdentifier(callee) && assertNames.has(callee.text));
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && isAssert(node.expression)) {
      const parent: ts.Node = node.parent;
      const settled: boolean =
        ts.isAwaitExpression(parent) ||
        ts.isReturnStatement(parent) ||
        (ts.isArrowFunction(parent) && parent.body === node);
      calls.push({ line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1, settled });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return calls;
}
describe("S10 R27.8 every fast-check assert is awaited or returned", () => {
  it("flags a bare call and accepts await, return and an arrow body", () => {
    const text: string = [
      'import * as fc from "fast-check";',
      'import { assert as check } from "fast-check";',
      "it('a', () => { fc.assert(p); });",
      "it('b', async () => { await fc.assert(p); });",
      "it('c', () => { return fc.assert(p); });",
      "it('d', () => fc.assert(p));",
      "it('e', () => { check(p); });",
      "it('f', () => { other.assert(p); });",
    ].join("\n");
    expect(fastCheckAssertCalls("example.test.ts", text)).toEqual([
      { line: 3, settled: false },
      { line: 4, settled: true },
      { line: 5, settled: true },
      { line: 6, settled: true },
      { line: 7, settled: false },
    ]);
  });
  it("holds in every TypeScript file of the workspaces", () => {
    const files: string[] = SCANNED_ROOTS.flatMap((root) => typeScriptFiles(path.join(REPO_ROOT, root)));
    let found = 0;
    const floating: string[] = [];
    for (const file of files) {
      for (const call of fastCheckAssertCalls(file, readFileSync(file, "utf8"))) {
        found += 1;
        if (!call.settled) floating.push(`${path.relative(REPO_ROOT, file)}:${call.line}`);
      }
    }
    // Guards against a scan that silently finds nothing (a moved folder, a changed import style).
    expect(found).toBeGreaterThanOrEqual(90);
    expect(floating).toEqual([]);
  });
});
