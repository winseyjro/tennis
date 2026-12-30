// S10 frontend layer rules (design "Layer rules", Requirements 5.6 to 5.10 and 6.1).
//
// The dependency-cruiser half cruises the fixture tree in frontend/test/fixtures/layers/src with
// frontendRules("^frontend/test/fixtures/layers/src/") from the repository's .dependency-cruiser.cjs, the same way
// layer-rules.test.ts checks layerRules for the backend. Each forbidden fixture holds exactly one import, so it must
// produce exactly one violation, named after its rule. The cruise runs in a child process (see cruise-layers.mts).
//
// R5.10 (`fetch` only in lib/api/ and config/) can't be a dependency-cruiser rule, because `fetch` is a global and
// not an import, so it is an ESLint rule: the calls-fetch.ts fixtures are linted as if they sat at the same path
// under frontend/src/. The fixture folder itself is ESLint-ignored.
//
// Resolution facts the rules have to allow for, seen in the cruise output: `node:fs` is reported as the core module
// `fs`, and `@tennis/api-contracts` resolves through its workspace symlink to packages/api-contracts/src/index.ts.
import { execFile, spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import type { CruiseLayersOutput, CruiseViolation } from "./cruise-layers.mjs";

const REPO_ROOT: string = path.resolve(__dirname, "..", "..", "..", "..");
const FIXTURE_SRC = "frontend/test/fixtures/layers/src";
const SRC_ROOT_PATTERN = "^frontend/test/fixtures/layers/src/";
const RUNNER: string = path.join(__dirname, "cruise-layers.mts");
const TSX_CLI: string = require.resolve("tsx/cli");

type RuleName =
  | "frontend-ui-is-standalone"
  | "frontend-model-is-pure"
  | "frontend-no-cross-feature"
  | "frontend-no-server-code"
  | "frontend-auth-library-only-in-lib-auth"
  | "frontend-lib-auth-packages";

interface ForbiddenCase {
  readonly requirement: string;
  /** Fixture file, relative to FIXTURE_SRC. */
  readonly file: string;
  /** Imported fixture file (relative to FIXTURE_SRC), repository-relative file outside it, or package name. */
  readonly to: string;
  readonly rule: RuleName;
}

// One row per clause of R5.6 to R5.9 and R6.1.
const FORBIDDEN: readonly ForbiddenCase[] = [
  { requirement: "R5.6", file: "ui/imports-lib.ts", to: "lib/format/leaf.ts", rule: "frontend-ui-is-standalone" },
  { requirement: "R5.7", file: "features/alerts/model/imports-react.ts", to: "react", rule: "frontend-model-is-pure" },
  {
    requirement: "R5.7",
    file: "features/alerts/model/imports-lib.ts",
    to: "lib/format/leaf.ts",
    rule: "frontend-model-is-pure",
  },
  { requirement: "R5.7", file: "features/alerts/model/imports-package.ts", to: "zod", rule: "frontend-model-is-pure" },
  {
    requirement: "R5.8",
    file: "features/home/imports-alerts.ts",
    to: "features/alerts/leaf.ts",
    rule: "frontend-no-cross-feature",
  },
  {
    requirement: "R5.9",
    file: "app/imports-backend.ts",
    to: "backend/test/fixtures/layers/src/domain/leaf.ts",
    rule: "frontend-no-server-code",
  },
  {
    requirement: "R5.9",
    file: "app/imports-infrastructure.ts",
    to: "infrastructure/test/fixtures/handler.ts",
    rule: "frontend-no-server-code",
  },
  { requirement: "R5.9", file: "app/imports-node.ts", to: "fs", rule: "frontend-no-server-code" },
  {
    requirement: "R6.1",
    file: "lib/api/imports-auth-library.ts",
    to: "amazon-cognito-identity-js",
    rule: "frontend-auth-library-only-in-lib-auth",
  },
  { requirement: "R6.1", file: "lib/auth/imports-package.ts", to: "zod", rule: "frontend-lib-auth-packages" },
];

// Files whose imports all follow the rules: own-folder imports, ui/ and features using packages, the model using
// @tennis/api-contracts, lib/auth/ using React and the Auth_Library, and app/ composing everything.
const ALLOWED: readonly string[] = [
  "app/allowed.ts",
  "config/calls-fetch.ts",
  "config/leaf.ts",
  "features/alerts/allowed.ts",
  "features/alerts/leaf.ts",
  "features/alerts/model/allowed.ts",
  "features/alerts/model/leaf.ts",
  "features/home/calls-fetch.ts",
  "features/home/leaf.ts",
  "lib/api/allowed.ts",
  "lib/api/calls-fetch.ts",
  "lib/auth/allowed.ts",
  "lib/auth/leaf.ts",
  "lib/format/leaf.ts",
  "ui/allowed.ts",
  "ui/leaf.ts",
];

// R5.10: linted as frontend/src/<file>. The rule ID is the ESLint rule that bans the global.
const FETCH_RULE = "no-restricted-globals";
const FETCH_FORBIDDEN: readonly string[] = ["features/home/calls-fetch.ts"];
const FETCH_ALLOWED: readonly string[] = ["lib/api/calls-fetch.ts", "config/calls-fetch.ts"];

// A resolved package path such as node_modules/react/index.js → react.
const NODE_MODULES_PACKAGE = /(?:^|\/)node_modules\/((?:@[^/]+\/)?[^/]+)\//;

/** Fixture path → path relative to FIXTURE_SRC; a resolved node_modules path → its package name; anything else
 *  (repository paths outside the fixtures, core modules) unchanged. */
const relative = (source: string): string => {
  if (source.startsWith(`${FIXTURE_SRC}/`)) return source.slice(FIXTURE_SRC.length + 1);
  return NODE_MODULES_PACKAGE.exec(source)?.[1] ?? source;
};

const fixtureFilesOnDisk = (): string[] =>
  readdirSync(path.join(REPO_ROOT, FIXTURE_SRC), { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".ts"))
    .map((f) => f.split(path.sep).join("/"))
    .sort();

interface DependencyCruiserConfig {
  readonly forbidden: readonly unknown[];
  readonly layerRules: (srcRoot: string) => unknown[];
  readonly frontendRules?: (srcRoot: string) => unknown[];
}

// eslint-disable-next-line @typescript-eslint/no-require-imports -- the config is CommonJS; this mirrors how depcruise loads it
const loadConfig = (): DependencyCruiserConfig => require(path.join(REPO_ROOT, ".dependency-cruiser.cjs"));

interface Found {
  readonly to: string;
  readonly rule: string;
  readonly severity: string;
}

describe("S10 frontend layer rules (.dependency-cruiser.cjs frontendRules)", () => {
  describe("fixture tree", () => {
    it("lists every fixture file in exactly one of FORBIDDEN or ALLOWED", () => {
      const listed = [...FORBIDDEN.map((c) => c.file), ...ALLOWED];
      expect(new Set(listed).size).toBe(listed.length);
      expect([...listed].sort()).toEqual(fixtureFilesOnDisk());
    });

    it("lists every calls-fetch fixture in exactly one of FETCH_FORBIDDEN or FETCH_ALLOWED", () => {
      const onDisk = fixtureFilesOnDisk().filter((f) => f.endsWith("/calls-fetch.ts"));
      expect([...FETCH_FORBIDDEN, ...FETCH_ALLOWED].sort()).toEqual(onDisk);
    });
  });

  describe("dependency-cruiser", () => {
    let result: CruiseLayersOutput;

    const violationsFrom = (file: string): Found[] =>
      result.violations
        .filter((v: CruiseViolation) => relative(v.from) === file)
        .map((v: CruiseViolation) => ({ to: relative(v.to), rule: v.rule, severity: v.severity }));

    beforeAll(async () => {
      const { stdout } = await promisify(execFile)(
        process.execPath,
        [TSX_CLI, RUNNER, "--rules=frontendRules", SRC_ROOT_PATTERN, FIXTURE_SRC],
        { cwd: REPO_ROOT, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
      );
      result = JSON.parse(stdout) as CruiseLayersOutput;
    }, 60_000);

    it("cruises every fixture file and resolves every import", () => {
      expect(result.modules.map(relative)).toEqual(expect.arrayContaining(fixtureFilesOnDisk()));
      expect(result.unresolved).toEqual([]);
    });

    describe("R5.6 to R5.9 and R6.1 each forbidden import produces exactly its rule's violation", () => {
      it.each(FORBIDDEN)("$requirement $file → $to: $rule", ({ file, to, rule }: ForbiddenCase) => {
        expect(violationsFrom(file)).toEqual([{ to, rule, severity: "error" }]);
      });
    });

    describe("allowed imports produce no violations", () => {
      it.each(ALLOWED)("%s", (file: string) => {
        expect(violationsFrom(file)).toEqual([]);
      });

      it("reports no violation beyond the FORBIDDEN rows", () => {
        expect(result.violations).toHaveLength(FORBIDDEN.length);
      });
    });
  });

  describe("R5.10 fetch only in lib/api/ and config/ (ESLint)", () => {
    let errors: Readonly<Record<string, readonly (string | null)[] | { readonly error: string }>>;

    // ESLint loads eslint.config.mjs with a native import(), which Jest's CommonJS runtime can't run, so the ESLint
    // Node API runs in a child process (as in scripts/test/lint.test.ts).
    const PROBE = `
import { ESLint } from "eslint";
let input = "";
process.stdin.setEncoding("utf8");
for await (const chunk of process.stdin) input += chunk;
const eslint = new ESLint({ cwd: process.cwd() });
const out = {};
for (const [name, { filePath, code }] of Object.entries(JSON.parse(input))) {
  try {
    const [r] = await eslint.lintText(code, { filePath });
    out[name] = r.messages.filter((m) => m.severity === 2).map((m) => m.ruleId);
  } catch (e) {
    out[name] = { error: (e && e.message) || String(e) };
  }
}
process.stdout.write(JSON.stringify(out));
`;

    beforeAll(() => {
      const input = Object.fromEntries(
        [...FETCH_FORBIDDEN, ...FETCH_ALLOWED].map((file) => [
          file,
          {
            filePath: path.join(REPO_ROOT, "frontend", "src", file),
            code: readFileSync(path.join(REPO_ROOT, FIXTURE_SRC, file), "utf8"),
          },
        ]),
      );
      const child = spawnSync(process.execPath, ["--input-type=module", "-e", PROBE], {
        cwd: REPO_ROOT,
        input: JSON.stringify(input),
        encoding: "utf8",
      });
      if (child.status !== 0) throw new Error(`ESLint probe exited with ${String(child.status)}:\n${child.stderr}`);
      errors = JSON.parse(child.stdout) as typeof errors;
    }, 60_000);

    const errorsFor = (file: string): readonly (string | null)[] => {
      const found = errors[file];
      if (found === undefined) throw new Error(`${file} was not linted`);
      if (!Array.isArray(found)) throw new Error(`ESLint failed for ${file}: ${(found as { error: string }).error}`);
      return found;
    };

    it.each(FETCH_FORBIDDEN)(`reports ${FETCH_RULE} for a fetch call in frontend/src/%s`, (file: string) => {
      expect(errorsFor(file)).toEqual([FETCH_RULE]);
    });

    it.each(FETCH_ALLOWED)("reports nothing for a fetch call in frontend/src/%s", (file: string) => {
      expect(errorsFor(file)).toEqual([]);
    });
  });

  describe("R5.3 the root config applies both rule sets", () => {
    it("keeps the backend rules on backend/src unchanged", () => {
      const config = loadConfig();
      expect(config.forbidden).toEqual(expect.arrayContaining(config.layerRules("^backend/src/")));
    });

    it("adds the frontend rules on frontend/src and nothing else", () => {
      const config = loadConfig();
      expect(typeof config.frontendRules).toBe("function");
      const frontend = config.frontendRules?.("^frontend/src/") ?? [];
      expect(frontend.length).toBeGreaterThan(0);
      expect(config.forbidden).toEqual(expect.arrayContaining(frontend));
      expect(config.forbidden).toHaveLength(config.layerRules("^backend/src/").length + frontend.length);
    });
  });
});
