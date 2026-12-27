// Property 4 (design Correctness Properties): each layer rule fires on its own violation and nowhere else.
// **Validates: Requirements 5.1, 5.2, 5.3, 5.4, 5.6**
//
// layer-rules.test.ts checks hand-written fixtures for the forbidden pairs. This test covers the whole input space
// instead: for every (from-layer, target) pair it generates a file with that one import, cruises all of them in one
// child process, and compares each file's violations with an oracle written from the design's rules table, not from
// .dependency-cruiser.cjs. Same-layer and inward imports are part of the table, so "nowhere else" is checked too.
//
// The fixtures are generated into a temporary folder under backend/test/fixtures/layers/, which tsc and ESLint
// already exclude, because the srcRoot patterns in layerRules are repository-relative.
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import type { CruiseLayersOutput, CruiseViolation } from "./cruise-layers.mjs";

const REPO_ROOT: string = path.resolve(__dirname, "..", "..", "..", "..");
const FIXTURES_PARENT = "backend/test/fixtures/layers";
const RUNNER: string = path.join(__dirname, "cruise-layers.mts");
const TSX_CLI: string = require.resolve("tsx/cli");

type RuleName =
  | "domain-is-pure"
  | "application-no-infra"
  | "adapters-no-inbound"
  | "adapters-only-via-composition";

// adapters/dynamodb/streams is listed as its own layer because it is the one exception in adapters-only-via-composition.
const LAYERS = [
  "domain",
  "application",
  "adapters",
  "adapters/dynamodb/streams",
  "entrypoints",
  "composition",
  "config",
] as const;
type Layer = (typeof LAYERS)[number];

const PACKAGES = ["@aws-sdk/client-dynamodb", "@aws-lambda-powertools/logger"] as const;
type Package = (typeof PACKAGES)[number];

type Target = Layer | Package;
const TARGETS: readonly Target[] = [...LAYERS, ...PACKAGES];

const isPackage = (target: Target): target is Package => (PACKAGES as readonly string[]).includes(target);

// S02 installs PACKAGES as backend dependencies (D16), so dependency-cruiser reports a resolved path such as
// node_modules/@aws-sdk/client-dynamodb/dist-cjs/index.js instead of the bare specifier. The rules match both forms;
// the oracle compares package names (S02 task 1.2).
const NODE_MODULES_PACKAGE = /(?:^|\/)node_modules\/((?:@[^/]+\/)?[^/]+)\//;

/** True when `layer` is `parent` or a folder inside it (adapters/dynamodb/streams is inside adapters). */
const within = (layer: Layer, parent: Layer): boolean => layer === parent || layer.startsWith(`${parent}/`);

/** The design's rules table (Components and Interfaces, `.dependency-cruiser.cjs`) as a pure function. */
const expectedRule = (from: Layer, to: Target): RuleName | undefined => {
  if (within(from, "domain")) {
    return to === "domain" ? undefined : "domain-is-pure";
  }
  if (within(from, "application")) {
    const forbidden =
      to === "@aws-sdk/client-dynamodb" ||
      (!isPackage(to) && (within(to, "adapters") || to === "entrypoints" || to === "composition"));
    return forbidden ? "application-no-infra" : undefined;
  }
  if (within(from, "adapters")) {
    return to === "entrypoints" || to === "composition" ? "adapters-no-inbound" : undefined;
  }
  if (from === "entrypoints") {
    return to === "adapters" ? "adapters-only-via-composition" : undefined;
  }
  return undefined; // composition and config may import anything
};

interface Pair {
  readonly from: Layer;
  readonly to: Target;
  /** Generated file, relative to the generated src root. */
  readonly file: string;
  /** What the import resolves to, relative to the generated src root, or the bare package specifier. */
  readonly resolved: string;
  readonly specifier: string;
  readonly rule: RuleName | undefined;
}

const leafOf = (layer: Layer): string => `${layer}/leaf.ts`;
const slug = (target: Target): string => target.replace(/^@/, "").replace(/\//g, "-");

const PAIRS: readonly Pair[] = LAYERS.flatMap((from) =>
  TARGETS.map((to): Pair => {
    const file = `${from}/imports-${slug(to)}.ts`;
    let specifier: string = to;
    if (!isPackage(to)) {
      // NodeNext style: relative, with a .js ending that resolves to the .ts source.
      const rel = path.posix.relative(from, leafOf(to)).replace(/\.ts$/, ".js");
      specifier = rel.startsWith(".") ? rel : `./${rel}`;
    }
    return { from, to, file, resolved: isPackage(to) ? to : leafOf(to), specifier, rule: expectedRule(from, to) };
  }),
);

interface Found {
  readonly to: string;
  readonly rule: string;
  readonly severity: string;
}

describe("Property 4: each layer rule fires on its own violation and nowhere else (R5.1–R5.4, R5.6)", () => {
  let generatedDir: string;
  let srcRel: string;
  let result: CruiseLayersOutput;

  const relative = (source: string): string => {
    if (source.startsWith(`${srcRel}/`)) return source.slice(srcRel.length + 1);
    return NODE_MODULES_PACKAGE.exec(source)?.[1] ?? source;
  };

  const violationsFrom = (file: string): Found[] =>
    result.violations
      .filter((v: CruiseViolation) => relative(v.from) === file)
      .map((v: CruiseViolation) => ({ to: relative(v.to), rule: v.rule, severity: v.severity }));

  beforeAll(async () => {
    generatedDir = mkdtempSync(path.join(REPO_ROOT, FIXTURES_PARENT, "generated-"));
    const srcDir = path.join(generatedDir, "src");
    srcRel = path.relative(REPO_ROOT, srcDir).split(path.sep).join("/");

    const write = (file: string, text: string): void => {
      const target = path.join(srcDir, file);
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, text);
    };
    for (const layer of LAYERS) {
      write(leafOf(layer), `export const leaf = "${layer}";\n`);
    }
    for (const pair of PAIRS) {
      write(pair.file, `import * as target from "${pair.specifier}";\nexport const value = target;\n`);
    }

    // mkdtemp suffixes are alphanumeric, so the path needs no regex escaping.
    const { stdout } = await promisify(execFile)(process.execPath, [TSX_CLI, RUNNER, `^${srcRel}/`, srcRel], {
      cwd: REPO_ROOT,
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
    });
    result = JSON.parse(stdout) as CruiseLayersOutput;
  }, 60_000);

  afterAll(() => {
    if (generatedDir !== undefined) {
      rmSync(generatedDir, { recursive: true, force: true });
    }
  });

  describe("generated table", () => {
    it("has one pair per (from-layer, target) and exercises every import rule", () => {
      expect(PAIRS).toHaveLength(LAYERS.length * TARGETS.length);
      const rules = new Set(PAIRS.map((p) => p.rule).filter((r) => r !== undefined));
      expect([...rules].sort()).toEqual([
        "adapters-no-inbound",
        "adapters-only-via-composition",
        "application-no-infra",
        "domain-is-pure",
      ]);
    });

    it("cruises every generated file and resolves every relative import", () => {
      const cruised = result.modules.map(relative);
      expect(cruised).toEqual(expect.arrayContaining([...LAYERS.map(leafOf), ...PAIRS.map((p) => p.file)]));
      // Only PACKAGES may be unresolved (when not installed); a relative import never may.
      expect(result.unresolved.filter((s) => !isPackage(s as Target))).toEqual([]);
    });
  });

  describe("every pair produces exactly the oracle's rule, or no violation", () => {
    it.each(PAIRS)("$from → $to: $rule", ({ file, resolved, rule }: Pair) => {
      const expected: Found[] = rule === undefined ? [] : [{ to: resolved, rule, severity: "error" }];
      expect(violationsFrom(file)).toEqual(expected);
    });

    it("reports no violation outside the oracle's forbidden pairs (no stray no-circular)", () => {
      const forbidden = PAIRS.filter((p) => p.rule !== undefined);
      expect(result.violations).toHaveLength(forbidden.length);
    });
  });
});
