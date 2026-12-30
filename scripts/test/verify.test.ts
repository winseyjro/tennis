// Verify runner checks for Requirement 11 (design D8, `scripts/verify.ts` interface, Property 5).
//
// The real `steps` are checked by their command lines, not by running them. Commands are read through
// `commandSegments()`, which also follows `npm run <script>` into the root package.json and `sh -c "a && b"` chains,
// so the tests pin what each step runs, not how verify.ts spells it.
//
// `runSteps` is checked exhaustively with synthetic steps and a fake Exec: every combination of
// {pass, non-zero exit, failed precheck} over eight steps (3^8 = 6,561 cases) runs inside one test, collecting
// mismatches so a failure prints the case that broke.
//
// Importing ../verify must not start a verify run: verify.ts may only run its steps when executed as the entry script.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { AUDIT_ARGS, AUDIT_COMMAND, AUDIT_EXCEPTIONS, formatVerdict, judgeAudit } from "../audit";
import { formatSummary, runSteps, steps, type Exec, type StepResult, type VerifyStep } from "../verify";

const REPO_ROOT: string = path.resolve(__dirname, "..", "..");

// S10 R5.1: nine steps, with frontend-build after unit (S10 design "Existing tests that change").
const STEP_NAMES: readonly string[] = [
  "typecheck",
  "lint",
  "layer-rules",
  "unit",
  "frontend-build",
  "integration",
  "infrastructure-tests",
  "synth",
  "audit",
];

// The synthetic steps the Property 5 harness drives through runSteps. They keep the eight names Property 5 was
// written for, because the property is about runSteps, not the real list (S10 kept it unchanged).
const HARNESS_STEP_NAMES: readonly string[] = [
  "typecheck",
  "lint",
  "layer-rules",
  "unit",
  "integration",
  "infrastructure-tests",
  "synth",
  "audit",
];

const TYPECHECK_PROJECTS: readonly string[] = ["backend", "packages/api-contracts", "infrastructure", "scripts"];

// D8: removed from the synth step's environment (an `undefined` value means "remove the variable").
const REMOVED_CREDENTIAL_VARIABLES: readonly string[] = [
  "AWS_PROFILE",
  "AWS_ACCESS_KEY_ID",
  "AWS_SECRET_ACCESS_KEY",
  "AWS_SESSION_TOKEN",
  "AWS_VAULT",
];
const NON_EXISTENT_PATH_VARIABLES: readonly string[] = ["AWS_CONFIG_FILE", "AWS_SHARED_CREDENTIALS_FILE"];

const DOCKER_DOWN = "Docker is not available";

// ---------------------------------------------------------------------------------------------------------------
// Command-line helpers
// ---------------------------------------------------------------------------------------------------------------

function rootScripts(): Readonly<Record<string, string>> {
  const pkg = JSON.parse(readFileSync(path.join(REPO_ROOT, "package.json"), "utf8")) as {
    readonly scripts?: Readonly<Record<string, string>>;
  };
  return pkg.scripts ?? {};
}

function normaliseToken(token: string): string {
  let t = token.replace(/^["']|["']$/g, "");
  if (t.startsWith("./") && t.length > 2) t = t.slice(2);
  if (t.endsWith("/") && t.length > 1) t = t.slice(0, -1);
  return t;
}

function splitShell(text: string): string[][] {
  return text
    .split(/&&|\|\||;/)
    .map((segment) => segment.trim().split(/\s+/).filter((t) => t.length > 0).map(normaliseToken))
    .filter((segment) => segment.length > 0);
}

function hasWorkspaceFlag(tokens: readonly string[]): boolean {
  return tokens.some((t) => t === "-w" || t === "--workspace" || t.startsWith("--workspace=") || t.startsWith("-w="));
}

/** The command segments a step runs, following `sh -c` chains and root `npm run <script>` delegation. */
function commandSegments(step: VerifyStep): string[][] {
  const base = [step.command, ...step.args].map(normaliseToken);
  const shells = new Set(["sh", "bash", "zsh"]);
  const dashC = base.indexOf("-c");
  if (shells.has(base[0] ?? "") && dashC >= 0 && step.args[dashC] !== undefined) {
    return splitShell(step.args[dashC] ?? "");
  }
  if (base[0] === "npm" && (base[1] === "run" || base[1] === "run-script") && !hasWorkspaceFlag(base)) {
    const script = rootScripts()[base[2] ?? ""];
    if (script !== undefined) {
      const rest = base.slice(3).filter((t) => t !== "--");
      const segments = splitShell(script);
      const last = segments[segments.length - 1];
      if (last !== undefined) last.push(...rest);
      return segments;
    }
  }
  return [base];
}

function includesSequence(tokens: readonly string[], sequence: readonly string[]): boolean {
  for (let i = 0; i + sequence.length <= tokens.length; i++) {
    if (sequence.every((s, j) => tokens[i + j] === s)) return true;
  }
  return false;
}

function hasOption(tokens: readonly string[], name: string, value: string): boolean {
  return includesSequence(tokens, [name, value]) || tokens.includes(`${name}=${value}`);
}

function describeStep(step: VerifyStep): string {
  return JSON.stringify({ command: step.command, args: step.args, segments: commandSegments(step) });
}

function stepNamed(name: string): VerifyStep {
  const step = steps.find((s) => s.name === name);
  if (step === undefined) throw new Error(`no verify step named "${name}"`);
  return step;
}

/** The Jest projects named after `--selectProjects` (Jest takes several, up to the next option), sorted. */
function selectedProjects(tokens: readonly string[]): string[] {
  const start = tokens.indexOf("--selectProjects");
  if (start < 0) return [];
  const rest = tokens.slice(start + 1);
  const end = rest.findIndex((t) => t.startsWith("-"));
  return (end < 0 ? rest : rest.slice(0, end)).sort();
}

/** The segment that runs `tool`, or undefined. */
function segmentRunning(step: VerifyStep, tool: string): string[] | undefined {
  return commandSegments(step).find((segment) => segment.includes(tool));
}

// ---------------------------------------------------------------------------------------------------------------
// The real steps
// ---------------------------------------------------------------------------------------------------------------

describe("R11.1 verify step order", () => {
  it("S10 R5.1 lists the nine steps in order", () => {
    expect(steps.map((s) => s.name)).toEqual(STEP_NAMES);
  });

  it("gives every step a command", () => {
    for (const step of steps) {
      expect(step.command.trim()).not.toBe("");
    }
  });
});

describe("R11.8 typecheck step", () => {
  it.each(TYPECHECK_PROJECTS)("runs tsc --noEmit -p %s", (project) => {
    const step = stepNamed("typecheck");
    const covered = commandSegments(step).some(
      (segment) =>
        segment.includes("tsc") &&
        segment.includes("--noEmit") &&
        (hasOption(segment, "-p", project) || hasOption(segment, "--project", project)),
    );
    if (!covered) throw new Error(`typecheck does not type-check ${project}: ${describeStep(step)}`);
  });
});

describe("R11.9 lint step", () => {
  it("runs eslint over the whole repository", () => {
    const step = stepNamed("lint");
    const segment = segmentRunning(step, "eslint");
    expect(segment).toBeDefined();
    expect(segment).toContain(".");
  });
});

describe("R5.7 layer-rules step", () => {
  it("runs depcruise on backend/src with the root config", () => {
    const step = stepNamed("layer-rules");
    const segment = segmentRunning(step, "depcruise");
    expect(segment).toBeDefined();
    expect(segment).toContain("backend/src");
    expect(hasOption(segment ?? [], "--config", ".dependency-cruiser.cjs")).toBe(true);
  });

  it("S10 R5.3 runs depcruise on backend/src and frontend/src in one run with the root config", () => {
    const step = stepNamed("layer-rules");
    const segment = segmentRunning(step, "depcruise");
    if (segment === undefined) throw new Error(`no depcruise: ${describeStep(step)}`);
    expect(segment).toEqual(expect.arrayContaining(["backend/src", "frontend/src"]));
    expect(hasOption(segment, "--config", ".dependency-cruiser.cjs")).toBe(true);
  });
});

describe("unit and integration steps", () => {
  it("unit runs the unit Jest project", () => {
    const segment = segmentRunning(stepNamed("unit"), "jest");
    expect(segment).toBeDefined();
    expect(hasOption(segment ?? [], "--selectProjects", "unit")).toBe(true);
    // S03 R23.3 / D23: with --coverage, Jest exits non-zero when the domain coverage threshold isn't met.
    expect(segment).toContain("--coverage");
  });

  it("S10 R5.2 unit runs jest --selectProjects unit frontend --coverage", () => {
    const step = stepNamed("unit");
    const segment = segmentRunning(step, "jest");
    if (segment === undefined) throw new Error(`no jest: ${describeStep(step)}`);
    expect(selectedProjects(segment)).toEqual(["frontend", "unit"]);
    expect(segment).toContain("--coverage");
  });

  it("integration runs the integration Jest project and passes with no tests", () => {
    const segment = segmentRunning(stepNamed("integration"), "jest");
    expect(segment).toBeDefined();
    expect(hasOption(segment ?? [], "--selectProjects", "integration")).toBe(true);
    expect(segment).toContain("--passWithNoTests");
  });

  it("infrastructure-tests runs npm test in the infrastructure workspace", () => {
    const step = stepNamed("infrastructure-tests");
    const segment = commandSegments(step).find((s) => includesSequence(s, ["npm", "test"]));
    if (segment === undefined) throw new Error(`no "npm test": ${describeStep(step)}`);
    expect(hasOption(segment, "-w", "infrastructure") || hasOption(segment, "--workspace", "infrastructure")).toBe(
      true,
    );
  });
});

describe("S10 R5.4 frontend-build step", () => {
  it("runs npm run build in the frontend workspace", () => {
    const step = stepNamed("frontend-build");
    const segment = commandSegments(step).find((s) => includesSequence(s, ["npm", "run", "build"]));
    if (segment === undefined) throw new Error(`no "npm run build": ${describeStep(step)}`);
    const inFrontend =
      hasOption(segment, "-w", "frontend") ||
      hasOption(segment, "--workspace", "frontend") ||
      hasOption(segment, "--prefix", "frontend");
    if (!inFrontend) throw new Error(`frontend-build does not build the frontend workspace: ${describeStep(step)}`);
  });
});

// The tests of frontend/dist run in their own Jest project, straight after the build, so verify checks the build it
// has just made and `unit` (before the build, R5.1) never reads a missing or stale dist (your decision in task 15.1).
describe("S10 R5.4 R30 frontend-build step runs the build-output tests", () => {
  const JEST_BIN: string = path.join(REPO_ROOT, "node_modules", "jest", "bin", "jest.js");

  function listTests(project: string): string[] {
    const child = spawnSync(process.execPath, [JEST_BIN, "--selectProjects", project, "--listTests"], {
      cwd: REPO_ROOT,
      encoding: "utf8",
      timeout: 60_000,
    });
    if (child.status !== 0) throw new Error(`jest --listTests failed for ${project}: ${child.stderr}`);
    return child.stdout
      .split("\n")
      .map((line: string) => line.trim())
      // Jest also prints "Running one project: …" to stdout; the test files are the absolute paths.
      .filter((line: string) => path.isAbsolute(line))
      .map((file: string) => path.relative(REPO_ROOT, file).split(path.sep).join("/"));
  }

  it("runs jest --selectProjects frontend-build after npm run build -w frontend, failing when it finds no test", () => {
    const step = stepNamed("frontend-build");
    const segments = commandSegments(step);
    const build = segments.findIndex(
      (s) => includesSequence(s, ["npm", "run", "build"]) && hasOption(s, "-w", "frontend"),
    );
    const tests = segments.findIndex((s) => s.includes("jest") && selectedProjects(s).includes("frontend-build"));
    if (build < 0 || tests < 0) throw new Error(`no build then build-output tests: ${describeStep(step)}`);
    expect(tests).toBeGreaterThan(build);
    const segment = segments[tests] ?? [];
    expect(selectedProjects(segment)).toEqual(["frontend-build"]);
    expect(segment).not.toContain("--passWithNoTests");
  });

  it("puts frontend/test/build/ in the frontend-build project and nowhere in the frontend project", () => {
    const buildTests: string[] = listTests("frontend-build");
    expect(buildTests.length).toBeGreaterThan(0);
    expect(buildTests.filter((file: string) => !file.startsWith("frontend/test/build/"))).toEqual([]);
    expect(listTests("frontend").filter((file: string) => file.startsWith("frontend/test/build/"))).toEqual([]);
  });
});

describe("R11.4 integration precheck", () => {
  it("only the integration step has a precheck", () => {
    expect(steps.filter((s) => s.precheck !== undefined).map((s) => s.name)).toEqual(["integration"]);
  });

  // Jest gives each test file its own copy of process.env, which Node's child_process never sees, so the precheck
  // runs in a separate Node process whose PATH is an empty folder.
  it(`returns "${DOCKER_DOWN}" when the docker command can't be found`, () => {
    const emptyBin = mkdtempSync(path.join(os.tmpdir(), "verify-no-docker-"));
    try {
      const script = [
        `const { steps } = require(${JSON.stringify(path.join(REPO_ROOT, "scripts", "verify.ts"))});`,
        `const step = steps.find((s) => s.name === "integration");`,
        `step.precheck().then((reason) => process.stdout.write(JSON.stringify({ reason: reason ?? null })));`,
      ].join("\n");
      const child = spawnSync(process.execPath, ["--import", "tsx", "-e", script], {
        cwd: REPO_ROOT,
        env: { PATH: emptyBin, HOME: os.homedir() },
        encoding: "utf8",
        timeout: 60_000,
      });
      if (child.status !== 0) throw new Error(`precheck runner failed: ${child.stderr}`);
      expect(JSON.parse(child.stdout)).toEqual({ reason: DOCKER_DOWN });
    } finally {
      rmSync(emptyBin, { recursive: true, force: true });
    }
  }, 90_000);

  it("agrees with `docker info` on this machine", async () => {
    const precheck = stepNamed("integration").precheck;
    if (precheck === undefined) throw new Error("integration has no precheck");
    const docker = spawnSync("docker", ["info"], { stdio: "ignore", timeout: 30_000 });
    const dockerUp = docker.error === undefined && docker.status === 0;
    await expect(precheck()).resolves.toBe(dockerUp ? undefined : DOCKER_DOWN);
  }, 90_000);
});

describe("R11.5 synth step", () => {
  it("runs cdk synth --strict --quiet", () => {
    const step = stepNamed("synth");
    const segment = commandSegments(step).find((s) => includesSequence(s, ["cdk", "synth"]));
    if (segment === undefined) throw new Error(`no "cdk synth": ${describeStep(step)}`);
    expect(segment).toContain("--strict");
    expect(segment).toContain("--quiet");
  });

  it("runs in the infrastructure workspace", () => {
    const step = stepNamed("synth");
    const segments = commandSegments(step);
    const synthIndex = segments.findIndex((s) => includesSequence(s, ["cdk", "synth"]));
    const synth = segments[synthIndex] ?? [];
    // VerifyStep has no cwd field in the design interface; accept a workspace/prefix flag, a preceding
    // `cd infrastructure`, or a cwd property if verify.ts adds one.
    const cwd = (step as VerifyStep & { readonly cwd?: string }).cwd;
    const inInfrastructure =
      hasOption(synth, "-w", "infrastructure") ||
      hasOption(synth, "--workspace", "infrastructure") ||
      hasOption(synth, "--prefix", "infrastructure") ||
      segments.slice(0, Math.max(synthIndex, 0)).some((s) => includesSequence(s, ["cd", "infrastructure"])) ||
      (cwd !== undefined && path.resolve(REPO_ROOT, cwd) === path.join(REPO_ROOT, "infrastructure"));
    if (!inInfrastructure) throw new Error(`synth does not run in infrastructure/: ${describeStep(step)}`);
  });

  it.each(REMOVED_CREDENTIAL_VARIABLES)("removes %s", (name) => {
    const env = stepNamed("synth").env ?? {};
    expect(Object.prototype.hasOwnProperty.call(env, name)).toBe(true);
    expect(env[name]).toBeUndefined();
  });

  it.each(NON_EXISTENT_PATH_VARIABLES)("points %s at a path that doesn't exist", (name) => {
    const value = stepNamed("synth").env?.[name];
    expect(typeof value).toBe("string");
    expect((value ?? "").trim()).not.toBe("");
    expect(existsSync(path.resolve(REPO_ROOT, value ?? ""))).toBe(false);
  });

  it("disables the EC2 instance metadata credential provider", () => {
    expect(stepNamed("synth").env?.["AWS_EC2_METADATA_DISABLED"]).toBe("true");
  });
});

describe("R11.7 audit step", () => {
  // S10 design "Audit exception": the step runs npm audit through scripts/audit.ts, so the npm audit command line
  // is read from there (S10 design "Existing tests that change").
  it("runs npm audit at the high level", () => {
    const step = stepNamed("audit");
    if (!commandSegments(step).some((s) => s.includes("scripts/audit.ts"))) {
      throw new Error(`audit does not run scripts/audit.ts: ${describeStep(step)}`);
    }
    const segment = [AUDIT_COMMAND, ...AUDIT_ARGS];
    expect(includesSequence(segment, ["npm", "audit"])).toBe(true);
    expect(hasOption(segment, "--audit-level", "high")).toBe(true);
  });
});

// An npm audit report (version 2) shaped like the real one: an advisory sits in its own package's `via`, and the
// packages it reaches name that package as a string.
function auditReport(advisories: readonly { pkg: string; id: string; severity: string }[]): string {
  const vulnerabilities: Record<string, unknown> = {};
  advisories.forEach(({ pkg, id, severity }, i) => {
    vulnerabilities[pkg] = {
      name: pkg,
      severity,
      via: [
        {
          source: 1000 + i,
          name: pkg,
          dependency: pkg,
          title: `${pkg} advisory`,
          url: `https://github.com/advisories/${id}`,
          severity,
        },
      ],
    };
  });
  if (vulnerabilities["parse5"] !== undefined) {
    vulnerabilities["jsdom"] = { name: "jsdom", severity: "high", via: ["parse5"] };
    vulnerabilities["jest-environment-jsdom"] = { name: "jest-environment-jsdom", severity: "high", via: ["jsdom"] };
  }
  return JSON.stringify({ auditReportVersion: 2, vulnerabilities, metadata: {} });
}

const PARSE5 = { pkg: "parse5", id: "GHSA-wp8c-jm64-5g84", severity: "high" } as const;
const OTHER_HIGH = { pkg: "left-pad", id: "GHSA-aaaa-bbbb-cccc", severity: "high" } as const;

describe("S10 audit exception (scripts/audit.ts)", () => {
  it("allows exactly GHSA-wp8c-jm64-5g84 on parse5, with a reason", () => {
    expect(AUDIT_EXCEPTIONS.map((e) => ({ id: e.id, package: e.package }))).toEqual([
      { id: "GHSA-wp8c-jm64-5g84", package: "parse5" },
    ]);
    expect(AUDIT_EXCEPTIONS[0]?.reason.trim()).not.toBe("");
  });

  it("passes when the only high advisory is the excepted one", () => {
    const verdict = judgeAudit(1, auditReport([PARSE5, { pkg: "glob", id: "GHSA-3g3m-2fjr-6pw4", severity: "moderate" }]));
    expect(verdict).toMatchObject({ passed: true, blocking: [], unused: [] });
    expect(verdict.excepted.map((f) => f.id)).toEqual([PARSE5.id]);
  });

  it.each(["high", "critical"])("fails on any other %s advisory and names it", (severity) => {
    const verdict = judgeAudit(1, auditReport([PARSE5, { ...OTHER_HIGH, severity }]));
    expect(verdict.passed).toBe(false);
    expect(verdict.blocking.map((f) => `${f.package} ${f.id}`)).toEqual([`left-pad ${OTHER_HIGH.id}`]);
    expect(formatVerdict(verdict)).toContain(OTHER_HIGH.id);
  });

  it("fails on the excepted advisory ID when it is reported for another package", () => {
    const verdict = judgeAudit(1, auditReport([{ ...PARSE5, pkg: "other-parser" }]));
    expect(verdict.passed).toBe(false);
    expect(verdict.blocking.map((f) => f.package)).toEqual(["other-parser"]);
  });

  it("passes with moderate advisories only, and notes the exception is no longer needed", () => {
    const verdict = judgeAudit(0, auditReport([{ pkg: "glob", id: "GHSA-3g3m-2fjr-6pw4", severity: "moderate" }]));
    expect(verdict).toMatchObject({ passed: true, blocking: [], excepted: [] });
    expect(verdict.unused.map((e) => e.id)).toEqual([PARSE5.id]);
    expect(formatVerdict(verdict)).toContain("remove its exception");
  });

  it.each([
    ["output that isn't JSON", 1, "npm ERR! network"],
    ["an npm error report", 1, JSON.stringify({ error: { code: "ENOTFOUND", summary: "registry unreachable" } })],
    ["a non-zero exit with no high advisory", 1, auditReport([])],
  ])("fails on %s", (_label, code, stdout) => {
    const verdict = judgeAudit(code, stdout);
    expect(verdict.passed).toBe(false);
    expect(verdict.error).toBeDefined();
  });
});

// ---------------------------------------------------------------------------------------------------------------
// runSteps and formatSummary
// ---------------------------------------------------------------------------------------------------------------

type Outcome = "pass" | "exit" | "precheck";
const OUTCOMES: readonly Outcome[] = ["pass", "exit", "precheck"];

function exitCodeFor(index: number): number {
  return index + 1;
}

// Reasons never contain a step name, so finding a name and a reason on the same summary line means the row is right.
function precheckReasonFor(index: number): string {
  return HARNESS_STEP_NAMES[index] === "integration" ? DOCKER_DOWN : `precheck reason #${index}`;
}

interface Harness {
  readonly steps: readonly VerifyStep[];
  readonly exec: Exec;
  readonly log: string[];
  readonly execReceivedWrongStep: string[];
}

function buildHarness(outcomes: readonly Outcome[]): Harness {
  const log: string[] = [];
  const execReceivedWrongStep: string[] = [];
  const built: VerifyStep[] = outcomes.map((outcome, i) => {
    const name = HARNESS_STEP_NAMES[i] ?? `step-${i}`;
    // Odd-indexed steps carry a precheck that passes, so "precheck passed, exec ran" is covered too.
    const hasPrecheck = outcome === "precheck" || i % 2 === 1;
    const step: VerifyStep = {
      name,
      command: "fake",
      args: [name],
      ...(hasPrecheck
        ? {
          precheck: async (): Promise<string | undefined> => {
            log.push(`precheck:${name}`);
            await Promise.resolve();
            return outcome === "precheck" ? precheckReasonFor(i) : undefined;
          },
        }
        : {}),
    };
    return step;
  });
  const exec: Exec = async (step) => {
    const i = built.indexOf(step);
    if (i < 0) execReceivedWrongStep.push(step.name);
    log.push(`exec-start:${step.name}`);
    await Promise.resolve();
    log.push(`exec-end:${step.name}`);
    return outcomes[i] === "exit" ? exitCodeFor(i) : 0;
  };
  return { steps: built, exec, log, execReceivedWrongStep };
}

function expectedLog(outcomes: readonly Outcome[]): string[] {
  const log: string[] = [];
  outcomes.forEach((outcome, i) => {
    const name = HARNESS_STEP_NAMES[i] ?? "";
    if (outcome === "precheck" || i % 2 === 1) log.push(`precheck:${name}`);
    if (outcome !== "precheck") log.push(`exec-start:${name}`, `exec-end:${name}`);
  });
  return log;
}

function* allOutcomes(length: number): Generator<Outcome[]> {
  if (length === 0) {
    yield [];
    return;
  }
  for (const rest of allOutcomes(length - 1)) {
    for (const outcome of OUTCOMES) yield [...rest, outcome];
  }
}

function lineHasName(line: string, name: string): boolean {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^\\w-])${escaped}([^\\w-]|$)`).test(line);
}

/** Problems with one case's results and summary; empty when the case is right. */
function checkCase(outcomes: readonly Outcome[], harness: Harness, results: readonly StepResult[]): string[] {
  const problems: string[] = [];
  const expected = expectedLog(outcomes);
  if (JSON.stringify(harness.log) !== JSON.stringify(expected)) {
    problems.push(`call order ${JSON.stringify(harness.log)}, expected ${JSON.stringify(expected)}`);
  }
  if (harness.execReceivedWrongStep.length > 0) {
    problems.push(`exec received a step that wasn't passed in: ${harness.execReceivedWrongStep.join(", ")}`);
  }
  if (results.length !== outcomes.length) {
    problems.push(`${results.length} results for ${outcomes.length} steps`);
    return problems;
  }
  const summary = formatSummary(results);
  const lines = summary.split("\n");
  outcomes.forEach((outcome, i) => {
    const r = results[i];
    const name = HARNESS_STEP_NAMES[i] ?? "";
    if (r === undefined) return;
    if (r.name !== name) problems.push(`result ${i} is named "${r.name}", expected "${name}"`);
    if (!Number.isFinite(r.durationMs) || r.durationMs < 0) problems.push(`${name}: durationMs ${r.durationMs}`);
    if (outcome === "pass") {
      if (!r.passed) problems.push(`${name}: should pass`);
      if (r.reason !== undefined) problems.push(`${name}: passed but has reason "${r.reason}"`);
      if (!lines.some((l) => lineHasName(l, name) && /pass/i.test(l) && !/fail/i.test(l))) {
        problems.push(`${name}: summary has no line showing it passed`);
      }
      return;
    }
    const reason = outcome === "exit" ? `exit code ${exitCodeFor(i)}` : precheckReasonFor(i);
    if (r.passed) problems.push(`${name}: should fail`);
    if (outcome === "exit" && !(r.reason ?? "").includes(reason)) {
      problems.push(`${name}: reason "${r.reason}", expected it to contain "${reason}"`);
    }
    if (outcome === "precheck" && r.reason !== reason) {
      problems.push(`${name}: reason "${r.reason}", expected "${reason}"`);
    }
    if (!lines.some((l) => lineHasName(l, name) && /fail/i.test(l) && l.includes(r.reason ?? reason))) {
      problems.push(`${name}: summary has no line naming it as failed with its reason`);
    }
  });
  const allPassed = outcomes.every((o) => o === "pass");
  if (results.every((r) => r.passed) !== allPassed) {
    problems.push(`overall pass is ${results.every((r) => r.passed)}, expected ${allPassed}`);
  }
  return problems;
}

describe("Property 5: verify fails if and only if some step fails, and names every failed step", () => {
  // **Validates: Requirements 11.2, 11.3, 11.4, 11.6**
  it("holds for every pass / non-zero exit / failed precheck combination over eight steps", async () => {
    const failures: string[] = [];
    let cases = 0;
    for (const outcomes of allOutcomes(HARNESS_STEP_NAMES.length)) {
      cases++;
      const harness = buildHarness(outcomes);
      let problems: string[];
      try {
        problems = checkCase(outcomes, harness, await runSteps(harness.steps, harness.exec));
      } catch (error) {
        problems = [`threw ${String(error)}`];
      }
      if (problems.length > 0 && failures.length < 10) {
        failures.push(`[${outcomes.join(", ")}]\n  ${problems.join("\n  ")}`);
      }
    }
    expect(cases).toBe(3 ** 8);
    expect(failures).toEqual([]);
  });
});

describe("runSteps examples", () => {
  it(`marks a step failed with "${DOCKER_DOWN}" and doesn't call exec when its precheck fails`, async () => {
    const exec = jest.fn<Promise<number>, [VerifyStep]>(async () => 0);
    const step: VerifyStep = {
      name: "integration",
      command: "jest",
      args: ["--selectProjects", "integration", "--passWithNoTests"],
      precheck: async () => DOCKER_DOWN,
    };
    const results = await runSteps([step], exec);
    expect(exec).not.toHaveBeenCalled();
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ name: "integration", passed: false, reason: DOCKER_DOWN });
  });

  it("reports a non-zero exit code as the reason and still runs the next step", async () => {
    const exec = jest.fn<Promise<number>, [VerifyStep]>(async (s) => (s.name === "lint" ? 2 : 0));
    const results = await runSteps(
      [
        { name: "lint", command: "eslint", args: ["."] },
        { name: "audit", command: "npm", args: ["audit", "--audit-level=high"] },
      ],
      exec,
    );
    expect(exec.mock.calls.map(([s]) => s.name)).toEqual(["lint", "audit"]);
    expect(results[0]?.passed).toBe(false);
    expect(results[0]?.reason).toContain("exit code 2");
    expect(results[1]).toMatchObject({ name: "audit", passed: true });
    expect(results[1]?.reason).toBeUndefined();
  });

  it("returns no results for no steps", async () => {
    await expect(runSteps([], async () => 0)).resolves.toEqual([]);
  });
});

describe("R11.2 summary when everything passes", () => {
  it("lists every step as passed", () => {
    const results: StepResult[] = STEP_NAMES.map((name) => ({ name, passed: true, durationMs: 1 }));
    const lines = formatSummary(results).split("\n");
    for (const name of STEP_NAMES) {
      expect(lines.some((l) => lineHasName(l, name) && /pass/i.test(l) && !/fail/i.test(l))).toBe(true);
    }
  });
});
