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

// S10 R4.1 adds `frontend` (S10 design "Existing tests that change").
const EXPECTED_WORKSPACES: readonly string[] = ["backend", "frontend", "infrastructure", "packages/*"];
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
  // S16 R4.3: the support inbox's Forwarder reads the raw message from S3.
  "@aws-sdk/client-s3",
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
  // S10 R1.4 adds the courts schemas (S10 design "Existing tests that change").
  "CourtView",
  "CourtsResponse",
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
// S10 R4.7 and R27.9: the root ESLint config lints the frontend with react-hooks (S10 design "Existing tests that
// change"; agreed in task 4.1).
const S10_ROOT_DEV_DEPENDENCIES: readonly string[] = ["eslint-plugin-react-hooks"];

// S10 task 4.2: the frontend's runtime dependencies (design D4, D29 and Confirmed facts). As for the backend, the
// names are checked here and the versions only for exactness. `@tennis/api-contracts` is the workspace link at "0.0.0".
// `zod` is declared directly for the Runtime_Config schema, at the version api-contracts uses (your decision, 7.2).
const FRONTEND_RUNTIME_DEPENDENCIES: readonly string[] = [
  "react",
  "react-dom",
  "react-router",
  "@tanstack/react-query",
  "react-aria-components",
  "amazon-cognito-identity-js",
  "@fontsource-variable/inter",
  "lucide-react",
  "@tennis/api-contracts",
  "zod",
];

// S10 R6.4: Amplify, AWS SDK clients and any other authentication, OIDC, JWT or SRP package. The Auth_Library is the
// one auth package the frontend may declare.
const AUTH_LIBRARY = "amazon-cognito-identity-js";
const FORBIDDEN_FRONTEND_PACKAGES: readonly RegExp[] = [
  /^aws-amplify$/,
  /^@aws-amplify\//,
  /^aws-sdk$/,
  /^@aws-sdk\/client-/,
  /srp/i,
  /cognito/i,
  /^@?auth0(\/|$)/,
  /^@auth\//,
  /^next-auth$/,
  /^@okta\//,
  /^@?firebase(\/|$)/,
  /^@supabase\//,
  /^@clerk\//,
  /^passport(-|$)/,
  /oidc/i,
  /^openid-client$/,
  /^jose$/,
  /^jsonwebtoken$/,
  /^jwt-decode$/,
  /^aws-jwt-verify$/,
];

function forbiddenFrontendPackages(names: readonly string[]): string[] {
  return names.filter((name) => name !== AUTH_LIBRARY && FORBIDDEN_FRONTEND_PACKAGES.some((p) => p.test(name)));
}

// S10 R6.2 (design D29): the only packages allowed in the Auth_Library's production tree. `tslib` is the approved
// non-AWS exception (Q-S4); `buffer`, `base64-js` and `ieee754` are installed but not shipped (R6.3 checks that).
const AUTH_TREE_ALLOWLIST: readonly RegExp[] = [
  /^amazon-cognito-identity-js$/,
  /^@aws-crypto\//,
  /^@aws-sdk\//,
  /^aws-jwt-verify$/,
  /^@smithy\//,
  /^tslib$/,
  /^buffer$/,
  /^base64-js$/,
  /^ieee754$/,
];

// The shape of `npm ls --json`: each node's dependencies are keyed by the installed name. `name` appears when an
// alias installs a package under another name, so both are checked.
interface NpmLsNode {
  readonly name?: string;
  readonly version?: string;
  readonly dependencies?: Readonly<Record<string, NpmLsNode>>;
}

// Every package (name@version) under each Auth_Library node, the library included. The whole tree is searched, so a
// second copy nested under another package is checked too.
function authLibraryTree(root: NpmLsNode): string[] {
  const found = new Set<string>();
  const collect = (key: string, node: NpmLsNode): void => {
    for (const name of new Set([key, node.name ?? key])) found.add(`${name}@${node.version ?? "?"}`);
    for (const [childKey, child] of Object.entries(node.dependencies ?? {})) collect(childKey, child);
  };
  const search = (node: NpmLsNode): void => {
    for (const [key, child] of Object.entries(node.dependencies ?? {})) {
      if (key === AUTH_LIBRARY || child.name === AUTH_LIBRARY) collect(key, child);
      else search(child);
    }
  };
  search(root);
  return [...found].sort();
}

function outsideAuthAllowlist(packages: readonly string[]): string[] {
  return packages.filter((p) => {
    const name = p.slice(0, p.lastIndexOf("@"));
    return !AUTH_TREE_ALLOWLIST.some((pattern) => pattern.test(name));
  });
}

// The task names `npm ls ... amazon-cognito-identity-js -w frontend`, but on npm 11 that filtered form prints only the
// path to the library, not its dependencies, so the check would pass vacuously. The unfiltered workspace tree holds
// the library's full subtree. npm ls reads the local tree only (no network).
function frontendProductionTree(): NpmLsNode {
  const result = spawnSync("npm", ["ls", "--all", "--omit=dev", "--json", "-w", "frontend"], {
    cwd: REPO_ROOT,
    encoding: "utf8",
  });
  if (result.status !== 0) throw new Error(`npm ls failed (${String(result.status)}): ${result.stderr}`);
  return JSON.parse(result.stdout) as NpmLsNode;
}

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

// The folders of the workspace packages npm itself resolves (`npm query` reads the local tree; no network).
function npmWorkspaceLocations(): string[] {
  const result = spawnSync("npm", ["query", ".workspace"], { cwd: REPO_ROOT, encoding: "utf8" });
  if (result.status !== 0) throw new Error(`npm query .workspace failed: ${result.stderr}`);
  const packages = JSON.parse(result.stdout) as readonly { readonly location?: string }[];
  return packages.map((p) => p.location ?? "").sort();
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

  // workspaceDirs keeps a plain pattern even when the folder is missing, so ask npm which packages it resolves.
  it("S10 R4.1 npm resolves the frontend package", () => {
    expect(npmWorkspaceLocations()).toContain("frontend");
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

  it("S10 R4.3 frontend/tsconfig.json uses ESNext, Bundler resolution, the DOM libs and react-jsx", () => {
    const options = readTsConfig(path.join(REPO_ROOT, "frontend", "tsconfig.json")).compilerOptions ?? {};
    const lib = (Array.isArray(options["lib"]) ? (options["lib"] as unknown[]) : []).map((l) => String(l).toLowerCase());
    expect({
      module: String(options["module"]).toLowerCase(),
      moduleResolution: String(options["moduleResolution"]).toLowerCase(),
      jsx: String(options["jsx"]).toLowerCase(),
    }).toEqual({ module: "esnext", moduleResolution: "bundler", jsx: "react-jsx" });
    expect(lib).toEqual(expect.arrayContaining(["dom", "dom.iterable"]));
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
      [...S01_ROOT_DEV_DEPENDENCIES, ...S02_ROOT_DEV_DEPENDENCIES, ...S10_ROOT_DEV_DEPENDENCIES].sort(),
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

describe("S10 frontend dependencies", () => {
  // Read inside each case: until the workspace exists, a read at collection time would fail every case in this file.
  const frontendPackage = (): PackageJson => readPackageJson(path.join(REPO_ROOT, "frontend", "package.json"));

  it("R4.1 pins every frontend dependency and devDependency to an exact version", () => {
    const { dependencies = {}, devDependencies = {} } = frontendPackage();
    expect([...notExact(dependencies), ...notExact(devDependencies)]).toEqual([]);
  });

  it("R6.4 declares exactly the approved runtime dependencies", () => {
    expect(Object.keys(frontendPackage().dependencies ?? {}).sort()).toEqual([...FRONTEND_RUNTIME_DEPENDENCIES].sort());
  });

  it("R6.4 links @tennis/api-contracts at 0.0.0", () => {
    expect(frontendPackage().dependencies?.["@tennis/api-contracts"]).toBe("0.0.0");
  });

  it("R6.4 declares no Amplify package, AWS SDK client or other auth package", () => {
    const { dependencies = {}, devDependencies = {} } = frontendPackage();
    expect(forbiddenFrontendPackages([...Object.keys(dependencies), ...Object.keys(devDependencies)])).toEqual([]);
  });

  // Guards the R6.4 case against passing vacuously if the patterns stop matching.
  it("R6.4 the forbidden patterns catch known auth packages and spare the Auth_Library", () => {
    const known = [
      "aws-amplify",
      "@aws-amplify/auth",
      "@aws-sdk/client-cognito-identity-provider",
      "cognito-srp-helper",
      "amazon-cognito-auth-js",
      "oidc-client-ts",
      "@auth0/auth0-react",
    ];
    expect(forbiddenFrontendPackages([...known, AUTH_LIBRARY, "react", "@tennis/api-contracts"])).toEqual(known);
  });

  describe("R6.2 Auth_Library production tree", () => {
    // One npm ls run for the cases below; read lazily so a missing workspace fails these cases, not the file.
    let tree: string[] | undefined;
    const installedAuthTree = (): string[] => (tree ??= authLibraryTree(frontendProductionTree()));

    it("contains only allowlisted packages", () => {
      expect(outsideAuthAllowlist(installedAuthTree())).toEqual([]);
    });

    // Guards the case above against passing vacuously on an empty or path-only tree: the library's known direct and
    // transitive dependencies must all be found.
    it("finds the Auth_Library and its known dependencies", () => {
      const names = new Set(installedAuthTree().map((p) => p.slice(0, p.lastIndexOf("@"))));
      expect([...names]).toEqual(
        expect.arrayContaining([AUTH_LIBRARY, "@aws-crypto/sha256-js", "aws-jwt-verify", "buffer", "tslib"]),
      );
    });

    it("rejects an outsider nested anywhere under the Auth_Library, and ignores packages outside it", () => {
      const synthetic: NpmLsNode = {
        dependencies: {
          "@tennis/frontend": {
            version: "0.0.0",
            dependencies: {
              react: { version: "19.3.1", dependencies: { scheduler: { version: "0.27.0" } } },
              [AUTH_LIBRARY]: {
                version: "10.1.0",
                dependencies: {
                  "@aws-crypto/sha256-js": {
                    version: "5.2.0",
                    dependencies: {
                      "@smithy/util-utf8": { version: "2.3.0", dependencies: { "left-pad": { version: "1.3.0" } } },
                      tslib: { version: "2.9.1" },
                    },
                  },
                  "js-cookie": { version: "3.0.5" },
                  // An alias: installed as `buffer`, but really another package.
                  buffer: { name: "evil-buffer", version: "1.0.0" },
                },
              },
            },
          },
        },
      };
      expect(outsideAuthAllowlist(authLibraryTree(synthetic))).toEqual([
        "evil-buffer@1.0.0",
        "js-cookie@3.0.5",
        "left-pad@1.3.0",
      ]);
    });

    it("rejects look-alike names that only share a prefix with an allowlisted package", () => {
      expect(
        outsideAuthAllowlist([
          "tslib-evil@1.0.0",
          "@aws-sdkx/types@1.0.0",
          "aws-crypto@1.0.0",
          "@smithy/types@4.21.0",
          "@aws-sdk/types@3.975.2",
        ]),
      ).toEqual(["tslib-evil@1.0.0", "@aws-sdkx/types@1.0.0", "aws-crypto@1.0.0"]);
    });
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

  it("S10 R4.3 build ends with tsc --noEmit -p frontend", () => {
    const commands = (scripts["build"] ?? "").split("&&").map((c) => c.trim().split(/\s+/).join(" "));
    expect(commands[commands.length - 1]).toBe("tsc --noEmit -p frontend");
  });
});

describe("R19.1 trigger:dev script", () => {
  it("runs scripts/trigger-dev.ts with tsx", () => {
    expect(readRootPackageJson().scripts?.["trigger:dev"]).toBe("tsx scripts/trigger-dev.ts");
  });
});
