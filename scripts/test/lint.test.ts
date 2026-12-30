// Lint configuration checks for Requirement 3 (design D5).
// Expected rules are read from the rule-set packages themselves, so a version bump that changes a recommended set
// doesn't need a test edit. A few representative rules are also pinned by name, so the checks can't pass vacuously if a
// package's export shape changes and the derived set comes back empty.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

const REPO_ROOT: string = path.resolve(__dirname, "..", "..");

type Severity = 0 | 1 | 2;
type RuleSeverities = Readonly<Record<string, Severity>>;

// Synthetic paths are fine: ESLint resolves config and ignores from the path alone.
const LINTED_FILES: readonly string[] = [
  "backend/src/domain/example.ts",
  "backend/test/unit/example.test.ts",
  "infrastructure/lib/example.ts",
  "infrastructure/bin/app.ts",
  "packages/api-contracts/src/index.ts",
  "scripts/verify.ts",
  "scripts/test/lint.test.ts",
];

const INFRASTRUCTURE_FILES: readonly string[] = [
  "infrastructure/lib/example.ts",
  "infrastructure/bin/app.ts",
  "infrastructure/test/example.test.ts",
];

const NON_INFRASTRUCTURE_FILES: readonly string[] = LINTED_FILES.filter((f) => !f.startsWith("infrastructure/"));

// S02 D10: backend/src may read process.env only under backend/src/config/.
const PROCESS_ENV_RESTRICTED_FILES: readonly string[] = ["backend/src/domain/x.ts", "backend/src/entrypoints/x.ts"];
const PROCESS_ENV_ALLOWED_FILES: readonly string[] = ["backend/src/config/env.ts"];

// S10 R4.7: the frontend's source, tests and Vite config.
const FRONTEND_FILES: readonly string[] = [
  "frontend/src/app/Example.tsx",
  "frontend/src/lib/example.ts",
  "frontend/test/example.test.tsx",
  "frontend/vite.config.ts",
];
const REPRESENTATIVE_REACT_HOOKS_RULES: RuleSeverities = {
  "react-hooks/rules-of-hooks": 2,
  "react-hooks/exhaustive-deps": 1,
};

// One or more paths per ignore pattern in D5.
const IGNORED_FILES: readonly string[] = [
  "legacy/infrastructure/lib/tennis-notifier-stack.ts",
  "legacy/lambda/src/index.ts",
  "cdk.out/example.ts",
  "infrastructure/cdk.out/asset.example/src/index.ts",
  "backend/dist/index.ts",
  "packages/api-contracts/dist/index.ts",
  "node_modules/example/index.ts",
  "backend/node_modules/example/index.ts",
  "coverage/lcov-report/example.ts",
  "docs/architecture/example.ts",
  "har/example.ts",
  "scripts/investigate-clubspark.ts",
  "scripts/investigate-example.ts",
  "backend/test/fixtures/layers/src/domain/example.ts",
];

// Stable members of the recommended sets as they apply to .ts files: typescript-eslint turns off the core rules that
// TypeScript already checks (no-undef, no-unused-vars) and replaces them with its own.
const REPRESENTATIVE_TS_RULES: RuleSeverities = {
  "no-debugger": 2,
  "no-undef": 0,
  "no-unused-vars": 0,
  "prefer-const": 2,
  "@typescript-eslint/no-unused-vars": 2,
  "@typescript-eslint/no-explicit-any": 2,
};

const REPRESENTATIVE_AWSCDK_RULES: RuleSeverities = {
  "awscdk/no-construct-stack-suffix": 2,
  "awscdk/require-passing-this": 2,
};

interface DerivedRules {
  readonly rules?: RuleSeverities;
  readonly error?: string;
}

interface FileResult {
  readonly ignored?: boolean;
  readonly rules?: RuleSeverities | null; // null: no config object matches the file
  // The raw no-restricted-properties entry ([severity, ...options]), kept because `rules` drops the options and the
  // S02 R10.1 check needs to see which property is restricted. null: the rule isn't configured for the file.
  readonly restrictedProperties?: unknown;
  readonly error?: string;
}

interface ProbeOutput {
  readonly expected: {
    readonly eslintJs: DerivedRules;
    readonly typescriptEslint: DerivedRules;
    readonly awscdk: DerivedRules;
  };
  readonly results: Readonly<Record<string, FileResult>>;
}

// ESLint loads eslint.config.mjs (and these packages) with a native dynamic import(), which Jest's CommonJS module
// system can't run without --experimental-vm-modules. So the ESLint Node API runs in a child Node process and
// reports back as JSON. Severities are normalised to 0/1/2 so "error", 2 and ["error", {...}] compare equal.
const PROBE = `
import { ESLint } from "eslint";
const input = await new Promise((resolve) => {
  let text = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk) => { text += chunk; });
  process.stdin.on("end", () => resolve(text));
});
const files = JSON.parse(input);
const message = (e) => (e && e.message) || String(e);
const severity = (value) => {
  const s = Array.isArray(value) ? value[0] : value;
  return s === "error" ? 2 : s === "warn" ? 1 : s === "off" ? 0 : Number(s);
};
const normalise = (rules) => Object.fromEntries(Object.entries(rules || {}).map(([k, v]) => [k, severity(v)]));
const derive = async (name, pick) => {
  try {
    const mod = await import(name);
    return { rules: pick(mod.default || mod) };
  } catch (e) {
    return { error: name + ": " + message(e) };
  }
};
const expected = {
  eslintJs: await derive("@eslint/js", (m) => normalise(m.configs.recommended.rules)),
  typescriptEslint: await derive("typescript-eslint", (m) =>
    Object.assign({}, ...m.configs.recommended.map((c) => normalise(c.rules)))),
  awscdk: await derive("eslint-plugin-awscdk", (m) => normalise(m.configs.recommended.rules)),
};
const eslint = new ESLint({ cwd: process.cwd() });
const results = {};
for (const file of files) {
  try {
    const ignored = await eslint.isPathIgnored(file);
    const config = await eslint.calculateConfigForFile(file);
    const restricted = config && config.rules ? config.rules["no-restricted-properties"] : undefined;
    results[file] = {
      ignored,
      rules: config ? normalise(config.rules) : null,
      restrictedProperties: restricted === undefined ? null : restricted,
    };
  } catch (e) {
    results[file] = { error: message(e) };
  }
}
process.stdout.write(JSON.stringify({ expected, results }));
`;

function runProbe(relativeFiles: readonly string[]): ProbeOutput {
  const absolute = relativeFiles.map((f) => path.join(REPO_ROOT, f));
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", PROBE], {
    cwd: REPO_ROOT,
    input: JSON.stringify(absolute),
    encoding: "utf8",
  });
  if (child.status !== 0) {
    throw new Error(`ESLint probe exited with ${String(child.status)}:\n${child.stderr}`);
  }
  const raw = JSON.parse(child.stdout) as ProbeOutput;
  const results: Record<string, FileResult> = {};
  for (const [file, result] of Object.entries(raw.results)) {
    results[path.relative(REPO_ROOT, file).split(path.sep).join("/")] = result;
  }
  return { expected: raw.expected, results };
}

let probe: ProbeOutput;

beforeAll(() => {
  probe = runProbe([
    ...new Set([
      ...LINTED_FILES,
      ...INFRASTRUCTURE_FILES,
      ...IGNORED_FILES,
      ...PROCESS_ENV_RESTRICTED_FILES,
      ...PROCESS_ENV_ALLOWED_FILES,
      ...FRONTEND_FILES,
    ]),
  ]);
}, 60_000);

function resultFor(file: string): FileResult {
  const result = probe.results[file];
  if (result === undefined) throw new Error(`${file} was not probed`);
  if (result.error !== undefined) throw new Error(`ESLint failed for ${file}: ${result.error}`);
  return result;
}

function rulesFor(file: string): RuleSeverities {
  const rules = resultFor(file).rules;
  if (rules === undefined || rules === null) throw new Error(`no ESLint config applies to ${file}`);
  return rules;
}

function derived(set: DerivedRules, name: string): RuleSeverities {
  if (set.error !== undefined) throw new Error(`cannot read the ${name} recommended rules: ${set.error}`);
  const rules = set.rules ?? {};
  if (Object.keys(rules).length === 0) throw new Error(`the ${name} recommended rule set is empty`);
  return rules;
}

function pick(rules: RuleSeverities, names: readonly string[]): Record<string, Severity | undefined> {
  return Object.fromEntries(names.map((name) => [name, rules[name]]));
}

describe("R3.1 recommended rules for backend, infrastructure, packages and scripts", () => {
  it("has a root eslint.config.mjs", () => {
    expect(existsSync(path.join(REPO_ROOT, "eslint.config.mjs"))).toBe(true);
  });

  describe.each(LINTED_FILES)("%s", (file: string) => {
    it("is not ignored", () => {
      expect(resultFor(file).ignored).toBe(false);
    });

    it("gets every @eslint/js and typescript-eslint recommended rule", () => {
      // Later sets override earlier ones, as in the flat config: typescript-eslint turns some core rules off for .ts.
      const expected: RuleSeverities = {
        ...derived(probe.expected.eslintJs, "@eslint/js"),
        ...derived(probe.expected.typescriptEslint, "typescript-eslint"),
      };
      expect(pick(rulesFor(file), Object.keys(expected))).toEqual(expected);
    });

    it("gets the representative recommended rules", () => {
      expect(pick(rulesFor(file), Object.keys(REPRESENTATIVE_TS_RULES))).toEqual(REPRESENTATIVE_TS_RULES);
    });
  });
});

describe("R3.2 eslint-plugin-awscdk only under infrastructure/", () => {
  describe.each(INFRASTRUCTURE_FILES)("%s", (file: string) => {
    it("gets every eslint-plugin-awscdk recommended rule", () => {
      const expected = derived(probe.expected.awscdk, "eslint-plugin-awscdk");
      expect(pick(rulesFor(file), Object.keys(expected))).toEqual(expected);
    });

    it("gets the representative awscdk rules", () => {
      expect(pick(rulesFor(file), Object.keys(REPRESENTATIVE_AWSCDK_RULES))).toEqual(REPRESENTATIVE_AWSCDK_RULES);
    });
  });

  it.each(NON_INFRASTRUCTURE_FILES)("enables no awscdk/* rule for %s", (file: string) => {
    const enabled = Object.entries(rulesFor(file))
      .filter(([name, severity]) => name.startsWith("awscdk/") && severity > 0)
      .map(([name]) => name);
    expect(enabled).toEqual([]);
  });
});

describe("R3.3 ignored paths", () => {
  it.each(IGNORED_FILES)("ignores %s", (file: string) => {
    expect(resultFor(file).ignored).toBe(true);
  });
});

interface RestrictedProperty {
  readonly object?: unknown;
  readonly property?: unknown;
}

// Severity of the no-restricted-properties rule for a file, and whether one of its options names process.env.
// ESLint's calculateConfigForFile returns the merged entry as [severity, ...options] (or a bare severity).
function processEnvRestriction(file: string): { readonly severity: Severity; readonly restrictsProcessEnv: boolean } {
  const raw = resultFor(file).restrictedProperties;
  if (raw === null || raw === undefined) return { severity: 0, restrictsProcessEnv: false };
  const [level, ...options] = Array.isArray(raw) ? (raw as unknown[]) : [raw];
  const severity: Severity = level === "error" || level === 2 ? 2 : level === "warn" || level === 1 ? 1 : 0;
  const restrictsProcessEnv = options.some((option: unknown) => {
    const o = (option ?? {}) as RestrictedProperty;
    return o.object === "process" && o.property === "env";
  });
  return { severity, restrictsProcessEnv };
}

interface LintedSample {
  readonly ruleIds: readonly (string | null)[];
  readonly error?: string;
}

interface SampleProbeOutput {
  readonly reactHooks: DerivedRules;
  readonly samples: Readonly<Record<string, LintedSample>>;
}

// Lints code samples as if they were files at the given paths, and reads the react-hooks recommended set, in a child
// process for the same reason as PROBE.
const SAMPLE_PROBE = `
import { ESLint } from "eslint";
const input = await new Promise((resolve) => {
  let text = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk) => { text += chunk; });
  process.stdin.on("end", () => resolve(text));
});
const samples = JSON.parse(input);
const message = (e) => (e && e.message) || String(e);
const severity = (value) => {
  const s = Array.isArray(value) ? value[0] : value;
  return s === "error" ? 2 : s === "warn" ? 1 : s === "off" ? 0 : Number(s);
};
let reactHooks;
try {
  const mod = await import("eslint-plugin-react-hooks");
  const rules = (mod.default || mod).configs.flat.recommended.rules;
  reactHooks = { rules: Object.fromEntries(Object.entries(rules).map(([k, v]) => [k, severity(v)])) };
} catch (e) {
  reactHooks = { error: message(e) };
}
const eslint = new ESLint({ cwd: process.cwd() });
const results = {};
for (const [name, { filePath, code }] of Object.entries(samples)) {
  try {
    const [result] = await eslint.lintText(code, { filePath });
    results[name] = { ruleIds: result.messages.filter((m) => m.severity === 2).map((m) => m.ruleId) };
  } catch (e) {
    results[name] = { ruleIds: [], error: message(e) };
  }
}
process.stdout.write(JSON.stringify({ reactHooks, samples: results }));
`;

const DANGEROUS_HTML_SAMPLES: Readonly<Record<string, string>> = {
  "a JSX attribute": `export const A = () => <div dangerouslySetInnerHTML={{ __html: "x" }} />;\n`,
  "a createElement prop": `import { createElement } from "react";\nexport const B = () => createElement("div", { dangerouslySetInnerHTML: { __html: "x" } });\n`,
  "a quoted key": `export const props = { "dangerouslySetInnerHTML": { __html: "x" } };\n`,
};
const CLEAN_SAMPLE = `export const C = ({ text }: { text: string }) => <p>{text}</p>;\n`;

describe("S10 R4.7 the frontend lint rules", () => {
  let samples: SampleProbeOutput;

  beforeAll(() => {
    const filePath = path.join(REPO_ROOT, "frontend", "src", "app", "Sample.tsx");
    const input = Object.fromEntries(
      [...Object.entries(DANGEROUS_HTML_SAMPLES), ["clean", CLEAN_SAMPLE]].map(([name, code]) => [
        name,
        { filePath, code },
      ]),
    );
    const child = spawnSync(process.execPath, ["--input-type=module", "-e", SAMPLE_PROBE], {
      cwd: REPO_ROOT,
      input: JSON.stringify(input),
      encoding: "utf8",
    });
    if (child.status !== 0) throw new Error(`ESLint sample probe exited with ${String(child.status)}:\n${child.stderr}`);
    samples = JSON.parse(child.stdout) as SampleProbeOutput;
  }, 60_000);

  function errorsFor(name: string): readonly (string | null)[] {
    const sample = samples.samples[name];
    if (sample === undefined) throw new Error(`${name} was not linted`);
    if (sample.error !== undefined) throw new Error(`ESLint failed for ${name}: ${sample.error}`);
    return sample.ruleIds;
  }

  describe.each(FRONTEND_FILES)("%s", (file: string) => {
    it("is linted with every @eslint/js and typescript-eslint recommended rule", () => {
      expect(resultFor(file).ignored).toBe(false);
      const expected: RuleSeverities = {
        ...derived(probe.expected.eslintJs, "@eslint/js"),
        ...derived(probe.expected.typescriptEslint, "typescript-eslint"),
      };
      expect(pick(rulesFor(file), Object.keys(expected))).toEqual(expected);
    });

    it("gets every eslint-plugin-react-hooks recommended rule", () => {
      const expected = derived(samples.reactHooks, "eslint-plugin-react-hooks");
      expect(pick(rulesFor(file), Object.keys(expected))).toEqual(expected);
      expect(pick(rulesFor(file), Object.keys(REPRESENTATIVE_REACT_HOOKS_RULES))).toEqual(
        REPRESENTATIVE_REACT_HOOKS_RULES,
      );
    });
  });

  it.each(Object.keys(DANGEROUS_HTML_SAMPLES))("reports dangerouslySetInnerHTML as an error in %s", (name: string) => {
    expect(errorsFor(name)).toContain("no-restricted-syntax");
  });

  it("reports nothing for a component that renders text", () => {
    expect(errorsFor("clean")).toEqual([]);
  });

  it("enables no react-hooks rule outside the frontend", () => {
    const enabled = LINTED_FILES.flatMap((file: string) =>
      Object.entries(rulesFor(file))
        .filter(([name, severity]) => name.startsWith("react-hooks/") && severity > 0)
        .map(([name]) => `${file}: ${name}`),
    );
    expect(enabled).toEqual([]);
  });
});

describe("S02 R10.1 process.env is read only under backend/src/config", () => {
  it.each(PROCESS_ENV_RESTRICTED_FILES)("reports process.env as an error in %s", (file: string) => {
    expect(resultFor(file).ignored).toBe(false);
    expect(processEnvRestriction(file)).toEqual({ severity: 2, restrictsProcessEnv: true });
  });

  it.each(PROCESS_ENV_ALLOWED_FILES)("allows process.env in %s", (file: string) => {
    expect(resultFor(file).ignored).toBe(false);
    const { severity, restrictsProcessEnv } = processEnvRestriction(file);
    // Allowed means the rule is off for the file, or on without a process.env entry.
    expect(severity > 0 && restrictsProcessEnv).toBe(false);
  });
});
