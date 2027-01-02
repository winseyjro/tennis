import { Stack, type StackProps } from "aws-cdk-lib";
import type { Construct } from "constructs";
import { CostGuardrails } from "../constructs/CostGuardrails";
import { SupportInbox } from "../constructs/SupportInbox";

/** Fixed so the inbound bucket's policy can name the rule ARN without a dependency cycle (S16 D8). */
const SUPPORT_RULE_SET_NAME = "courtping-support";
export interface AccountStackProps extends StackProps {
    /** Where the budget's notifications are emailed; bin/app.ts passes config.ts's BUDGET_ALERT_EMAIL (S13 R3.6). */
    readonly budgetAlertEmail: string;
    /** The public zone whose apex receives support mail; buildApp passes prod's, the zone the site is served from. */
    readonly hostedZone: { readonly hostedZoneId: string; readonly zoneName: string };
    /** The SupportInbox's addresses; bin/app.ts passes config.ts's constants (S16 R8.1). */
    readonly supportAddress: string;
    readonly forwardingAddress: string;
    readonly supportForwardTo: string;
}

/**
 * Account-wide resources that exist once, not per stage (INFRASTRUCTURE.md §2): the monthly cost budget, moved
 * forward from S08 into S13 (D16). The user deploys this stack (S13 R8.4).
 */
export class AccountStack extends Stack {
    constructor(scope: Construct, id: string, props: AccountStackProps) {
        super(scope, id, props);
        new CostGuardrails(this, "CostGuardrails", { budgetAlertEmail: props.budgetAlertEmail });
        // The receipt rule set is account-wide (one active set per region), so it lives here, not in a stage (S16 D1).
        new SupportInbox(this, "SupportInbox", {
            hostedZone: props.hostedZone,
            ruleSetName: SUPPORT_RULE_SET_NAME,
            supportAddress: props.supportAddress,
            forwardingAddress: props.forwardingAddress,
            forwardTo: props.supportForwardTo,
        });
    }
}
