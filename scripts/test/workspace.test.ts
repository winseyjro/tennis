// Workspace layout checks for Requirement 2 (design D2, D3, D4, D20).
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

function listFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...listFiles(full));
    else files.push(full);
  }
  return files;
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

  it("has no production source files under backend/src", () => {
    const src = path.join(backend, "src");
    expect(existsSync(src)).toBe(true);
    const sources = listFiles(src)
      .filter((f) => /\.[cm]?[jt]s$/.test(f))
      .map((f) => path.relative(REPO_ROOT, f));
    expect(sources).toEqual([]);
  });
});

describe("R2.6 api-contracts entry module", () => {
  const entry: string = path.join(REPO_ROOT, "packages", "api-contracts", "src", "index.ts");

  it("exists", () => {
    expect(existsSync(entry)).toBe(true);
  });

  it("exports no values", () => {
    const moduleExports = jest.requireActual<Record<string, unknown>>(entry);
    expect(Object.keys(moduleExports)).toEqual([]);
  });

  it("contains only an empty export statement", () => {
    const code = readFileSync(entry, "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/.*$/gm, "")
      .trim();
    expect(code).toBe("export {};");
  });
});

describe("R2.7 root scripts", () => {
  const scripts: Readonly<Record<string, string>> = readRootPackageJson().scripts ?? {};

  it.each(EXPECTED_ROOT_SCRIPTS)("defines a non-empty %s script", (name: string) => {
    expect(scripts[name]?.trim() ?? "").not.toBe("");
  });
});
