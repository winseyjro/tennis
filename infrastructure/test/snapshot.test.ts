// One snapshot per stack (task 7.3). These are a safety net that makes any template change show up in review; the
// real checks are the assertions in app.test.ts and nag.test.ts.
//
// The only masked value is `Properties.Analytics` on the `AWS::CDK::Metadata` resource. It is an opaque compressed
// string ("v2:deflate64:...") that encodes the aws-cdk-lib version and the construct types used, so it changes on
// every library bump without telling a reviewer anything. Everything else (the metadata resource itself, the
// BootstrapVersion parameter and the CheckBootstrapVersion rule) stays in the snapshot, because a change there is a
// real change to the deployed template.
import type { Stack } from "aws-cdk-lib";
import { Template } from "aws-cdk-lib/assertions";
import { buildApp } from "../lib/app";
import { BUDGET_ALERT_EMAIL, FORWARDING_ADDRESS, SUPPORT_ADDRESS, SUPPORT_FORWARD_TO, stages } from "../lib/config";
import { newCliLikeApp } from "./helpers/cdkApp";

const ANALYTICS_PLACEHOLDER = "<aws-cdk-lib analytics string, masked>";
const ANALYTICS_PREFIX = "v2:deflate64:";

type StackPick = (built: ReturnType<typeof buildApp>) => Stack;

const STACKS: ReadonlyArray<readonly [string, StackPick]> = [
  ["TennisProd-Stateful", (b) => b.stages.prod.stateful],
  ["TennisProd-Edge", (b) => b.stages.prod.edge],
  ["TennisProd-App", (b) => b.stages.prod.app],
  ["TennisDev-Stateful", (b) => b.stages.dev.stateful],
  ["TennisDev-Edge", (b) => b.stages.dev.edge],
  ["TennisDev-App", (b) => b.stages.dev.app],
  ["TennisAccount", (b) => b.account],
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Returns a copy of the template with each CDK metadata resource's Analytics value replaced by a placeholder. Throws
 * if the value isn't the expected encoded string, so masking can't hide a change in its shape.
 */
function maskVolatile(template: Record<string, unknown>): Record<string, unknown> {
  const copy = structuredClone(template);
  const resources = copy["Resources"];
  if (!isRecord(resources)) return copy;
  for (const [logicalId, resource] of Object.entries(resources)) {
    if (!isRecord(resource) || resource["Type"] !== "AWS::CDK::Metadata") continue;
    const properties = resource["Properties"];
    if (!isRecord(properties) || !("Analytics" in properties)) continue;
    const analytics = properties["Analytics"];
    if (typeof analytics !== "string" || !analytics.startsWith(ANALYTICS_PREFIX)) {
      throw new Error(`${logicalId}: unexpected Analytics value ${JSON.stringify(analytics)}`);
    }
    properties["Analytics"] = ANALYTICS_PLACEHOLDER;
  }
  return copy;
}

describe("R8.4 stack template snapshots", () => {
  test.each(STACKS)("%s", (stackId, pick) => {
    // A fresh app per stack: Template.fromStack synthesises the whole app.
    const stack = pick(buildApp(newCliLikeApp(), stages, {
      budgetAlertEmail: BUDGET_ALERT_EMAIL,
      supportAddress: SUPPORT_ADDRESS,
      forwardingAddress: FORWARDING_ADDRESS,
      supportForwardTo: SUPPORT_FORWARD_TO,
    }));
    expect(stack.stackName).toBe(stackId);
    const template = Template.fromStack(stack).toJSON() as Record<string, unknown>;
    expect(maskVolatile(template)).toMatchSnapshot();
  });
});
