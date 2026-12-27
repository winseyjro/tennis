// Test helpers shared by app.test.ts, nag.test.ts and the construct tests.
//
// `new App()` in a test doesn't see cdk.json: the CLI passes its context and the version-reporting setting to the app
// through environment variables. Two of those settings change the outcome of these tests, so the helper applies them
// the way `cdk synth` does:
// - cdk.json context (feature flags). `@aws-cdk/core:explicitStackTags` decides whether stack tags come from the
//   `tags` prop (D13), and `@aws-cdk/core:validateAgainstDefaultRules` turns CloudFormation Validate findings into
//   synth errors.
// - Version reporting on (the CLI default, kept on by D19). Without the `AWS::CDK::Metadata` resource an empty stack
//   has no Resources section, which CloudFormation Validate reports as F0001 and the flag above makes fatal.
import { readFileSync } from "node:fs";
import path from "node:path";
import { App, Validations } from "aws-cdk-lib";
import type { IConstruct } from "constructs";

const CDK_JSON: string = path.resolve(__dirname, "..", "..", "cdk.json");

interface CdkJson {
  readonly context?: Record<string, unknown>;
}

/** An App configured like the one `cdk synth` creates from cdk.json. */
export function newCliLikeApp(): App {
  const cdkJson = JSON.parse(readFileSync(CDK_JSON, "utf8")) as CdkJson;
  return new App({ context: { ...(cdkJson.context ?? {}) }, analyticsReporting: true });
}

export interface ReportedViolation {
  readonly pluginName: string;
  readonly ruleName: string;
  readonly severity: string;
  readonly constructPaths: readonly string[];
}

interface ValidationReportFile {
  readonly pluginReports: ReadonlyArray<{
    readonly pluginName: string;
    readonly conclusion: string;
    readonly violations: ReadonlyArray<{
      readonly ruleName: string;
      readonly severity: string;
      readonly violatingConstructs: ReadonlyArray<{ readonly constructPath: string }>;
    }>;
  }>;
}

/**
 * Synthesises the app and returns every violation from the policy validation report. aws-cdk-lib throws a
 * `ValidationFailed` error whose message only points at the report file, so the report is the place to find out
 * which rule failed on which construct.
 */
export function synthViolations(app: App): { readonly threw: boolean; readonly violations: ReportedViolation[] } {
  let threw = false;
  try {
    app.synth();
  } catch (error: unknown) {
    if (!(error instanceof Error) || !error.message.includes("validation-report.json")) throw error;
    threw = true;
  }
  return { threw, violations: readReport(app) };
}

export interface Acknowledgement {
  readonly path: string;
  readonly id: string;
  readonly reason: string;
}

/**
 * Every cdk-nag acknowledgement recorded on `root` or below, with the namespace prefix CDK adds to the ID removed.
 * Added in S02 for the construct tests (DataTables, NotificationEngine) that check D23's exact acknowledgement list;
 * TennisFunction.test.ts keeps its own S01 copy so that file stays unchanged.
 */
export function acknowledgements(root: IConstruct): Acknowledgement[] {
  return root.node.findAll().flatMap((c: IConstruct) =>
    c.node.metadata
      .filter((m) => m.type === Validations.ACKNOWLEDGED_RULES_METADATA_KEY)
      .flatMap((m) =>
        Object.entries(m.data as Record<string, string>).map(([id, reason]) => ({
          path: c.node.path,
          id: id.replace(/^(annotation|AwsSolutions)::/i, ""),
          reason,
        })),
      ),
  );
}

function readReport(app: App): ReportedViolation[] {
  let report: ValidationReportFile;
  try {
    report = JSON.parse(readFileSync(path.join(app.outdir, "validation-report.json"), "utf8")) as ValidationReportFile;
  } catch {
    return [];
  }
  return report.pluginReports.flatMap((plugin) =>
    plugin.violations.map((v) => ({
      pluginName: plugin.pluginName,
      ruleName: v.ruleName,
      severity: v.severity,
      constructPaths: v.violatingConstructs.map((c) => c.constructPath),
    })),
  );
}
