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
  /** CORS allow-list for the API (S07). S09 adds the CloudFront URL. */
  readonly siteOrigins: readonly string[];
  /** Allows ALLOW_ADMIN_USER_PASSWORD_AUTH on the SPA client so the CLI can get a token (S07 Q2). Dev only. */
  readonly adminPasswordAuth: boolean;
}

// Committed on purpose: account IDs aren't secret, and an explicit env keeps synth free of AWS lookups.
export const ACCOUNT_ID = "711801599713";
// Project rule: everything in eu-west-2. The us-east-1 CloudFront web ACL (S09) doesn't change stage config.
export const REGION = "eu-west-2";

// Prod lists no origin until S09 adds the CloudFront URL, so it has no CORS configuration; dev allows Vite's default
// dev server (S07 D21). Admin password auth needs IAM credentials, so it opens nothing to the public, and prod stays
// SRP-only (S07 D2).
export const stages: readonly StageConfig[] = [
  {
    stage: "prod",
    env: { account: ACCOUNT_ID, region: REGION },
    alarms: true,
    retainData: true,
    siteOrigins: [],
    adminPasswordAuth: false,
  },
  {
    stage: "dev",
    env: { account: ACCOUNT_ID, region: REGION },
    alarms: false,
    retainData: false,
    siteOrigins: ["http://localhost:5173"],
    adminPasswordAuth: true,
  },
];
