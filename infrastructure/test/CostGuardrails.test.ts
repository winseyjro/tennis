// Tests for the CostGuardrails construct: S13 Requirements 8.1–8.3 (design "`CostGuardrails` (`AccountStack`, Q7)",
// D16; INFRASTRUCTURE.md §6.8).
//
// The construct is built alone in a bare stack, so every resource in the template belongs to it. It runs for two
// alert addresses, so an address hard-coded in the construct instead of read from its props fails. The addresses are
// on `.test`, so no synthesised test template can subscribe a real mailbox. That TennisAccount holds this construct,
// with the address bin/app.ts passes, is checked in app.test.ts; cdk-nag in nag.test.ts.
//
// Expected values are written from the requirements and the design, not read from the implementation.
import { type App, Stack } from "aws-cdk-lib";
import { Template } from "aws-cdk-lib/assertions";
import { CostGuardrails } from "../lib/constructs/CostGuardrails";
import { newCliLikeApp } from "./helpers/cdkApp";

const ENV = { account: "111111111111", region: "eu-west-2" } as const;
const STACK_ID = "CostGuardrailsTest";
const BUDGET = "AWS::Budgets::Budget";

const ALERT_EMAILS: readonly string[] = ["budget@cost-guardrails-test.test", "owner@another-budget-test.test"];

interface ResourceJson {
  readonly Type: string;
  readonly Properties?: Record<string, unknown>;
}

function templateFor(budgetAlertEmail: string): Template {
  const app: App = newCliLikeApp();
  const stack = new Stack(app, STACK_ID, { env: ENV });
  new CostGuardrails(stack, "CostGuardrails", { budgetAlertEmail });
  return Template.fromStack(stack);
}

/** Every resource except the CDK version-reporting metadata. */
function resourcesOf(template: Template): ResourceJson[] {
  const all = (template.toJSON() as { Resources?: Record<string, ResourceJson> }).Resources ?? {};
  return Object.values(all).filter((r: ResourceJson) => r.Type !== "AWS::CDK::Metadata");
}

/** The one budget's properties; throws unless the template holds exactly one. */
function budgetProperties(template: Template): Record<string, unknown> {
  const budgets = resourcesOf(template).filter((r: ResourceJson) => r.Type === BUDGET);
  if (budgets.length !== 1) throw new Error(`expected one ${BUDGET}, found ${budgets.length}`);
  return (budgets[0] as ResourceJson).Properties ?? {};
}

/** R8.2's three notifications, each with the one EMAIL subscriber. */
function expectedNotifications(address: string): Array<Record<string, unknown>> {
  const notification = (type: string, threshold: number): Record<string, unknown> => ({
    Notification: {
      NotificationType: type,
      ComparisonOperator: "GREATER_THAN",
      Threshold: threshold,
      ThresholdType: "PERCENTAGE",
    },
    Subscribers: [{ SubscriptionType: "EMAIL", Address: address }],
  });
  return [notification("ACTUAL", 50), notification("ACTUAL", 80), notification("FORECASTED", 100)];
}

describe.each(ALERT_EMAILS)("CostGuardrails with budgetAlertEmail %s", (address: string) => {
  let template: Template;

  beforeAll(() => {
    template = templateFor(address);
  });

  describe("S13 R8.1 one monthly $6 cost budget with no cost filters", () => {
    it("holds exactly one AWS::Budgets::Budget", () => {
      template.resourceCountIs(BUDGET, 1);
    });

    it("has BudgetType COST, TimeUnit MONTHLY and BudgetLimit 6 USD", () => {
      const budget = budgetProperties(template)["Budget"] as Record<string, unknown>;
      expect(budget["BudgetType"]).toBe("COST");
      expect(budget["TimeUnit"]).toBe("MONTHLY");
      expect(budget["BudgetLimit"]).toEqual({ Amount: 6, Unit: "USD" });
    });

    // An exact key list rather than "no CostFilters": FilterExpression, CostTypes, PlannedBudgetLimits and
    // AutoAdjustData would each narrow or change what the budget measures, and the design sets none of them. The
    // design gives no BudgetName either, so CloudFormation names the budget.
    it("sets nothing on Budget beyond BudgetType, TimeUnit and BudgetLimit, so it has no cost filters", () => {
      const budget = budgetProperties(template)["Budget"] as Record<string, unknown>;
      expect(Object.keys(budget).sort()).toEqual(["BudgetLimit", "BudgetType", "TimeUnit"]);
    });
  });

  describe("S13 R8.2 three percentage notifications, each emailing budgetAlertEmail", () => {
    it("has exactly actual > 50%, actual > 80% and forecast > 100%, in any order", () => {
      const notifications = budgetProperties(template)["NotificationsWithSubscribers"] as unknown[];
      expect(notifications).toHaveLength(3);
      expect(notifications).toEqual(expect.arrayContaining(expectedNotifications(address)));
    });

    it("emails only the address from its props", () => {
      const notifications = budgetProperties(template)["NotificationsWithSubscribers"] as Array<{
        Subscribers: Array<{ Address: unknown }>;
      }>;
      const addresses = notifications.flatMap((n) => n.Subscribers.map((s) => s.Address));
      expect(addresses).toEqual([address, address, address]);
    });
  });

  describe("S13 R8.3 no budget action and no other resource", () => {
    it("holds no AWS::Budgets::BudgetsAction", () => {
      template.resourceCountIs("AWS::Budgets::BudgetsAction", 0);
    });

    it("holds only the budget, apart from CDK's version-reporting metadata", () => {
      expect(resourcesOf(template).map((r: ResourceJson) => r.Type)).toEqual([BUDGET]);
    });
  });
});
