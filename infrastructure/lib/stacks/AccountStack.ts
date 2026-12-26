import { Stack } from "aws-cdk-lib";

/**
 * Account-wide resources that exist once, not per stage (INFRASTRUCTURE.md §2). The budget arrives in S08.
 */
export class AccountStack extends Stack {}
