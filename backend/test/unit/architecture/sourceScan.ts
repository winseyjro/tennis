// Source-scan helpers for the layout tests (8.3, R10.1 and R10.3–R10.6). Each file is parsed with the TypeScript
// compiler, so comments and strings never count as imports or process.env reads, as in the infrastructure R7.3 scan.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import * as ts from "typescript";

export const SRC_ROOT: string = path.resolve(__dirname, "..", "..", "..", "src");

/** One name brought in by an import. `typeOnly` is true for `import type { X }` and `import { type X }`. */
export interface ImportedName {
  readonly name: string;
  readonly typeOnly: boolean;
}

export interface ModuleImport {
  /** The specifier resolved against SRC_ROOT ("entrypoints/shared/observability"), or the bare package specifier. */
  readonly target: string;
  readonly line: number;
  /** True when nothing from the module exists at run time (`import type`, or every named binding is `type`). */
  readonly typeOnly: boolean;
  /** Named, default and namespace bindings. Empty for a side-effect import, require() or import(). */
  readonly names: readonly ImportedName[];
}

/** Every .ts file under SRC_ROOT, as a path relative to it ("config/env.ts"), sorted. */
export function srcFiles(): string[] {
  return readdirSync(SRC_ROOT, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".ts"))
    .map((entry) => path.relative(SRC_ROOT, path.join(entry.parentPath, entry.name)))
    .sort();
}

export function readSrc(relativePath: string): string {
  return readFileSync(path.join(SRC_ROOT, relativePath), "utf8");
}

/** A relative specifier as a path under SRC_ROOT without its extension; a package specifier unchanged. */
export function resolveTarget(fromRelative: string, specifier: string): string {
  if (!specifier.startsWith(".")) return specifier;
  const absolute: string = path.resolve(SRC_ROOT, path.dirname(fromRelative), specifier);
  return path.relative(SRC_ROOT, absolute).replace(/\.(js|ts|mjs|mts|cjs|cts)$/, "");
}

function parse(fileName: string, text: string): ts.SourceFile {
  return ts.createSourceFile(fileName, text, ts.ScriptTarget.ES2022, true);
}

function lineOf(source: ts.SourceFile, node: ts.Node): number {
  return source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
}

function clauseNames(clause: ts.ImportClause | undefined): ImportedName[] {
  if (clause === undefined) return [];
  const names: ImportedName[] = [];
  if (clause.name !== undefined) names.push({ name: "default", typeOnly: clause.isTypeOnly });
  const bindings: ts.NamedImportBindings | undefined = clause.namedBindings;
  if (bindings !== undefined && ts.isNamespaceImport(bindings)) names.push({ name: "*", typeOnly: clause.isTypeOnly });
  if (bindings !== undefined && ts.isNamedImports(bindings)) {
    for (const element of bindings.elements) {
      // `import { X as Y }`: the exported name is what identifies the definition.
      const name: string = (element.propertyName ?? element.name).text;
      names.push({ name, typeOnly: clause.isTypeOnly || element.isTypeOnly });
    }
  }
  return names;
}

/** Every import of `relativePath`: import declarations, export-from, import-equals, require() and import(). */
export function moduleImports(relativePath: string, text: string): ModuleImport[] {
  const source: ts.SourceFile = parse(relativePath, text);
  const found: ModuleImport[] = [];
  const add = (node: ts.Node, specifier: string, typeOnly: boolean, names: readonly ImportedName[]): void => {
    found.push({ target: resolveTarget(relativePath, specifier), line: lineOf(source, node), typeOnly, names });
  };
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const names: ImportedName[] = clauseNames(node.importClause);
      // A side-effect import (no clause) runs the module, so it is a value import.
      const typeOnly: boolean = names.length > 0 && names.every((n: ImportedName) => n.typeOnly);
      add(node, node.moduleSpecifier.text, typeOnly, names);
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause: ts.NamedExportBindings | undefined = node.exportClause;
      const names: ImportedName[] =
        clause !== undefined && ts.isNamedExports(clause)
          ? clause.elements.map((el: ts.ExportSpecifier) => ({
            name: (el.propertyName ?? el.name).text,
            typeOnly: node.isTypeOnly || el.isTypeOnly,
          }))
          : [{ name: "*", typeOnly: node.isTypeOnly }];
      add(node, node.moduleSpecifier.text, names.every((n: ImportedName) => n.typeOnly), names);
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference) &&
      ts.isStringLiteral(node.moduleReference.expression)
    ) {
      add(node, node.moduleReference.expression.text, node.isTypeOnly, []);
    } else if (ts.isCallExpression(node)) {
      const isRequire: boolean = ts.isIdentifier(node.expression) && node.expression.text === "require";
      const isDynamicImport: boolean = node.expression.kind === ts.SyntaxKind.ImportKeyword;
      const [arg] = node.arguments;
      if ((isRequire || isDynamicImport) && arg !== undefined && ts.isStringLiteralLike(arg)) {
        add(node, arg.text, false, []);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** Lines that read `process.env` (`process.env`, `process["env"]`, `globalThis.process.env`). */
export function processEnvLines(relativePath: string, text: string): number[] {
  const source: ts.SourceFile = parse(relativePath, text);
  const lines: number[] = [];
  const isProcess = (e: ts.Expression): boolean =>
    (ts.isIdentifier(e) && e.text === "process") || (ts.isPropertyAccessExpression(e) && e.name.text === "process");
  const visit = (node: ts.Node): void => {
    const hit: boolean =
      (ts.isPropertyAccessExpression(node) && node.name.text === "env" && isProcess(node.expression)) ||
      (ts.isElementAccessExpression(node) &&
        isProcess(node.expression) &&
        ts.isStringLiteralLike(node.argumentExpression) &&
        node.argumentExpression.text === "env");
    if (hit) lines.push(lineOf(source, node));
    ts.forEachChild(node, visit);
  };
  visit(source);
  return lines;
}

/** Every name a file declares, at any depth: variables, functions, classes, interfaces, type aliases and enums. */
export function declaredNames(relativePath: string, text: string): string[] {
  const source: ts.SourceFile = parse(relativePath, text);
  const names: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) names.push(node.name.text);
    else if (
      (ts.isFunctionDeclaration(node) ||
        ts.isClassDeclaration(node) ||
        ts.isInterfaceDeclaration(node) ||
        ts.isTypeAliasDeclaration(node) ||
        ts.isEnumDeclaration(node)) &&
      node.name !== undefined
    ) {
      names.push(node.name.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return names;
}

/**
 * The statements of an entry file other than its imports, each described in one line, so a test can require that an
 * entry is wiring only (D8): `export const handler = factory(...)` and nothing else.
 */
export function nonImportStatements(relativePath: string, text: string): string[] {
  const source: ts.SourceFile = parse(relativePath, text);
  return source.statements
    .filter((statement: ts.Statement) => !ts.isImportDeclaration(statement))
    .map((statement: ts.Statement) => describeStatement(statement));
}

function describeStatement(statement: ts.Statement): string {
  if (!ts.isVariableStatement(statement)) return ts.SyntaxKind[statement.kind];
  const exported: boolean = (statement.modifiers ?? []).some(
    (m: ts.ModifierLike) => m.kind === ts.SyntaxKind.ExportKeyword,
  );
  const isConst: boolean = (statement.declarationList.flags & ts.NodeFlags.Const) !== 0;
  const declarations: string[] = statement.declarationList.declarations.map((d: ts.VariableDeclaration) => {
    const name: string = ts.isIdentifier(d.name) ? d.name.text : "(pattern)";
    const init: ts.Expression | undefined = d.initializer;
    // Only "a call to a named function" matters; anything else is described generically, because ts.SyntaxKind
    // names are ambiguous (NumericLiteral prints as its alias FirstLiteralToken).
    const value: string =
      init !== undefined && ts.isCallExpression(init) && ts.isIdentifier(init.expression)
        ? `${init.expression.text}(…)`
        : init === undefined
          ? "(none)"
          : "(not a call)";
    return `${name} = ${value}`;
  });
  return `${exported ? "export " : ""}${isConst ? "const" : "let/var"} ${declarations.join(", ")}`;
}
