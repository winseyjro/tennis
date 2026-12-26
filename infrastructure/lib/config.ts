// Stage configuration for the CDK app. Only bin/app.ts imports this file, so stacks and constructs receive their
// stage through props and synthesis never depends on the caller's environment or credentials (INFRASTRUCTURE.md §2).

export type StageName = "prod" | "dev";

export interface StageConfig {
  readonly stage: StageName;
  readonly env: { readonly account: string; readonly region: string };
  /** Off in dev so a throwaway stage doesn't page anyone or add alarm cost. */
  readonly alarms: boolean;
  /** RETAIN plus deletion/termination protection when true; dev stays disposable. */
  readonly retainData: boolean;
}

// Committed on purpose: account IDs aren't secret, and an explicit env keeps synth free of AWS lookups.
export const ACCOUNT_ID = "711801599713";
// Project rule: everything in eu-west-2. The us-east-1 CloudFront web ACL (S09) doesn't change stage config.
export const REGION = "eu-west-2";

export const stages: readonly StageConfig[] = [
  { stage: "prod", env: { account: ACCOUNT_ID, region: REGION }, alarms: true, retainData: true },
  { stage: "dev", env: { account: ACCOUNT_ID, region: REGION }, alarms: false, retainData: false },
];
