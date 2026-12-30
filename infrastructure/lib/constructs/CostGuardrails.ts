import { CfnBudget } from "aws-cdk-lib/aws-budgets";
import { Construct } from "constructs";

export interface CostGuardrailsProps {
  /** Where every budget notification is emailed (S13 R3.6, R8.2). */
  readonly budgetAlertEmail: string;
}

/** Monthly limit in USD: about £5 (S13 R8.1), the project's cost flag. Budgets bills in USD. */
const MONTHLY_LIMIT_USD = 6;

/**
 * The account's monthly cost budget (S13 R8.1–R8.3, D16; INFRASTRUCTURE.md §6.8): an email at actual spend over 50%
 * and 80% of $6 and at forecast spend over 100%. No budget actions, so nothing is ever stopped automatically, and no
 * cost filters, so it measures the whole account. The path `CostGuardrails/Budget` is part of the budget's logical
 * ID, which app.test.ts locks.
 *
 * L1 CfnBudget because aws-cdk-lib has no L2 budget construct. The stack's region doesn't matter: the Budgets API has
 * one global endpoint, so the budget is account-wide wherever the stack is deployed (S13 task 1), and TennisAccount
 * stays in eu-west-2 with the rest of the project. A budget without actions, and its email notifications, are free;
 * only action-enabled budgets beyond the first two are charged.
 */
export class CostGuardrails extends Construct {
  constructor(scope: Construct, id: string, props: CostGuardrailsProps) {
    super(scope, id);
    const notify = (
      notificationType: "ACTUAL" | "FORECASTED",
      threshold: number,
    ): CfnBudget.NotificationWithSubscribersProperty => ({
      notification: {
        notificationType,
        comparisonOperator: "GREATER_THAN",
        threshold,
        thresholdType: "PERCENTAGE",
      },
      subscribers: [{ subscriptionType: "EMAIL", address: props.budgetAlertEmail }],
    });
    // No budgetName: CloudFormation generates one, so a replacement never clashes on a name.
    new CfnBudget(this, "Budget", {
      budget: {
        budgetType: "COST",
        timeUnit: "MONTHLY",
        budgetLimit: { amount: MONTHLY_LIMIT_USD, unit: "USD" },
      },
      notificationsWithSubscribers: [notify("ACTUAL", 50), notify("ACTUAL", 80), notify("FORECASTED", 100)],
    });
  }
}
