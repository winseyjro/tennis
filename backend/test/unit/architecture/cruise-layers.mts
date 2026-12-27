// Child-process runner for layer-rules.test.ts. dependency-cruiser is ESM-only (its package exports have no
// "require" condition), and Jest's CommonJS runtime can't load ESM without --experimental-vm-modules, so the test
// runs cruise() here through tsx and reads the JSON this script prints.
//
// Usage: tsx cruise-layers.mts <srcRootPattern> <path...>   (paths relative to the repository root)
import { createRequire } from "node:module";
import path from "node:path";
import { cruise } from "dependency-cruiser";
import type { ICruiseResult, IForbiddenRuleType } from "dependency-cruiser";

export interface CruiseViolation {
  readonly from: string;
  readonly to: string;
  readonly rule: string;
  readonly severity: string;
}

export interface CruiseLayersOutput {
  /** Every module dependency-cruiser visited, as paths relative to the repository root or bare specifiers. */
  readonly modules: readonly string[];
  /** Specifiers that could not be resolved to a file. */
  readonly unresolved: readonly string[];
  readonly violations: readonly CruiseViolation[];
}

interface DependencyCruiserConfig {
  readonly layerRules: (srcRoot: string) => IForbiddenRuleType[];
}

const REPO_ROOT: string = path.resolve(import.meta.dirname, "..", "..", "..", "..");
const CONFIG_PATH: string = path.join(REPO_ROOT, ".dependency-cruiser.cjs");

const [srcRoot, ...targets] = process.argv.slice(2);
if (srcRoot === undefined || targets.length === 0) {
  throw new Error("usage: cruise-layers.mts <srcRootPattern> <path...>");
}

const config = createRequire(import.meta.url)(CONFIG_PATH) as DependencyCruiserConfig;

// cruise() resolves the given paths against process.cwd(), so run from the repository root; baseDir makes every
// reported path repository-relative, which is what the ^backend/... patterns in layerRules expect.
process.chdir(REPO_ROOT);
const reporterOutput = await cruise(targets, {
  baseDir: REPO_ROOT,
  validate: true,
  ruleSet: { forbidden: config.layerRules(srcRoot) },
  // As in .dependency-cruiser.cjs: an installed package is a leaf. Without this, once S02 installs the SDK and
  // Powertools, the cruise walks their internals and reports their subpath imports as unresolved.
  doNotFollow: { path: "(^|/)node_modules/" },
  // Type-only imports count: a domain type that names an adapter type is still a layer violation.
  tsPreCompilationDeps: true,
});

if (typeof reporterOutput.output === "string") {
  throw new Error("dependency-cruiser returned a string; expected the JSON cruise result");
}
const result: ICruiseResult = reporterOutput.output;

const output: CruiseLayersOutput = {
  modules: result.modules.map((m) => m.source),
  unresolved: result.modules.filter((m) => m.couldNotResolve === true).map((m) => m.source),
  violations: (result.summary.violations ?? []).map((v) => ({
    from: v.from,
    to: v.to,
    rule: v.rule.name,
    severity: v.rule.severity,
  })),
};

process.stdout.write(JSON.stringify(output));
