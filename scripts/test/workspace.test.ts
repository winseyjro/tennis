// Workspace layout checks for Requirement 2 (design D2, D3, D4, D20), plus the S02 dependency list (S02 R10.7, D16).
// S07 extends the dependency list and gives the api-contracts entry its schema checks (S07 R10.1, R10.6, R15.6).
// S02 D26 removed the S01 check that backend/src held no source files: S02 adds the first production code.
// Task 9.2 extends EXPECTED_ROOT_SCRIPTS with the remaining root scripts. Keep the lists here as the single place to
// change.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

const REPO_ROOT: string = path.resolve(__dirname, "..", "..");
const BASE_TSCONFIG: string = path.join(REPO_ROOT, "tsconfig.base.json");

const EXPECTED_WORKSPACES: readonly string[] = ["backend", "infrastructure", "packages/*"];
const EXPECTED_ROOT_SCRIPTS: readonly string[] = [
  "build",
  "test",
  "test:unit",
  "test:integration",
  "lint",
  "synth",
  "verify",
  // S02 D34 / R19.1: the on-demand dev trigger. It is not a verify step, because it needs AWS credentials.
  "trigger:dev",
];

// TypeScript projects that are not npm workspaces but must still share the base config.
const EXTRA_TS_PROJECTS: readonly string[] = ["scripts"];

const BACKEND_FOLDERS: readonly string[] = [
  "src/domain",
  "src/application",
  "src/adapters",
  "src/entrypoints",
  "src/composition",
  "src/config",
  "test/unit",
  "test/integration",
  "test/contract",
  "test/fakes",
  "test/fixtures",
];

// S02 design D16, plus S07 R15.6. Versions are checked for exactness, not pinned here, so a later bump doesn't need a
// test edit. The workspace link `@tennis/api-contracts` is pinned to "0.0.0", which passes the exact-pin check.
const BACKEND_RUNTIME_DEPENDENCIES: readonly string[] = [
  "@aws-sdk/client-dynamodb",
  "@aws-sdk/lib-dynamodb",
  "@aws-sdk/util-dynamodb",
  "@aws-sdk/client-sqs",
  // S06 R15.12: the notifier's email sender.
  "@aws-sdk/client-sesv2",
  "@aws-lambda-powertools/logger",
  "@aws-lambda-powertools/batch",
  "zod",
  // S07: the HTTP Router for the API handlers, and the shared request and response schemas.
  "@aws-lambda-powertools/event-handler",
  "@tennis/api-contracts",
];

// S07 R10.1: the api-contracts entry's run-time exports (types vanish at run time).
const API_CONTRACTS_EXPORTS: readonly string[] = [
  "ROUTES",
  "DayTimeWindowBody",
  "PreferencesBody",
  "DayTimeWindowView",
  "PreferencesResponse",
  "NotificationSlot",
  "NotificationView",
  "NotificationsResponse",
  "NotificationsQuery",
  "ErrorResponse",
];

// The root devDependencies as S01 left them; S02 may add only S02_ROOT_DEV_DEPENDENCIES (R10.7).
const S01_ROOT_DEV_DEPENDENCIES: readonly string[] = [
  "@eslint/js",
  "@types/jest",
  "@types/node",
  "dependency-cruiser",
  "eslint",
  "eslint-plugin-awscdk",
  "jest",
  "ts-jest",
  "tsx",
  "typescript",
  "typescript-eslint",
];
const S02_ROOT_DEV_DEPENDENCIES: readonly string[] = ["@types/aws-lambda", "fast-check"];

interface PackageJson {
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly devDependencies?: Readonly<Record<string, string>>;
}

interface RootPackageJson {
  readonly workspaces?: readonly string[];
  readonly scripts?: Readonly<Record<string, string>>;
}

interface TsConfigJson {
  readonly extends?: string | readonly string[];
  readonly compilerOptions?: Readonly<Record<string, unknown>>;
}

function readRootPackageJson(): RootPackageJson {
  return JSON.parse(readFileSync(path.join(REPO_ROOT, "package.json"), "utf8")) as RootPackageJson;
}

// tsconfig files may contain comments and trailing commas, so parse them the way tsc does.
function readTsConfig(file: string): TsConfigJson {
  const result = ts.readConfigFile(file, ts.sys.readFile);
  if (result.error !== undefined) {
    throw new Error(`${file}: ${ts.flattenDiagnosticMessageText(result.error.messageText, "\n")}`);
  }
  return result.config as TsConfigJson;
}

// Expands the workspace patterns npm supports here: plain paths and a trailing "/*".
function workspaceDirs(patterns: readonly string[]): string[] {
  const dirs: string[] = [];
  for (const pattern of patterns) {
    if (pattern.endsWith("/*")) {
      const parent = path.join(REPO_ROOT, pattern.slice(0, -2));
      if (!existsSync(parent)) continue;
      for (const entry of readdirSync(parent, { withFileTypes: true })) {
        if (entry.isDirectory() && existsSync(path.join(parent, entry.name, "package.json"))) {
          dirs.push(path.posix.join(pattern.slice(0, -2), entry.name));
        }
      }
    } else {
      dirs.push(pattern);
    }
  }
  return dirs.sort();
}

function readPackageJson(file: string): PackageJson {
  return JSON.parse(readFileSync(file, "utf8")) as PackageJson;
}

// An exact pin is a plain x.y.z (optionally with a prerelease tag); ranges, tags and URLs are reported.
const EXACT_VERSION: RegExp = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;

function notExact(dependencies: Readonly<Record<string, string>>): string[] {
  return Object.entries(dependencies)
    .filter(([, version]) => !EXACT_VERSION.test(version))
    .map(([name, version]) => `${name}@${version}`);
}

// `git check-ignore` exits 0 when ignored, 1 when not. --no-index tests the rules even for untracked paths.
function isGitIgnored(relativePath: string): boolean {
  const result = spawnSync("git", ["check-ignore", "--quiet", "--no-index", relativePath], { cwd: REPO_ROOT });
  if (result.status !== 0 && result.status !== 1) {
    throw new Error(`git check-ignore failed for ${relativePath}: ${result.stderr.toString()}`);
  }
  return result.status === 0;
}

describe("R2.1 npm workspaces", () => {
  const workspaces: readonly string[] = readRootPackageJson().workspaces ?? [];

  it("declares exactly the expected workspaces", () => {
    expect([...workspaces].sort()).toEqual([...EXPECTED_WORKSPACES].sort());
  });

  it("does not include legacy/", () => {
    expect(workspaces.filter((w) => w === "legacy" || w.startsWith("legacy/"))).toEqual([]);
    expect(workspaceDirs(workspaces).filter((d) => d.startsWith("legacy"))).toEqual([]);
  });

  it("resolves to the backend, infrastructure and api-contracts packages", () => {
    expect(workspaceDirs(workspaces)).toEqual(
      expect.arrayContaining(["backend", "infrastructure", "packages/api-contracts"]),
    );
  });
});

describe("R2.2 root lockfile tracked", () => {
  it("does not ignore the root package-lock.json", () => {
    expect(isGitIgnored("package-lock.json")).toBe(false);
  });
});

describe("R2.3 cdk.context.json tracked", () => {
  it("does not ignore infrastructure/cdk.context.json", () => {
    expect(isGitIgnored("infrastructure/cdk.context.json")).toBe(false);
  });
});

describe("R2.4 tsconfig base", () => {
  it("is strict and targets ES2022", () => {
    const options = readTsConfig(BASE_TSCONFIG).compilerOptions ?? {};
    expect(options["strict"]).toBe(true);
    expect(String(options["target"]).toLowerCase()).toBe("es2022");
  });

  // Evaluated at collection time; R2.1 "resolves to" guards against this list silently missing the workspaces.
  const projects: readonly string[] = [
    ...workspaceDirs(readRootPackageJson().workspaces ?? []),
    ...EXTRA_TS_PROJECTS,
  ];

  it.each(projects)("%s/tsconfig.json extends tsconfig.base.json", (project: string) => {
    const file = path.join(REPO_ROOT, project, "tsconfig.json");
    const extendsValue = readTsConfig(file).extends;
    const parents = extendsValue === undefined ? [] : [extendsValue].flat();
    expect(parents.map((p) => path.resolve(path.dirname(file), p))).toContain(BASE_TSCONFIG);
  });
});

describe("R2.5 backend layout", () => {
  const backend: string = path.join(REPO_ROOT, "backend");

  it.each(BACKEND_FOLDERS)("has folder backend/%s", (folder: string) => {
    const dir = path.join(backend, folder);
    expect(existsSync(dir) && statSync(dir).isDirectory()).toBe(true);
  });

});

describe("R10.7 runtime and dev dependencies", () => {
  const backendPackage: PackageJson = readPackageJson(path.join(REPO_ROOT, "backend", "package.json"));
  const rootPackage: PackageJson = readPackageJson(path.join(REPO_ROOT, "package.json"));

  it("backend declares exactly the D16 runtime dependencies", () => {
    expect(Object.keys(backendPackage.dependencies ?? {}).sort()).toEqual([...BACKEND_RUNTIME_DEPENDENCIES].sort());
  });

  it("pins every backend runtime dependency to an exact version", () => {
    expect(notExact(backendPackage.dependencies ?? {})).toEqual([]);
  });

  it("root adds only @types/aws-lambda and fast-check to the S01 devDependencies", () => {
    expect(Object.keys(rootPackage.devDependencies ?? {}).sort()).toEqual(
      [...S01_ROOT_DEV_DEPENDENCIES, ...S02_ROOT_DEV_DEPENDENCIES].sort(),
    );
  });

  it("pins every root devDependency to an exact version", () => {
    expect(notExact(rootPackage.devDependencies ?? {})).toEqual([]);
  });

  it("root declares no runtime dependencies", () => {
    // Lambda code is bundled from backend/, so a root runtime dependency would be unused or a misplaced install.
    expect(rootPackage.dependencies ?? {}).toEqual({});
  });
});

describe("R2.6 api-contracts entry module", () => {
  const entry: string = path.join(REPO_ROOT, "packages", "api-contracts", "src", "index.ts");

  it("exists", () => {
    expect(existsSync(entry)).toBe(true);
  });

  // S07 replaced the S01 cases "exports no values" and "contains only an empty export statement": the package now
  // holds the API schemas (design "Existing tests that change").
  it("S07 R10.1 exports exactly ROUTES and the nine schemas", () => {
    const moduleExports = jest.requireActual<Record<string, unknown>>(entry);
    expect(Object.keys(moduleExports).sort()).toEqual([...API_CONTRACTS_EXPORTS].sort());
  });

  it("S07 R10.6 the entry and its modules import only zod and files under src/", () => {
    const srcDir = path.dirname(entry);
    const files = readdirSync(srcDir, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts"));
    const violations: string[] = [];
    for (const file of files) {
      const absolute = path.join(srcDir, file);
      for (const { fileName } of ts.preProcessFile(readFileSync(absolute, "utf8"), true, true).importedFiles) {
        const target = path.relative(srcDir, path.resolve(path.dirname(absolute), fileName));
        const ownFile = fileName.startsWith(".") && target !== "" && !target.startsWith("..");
        if (fileName !== "zod" && !ownFile) violations.push(`${file}: ${fileName}`);
      }
    }
    expect(violations).toEqual([]);
  });
});

describe("R2.7 root scripts", () => {
  const scripts: Readonly<Record<string, string>> = readRootPackageJson().scripts ?? {};

  it.each(EXPECTED_ROOT_SCRIPTS)("defines a non-empty %s script", (name: string) => {
    expect(scripts[name]?.trim() ?? "").not.toBe("");
  });
});

describe("R19.1 trigger:dev script", () => {
  it("runs scripts/trigger-dev.ts with tsx", () => {
    expect(readRootPackageJson().scripts?.["trigger:dev"]).toBe("tsx scripts/trigger-dev.ts");
  });
});
