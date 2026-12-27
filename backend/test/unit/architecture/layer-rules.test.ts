// Proves each dependency-cruiser layer rule (design D7, SOFTWARE_ARCHITECTURE.md §8) fires on its own violation and
// nowhere else, by cruising the fixture tree in backend/test/fixtures/layers/src with
// layerRules("^backend/test/fixtures/layers/src/") from the repository's .dependency-cruiser.cjs.
//
// Each forbidden-pair fixture holds exactly one import, so it must produce exactly one violation. The cruise runs in a
// child process (see cruise-layers.mts for why).
import { execFile } from "node:child_process";
import { readdirSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import type { CruiseLayersOutput, CruiseViolation } from "./cruise-layers.mjs";

const REPO_ROOT: string = path.resolve(__dirname, "..", "..", "..", "..");
const FIXTURE_SRC = "backend/test/fixtures/layers/src";
const SRC_ROOT_PATTERN = "^backend/test/fixtures/layers/src/";
const RUNNER: string = path.join(__dirname, "cruise-layers.mts");
const TSX_CLI: string = require.resolve("tsx/cli");

type RuleName =
  | "domain-is-pure"
  | "application-no-infra"
  | "adapters-no-inbound"
  | "adapters-only-via-composition"
  | "no-circular";

interface ForbiddenCase {
  /** Fixture file, relative to FIXTURE_SRC. */
  readonly file: string;
  /** Imported fixture file (relative to FIXTURE_SRC) or bare package specifier. */
  readonly to: string;
  readonly rule: RuleName;
}

// One row per forbidden (from-layer, target) pair in the design's rules table.
const FORBIDDEN: readonly ForbiddenCase[] = [
  { file: "domain/imports-application.ts", to: "application/leaf.ts", rule: "domain-is-pure" },
  { file: "domain/imports-adapters.ts", to: "adapters/leaf.ts", rule: "domain-is-pure" },
  { file: "domain/imports-entrypoints.ts", to: "entrypoints/leaf.ts", rule: "domain-is-pure" },
  { file: "domain/imports-composition.ts", to: "composition/leaf.ts", rule: "domain-is-pure" },
  { file: "domain/imports-config.ts", to: "config/leaf.ts", rule: "domain-is-pure" },
  { file: "domain/imports-aws-sdk.ts", to: "@aws-sdk/client-dynamodb", rule: "domain-is-pure" },
  { file: "domain/imports-powertools.ts", to: "@aws-lambda-powertools/logger", rule: "domain-is-pure" },
  { file: "application/imports-adapters.ts", to: "adapters/leaf.ts", rule: "application-no-infra" },
  { file: "application/imports-entrypoints.ts", to: "entrypoints/leaf.ts", rule: "application-no-infra" },
  { file: "application/imports-composition.ts", to: "composition/leaf.ts", rule: "application-no-infra" },
  { file: "application/imports-aws-sdk.ts", to: "@aws-sdk/client-dynamodb", rule: "application-no-infra" },
  { file: "adapters/imports-entrypoints.ts", to: "entrypoints/leaf.ts", rule: "adapters-no-inbound" },
  { file: "adapters/imports-composition.ts", to: "composition/leaf.ts", rule: "adapters-no-inbound" },
  { file: "entrypoints/imports-adapters.ts", to: "adapters/leaf.ts", rule: "adapters-only-via-composition" },
];

// a.ts and b.ts import each other inside domain/. dependency-cruiser reports a cycle once, from whichever member it
// visits first, so the test checks the pair rather than a fixed direction.
const CIRCULAR: readonly string[] = ["domain/cycle/a.ts", "domain/cycle/b.ts"];

// Files whose imports all follow the rules: same-layer and inward imports, SDK and Powertools where permitted, and
// the entrypoints → adapters/dynamodb/streams exception.
const ALLOWED: readonly string[] = [
  "domain/leaf.ts",
  "domain/allowed.ts",
  "application/leaf.ts",
  "application/allowed.ts",
  "adapters/leaf.ts",
  "adapters/allowed.ts",
  "adapters/dynamodb/streams/leaf.ts",
  "entrypoints/leaf.ts",
  "entrypoints/allowed.ts",
  "entrypoints/imports-streams.ts",
  "composition/leaf.ts",
  "composition/allowed.ts",
  "config/leaf.ts",
  "config/allowed.ts",
];

// The packages the fixtures import. S01 had them uninstalled (so the bare-specifier half of the package rules was
// tested); S02 installs them as backend dependencies (D16), so they now resolve into node_modules. Either way the
// rule must fire, so the test accepts both forms (S02 task 1.2).
const FIXTURE_PACKAGES: readonly string[] = ["@aws-lambda-powertools/logger", "@aws-sdk/client-dynamodb"];

// A resolved package path such as node_modules/@aws-sdk/client-dynamodb/dist-cjs/index.js → @aws-sdk/client-dynamodb.
const NODE_MODULES_PACKAGE = /(?:^|\/)node_modules\/((?:@[^/]+\/)?[^/]+)\//;

const runCruise = async (): Promise<CruiseLayersOutput> => {
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [TSX_CLI, RUNNER, SRC_ROOT_PATTERN, FIXTURE_SRC],
    { cwd: REPO_ROOT, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
  );
  return JSON.parse(stdout) as CruiseLayersOutput;
};

/** Repository-relative fixture path → path relative to FIXTURE_SRC; a resolved node_modules path → its package
 *  name; bare specifiers are returned unchanged. */
const relative = (source: string): string => {
  if (source.startsWith(`${FIXTURE_SRC}/`)) return source.slice(FIXTURE_SRC.length + 1);
  return NODE_MODULES_PACKAGE.exec(source)?.[1] ?? source;
};

const fixtureFilesOnDisk = (): string[] =>
  readdirSync(path.join(REPO_ROOT, FIXTURE_SRC), { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".ts"))
    .map((f) => f.split(path.sep).join("/"))
    .sort();

interface Found {
  readonly to: string;
  readonly rule: string;
  readonly severity: string;
}

describe("layer rules (.dependency-cruiser.cjs layerRules)", () => {
  let result: CruiseLayersOutput;

  const violationsFrom = (file: string): Found[] =>
    result.violations
      .filter((v: CruiseViolation) => relative(v.from) === file)
      .map((v: CruiseViolation) => ({ to: relative(v.to), rule: v.rule, severity: v.severity }));

  beforeAll(async () => {
    result = await runCruise();
  }, 60_000);

  describe("fixture tree", () => {
    it("lists every fixture file in exactly one of FORBIDDEN, CIRCULAR or ALLOWED", () => {
      const listed = [...FORBIDDEN.map((c) => c.file), ...CIRCULAR, ...ALLOWED];
      expect(new Set(listed).size).toBe(listed.length);
      expect([...listed].sort()).toEqual(fixtureFilesOnDisk());
    });

    it("cruises every fixture file and resolves every relative import", () => {
      const cruised = result.modules.map(relative);
      expect(cruised).toEqual(expect.arrayContaining(fixtureFilesOnDisk()));
      // Only the fixture packages may be unresolved (when not installed); a relative import never may.
      expect(result.unresolved.filter((s) => !FIXTURE_PACKAGES.includes(s))).toEqual([]);
    });
  });

  describe("R5.1–R5.4 each forbidden import produces exactly its rule's violation", () => {
    it.each(FORBIDDEN)("$file → $to: $rule", ({ file, to, rule }: ForbiddenCase) => {
      expect(violationsFrom(file)).toEqual([{ to, rule, severity: "error" }]);
    });
  });

  describe("R5.5 no-circular", () => {
    it("reports the a.ts ↔ b.ts cycle as exactly one no-circular error", () => {
      const found = CIRCULAR.flatMap((file) => violationsFrom(file).map((v) => ({ from: file, ...v })));
      expect(found).toHaveLength(1);
      const [violation] = found;
      expect(violation).toMatchObject({ rule: "no-circular", severity: "error" });
      expect([violation?.from, violation?.to].sort()).toEqual([...CIRCULAR]);
    });
  });

  describe("R5.6 allowed imports produce no violations", () => {
    it.each(ALLOWED)("%s", (file: string) => {
      expect(violationsFrom(file)).toEqual([]);
    });

    it("allows entrypoints to import adapters/dynamodb/streams", () => {
      expect(violationsFrom("entrypoints/imports-streams.ts")).toEqual([]);
    });

    it("reports no violation beyond the FORBIDDEN rows and the one cycle", () => {
      expect(result.violations).toHaveLength(FORBIDDEN.length + 1);
    });
  });
});
