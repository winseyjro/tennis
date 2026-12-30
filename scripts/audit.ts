// The verify `audit` step: `npm audit --audit-level=high`, with a short list of reviewed exceptions (R11.7; S10
// design "Audit exception"). npm audit has no way to ignore one advisory, so this runs it with --json and decides
// from the report: the step fails on any high or critical advisory that isn't listed below, and on any report it
// can't read.
import { spawn } from "node:child_process";
import { REPO_ROOT } from "./verify";

export const AUDIT_COMMAND = "npm";
export const AUDIT_ARGS: readonly string[] = ["audit", "--audit-level=high", "--json"];

const BLOCKING_SEVERITIES: ReadonlySet<string> = new Set(["high", "critical"]);

export interface AuditException {
  /** The GitHub advisory ID, as in the advisory URL. */
  readonly id: string;
  /** The package the advisory is about; the same ID on another package still fails. */
  readonly package: string;
  readonly reason: string;
}

// Each entry is one reviewed advisory. Remove it as soon as the advisory no longer appears (the step prints a note
// when that happens); never add a wildcard.
export const AUDIT_EXCEPTIONS: readonly AuditException[] = [
  {
    // parse5 7.3.0 reaches the repository only through jsdom 26.1.0, which jest-environment-jsdom 30.5.2 pins for
    // the frontend Jest project. It's test-only: nothing that ships (the Lambda bundles, the built app) contains it.
    // No jest-environment-jsdom release for Jest 30.5.2 uses a fixed jsdom yet. Revisit when jest-environment-jsdom
    // updates (S10 design "Audit exception", decided 2026-12-29).
    id: "GHSA-wp8c-jm64-5g84",
    package: "parse5",
    reason: "test-only (jest-environment-jsdom 30.5.2 → jsdom 26.1.0); no fixed jsdom for it yet",
  },
];

export interface AuditFinding {
  readonly id: string;
  readonly package: string;
  readonly severity: string;
  readonly title: string;
  readonly url: string;
}

export interface AuditVerdict {
  readonly passed: boolean;
  /** High or critical advisories that no exception covers. */
  readonly blocking: readonly AuditFinding[];
  /** High or critical advisories an exception covers. */
  readonly excepted: readonly AuditFinding[];
  /** Exceptions whose advisory the report no longer contains. */
  readonly unused: readonly AuditException[];
  /** Why the report couldn't be judged, when it couldn't. */
  readonly error?: string;
}

const GHSA_ID = /GHSA(?:-[0-9a-z]{4}){3}/i;

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const text = (value: unknown): string => (typeof value === "string" ? value : "");

/** The advisories in a report (npm audit report version 2), once each. Entries that only point at another package
 *  (a string in `via`) are that package's advisories reaching this one, so they're counted where they start. */
function advisories(vulnerabilities: Readonly<Record<string, unknown>>): AuditFinding[] {
  const found = new Map<string, AuditFinding>();
  for (const [name, entry] of Object.entries(vulnerabilities)) {
    if (!isRecord(entry) || !Array.isArray(entry["via"])) continue;
    for (const via of entry["via"]) {
      if (!isRecord(via)) continue;
      const url = text(via["url"]);
      const finding: AuditFinding = {
        // An advisory without a GHSA URL gets its npm source number, which no exception can match.
        id: GHSA_ID.exec(url)?.[0] ?? `npm-${String(via["source"])}`,
        package: text(via["name"]) || name,
        severity: text(via["severity"]),
        title: text(via["title"]),
        url,
      };
      found.set(`${finding.package} ${finding.id}`, finding);
    }
  }
  return [...found.values()];
}

const covers = (e: AuditException, f: AuditFinding): boolean =>
  e.id.toLowerCase() === f.id.toLowerCase() && e.package === f.package;

const failed = (error: string, exceptions: readonly AuditException[]): AuditVerdict => ({
  passed: false,
  blocking: [],
  excepted: [],
  unused: exceptions,
  error,
});

/** Judges one `npm audit --audit-level=high --json` run from its exit code and standard output. */
export function judgeAudit(
  exitCode: number,
  stdout: string,
  exceptions: readonly AuditException[] = AUDIT_EXCEPTIONS,
): AuditVerdict {
  let report: unknown;
  try {
    report = JSON.parse(stdout);
  } catch {
    return failed(`npm audit exited ${exitCode} without a JSON report`, exceptions);
  }
  // npm reports a failed run (registry unreachable, no lock file) as a JSON object with an `error` member.
  if (!isRecord(report) || isRecord(report["error"]) || !isRecord(report["vulnerabilities"])) {
    const summary = isRecord(report) && isRecord(report["error"]) ? `: ${text(report["error"]["summary"])}` : "";
    return failed(`npm audit exited ${exitCode} without a vulnerability report${summary}`, exceptions);
  }

  const high = advisories(report["vulnerabilities"]).filter((f) => BLOCKING_SEVERITIES.has(f.severity));
  const blocking = high.filter((f) => !exceptions.some((e) => covers(e, f)));
  const excepted = high.filter((f) => exceptions.some((e) => covers(e, f)));
  const unused = exceptions.filter((e) => !high.some((f) => covers(e, f)));

  // A non-zero exit with no high advisory at all means npm failed for some other reason.
  if (exitCode !== 0 && high.length === 0) {
    return failed(`npm audit exited ${exitCode} but reported no high or critical advisory`, exceptions);
  }
  return { passed: blocking.length === 0, blocking, excepted, unused };
}

const line = (f: AuditFinding): string => `  ${f.severity}  ${f.package}  ${f.id}  ${f.title}  ${f.url}`;

export function formatVerdict(verdict: AuditVerdict, exceptions: readonly AuditException[] = AUDIT_EXCEPTIONS): string {
  const out: string[] = [];
  if (verdict.error !== undefined) out.push(`audit: ${verdict.error}. Run npm audit for details.`);
  if (verdict.blocking.length > 0) {
    out.push("audit: high or critical advisories (run npm audit for the dependency paths):", ...verdict.blocking.map(line));
  }
  for (const f of verdict.excepted) {
    const reason = exceptions.find((e) => covers(e, f))?.reason ?? "";
    out.push(`audit: allowed by exception (${reason}):`, line(f));
  }
  if (verdict.error === undefined) {
    for (const e of verdict.unused) {
      out.push(`audit: ${e.package} ${e.id} is no longer reported; remove its exception from scripts/audit.ts.`);
    }
  }
  if (verdict.passed) out.push("audit: no high or critical advisory outside the exceptions.");
  return `${out.join("\n")}\n`;
}

/** Runs npm audit from the repository root, capturing the JSON report. */
function runNpmAudit(): Promise<{ readonly code: number; readonly stdout: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(AUDIT_COMMAND, [...AUDIT_ARGS], { cwd: REPO_ROOT, stdio: ["ignore", "pipe", "inherit"] });
    const chunks: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code: code ?? 1, stdout: Buffer.concat(chunks).toString("utf8") }));
  });
}

if (require.main === module) {
  runNpmAudit().then(
    ({ code, stdout }) => {
      const verdict = judgeAudit(code, stdout);
      process.stdout.write(formatVerdict(verdict));
      process.exitCode = verdict.passed ? 0 : 1;
    },
    (error: unknown) => {
      process.stderr.write(`audit could not run: ${String(error)}\n`);
      process.exitCode = 1;
    },
  );
}
