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
  /** CORS allow-list for the API (S07). Includes this stage's site origin, https://<siteDomain> (S09 D14). */
  readonly siteOrigins: readonly string[];
  /** The stage's website name in hostedZone: the zone apex in prod, dev.<zone> in dev (S06 Q11, S09). */
  readonly siteDomain: string;
  /** When true, www.<siteDomain> is a second name on the certificate and distribution that 301s to siteDomain (Q1). */
  readonly siteWwwRedirect: boolean;
  /** Allows ALLOW_ADMIN_USER_PASSWORD_AUTH on the SPA client so the CLI can get a token (S07 Q2). Dev only. */
  readonly adminPasswordAuth: boolean;
  /** From address of every notification email (S06 Q11). Must be in the sesIdentity domain. */
  readonly senderAddress: string;
  /** The stage's SES domain identity, created by the Stateful stack's SendingDomain (S06 Q11). */
  readonly sesIdentity: string;
  /** Subscribed to the ops topic. null until supplied: dev's in the S06 deploy task, prod's in S11 (S06 Q5). */
  readonly opsEmail: string | null;
  /** The public zone SendingDomain writes the identity's records into; HOSTED_ZONE in both stages (S06 D40). */
  readonly hostedZone: { readonly hostedZoneId: string; readonly zoneName: string };
  /**
   * SES sandbox recipients whose identities the Notifier's send grant must also name: while the account is in the
   * sandbox, SES checks ses:SendEmail against the recipient's identity as well as the sender's (S06 R10.14, D41).
   * Empty in both stages since SES production access (S13 R9.5, D17), when SES stopped checking recipient identities.
   */
  readonly sandboxRecipients: readonly string[];
  /**
   * From address of the user pool's emails (sign-up, email change, forgot password). Must be in the sesIdentity domain.
   * null sends with the Cognito default sender instead, as before S13 (S13 D8).
   */
  readonly authSenderAddress: string | null;
  /**
   * The only addresses the Notifier may email, in lower case; null means anyone (S06 Q8, S13 D14). Dev keeps it after
   * SES production access, so a stranger's dev account never gets alerts.
   */
  readonly allowedRecipients: readonly string[] | null;
}

// Committed on purpose: account IDs aren't secret, and an explicit env keeps synth free of AWS lookups.
export const ACCOUNT_ID = "711801599713";
// Project rule: everything in eu-west-2, except global services AWS requires in us-east-1. Those (S09's CloudFront
// web ACL and CloudFront's ACM certificates) don't change stage config.
export const REGION = "eu-west-2";
// Committed on purpose, as ACCOUNT_ID is: a zone ID isn't secret, and an explicit ID keeps synth free of lookups.
// The zone was created by the domain registration and stays outside CloudFormation (S06 R10.11).
export const HOSTED_ZONE = { hostedZoneId: "Z06216701Z8B7HOAH2L28", zoneName: "courtping.net" } as const;
// TennisAccount's budget emails the owner (S13 Q7, R3.6). Account-wide, so it sits outside the stage list.
export const BUDGET_ALERT_EMAIL = "winseyjro@googlemail.com";
// The support inbox (S16) is account-wide for the same reason: SES allows one active receipt rule set per region per
// account, and the apex isn't a stage's domain. Committed here so lib/ never hard-codes an address (R8.1).
// FORWARDING_ADDRESS is the From of every forwarded copy, apart from SUPPORT_ADDRESS, so a copy can't be mistaken for
// mail sent as help@ (S16 D3). SUPPORT_FORWARD_TO reuses the budget address: it's already committed, so it exposes
// nothing new (S16 Q2).
export const SUPPORT_ADDRESS = `help@${HOSTED_ZONE.zoneName}`;
export const FORWARDING_ADDRESS = `forwarding@${HOSTED_ZONE.zoneName}`;
export const SUPPORT_FORWARD_TO = BUDGET_ALERT_EMAIL;

// Each stage's siteOrigins holds its own site origin, which turns CORS on in prod (S09 D14); dev also allows Vite's
// default dev server (S07 D21). Only prod's apex gets the www redirect: a www.dev. name is pointless (S09 Q1). The
// site names live here so S06's source scan keeps them out of every other file under lib/. Admin password auth needs
// IAM credentials, so it opens nothing to the public, and prod stays SRP-only (S07 D2).
// Each stage sends from its own mail subdomain, so dev's sending reputation and DMARC policy stay apart from prod's
// and the apex stays free for the website (S06 D6, Q11). opsEmail stays null until its owner supplies an address:
// the user gave dev's in S06 task 15.2; prod's stays null for S11 (S06 D5). Dev's sandboxRecipients is empty because
// SES production access was granted on 2026-12-30 (case 179865530000469, S13 task 13), so the Notifier's grant no
// longer needs the recipient's identity ARN that the sandbox required (S06 D41, S13 D17).
// The pool's codes come from a no-reply address in the same identity, apart from the alerts address, so users can
// tell them apart and the Notifier's ses:FromAddress condition stays as it is (S13 D2). Dev's Notifier only emails
// the owner, even once SES is out of the sandbox (S13 D14).
export const stages: readonly StageConfig[] = [
  {
    stage: "prod",
    env: { account: ACCOUNT_ID, region: REGION },
    alarms: true,
    retainData: true,
    siteOrigins: ["https://courtping.net"],
    siteDomain: "courtping.net",
    siteWwwRedirect: true,
    adminPasswordAuth: false,
    senderAddress: "alerts@mail.courtping.net",
    sesIdentity: "mail.courtping.net",
    opsEmail: null,
    hostedZone: HOSTED_ZONE,
    sandboxRecipients: [],
    authSenderAddress: "no-reply@mail.courtping.net",
    allowedRecipients: null,
  },
  {
    stage: "dev",
    env: { account: ACCOUNT_ID, region: REGION },
    alarms: false,
    retainData: false,
    siteOrigins: ["http://localhost:5173", "https://dev.courtping.net"],
    siteDomain: "dev.courtping.net",
    siteWwwRedirect: false,
    adminPasswordAuth: true,
    senderAddress: "alerts@mail.dev.courtping.net",
    sesIdentity: "mail.dev.courtping.net",
    opsEmail: "winseyjro@googlemail.com",
    hostedZone: HOSTED_ZONE,
    sandboxRecipients: [],
    authSenderAddress: "no-reply@mail.dev.courtping.net",
    allowedRecipients: ["winseyjro@googlemail.com"],
  },
];
