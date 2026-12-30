import { Stack, type StackProps } from "aws-cdk-lib";
import type { Construct } from "constructs";
import { CostGuardrails } from "../constructs/CostGuardrails";

export interface AccountStackProps extends StackProps {
    /** Where the budget's notifications are emailed; bin/app.ts passes config.ts's BUDGET_ALERT_EMAIL (S13 R3.6). */
    readonly budgetAlertEmail: string;
}

/**
 * Account-wide resources that exist once, not per stage (INFRASTRUCTURE.md §2): the monthly cost budget, moved
 * forward from S08 into S13 (D16). The user deploys this stack (S13 R8.4).
 */
export class AccountStack extends Stack {
    constructor(scope: Construct, id: string, props: AccountStackProps) {
        super(scope, id, props);
        new CostGuardrails(this, "CostGuardrails", { budgetAlertEmail: props.budgetAlertEmail });
    }
}
