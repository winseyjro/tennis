// `npm run verify`: the one command that decides whether work is done (AGENTIC_WORKFLOW.md §3, design D8).
// Every step runs even after an earlier one fails, so a single run shows everything that is broken.
import { spawn } from "node:child_process";
import path from "node:path";

export interface VerifyStep {
  readonly name: string;
  readonly command: string;
  readonly args: readonly string[];
  /** Merged over process.env; `undefined` removes the variable. */
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** Returns a failure reason (for example Docker down), or undefined when the step can run. */
  readonly precheck?: () => Promise<string | undefined>;
}

export interface StepResult {
  readonly name: string;
  readonly passed: boolean;
  readonly reason?: string;
  readonly durationMs: number;
}

/** Runs a step's command and resolves to its exit code. */
export type Exec = (step: VerifyStep) => Promise<number>;

export const REPO_ROOT: string = path.resolve(__dirname, "..");

export const DOCKER_UNAVAILABLE = "Docker is not available";

// A path under the filesystem root that is never created, so the SDK finds no config or credentials files.
const NO_AWS_FILES: string = path.join(path.parse(REPO_ROOT).root, "nonexistent", "tennis-verify");

/**
 * D8: synthesis must work without credentials, so the synth step removes every credential source the AWS SDK
 * would try. A construct that adds a context lookup then fails synth instead of quietly calling AWS.
 */
export const CREDENTIAL_FREE_ENV: Readonly<Record<string, string | undefined>> = {
  AWS_PROFILE: undefined,
  AWS_ACCESS_KEY_ID: undefined,
  AWS_SECRET_ACCESS_KEY: undefined,
  AWS_SESSION_TOKEN: undefined,
  AWS_VAULT: undefined,
  AWS_CONFIG_FILE: path.join(NO_AWS_FILES, "config"),
  AWS_SHARED_CREDENTIALS_FILE: path.join(NO_AWS_FILES, "credentials"),
  AWS_EC2_METADATA_DISABLED: "true",
};

/** Resolves to DOCKER_UNAVAILABLE unless `docker info` exits 0. A missing docker binary (ENOENT) counts as down. */
export function dockerPrecheck(): Promise<string | undefined> {
  return new Promise((resolve) => {
    // The timeout stops a wedged daemon from hanging verify; a killed child closes with a null code.
    const child = spawn("docker", ["info"], { stdio: "ignore", timeout: 30_000 });
    child.on("error", () => resolve(DOCKER_UNAVAILABLE));
    child.on("close", (code) => resolve(code === 0 ? undefined : DOCKER_UNAVAILABLE));
  });
}

export const steps: readonly VerifyStep[] = [
  // `build` is the per-workspace `tsc --noEmit` list (D22), so the two can't drift apart.
  { name: "typecheck", command: "npm", args: ["run", "build"] },
  { name: "lint", command: "npx", args: ["eslint", "."] },
  // One run over both trees: the root config holds the backend and the frontend rule sets (S10 R5.3).
  {
    name: "layer-rules",
    command: "npx",
    args: ["depcruise", "backend/src", "frontend/src", "--config", ".dependency-cruiser.cjs"],
  },
  // --coverage enforces the coverage thresholds in jest.config.mjs (S03 D23, S10 R4.6) across both projects.
  { name: "unit", command: "npx", args: ["jest", "--selectProjects", "unit", "frontend", "--coverage"] },
  // Before infrastructure-tests and synth, which package frontend/dist (S10 R5.4). The tests of what the build wrote
  // run straight after it, against this build rather than a stale one (S10 R30, your decision in task 15.1).
  {
    name: "frontend-build",
    command: "sh",
    args: ["-c", "npm run build -w frontend && npx jest --selectProjects frontend-build"],
  },
  {
    name: "integration",
    command: "npx",
    args: ["jest", "--selectProjects", "integration", "--passWithNoTests"],
    // A step that can't run is a failure (AGENTIC_WORKFLOW.md §3), even while the project has no tests.
    precheck: dockerPrecheck,
  },
  { name: "infrastructure-tests", command: "npm", args: ["test", "-w", "infrastructure"] },
  {
    name: "synth",
    // VerifyStep has no cwd; npm runs workspace commands in the workspace folder, where cdk.json lives.
    command: "npm",
    args: ["exec", "-w", "infrastructure", "--", "cdk", "synth", "--strict", "--quiet"],
    env: CREDENTIAL_FREE_ENV,
  },
  // `npm audit --audit-level=high` through a wrapper that allows the reviewed exceptions listed in scripts/audit.ts
  // and nothing else (S10 design "Audit exception").
  { name: "audit", command: "npx", args: ["tsx", "scripts/audit.ts"] },
];

function stepEnv(overrides: VerifyStep["env"]): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const [key, value] of Object.entries(overrides ?? {})) {
    if (value === undefined) delete env[key];
    else env[key] = value;
  }
  return env;
}

/** The real Exec: runs the command from the repo root with inherited stdio. */
export const spawnExec: Exec = (step) =>
  new Promise((resolve, reject) => {
    const child = spawn(step.command, [...step.args], {
      cwd: REPO_ROOT,
      env: stepEnv(step.env),
      stdio: "inherit",
    });
    child.on("error", reject);
    // A signal-killed child has no exit code; report it as a failure.
    child.on("close", (code) => resolve(code ?? 1));
  });

export async function runSteps(stepList: readonly VerifyStep[], exec: Exec): Promise<StepResult[]> {
  const results: StepResult[] = [];
  for (const step of stepList) {
    const started = performance.now();
    let reason: string | undefined;
    try {
      reason = step.precheck === undefined ? undefined : await step.precheck();
      if (reason === undefined) {
        const code = await exec(step);
        if (code !== 0) reason = `exit code ${code}`;
      }
    } catch (error) {
      reason = `could not run: ${error instanceof Error ? error.message : String(error)}`;
    }
    const durationMs = Math.max(0, performance.now() - started);
    results.push(
      reason === undefined
        ? { name: step.name, passed: true, durationMs }
        : { name: step.name, passed: false, reason, durationMs },
    );
  }
  return results;
}

export function formatSummary(results: readonly StepResult[]): string {
  const width = Math.max(0, ...results.map((r) => r.name.length));
  const rows = results.map((r) => {
    const status = r.passed ? "PASS" : "FAIL";
    const seconds = `${(r.durationMs / 1000).toFixed(1)}s`.padStart(7);
    return `  ${status}  ${r.name.padEnd(width)}  ${seconds}${r.passed ? "" : `  ${r.reason ?? ""}`}`;
  });
  const failed = results.filter((r) => !r.passed).length;
  const verdict = failed === 0 ? `All ${results.length} steps passed.` : `${failed} of ${results.length} steps failed.`;
  return ["Verify summary:", ...rows, verdict].join("\n");
}

async function main(): Promise<void> {
  const logged: Exec = (step) => {
    process.stdout.write(`\n=== ${step.name}: ${[step.command, ...step.args].join(" ")}\n`);
    return spawnExec(step);
  };
  const results = await runSteps(steps, logged);
  process.stdout.write(`\n${formatSummary(results)}\n`);
  process.exitCode = results.every((r) => r.passed) ? 0 : 1;
}

// Only run when executed as the entry script, so tests can import the step list without starting a run.
if (require.main === module) {
  void main();
}
