// cdk-nag checks for Requirement 9.5 (design D15, INFRASTRUCTURE.md §8).
//
// cdk-nag v3 runs as a CDK policy validation plugin. A finding that isn't acknowledged makes `app.synth()` throw a
// `ValidationFailed` error whose message only names the report file, so the tests read rule names and construct
// paths from `validation-report.json` in the app's output directory.
//
// The control test registers the plugin directly, with the API the design names, to pin down how cdk-nag 3 reports a
// failure. The buildApp tests then prove that buildApp registers it on the app: a non-compliant queue added to a
// stack that buildApp created must fail the same way, and buildApp's own output must pass.
// S13 (R8.1, R8.3): TennisAccount gains the budget and must pass with no acknowledgement (design "Testing Strategy").
import { type App, CfnResource, Stack, Validations } from "aws-cdk-lib";
import { Queue } from "aws-cdk-lib/aws-sqs";
import { AwsSolutionsChecks } from "cdk-nag";
import type { IConstruct } from "constructs";
import { buildApp } from "../lib/app";
import { BUDGET_ALERT_EMAIL, FORWARDING_ADDRESS, SUPPORT_ADDRESS, SUPPORT_FORWARD_TO, stages } from "../lib/config";
import { acknowledgements, newCliLikeApp, type ReportedViolation, synthViolations } from "./helpers/cdkApp";

const NAG_PLUGIN = "AwsSolutions";
const SSL_RULE = "AwsSolutions-SQS4";

function nagErrors(violations: readonly ReportedViolation[]): ReportedViolation[] {
  return violations.filter((v: ReportedViolation) => v.pluginName === NAG_PLUGIN && v.severity === "error");
}

/** A queue without enforceSSL, which AwsSolutions-SQS4 reports. */
function addQueueWithoutSsl(stack: Stack): void {
  new Queue(stack, "Queue");
}

describe("R9.5 cdk-nag fails synthesis on an unacknowledged finding", () => {
  it("control: a queue without SSL enforcement fails AwsSolutions-SQS4 with the plugin registered directly", () => {
    const app: App = newCliLikeApp();
    Validations.of(app).addPlugins(new AwsSolutionsChecks(app, { verbose: true }));
    const stack = new Stack(app, "NagControl", { env: { account: "111111111111", region: "eu-west-2" } });
    addQueueWithoutSsl(stack);

    const { threw, violations } = synthViolations(app);
    expect(threw).toBe(true);
    expect(nagErrors(violations)).toContainEqual(
      expect.objectContaining({ ruleName: SSL_RULE, constructPaths: ["NagControl/Queue/Resource"] }),
    );
  });

  it("buildApp registers cdk-nag on the app: the same queue in TennisDev-App fails synthesis", () => {
    const app: App = newCliLikeApp();
    const built = buildApp(app, stages, {
      budgetAlertEmail: BUDGET_ALERT_EMAIL,
      supportAddress: SUPPORT_ADDRESS,
      forwardingAddress: FORWARDING_ADDRESS,
      supportForwardTo: SUPPORT_FORWARD_TO,
    });
    addQueueWithoutSsl(built.stages.dev.app);

    const { threw, violations } = synthViolations(app);
    expect(threw).toBe(true);
    expect(nagErrors(violations)).toContainEqual(
      expect.objectContaining({ ruleName: SSL_RULE, constructPaths: ["TennisDev-App/Queue/Resource"] }),
    );
  });

  it("buildApp registers cdk-nag on every stage, including prod and TennisAccount", () => {
    const app: App = newCliLikeApp();
    const built = buildApp(app, stages, {
      budgetAlertEmail: BUDGET_ALERT_EMAIL,
      supportAddress: SUPPORT_ADDRESS,
      forwardingAddress: FORWARDING_ADDRESS,
      supportForwardTo: SUPPORT_FORWARD_TO,
    });
    addQueueWithoutSsl(built.stages.prod.stateful);
    addQueueWithoutSsl(built.account);

    const { violations } = synthViolations(app);
    const flagged = nagErrors(violations)
      .filter((v: ReportedViolation) => v.ruleName === SSL_RULE)
      .flatMap((v: ReportedViolation) => v.constructPaths)
      .sort();
    expect(flagged).toEqual(["TennisAccount/Queue/Resource", "TennisProd-Stateful/Queue/Resource"]);
  });

  it("the real buildApp output passes cdk-nag and every other validation", () => {
    const app: App = newCliLikeApp();
    buildApp(app, stages, {
      budgetAlertEmail: BUDGET_ALERT_EMAIL,
      supportAddress: SUPPORT_ADDRESS,
      forwardingAddress: FORWARDING_ADDRESS,
      supportForwardTo: SUPPORT_FORWARD_TO,
    });

    const { threw, violations } = synthViolations(app);
    expect(violations.filter((v: ReportedViolation) => v.severity === "error")).toEqual([]);
    expect(threw).toBe(false);
  });
});

describe("S13 R8.1 / R8.3 TennisAccount passes cdk-nag with no acknowledgement", () => {
  it("holds the budget, has no finding of any severity, and acknowledges no rule", () => {
    const app: App = newCliLikeApp();
    const built = buildApp(app, stages, {
      budgetAlertEmail: BUDGET_ALERT_EMAIL,
      supportAddress: SUPPORT_ADDRESS,
      forwardingAddress: FORWARDING_ADDRESS,
      supportForwardTo: SUPPORT_FORWARD_TO,
    });

    const { violations } = synthViolations(app);
    // Guards against a vacuous pass: an empty TennisAccount would also have no findings.
    const types = built.account.node
      .findAll()
      .filter((c: IConstruct): c is CfnResource => c instanceof CfnResource)
      .map((c: CfnResource) => c.cfnResourceType);
    expect(types).toContain("AWS::Budgets::Budget");
    expect(
      violations.filter((v: ReportedViolation) => v.constructPaths.some((p: string) => p.startsWith("TennisAccount/"))),
    ).toEqual([]);
    // S16: the SupportInbox's own acknowledgements are checked below; the budget's construct has none.
    expect(
      acknowledgements(built.account).filter((a) => !a.path.startsWith("TennisAccount/SupportInbox/")),
    ).toEqual([]);
  });
});
describe("S16 R8.7 TennisAccount's SupportInbox passes cdk-nag, and each acknowledgement gives its reason", () => {
  it("holds the SupportInbox, has no finding of any severity, and synthesises", () => {
    const app: App = newCliLikeApp();
    const built = buildApp(app, stages, {
      budgetAlertEmail: BUDGET_ALERT_EMAIL,
      supportAddress: SUPPORT_ADDRESS,
      forwardingAddress: FORWARDING_ADDRESS,
      supportForwardTo: SUPPORT_FORWARD_TO,
    });
    const { threw, violations } = synthViolations(app);
    // Guards against a vacuous pass: a TennisAccount without the SupportInbox also has no findings.
    const types = built.account.node
      .findAll()
      .filter((c: IConstruct): c is CfnResource => c instanceof CfnResource)
      .map((c: CfnResource) => c.cfnResourceType);
    expect(types).toEqual(expect.arrayContaining(["AWS::SES::ReceiptRule", "AWS::S3::Bucket", "AWS::Lambda::Function"]));
    expect(
      violations.filter((v: ReportedViolation) => v.constructPaths.some((p: string) => p.startsWith("TennisAccount/"))),
    ).toEqual([]);
    expect(threw).toBe(false);
  });
  it("acknowledges only on SupportInbox constructs, each with a reason of real length", () => {
    const app: App = newCliLikeApp();
    const built = buildApp(app, stages, {
      budgetAlertEmail: BUDGET_ALERT_EMAIL,
      supportAddress: SUPPORT_ADDRESS,
      forwardingAddress: FORWARDING_ADDRESS,
      supportForwardTo: SUPPORT_FORWARD_TO,
    });
    const acks = acknowledgements(built.account);
    expect(acks.length).toBeGreaterThan(0);
    for (const a of acks) {
      expect(a.path.startsWith("TennisAccount/SupportInbox/")).toBe(true);
      expect(a.reason.trim().length).toBeGreaterThanOrEqual(20);
    }
  });
});

describe("S08 R5.1 every stack passes cdk-nag with no new acknowledgement", () => {
  // Passes before the alarm exists and stays as a guard: the alarm adds no role, key or policy, so it needs no exception.
  it("has no finding of any severity on Monitoring, and acknowledges nothing there", () => {
    const app: App = newCliLikeApp();
    const built = buildApp(app, stages, {
      budgetAlertEmail: BUDGET_ALERT_EMAIL,
      supportAddress: SUPPORT_ADDRESS,
      forwardingAddress: FORWARDING_ADDRESS,
      supportForwardTo: SUPPORT_FORWARD_TO,
    });
    const { threw, violations } = synthViolations(app);
    expect(threw).toBe(false);
    expect(violations.filter((v: ReportedViolation) => v.constructPaths.some((p: string) => p.includes("/Monitoring/")))).toEqual([]);
    for (const stage of [built.stages.prod.app, built.stages.dev.app]) {
      const monitoring = stage.node.findChild("Monitoring");
      expect(acknowledgements(monitoring)).toEqual([]);
    }
  });
});
