# Infrastructure plan (AWS CDK)

> **Status:** partly built. S01 (`01-foundation`) built the project setup (§3), the empty stacks (§2), `TennisFunction`
> (§5), cdk-nag and `RequireRetention` (§8). S02 (`02-walking-skeleton`) built the CourtAvailability table in
> `DataTables` (§6.1) and the polling path of `NotificationEngine` (§6.4, §7), and deployed both to dev (§10). S04
> (`04-persistence-adapters`) added the other three tables to `DataTables` and deployed them to dev (§6.1, §10). S05
> (`05-court-polling`) added the `ReleaseWindow` schedule, shortened the worker and court-check queue timing, gave the
> worker `dynamodb:UpdateItem`, and deployed to dev (§5, §6.4, §7, §10). S07 (`07-auth-and-preferences-api`) added
> the user pool and SPA client to `StatefulStack` (§6.2), the HTTP API with its three functions to `AppStack` (§6.3),
> and subscription-sync with its failure queue to `NotificationEngine` (§6.4, §7), and deployed them to dev (§10).
> S06 (`06-matching-and-notification`) added each stage's SES identity and its DNS records on `courtping.net`
> (`SendingDomain`) to `StatefulStack` (§2, §6.5), the ops topic (`Monitoring`, §6.7) and `EmailSending` (§6.5) to
> `AppStack`, and the user-notification queues, the notifier and the stream handler's subscriber step to
> `NotificationEngine` (§6.4, §7, §8), and deployed them to dev (§10).
> S09 (`09-web-hosting`) added a us-east-1 `<prefix>-Edge` stack per stage with the site's certificate and web ACL
> (`SiteEdge`, §2), `WebHosting` with the CloudFront Free plan subscription to `AppStack` (§6.6), each stage's site
> origin to the API's CORS allow-list (§6.3), and deployed dev's three stacks, with the site at
> `https://dev.courtping.net` (§10).
> S10 (`10-frontend-app`) added the `ListCourts` function and `GET /courts` route to `PreferencesApi` (§6.3, §7),
> pointed `WebHosting` at the built SPA in `frontend/dist` with search routing, `robots.txt` and the CSP's two
> `style-src` hashes (§6.6), and deployed `TennisDev-App` (§10). The SPA itself is in [`FRONTEND.md`](./FRONTEND.md).
> S13 (`13-auth-email-from-domain`) moved the user pool's emails onto each stage's SES identity (§6.2), gave the
> notifier the dev recipient guard, the daily cap, the permanent-rejection rule and the alerts link (§6.4, §7),
> took the account's SES out of the sandbox in eu-west-2 (§6.5), built the budget in `AccountStack` (§6.8), and
> deployed `TennisDev-Stateful`, `TennisDev-App` and `TennisAccount` (§10).
> S14 (`14-welcome-email`) made `SubscriptionSync` a producer on `UserNotificationQueue` (one environment variable and
> one `sqs:SendMessage` grant), added the Notifier's welcome path, cut the send interval to 150 ms (§6.4, §7), and
> deployed `TennisDev-App` (§10).
> S16 (`16-support-inbox`) gave `courtping.net` an SES identity, an MX record and a receive-only support inbox in
> `AccountStack` (§6.9, §7), and deployed `TennisAccount` (§10).
> Each section marks what is built; everything else is still the proposed plan.
> **Last updated:** December 2026
> Goes with [`component-architecture.drawio`](./component-architecture.drawio) (what runs where),
> [`DATA_MODEL.md`](./DATA_MODEL.md) (tables, access patterns `AP-xx`) and
> [`SOFTWARE_ARCHITECTURE.md`](./SOFTWARE_ARCHITECTURE.md) (code layers and folders).

This document sets out how the infrastructure is built in AWS CDK v2 (TypeScript): which stacks and constructs there
are, the settings and least-privilege permissions for each component, compliance checks, tests, deployment, and cost.
Every setting comes from AWS documentation, the CDK API reference, or the installed AWS skills. §13 lists the sources.
Anything that couldn't be confirmed during research is marked **(verify)** and listed in §12. Those items get checked
when the code is written.

---

## 1. Decisions at a glance

| Area | Decision |
|---|---|
| CDK version | `aws-cdk-lib ^2.279`. The CLI `aws-cdk` is pinned exactly (2.1152.x); it's now versioned separately from the library. The current 2.172 is missing props this plan needs. |
| Stacks | `StatefulStack` (Cognito, DynamoDB, the SES identity and its DNS records), `EdgeStack` (the site's certificate and web ACL, in us-east-1, S09) and `AppStack` (everything else) per stage, plus an `AccountStack` deployed once (budget, and since S16 the support inbox) |
| Cross-stack references | Typed stack props, one direction only (Stateful → App and Edge → App), weak references by default (`@aws-cdk/core:defaultCrossStackReferences: "weak"`). Edge → App crosses regions through `Fn::GetStackOutput` with `Region: us-east-1`, with no `crossRegionReferences` (S09). |
| Physical names | None hard-coded. Generated names reach Lambdas through environment variables. |
| Stateful protection | Termination protection on `StatefulStack`. `deletionProtection: true` and `RETAIN` on every table and the user pool. Tests lock their logical IDs. |
| Lambda | `NodejsFunction`, one shared `TennisFunction` construct: ARM64, Node.js 26, ESM + minify + source maps, AWS SDK bundled, JSON logs, explicit log group (1 month), X-Ray active |
| DynamoDB | `TableV2`, on-demand, AWS-owned key, PITR on UserPreferences only |
| Scheduling | **EventBridge Scheduler** (not an EventBridge Rule) in `Europe/London`, so the polling window and the about-10pm new-date polls follow British Summer Time |
| Queues | SSE-SQS, `enforceSSL`, visibility at least 6× the function timeout, `maxReceiveCount: 5`, DLQs watched by one alarm (§6.7) |
| Stream consumers | Source filter, bounded retries and record age, bisect on error, partial batch responses, SQS on-failure destination (watched by the §6.7 alarm) |
| Auth | Cognito user pool on the Essentials plan (10,000 monthly active users free), email sign-in, an SPA client with no secret using SRP, token rotation and revocation, no `ALLOW_REFRESH_TOKEN_AUTH`. Dev's client also allows admin password auth, so the CLI can get a token (§6.2). |
| API | `HttpApi` L2, Cognito user-pool authorizer tied to the SPA client, explicit `$default` stage throttled to 2 requests a second (burst 10) with JSON access logs, CORS only for the stage's listed origins (§6.3) |
| Email | Each stage's own SES domain identity on `courtping.net` (`mail.courtping.net`, `mail.dev.courtping.net`), created with its Easy DKIM, MAIL FROM and DMARC records by the Stateful stack; one configuration set, bounce and complaint events to the ops topic, `ses:SendEmail` scoped to the identity, configuration set and sender address (§6.5). The user pool sends its codes through the same identity from `no-reply@<sesIdentity>` (S13, §6.2). The account has SES production access in eu-west-2 since 2026-12-30 (S13). |
| Region and hosting plan | `eu-west-2` (London) for everything except the two resources AWS requires in us-east-1 for CloudFront: the site's ACM certificate and the CloudFront web ACL, both in the stage's `<prefix>-Edge` stack (S09). CloudFront on the Free flat-rate plan, subscribed by the App stack (`AWS::PricingPlanManager::Subscription`, S09). |
| Hosting | Private S3 bucket + CloudFront with origin access control (OAC, read and list), a CloudFront Function for SPA routes and the prod `www` redirect, the managed security-headers policy plus a CSP `<meta>` tag, `config.json` written at deploy time, on `courtping.net` (prod) and `dev.courtping.net` (dev). Built in S09 (§6.6). |
| Monitoring | One alarm over the five failure queues (5 alarm metrics, inside the 10 free), sent to one SNS email topic. Built in S08 (§6.7). |
| Cost guardrails | AWS Budget ($6/month, three alerts; built and deployed in S13, §6.8), API stage throttling, SQS `maxConcurrency`, the notifier's per-user cap of 20 alert emails a day (S13, §6.4). No reserved concurrency. |
| Compliance | cdk-nag `AwsSolutionsChecks`. Each suppression has a written reason. `cdk synth --strict` in CI. |
| Testing | `aws-cdk-lib/assertions` tests per construct: IAM statements, event-source settings, logical-ID locks, plus one snapshot per stack |

---

## 2. Stacks and stages

```mermaid
flowchart TB
    subgraph APPC["CDK app (infrastructure/bin/app.ts)"]
        subgraph ACC["AccountStack (deployed once)"]
            BUD["AWS Budget + email alerts"]
        end
        subgraph PROD["Stage: prod"]
            SP["TennisProd-Stateful<br/>terminationProtection: true<br/>DataTables, UserAuth, SendingDomain"]
            EP["TennisProd-Edge (us-east-1)<br/>terminationProtection: true<br/>SiteEdge: certificate, web ACL"]
            AP["TennisProd-App<br/>NotificationEngine, PreferencesApi,<br/>EmailSending, WebHosting, Monitoring"]
            SP -- "typed props<br/>(tables, userPool, client)" --> AP
            EP -- "typed props<br/>(certificate, web ACL ARN)" --> AP
        end
        subgraph DEV["Stage: dev"]
            SD["TennisDev-Stateful"]
            ED["TennisDev-Edge (us-east-1)"]
            AD["TennisDev-App<br/>alarms off, DESTROY policies"]
            SD --> AD
            ED --> AD
        end
    end
```

**Why two stacks per stage.** CDK guidance is to keep stateful resources in their own stack with termination
protection, so the app stack can be redeployed or torn down freely. References only go one way, from Stateful to App.
CDK passes them through typed props like `readonly tables: DataTables`. A reference going back the other way would
create a cycle. For example, a Cognito trigger Lambda defined in AppStack would make the user pool depend on AppStack.
Any future Cognito trigger therefore lives in StatefulStack.

**Weak cross-stack references.** By default, a cross-stack reference creates an `Fn::ImportValue` export. CloudFormation
then refuses to remove that export while the other stack still uses it (the "deadly embrace"). Setting
`@aws-cdk/core:defaultCrossStackReferences` to `"weak"` in `cdk.json` makes CDK use stack outputs instead, so there is
no export lock. Weak references no longer stop you deleting the producer stack, so termination protection on
StatefulStack covers that gap.

**As built (S02).** `StatefulStack` exposes `tables: StatefulTables`, and `buildApp()` passes it to `AppStack`
through typed props. AppStack reads the CourtAvailability table's `Ref`, `Arn` and `StreamArn`. CDK publishes each as
a plain (non-exported) output of the Stateful stack, and the App template reads it with `Fn::GetStackOutput`. No
template contains `Fn::ImportValue`, and `app.test.ts` checks that. CloudFormation resolves a `Fn::GetStackOutput`
when the App stack is created or updated, and it doesn't stop the table being deleted or replaced while App still
uses it ([`Fn::GetStackOutput`](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/intrinsic-function-reference-getstackoutput.html)).
So after anything replaces a table, redeploy the App stack straight away. `buildApp()` also calls
`appStack.addStackDependency(stateful)`, so `cdk deploy <prefix>-App` deploys the tables first even if a later change
removes every reference. (`addDependency` is deprecated in aws-cdk-lib 2.279.0.) `app.test.ts` checks that each App
stack depends on its own Stateful stack only.

**As built (S04).** `StatefulTables` exposes all four tables as `ITableV2`: `courtAvailability`, `userPreferences`,
`courtSubscription` and `notificationHistory`. AppStack still reads only `courtAvailability`, so the three new tables
add no output to the Stateful stack and no reference to the App stack. Each one gets its outputs when S06 or S07
first passes it to a construct. S07 wired all three (below).

**As built (S07).** `StatefulStack` also exposes `auth: StatefulAuth`, which holds `userPool: IUserPool` and
`spaClient: IUserPoolClient`. It is a separate prop from `tables`, so the `tables` prop and the tests that check its
keys didn't change. `buildApp()` passes `stateful.auth` to `AppStack` next to `stateful.tables`. `AppStack` gives the
pool, the client, UserPreferences and NotificationHistory to `PreferencesApi` (§6.3), and UserPreferences and
CourtSubscription to `NotificationEngine` for subscription-sync (§6.4). Each Stateful stack gains 9 outputs, next to
S02's three for CourtAvailability, and its own App stack reads every one through `Fn::GetStackOutput`:

| Value | Read by |
|---|---|
| User pool `Ref` | the authorizer's issuer, `https://cognito-idp.<region>.amazonaws.com/<pool ID>` |
| SPA client `Ref` | the authorizer's audience |
| UserPreferences `Ref`, `Arn` | the get- and put-preferences functions' `USER_PREFERENCES_TABLE` and grants |
| UserPreferences `StreamArn` | the subscription-sync event source mapping and its stream-read statement |
| NotificationHistory `Ref`, `Arn` | the list-notifications function's `NOTIFICATION_HISTORY_TABLE` and grant |
| CourtSubscription `Ref`, `Arn` | the subscription-sync function's `COURT_SUBSCRIPTION_TABLE` and its two statements |

There are no `CfnOutput`s for the pool, client or API IDs (S07 design D24). The deploy notes read them from
`describe-stack-resources`, as earlier specs did (§10), so the only outputs are the ones the weak references need.
`app.test.ts` checks that every App reference names its own stage's Stateful stack and that no template uses
`Fn::ImportValue`.

**As built (S06).** `StatefulStack` creates `SendingDomain` after `UserAuth` (construct ID `SendingDomain`, which is
part of its resources' logical IDs). It holds the stage's SES domain identity and its six DNS records in the
`courtping.net` hosted zone (§6.5), so an App redeploy or destroy never resets the identity's DKIM tokens,
verification or sending reputation (S06 design D36). Each Stateful stack went from 7 to 14 resources, with no new
parameter or output: the records name the zone by its ID, and `EmailSending` in the App stack imports the identity
by its config name, not by reference (S06 D35). `AppStack` creates `Monitoring` and `EmailSending` before
`NotificationEngine`, which takes `email` (the `SesSending` interface, §6.5) and `notificationHistory` as new props.
The S06 code reads only Stateful outputs that S02 and S07 already publish.

**As built (S09): the Edge stacks.** CloudFront reads ACM certificates and `CLOUDFRONT`-scope web ACLs only from
us-east-1, so each stage has a third stack there, `TennisProd-Edge` and `TennisDev-Edge` (`EdgeStack`, S09 design
D1). It holds only `SiteEdge` (§6.6): the stage's certificate (`SiteEdgeCertificateFEB409CE`) and web ACL
(`SiteEdgeWebAclE9EB0AFE`), 2 resources besides `AWS::CDK::Metadata`. `buildApp()` creates it after the Stateful
stack with the stage's account, `region: CLOUDFRONT_REGION` (`"us-east-1"`, a constant in `EdgeStack.ts`, not a stage
setting), the stage's tags, `terminationProtection: config.retainData` and `RequireRetention` with `retainData`, and
calls `appStack.addStackDependency(edgeStack)` next to the Stateful dependency. `StageStacks` gains `edge`. The Edge
stack depends on nothing, so `cdk deploy <prefix>-Stateful <prefix>-Edge <prefix>-App` deploys them in that order.

The App stack reads the two values through the same weak references as the Stateful ones. In aws-cdk-lib 2.279.0 a
weak reference to a stack in another region becomes `Fn::GetStackOutput` with `Region: us-east-1`, so no
`crossRegionReferences` flag is set and there is no SSM parameter, `Custom::CrossRegionExport*` resource or Lambda
(S09 D2; `app.test.ts` checks for all three). Each Edge stack publishes two plain outputs,
`PublishOutputRefSiteEdgeCertificateFEB409CE2F87817D` (the certificate ARN) and
`PublishOutputFnGetAttSiteEdgeWebAclE9EB0AFEArn4FD5357A` (the web ACL ARN), and each App template reads them in three
places: the certificate ARN in the distribution's `AcmCertificateArn`, and the web ACL ARN in its `WebACLId` and in
the Free plan subscription's second `ResourceArns` entry. `app.test.ts` checks that every App `Fn::GetStackOutput` names its own stage's Stateful or Edge stack, and
that each Edge one has `Region` `us-east-1`. The app synthesises seven stacks: `TennisProd-Stateful`,
`TennisProd-Edge`, `TennisProd-App`, `TennisDev-Stateful`, `TennisDev-Edge`, `TennisDev-App` and `TennisAccount`.

**Environments.** Each stage has `env: { account, region }` written explicitly in `infrastructure/lib/config.ts`.
Using `CDK_DEFAULT_*` makes the synthesised template depend on whoever runs it, which CDK guidance says not to do for
production. Only `bin/app.ts` imports config values and passes them to `buildApp()` in `lib/app.ts`; files under
`lib/` may only `import type` from `config.ts`, and nothing under `lib/` reads `process.env`. `infrastructure/test/app.test.ts`
checks both rules.

**Stages.** Stack IDs carry a stage prefix (`TennisProd-…`), and the construct IDs inside them are the same across
stages. The stacks are plain `Stack`s, not `cdk.Stage`s, so CLI commands name them directly. The dev stage exists
(§14 item 4): same account and region as prod, `alarms: false` (a second alarm would double the alarm-metric count), `retainData: false`, so
its tables use `DESTROY` and `TennisDev-Stateful` has no termination protection. `TennisAccount` uses the prod env.
Every stack is tagged `Project=tennis-notifier`, `ManagedBy=cdk` and `Stage=prod|dev|account` through its `tags` prop
(with `@aws-cdk/core:explicitStackTags`, `Tags.of(stack)` doesn't produce stack-level tags).

```ts
// infrastructure/lib/config.ts (as built in S13, comments shortened)
export interface StageConfig {
  readonly stage: "prod" | "dev";
  readonly env: { readonly account: string; readonly region: string };
  readonly alarms: boolean;
  readonly retainData: boolean;            // RETAIN + deletionProtection when true
  readonly siteOrigins: readonly string[]; // CORS allow-list: https://<siteDomain>, plus localhost in dev
  readonly siteDomain: string;             // the stage's website name in hostedZone (S09)
  readonly siteWwwRedirect: boolean;       // www.<siteDomain> 301s to siteDomain; zone apex only (S09)
  readonly adminPasswordAuth: boolean;     // dev only: lets the CLI get a token (§6.2)
  readonly senderAddress: string;          // From address of every notification email, in the sesIdentity domain
  readonly sesIdentity: string;            // the stage's SES domain identity, created by SendingDomain
  readonly opsEmail: string | null;        // subscribed to the ops topic; null until its owner supplies one
  readonly hostedZone: { readonly hostedZoneId: string; readonly zoneName: string }; // HOSTED_ZONE in both stages
  readonly sandboxRecipients: readonly string[]; // SES sandbox recipients the send grant must also name
  readonly authSenderAddress: string | null;     // From of the pool's emails, in sesIdentity; null = Cognito sender (S13)
  readonly allowedRecipients: readonly string[] | null; // the only addresses the notifier may email; null = anyone (S13)
}
export const HOSTED_ZONE = { hostedZoneId: "Z06216701Z8B7HOAH2L28", zoneName: "courtping.net" } as const;
export const BUDGET_ALERT_EMAIL = "winseyjro@googlemail.com"; // TennisAccount's budget notifications (S13)
export const SUPPORT_ADDRESS = `help@${HOSTED_ZONE.zoneName}`;       // the one address the inbox receives for (S16)
export const FORWARDING_ADDRESS = `forwarding@${HOSTED_ZONE.zoneName}`; // From of every forwarded copy (S16)
export const SUPPORT_FORWARD_TO = BUDGET_ALERT_EMAIL;                // where forwarded copies go (S16)
```

The built `StageConfig` holds `stage`, `env`, `alarms` and `retainData`, plus `siteOrigins` and `adminPasswordAuth`
since S07, `senderAddress`, `sesIdentity`, `opsEmail`, `hostedZone` and `sandboxRecipients` since S06,
`siteDomain` and `siteWwwRedirect` since S09, and `authSenderAddress` and `allowedRecipients` since S13. Each later
field is added by the spec that first uses it.

The S13 fields (S13 design D2, D8, D14, D17):

| Stage | `authSenderAddress` | `allowedRecipients` | `sandboxRecipients` |
|---|---|---|---|
| prod | `no-reply@mail.courtping.net` | `null` (anyone) | `[]` |
| dev | `no-reply@mail.dev.courtping.net` | `["winseyjro@googlemail.com"]` | `[]` since SES production access (was `["winseyjro@googlemail.com"]`) |

- **`authSenderAddress`** must end in `@` + the stage's `sesIdentity` and differ from `senderAddress`, so users can
  tell account mail from alerts and the notifier's `ses:FromAddress` condition stays as it is (§6.2). `null` sends
  with the Cognito default sender, a one-line rollback (D8).
- **`allowedRecipients`**, where it isn't `null`, is non-empty, lower case and has no repeats. Dev keeps its list after
  production access, so a stranger's dev account never gets alerts (§6.4). Prod's is `null`, and `config.test.ts`
  fails if it isn't.
- **`BUDGET_ALERT_EMAIL`** is account-wide, so it sits outside the stage list. `bin/app.ts` passes it to
  `buildApp(app, stages, { budgetAlertEmail })`, which passes it to `AccountStack`, so `bin/app.ts` stays the only
  reader of `config.ts` (§6.8).

| Stage | `siteOrigins` | `adminPasswordAuth` |
|---|---|---|
| prod | `["https://courtping.net"]` (S09; `[]` until then) | `false` |
| dev | `["http://localhost:5173", "https://dev.courtping.net"]` (S09 added the second) | `true` |

`http://localhost:5173` is Vite's default dev-server address, and S10's SPA uses Vite. Until S09 prod listed no
origin, because there was no prod site. S09 added each stage's site origin, `https://<siteDomain>`, and nothing else
(S09 D14), which turned CORS on in prod (§6.3). No `*.cloudfront.net` origin is listed: the default CloudFront domain
still serves the page, but the API refuses its origin, and nothing links to it (S09 D7). Both are flags that the
constructs read instead of the stage name, like `alarms` and `retainData`. `app.test.ts` swaps their values between
the stages, so a value read from the wrong stage, or hard-coded in `lib/`, fails a test.

The S09 fields (S09 design D14, Q1):

| Stage | `siteDomain` | `siteWwwRedirect` |
|---|---|---|
| prod | `courtping.net` | `true`: `www.courtping.net` is a second name on the certificate and distribution, and 301s to `https://courtping.net` (path kept, query dropped) |
| dev | `dev.courtping.net` | `false`: a `www.dev.` name is pointless |

`config.test.ts` checks, each rule with a failing example: `siteDomain` is the zone or a subdomain of it; it isn't a
`sesIdentity`, `mail.<zone>` or a name under any stage's `sesIdentity`; the two stages' `siteDomain`s differ;
`siteOrigins` holds `https://<siteDomain>` exactly once and every entry is an origin (no path, no trailing slash);
`siteWwwRedirect` is `true` only on the zone apex; `hostedZone` is `HOSTED_ZONE` in both stages; no entry is a
`*.cloudfront.net` origin. S06's source scan (below) covers the new files under `lib/`, so the site names live only in
`config.ts`.

The S06 fields (S06 design D5, D6, D40, D41):

| Stage | `senderAddress` | `sesIdentity` | `opsEmail` | `hostedZone` | `sandboxRecipients` |
|---|---|---|---|---|---|
| prod | `alerts@mail.courtping.net` | `mail.courtping.net` | `null` until S11 | `HOSTED_ZONE` | `[]` |
| dev | `alerts@mail.dev.courtping.net` | `mail.dev.courtping.net` | `winseyjro@googlemail.com` (given in S06 task 15.2) | `HOSTED_ZONE` | `["winseyjro@googlemail.com"]` (S06); `[]` since S13 |

- **`HOSTED_ZONE`** is `{ hostedZoneId: "Z06216701Z8B7HOAH2L28", zoneName: "courtping.net" }`, the public zone that
  the user's Route 53 registration of `courtping.net` created on 2026-12-28. It is committed by value, as
  `ACCOUNT_ID` is: a zone ID isn't secret, and a fixed ID keeps synthesis free of lookups. The zone stays outside
  CloudFormation; `SendingDomain` imports it with `fromPublicHostedZoneAttributes` and only adds records (S06 D38), and
  S09's `SiteEdge` and `WebHosting` import it the same way (no template holds an `AWS::Route53::HostedZone`). Both
  stages set `hostedZone: HOSTED_ZONE`, the way both set `env` from `ACCOUNT_ID`, so `SendingDomain` reads
  `props.config.hostedZone` and `lib/` keeps its type-only import of `config.ts` (S06 D40). If the zone is ever recreated,
  its ID changes and `HOSTED_ZONE` must follow.
- **The `courtping.net` name plan (S06 Q11).** Each stage sends from its own mail subdomain, so dev's sending
  reputation and DMARC policy stay apart from prod's, and the apex stays free for the website:

  | Name | Use | Built by |
  |---|---|---|
  | `courtping.net` | prod website (A and AAAA aliases to prod's distribution) | S09 (§6.6), in `TennisProd-App`; created by the first prod deploy (S11) |
  | `www.courtping.net` | 301 redirect to `https://courtping.net` (A and AAAA aliases to prod's distribution) | S09 (§6.6), in `TennisProd-App`; created by the first prod deploy (S11) |
  | `dev.courtping.net` | dev website (A and AAAA aliases to dev's distribution) | S09 (§6.6), in `TennisDev-App`; deployed (§10) |
  | `mail.courtping.net` | prod SES identity, MAIL FROM `bounce.mail.courtping.net` | S06, in `TennisProd-Stateful`; created by the first prod deploy (S11) |
  | `courtping.net` (MX), `_dmarc.courtping.net` (TXT), three DKIM CNAMEs, `bounce.courtping.net` (MX and SPF TXT) | the support inbox's receiving and sending records; no TXT on the apex itself (S16 D5) | S16 (§6.9), in `TennisAccount`; deployed (§10) |
  | `mail.dev.courtping.net` | dev SES identity, MAIL FROM `bounce.mail.dev.courtping.net` | S06, in `TennisDev-Stateful`; deployed and verified (§10) |

- **`opsEmail`** may be `null`, and a `null` stage gets the ops topic with no subscription, so no placeholder address
  is ever committed. A config test rejects empty, malformed and reserved-domain values, and a second one fails while
  dev's is `null`, which kept the dev deploy from running without an address (S06 D30).
- **`sandboxRecipients`** lists the verified addresses that the notifier's send grant also names while the account is
  in the SES sandbox (§6.5, §7). S13 emptied dev's list after production access was granted (S13 D17), so both
  stages now hold `[]`.
- **Config tests** check that `senderAddress` is in its `sesIdentity` domain, that each `sesIdentity` is a subdomain of
  the zone, and that the two stages' identities differ. A source scan checks that no file under `infrastructure/lib/`
  other than `config.ts`, and none under `backend/src/`, holds a stage's `sesIdentity`, the zone name or the legacy
  `winseyjro.uk`. `app.test.ts`' variant stages give each stage its own zone, identity, sender and recipients, so a
  value hard-coded in `lib/` fails a test.

**Physical names.** Nothing is hard-coded (`tableName`, `queueName`, `functionName`, `ruleName`). A fixed name stops a
stack being deployed twice in one account, and stops CloudFormation replacing a resource when an immutable property
changes. It would also clash with the current stack while both run during the cut-over. Code gets names from
environment variables set from `table.tableName` and `queue.queueUrl`.

**Logical ID stability.**
- Construct IDs are short and fixed. They're never built from variables and never renamed after the first deploy.
- `cdk diff` runs before every deploy. Any "requires replacement" on a stateful resource stops the deploy.
- `cdk refactor --unstable=refactor` is the tool for later moves or renames. It must run in a deploy that changes
  nothing else.

### Removal and deletion protection

| Resource | `removalPolicy` | `deletionProtection` | PITR | Why |
|---|---|---|---|---|
| Cognito user pool | RETAIN | true | n/a | Accounts can't be recreated |
| UserPreferences | RETAIN | true | on | Only table holding data users typed in |
| CourtSubscription | RETAIN | true | off | Can be rebuilt from UserPreferences, but rebuilding is a chore |
| NotificationHistory | RETAIN | true | off | 90-day log. Losing it at worst sends each user one repeat email, so PITR stays off (DATA_MODEL.md §8 Q3, answered in S04). |
| CourtAvailability | RETAIN | true | off | Rebuilt by the next poll. Kept anyway, because recreating it changes the stream ARN and orphans the event source mapping. |
| SES identity and its six DNS records (`SendingDomain`, S06) | RETAIN | n/a | n/a | A new identity means new DKIM tokens, another verification wait and a reset sending reputation |
| Site certificate (`SiteEdge/Certificate`, S09) | RETAIN | n/a | n/a | A new certificate means another DNS validation wait, and the old one can't be deleted while CloudFront still uses it |
| Log groups | DESTROY | n/a | n/a | Retention-limited anyway |
| Web bucket (`WebHosting/Bucket`, S09) | DESTROY, **no** `autoDeleteObjects` | n/a | n/a | Rebuilt from git on every deploy. A teardown empties it by hand first (§10): `autoDeleteObjects` would add a CDK Lambda whose log group never expires (S09 D10). |
| Web ACL (`SiteEdge/WebAcl`, S09) | DESTROY in both stages | n/a | n/a | A retained web ACL left without a Free plan bills about $8 a month (§11), and WAF already refuses to delete one a distribution still uses (S09 D5) |
| Queues, topics, schedules | default (DESTROY) | n/a | n/a | No durable state |

In the dev stage (`retainData: false`), every row uses DESTROY with no deletion protection. The four table rows are
built: CourtAvailability in S02, the other three in S04. The user pool row is built too (S07): `UserAuth` keys the
pool's `removalPolicy` and `DeletionProtection` off `retainData` in the same way, and `UserAuth.test.ts` checks all
four `retainData`/stage combinations. The SES row is built too (S06): `SendingDomain` applies the policy from
`retainData` to all seven of its resources with `RemovalPolicies.of(this)`, which also reaches the records
`EmailIdentity` creates as L1 children, so prod has `Retain`/`Retain` on each and dev `Delete`/`Delete`. A
`cdk destroy TennisDev-Stateful` therefore deletes the dev identity, and the next deploy waits for verification again.
The S09 rows are built too: `SiteEdge` gives the certificate `Retain`/`Retain` when `retainData` and `Delete`/`Delete`
otherwise, and the web ACL `Delete`/`Delete` in both stages (`SiteEdge.test.ts`); the web bucket is `Delete` in both
stages with no `Custom::S3AutoDeleteObjects` resource (`WebHosting.test.ts`). The SPA client has no retention policy in either stage, so CloudFormation's
default (delete) applies. Losing it loses no data, only the client ID, which the authorizer's audience and the SPA's
config would then have to follow; its logical ID is locked like the pool's, so it is never replaced by accident. `DataTables` keys `removalPolicy` and `deletionProtection`
off `retainData`, not the stage name, and `DataTables.test.ts` checks all four `retainData`/stage combinations for
each table. PITR doesn't follow `retainData`: it is on for UserPreferences in every stage, dev included (a table of a
few KB costs under a cent a month, and one setting keeps dev a faithful test of prod), and off for the other three in
every stage (S04 design D10).

---

## 3. Project setup

| Item | Setting | Why |
|---|---|---|
| Workspaces | The repo root `package.json` declares `backend`, `infrastructure` and `packages/*` | One lockfile. `NodejsFunction` bundles from it. |
| CDK CLI | `aws-cdk` exact pin (`2.1152.0`) in `infrastructure` devDependencies; always `npx cdk` | The CLI and library release separately. A newer CLI reads older library output, but not the reverse. |
| Library | `aws-cdk-lib ^2.279`, `constructs ^10.5.1` | Needed for `featurePlan`, `refreshTokenRotationGracePeriod`, `pointInTimeRecoverySpecification`, `HttpStage.accessLogSettings`. `constructs ^10.5.1` is cdk-nag 3's peer minimum. |
| Node | Node 22 or later locally and in CI | Required by the current CLI |
| TS runner | `"app": "npx tsc --noEmit && npx tsx bin/app.ts"` | `tsx` runs TypeScript directly but doesn't type-check, so `tsc` does that first |
| esbuild | A devDependency of `infrastructure` (exact pin) | `NodejsFunction` bundles with local esbuild. It builds a Docker image only when `forceDockerBundling` is set or no local esbuild is found (§12 item 2). |
| `cdk.json` | Every feature flag from the pinned CLI's `cdk init app --language typescript` template, kept in `infrastructure/test/fixtures/cdk-init-context.json`; review with `cdk flags --unstable=flags` | New-project defaults. The template already sets `@aws-cdk/core:defaultCrossStackReferences: "weak"` (confirmed in aws-cdk-lib 2.279.0, flag added in 2.254.0), `aws-lambda:useCdkManagedLogGroup`, `core:explicitStackTags`, CloudFront redirect-to-HTTPS. `toolchain.test.ts` fails if a CLI bump changes the template and the fixture isn't regenerated. |
| `cdk.context.json` | Committed whenever it exists. There is none yet, because no construct does a context lookup. | Keeps synthesis deterministic |
| Lint | ESLint with `eslint-plugin-awscdk` (community-maintained) recommended rules on `infrastructure/**` | Catches common CDK mistakes: non-readonly props, a construct that passes `scope` instead of `this`. The plugin's rules need type information, so `projectService` is on for `infrastructure/**` only, and `infrastructure/tsconfig.json` must include every linted file (`bin`, `lib`, `test`). |
| Bootstrap | eu-west-2 was already bootstrapped by the legacy app, so S01 upgraded it with `aws-vault exec tennis -- npx cdk bootstrap aws://711801599713/eu-west-2 --termination-protection`, run from `infrastructure/` with the pinned CLI | Default qualifier (`hnb659fds`). `CDKToolkit` is at bootstrap version 34 with termination protection on, and `FileAssetsBucketKmsKeyId` is `AWS_MANAGED_KEY` (no customer KMS key). Don't pass `--bootstrap-customer-key`, which adds a KMS key (~$1 a month). No permissions boundary needed for a single-person account. us-east-1 was bootstrapped the same way for the Edge stacks in S09 (`aws://711801599713/us-east-1`, version 34, termination protection on, §10). |

---

## 4. Constructs

```
infrastructure/
├── bin/app.ts                         # the only importer of config values; calls buildApp(new App(), stages)
├── lib/
│   ├── app.ts                         # buildApp(): creates the stacks, applies tags, RequireRetention and cdk-nag
│   ├── config.ts                      # StageConfig per stage and HOSTED_ZONE (§2)
│   ├── stacks/
│   │   ├── StatefulStack.ts           # DataTables, UserAuth, SendingDomain
│   │   ├── EdgeStack.ts               # SiteEdge, in us-east-1 (CLOUDFRONT_REGION); built in S09
│   │   ├── AppStack.ts                # NotificationEngine, PreferencesApi, EmailSending, WebHosting, Monitoring
│   │   └── AccountStack.ts            # CostGuardrails, SupportInbox
│   ├── constructs/
│   │   ├── TennisFunction.ts          # shared Lambda defaults (§5)
│   │   ├── DataTables.ts              # four TableV2s (§6.1); S02 built CourtAvailability, S04 the other three
│   │   ├── UserAuth.ts                # user pool + SPA client (§6.2); built in S07
│   │   ├── SendingDomain.ts           # SES domain identity, DKIM, MAIL FROM and DMARC records (§6.5); built in S06
│   │   ├── PreferencesApi.ts          # HttpApi, authorizer, stage, four API functions (§6.3); built in S07, ListCourts in S10
│   │   ├── NotificationEngine.ts      # schedules, queues, five engine functions, event sources (§6.4); S02 built the polling path, S07 subscription-sync, S06 the notifier
│   │   ├── EmailSending.ts            # identity import, configuration set, grantSend() helper (§6.5); built in S06
│   │   ├── SiteEdge.ts                # site certificate + CloudFront web ACL (§6.6); built in S09
│   │   ├── WebHosting.ts              # bucket, OAC, distribution, routing function, records, deployments, Free plan (§6.6); built in S09
│   │   ├── webContent.ts              # pure functions: routing function source, CSP, rendered HTML, robots.txt, config.json (§6.6); S09, extended in S10
│   │   ├── Monitoring.ts              # ops topic (S06) + the failure-queue alarm (S08) (§6.7)
│   │   ├── CostGuardrails.ts          # CfnBudget (§6.8)
│   │   └── SupportInbox.ts            # apex SES identity, MX and DMARC, inbound bucket, receipt rule, Forwarder (§6.9); built in S16
│   └── aspects/
│       └── RequireRetention.ts        # synth fails on a log group without retention or a table without RETAIN in prod
└── test/                              # one test file per construct (§9)
    └── fixtures/                      # site/: S09's placeholder site (moved from infrastructure/site/ in S10); site-s10/: a built-site fixture
```

Since S10 the site comes from `frontend/dist` (the SPA's build output, §6.6), so `npm run build -w frontend` must run
before `cdk synth`. Without it, `npm run synth` stops with "Run npm run build -w frontend first" (S10 R5.5), and a
direct `cdk synth` fails in `AppStack`'s `builtSiteDirectory` with the same instruction. Verify builds the SPA before
its `synth` step.

The wiring sits in `lib/app.ts` rather than in `bin/app.ts`, so the tests build exactly the app that `cdk synth`
produces. S01 built `config.ts`, `app.ts`, the three stacks (then empty), `TennisFunction` and `RequireRetention`.
S02 added `DataTables` (CourtAvailability only) to `StatefulStack` and `NotificationEngine` (one schedule, four
queues, the orchestrator, worker and stream-handler) to `AppStack`; `AccountStack` stayed empty until S13. S04 added
UserPreferences, CourtSubscription and NotificationHistory to `DataTables`. S05 added the second schedule,
`ReleaseWindow`, to `NotificationEngine`. S07 added `UserAuth` to `StatefulStack` after `DataTables`,
`PreferencesApi` to `AppStack` after `NotificationEngine`, and subscription-sync to `NotificationEngine` after its
schedules. S06 added `SendingDomain` to `StatefulStack` after `UserAuth`, `Monitoring` (the ops topic only) and
`EmailSending` to `AppStack` before `NotificationEngine` (which needs `email` at construction), and the
user-notification queues and the notifier to `NotificationEngine` after subscription-sync. S09 added `EdgeStack` with
`SiteEdge`, created by `buildApp()` after each Stateful stack, and `WebHosting` to `AppStack` after `PreferencesApi`
(whose new `apiEndpoint` property the CSP and `config.json` read; it adds no resource), with `siteDirectory`
`infrastructure/site/`. S10 added `ListCourts` to `PreferencesApi` after its three functions, moved S09's placeholder
site to `infrastructure/test/fixtures/site/` (now used only by tests) and pointed `AppStack`'s `siteDirectory` at
`frontend/dist`. S13 added `CostGuardrails` (the budget) to `AccountStack`, and made `StatefulStack`'s user pool
depend on `SendingDomain`. `webContent.ts` holds no construct: its functions are plain TypeScript, so the routing
function's source is a string built from config rather than a committed `.js` file, which `.gitignore` ignores (S09
D9). Each was added after the
existing constructs, or at a new construct path, so no existing construct ID or logical ID moved: logical IDs come
from construct paths, not creation order. The other constructs arrive with the specs that use them.

Each construct takes its dependencies as typed, readonly props and exposes only what other constructs need, for
example `DataTables.userPreferences: ITableV2` and `EmailSending.grantSend(fn)`. Function permissions are granted
inside the construct that creates the function. That way the permissions in §7 sit next to the code they cover.

---

## 5. Lambda: the `TennisFunction` construct

All nine functions (eight until S10 added `ListCourts`) use one wrapper around `NodejsFunction`, so the defaults live
in one place. CDK's property injection feature can do the same job, but for nine functions a plain wrapper is easier
to read.

| Prop | Value | Reason |
|---|---|---|
| `runtime` | `Runtime.NODEJS_26_X` | Newest LTS runtime, supported until April 2029. Node 22 (in SPEC.md) is deprecated in May 2027. Don't use `NODEJS_LATEST`, which can change under you. |
| `architecture` | `Architecture.ARM_64` | Graviton is about 20% cheaper per GB-second for the same work |
| `memorySize` | 256 MB by default | The work is mostly waiting on network calls. Tune later with Lambda Power Tuning if needed. |
| `timeout` | Set per function, always explicit | The default is 3 s. Worker 30 s (180 s until S05, when it started fetching its 7 dates in parallel, each request with Better's 10 s client timeout); notifier 30 s; subscription-sync 60 s (S07, §6.4); others 10 s. |
| `entry` | `backend/src/entrypoints/<area>/<name>.ts` | One bundle per function, nothing else included |
| `projectRoot`, `depsLockFilePath` | Repo root and root `package-lock.json` | Workspace layout |
| `bundling` | `format: OutputFormat.ESM`, `minify: true`, `sourceMap: true`, `mainFields: ['module','main']`, `bundleAwsSDK: true` | Small bundles. Bundling the SDK follows Lambda's advice to ship the SDK version you tested with. No `createRequire` banner: S02's bundles (AWS SDK v3, Powertools, Zod) load in Node without one, and `infrastructure/test/bundles.test.ts` imports every bundle to catch a future dependency that needs it (§12 item 2). |
| `environment` | Only what that function uses, plus `POWERTOOLS_SERVICE_NAME`, `NODE_OPTIONS=--enable-source-maps` | Least knowledge. Stack traces map to TypeScript. `sourceMap: true` doesn't set `NODE_OPTIONS`, so the construct sets it (§12 item 3). |
| `loggingFormat` | `LoggingFormat.JSON` | Powertools logs are JSON already, and Lambda doesn't double-encode them |
| `applicationLogLevelV2` / `systemLogLevelV2` | `INFO` / `WARN` | DEBUG logging is the main risk to the 5 GB free log tier |
| `logGroup` | `new LogGroup(this, 'Logs', { retention: RetentionDays.ONE_MONTH, removalPolicy: DESTROY })` | Lambda logs are kept forever by default. `logRetention` is deprecated. |
| `tracing` | `Tracing.ACTIVE` | A few thousand traces a month, against 100,000 free |
| Reserved concurrency | Not set | Accounts must keep 100 unreserved, so a new account with a low limit can't reserve any. Concurrency is capped at the event source instead (§6.4). |
| `recursiveLoop` | Default (`TERMINATE`) | Doesn't cover DynamoDB loops. subscription-sync must never write to UserPreferences (§7 enforces this through IAM). |

```ts
// infrastructure/lib/constructs/TennisFunction.ts (illustrative, props checked against the API at build time)
export interface TennisFunctionProps {
  readonly entry: string;
  readonly timeout: Duration;
  readonly memorySize?: number;
  readonly environment?: Record<string, string>;
}

export class TennisFunction extends Construct {
  readonly fn: NodejsFunction;

  constructor(scope: Construct, id: string, props: TennisFunctionProps) {
    super(scope, id);
    this.fn = new NodejsFunction(this, "Function", {
      entry: props.entry,
      runtime: Runtime.NODEJS_26_X,
      architecture: Architecture.ARM_64,
      memorySize: props.memorySize ?? 256,
      timeout: props.timeout,
      tracing: Tracing.ACTIVE,
      loggingFormat: LoggingFormat.JSON,
      applicationLogLevelV2: ApplicationLogLevel.INFO,
      systemLogLevelV2: SystemLogLevel.WARN,
      logGroup: new LogGroup(this, "Logs", { retention: RetentionDays.ONE_MONTH, removalPolicy: RemovalPolicy.DESTROY }),
      projectRoot: REPO_ROOT,
      depsLockFilePath: path.join(REPO_ROOT, "package-lock.json"),
      bundling: { format: OutputFormat.ESM, minify: true, sourceMap: true, mainFields: ["module", "main"], bundleAwsSDK: true },
      environment: {
        POWERTOOLS_SERVICE_NAME: id,
        NODE_OPTIONS: "--enable-source-maps",
        ...props.environment,
      },
    });
  }
}
```

The built construct (`infrastructure/lib/constructs/TennisFunction.ts`) differs from the sketch in three ways. It
creates the `Logs` group first and exposes it as `logGroup` next to `fn`. Both properties carry an
`eslint-disable-next-line awscdk/no-construct-in-public-property-of-construct` with a reason: callers need the concrete
types, and the rule protects jsii-published libraries, which this isn't. It also acknowledges its two cdk-nag findings
(§8).

---

## 6. Components

### 6.1 DataTables (StatefulStack)

`TableV2` is the construct the CDK docs now recommend, and its defaults match what we want: on-demand billing,
AWS-owned encryption key, Standard class, RETAIN. The table designs come from `DATA_MODEL.md` §3.

| Table | Keys | Extra props |
|---|---|---|
| UserPreferences | PK `userId` | `dynamoStream: NEW_AND_OLD_IMAGES`, `pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true }` |
| CourtSubscription | PK `courtDayHour`, SK `userId` | `globalSecondaryIndexes: [{ indexName: 'SubscriptionsByUser', partitionKey: userId, sortKey: courtDayHour, projectionType: KEYS_ONLY }]` |
| CourtAvailability | PK `courtDate`, SK `startTime` | `dynamoStream: NEW_AND_OLD_IMAGES`, `timeToLiveAttribute: 'ttl'` |
| NotificationHistory | PK `userId`, SK `sentAt` | `timeToLiveAttribute: 'ttl'` |

All tables: `deletionProtection: config.retainData` and no `tableName`.

- **Encryption:** the AWS-owned key encrypts tables, indexes, streams and backups at no cost. That meets the
  project's encryption-at-rest rule. A customer-managed key would add a monthly charge for no benefit here.
- **Stream view type:** it can't be changed after the stream is created, and turning a stream off and on gives a new
  stream ARN. Both consumers compare old and new images, so `NEW_AND_OLD_IMAGES` is fixed from day one.
- **TTL:** expired items are deleted "typically within a few days", at no write cost. The deletions appear in the
  stream as REMOVE events from the DynamoDB service principal. The CourtAvailability stream filter only passes INSERT
  and MODIFY, so they're dropped before Lambda is invoked.
- **Not enabled:** Contributor Insights (a fixed monthly charge per rule) and Standard-IA (only pays off when storage
  is the main cost).

**As built (S02, S04): all four tables.** `DataTables` (construct ID `DataTables` in `StatefulStack`) creates four
`TableV2`s with the rows above and nothing else. S02 built CourtAvailability; S04 added the other three without
changing it. Billing, encryption and table class stay at the `TableV2` defaults: on-demand, AWS-owned key, Standard.
No table sets `tableName`.

| Construct ID | Logical ID (both Stateful stacks) | Stream | GSI | TTL | PITR | Built in |
|---|---|---|---|---|---|---|
| `CourtAvailability` | `DataTablesCourtAvailabilityDAB38167` | `NEW_AND_OLD_IMAGES` | none | `ttl` | off | S02 |
| `UserPreferences` | `DataTablesUserPreferencesE5A02176` | `NEW_AND_OLD_IMAGES` | none | none | **on**, every stage | S04 |
| `CourtSubscription` | `DataTablesCourtSubscriptionC9E73F90` | none | `SubscriptionsByUser` (`userId` HASH, `courtDayHour` RANGE, `KEYS_ONLY`) | none | off | S04 |
| `NotificationHistory` | `DataTablesNotificationHistory5A18C1D8` | none | none | `ttl` | off | S04 |

- **Resource type and logical IDs:** `TableV2` synthesises `AWS::DynamoDB::GlobalTable` with one replica in the
  stack region (§12 item 10). The logical IDs are the same in both Stateful stacks, because the stack name isn't part
  of them. The three S04 IDs were captured from the first synthesis (aws-cdk-lib 2.279.0). `DataTables.test.ts` and
  `app.test.ts` lock all four, and `app.test.ts` checks that each Stateful stack's global tables are exactly these.
- **Retention:** prod has `DeletionPolicy` and `UpdateReplacePolicy` `Retain` and `DeletionProtectionEnabled: true`
  on every table. Dev has `Delete`/`Delete` and protection off (§2).
- **PITR:** on for UserPreferences in every stage, because it is the only table holding data nobody can rebuild.
  Off for the other three: CourtAvailability is rebuilt by the next poll, CourtSubscription by subscription-sync
  from UserPreferences, and NotificationHistory is a 90-day log (§2).
- **Key schema:** `DataTables.test.ts` checks that each table's key schema, attribute definitions, stream view type
  and GSIs equal its fixture in `backend/test/fixtures/tables/` (`court-availability.json`, `user-preferences.json`,
  `court-subscription.json`, `notification-history.json`). The DynamoDB Local integration tests create their tables
  from the same files, so the two can't drift. The GSI name the adapter queries comes from
  `courtSubscriptionKeys.ts`.
- **cdk-nag:** the three PITR-off tables each carry an `AwsSolutions-DDB3` acknowledgement with a reason (§8), and
  UserPreferences carries none. cdk-nag 3.1.0's DDB3 rule only checks `CfnTable`, so it never fires on the
  `CfnGlobalTable` that `TableV2` emits. The acknowledgements are kept because acknowledging a rule that doesn't fire
  adds nothing under `--strict`, and they stay correct if a later cdk-nag release checks global tables.
- **Wired in S07:** the three S04 tables now have readers and writers. get-preferences reads UserPreferences and
  put-preferences writes it (§6.3), list-notifications reads NotificationHistory (§6.3), and subscription-sync reads
  the UserPreferences stream and reconciles CourtSubscription (§6.4). Each holds only the actions its access patterns
  need (§7). S06 added the notifier's grants on UserPreferences, CourtAvailability and NotificationHistory and the
  stream handler's `Query` on CourtSubscription (§7).

### 6.2 UserAuth (StatefulStack)

`UserPool` props:

| Prop | Value | Notes |
|---|---|---|
| `featurePlan` | `FeaturePlan.ESSENTIALS` | 10,000 monthly active users free. Plus has no free tier. Threat protection needs Plus, so it's off. |
| `selfSignUpEnabled` | `true` | |
| `signInAliases` | `{ email: true }` | **Fixed at creation** |
| `signInCaseSensitive` | `false` | **Fixed at creation** |
| `standardAttributes` | `email: { required: true, mutable: true }`, `fullname: { required: false, mutable: true }` | **Fixed at creation.** `fullname` is CDK's name for the `name` claim. The plan had `name` required; S07 made it optional (below). `mutable: true` with `keepOriginal: { email: true }` lets users change email safely: the old address stays active until the new one is verified. |
| `passwordPolicy` | `minLength: 12`, all character classes | Meets cdk-nag COG1 |
| `accountRecovery` | `AccountRecovery.EMAIL_ONLY` | The default includes phone |
| `mfa`, `mfaSecondFactor` | `Mfa.OPTIONAL`, `{ otp: true, sms: false, email: false }`, `enableSmsRole: false` | **If you don't set this explicitly, the CDK default second factor is SMS**, which costs money and can never be turned off once on |
| `email` | `UserPoolEmail.withSES({ fromEmail: config.authSenderAddress, fromName: "CourtPing", sesVerifiedDomain: config.sesIdentity })`; `UserPoolEmail.withCognito()` when `authSenderAddress` is `null` | S13 (below). Until S13 the pool used the Cognito default sender, limited to 50 emails a day for the account, from `no-reply@verificationemail.com`. |
| `userVerification` | `emailStyle: VerificationEmailStyle.CODE`, subject `Your CourtPing verification code`, the body below | S13 D6. Updatable in place. |
| `deletionProtection`, `removalPolicy` | `config.retainData`; RETAIN when it is true, DESTROY when false | Keyed off `retainData`, as the tables are (§2) |

`UserPoolClient` for the SPA:

| Prop | Value |
|---|---|
| `generateSecret` | `false` (a public client). **Fixed at creation.** |
| `authFlows` | `{ userSrp: true, adminUserPassword: config.adminPasswordAuth }`: SRP everywhere, plus admin password auth in dev (below) |
| `disableOAuth` | `true`. The SPA uses the Amplify JS Auth library with SRP, so no hosted domain or callback URLs are needed. **CDK's OAuth defaults, if left on, enable the implicit grant and an `https://example.com` callback.** |
| `supportedIdentityProviders` | `[COGNITO]` only |
| `preventUserExistenceErrors` | `true` |
| `enableTokenRevocation` | `true` |
| `refreshTokenRotationGracePeriod` | `Duration.seconds(10)`. Turns on refresh-token rotation (needs Essentials), which also leaves `ALLOW_REFRESH_TOKEN_AUTH` out (below). |
| `idTokenValidity` / `accessTokenValidity` / `refreshTokenValidity` | 60 min / 60 min / 30 days |
| `readAttributes` / `writeAttributes` | read `email`, `email_verified` and `fullname`; write `email` and `fullname` |

If hosted managed login is wanted later, it needs a `UserPoolDomain` and OAuth settings that point at the CloudFront
URL. That would tie the auth configuration to WebHosting, so it's not in this plan.

**As built (S07).** `UserAuth` (construct ID `UserAuth` in `StatefulStack`, created after `DataTables`) creates the
pool as `UserAuth/UserPool` and the client as its sibling `UserAuth/SpaClient`, with the props in the two tables
above and no `userPoolName`. The client is created with `new UserPoolClient` rather than `userPool.addClient`, so its
construct path, and with it its logical ID, doesn't depend on the pool's children. `UserAuth` creates nothing else:
no domain, Lambda trigger, identity provider, resource server, group or identity pool.

| Construct | Logical ID (both Stateful stacks) | Dev physical ID |
|---|---|---|
| `UserAuth/UserPool` | `UserAuthUserPool8E40F092` | `eu-west-2_hHAKjxxDr` |
| `UserAuth/SpaClient` | `UserAuthSpaClient6594F4F7` | `1leqn50rieaqguluotski84j2a` |

`UserAuth.test.ts` and `app.test.ts` lock both logical IDs, captured at the first synthesis (aws-cdk-lib 2.279.0).
A changed pool ID would make CloudFormation replace the pool, and a changed client ID would issue a new client ID.

**Settings fixed at creation.** These can't be changed once the pool or client exists. Changing one means a new
pool, which loses every account and changes every user's `sub` (the UserPreferences key), or a new client, which
changes the authorizer's audience and the SPA's config. `UserAuth.ts` marks each line "fixed at creation", and
`UserAuth.test.ts` has one case per row.

| Setting | Value | CloudFormation |
|---|---|---|
| Sign-in identifier | The email address is the username; no aliases, no preferred username, no phone | `UsernameAttributes: ["email"]`, no `AliasAttributes` |
| Case sensitivity | Case-insensitive (`Alice@x.com` is `alice@x.com`) | `UsernameConfiguration.CaseSensitive: false` |
| Required attributes | `email` only | `Schema`: `email` `Required: true` |
| `email` | Mutable | `Schema`: `email` `Mutable: true` |
| `name` | Optional, mutable | `Schema`: `name` `Required: false`, `Mutable: true` |
| Custom attributes | None, because a custom attribute can never be deleted | no `custom:` entries in `Schema` |
| SMS | Never turned on, because it can't be turned off again | no `SmsConfiguration`, no SMS role |
| Client secret | None (a public client) | `GenerateSecret: false` |

Everything else (feature plan, MFA, password policy, recovery, auth flows, token validity, rotation, attribute
permissions, deletion protection) can be changed later with a normal update.

- **`name` is optional (S07 D1).** Nothing in the system needs a name: the notification email reads correctly without
  one, and the domain already treats it as optional. Required would refuse every sign-up without a name, CLI
  sign-ups included, and the choice can never be undone for this pool. The SPA can still ask for one.
- **Admin password auth in dev only (S07 D2).** The AWS CLI can't compute SRP, so without another flow there is no
  way to get a token for the deploy evidence or for manual testing. `ALLOW_ADMIN_USER_PASSWORD_AUTH` is used through
  `admin-initiate-auth`, which needs IAM credentials for `cognito-idp:AdminInitiateAuth`, so it isn't open to the
  public. Prod's client allows SRP only. Auth flows can be changed later without a new client. The dev client's
  `ExplicitAuthFlows` is `ALLOW_ADMIN_USER_PASSWORD_AUTH` and `ALLOW_USER_SRP_AUTH`; prod's is `ALLOW_USER_SRP_AUTH`.
- **No `ALLOW_REFRESH_TOKEN_AUTH` (S07 D5).** Cognito doesn't allow the `REFRESH_TOKEN_AUTH` flow on a client with
  refresh-token rotation, and CDK leaves it out when `refreshTokenRotationGracePeriod` is set. Refreshes go through
  `GetTokensFromRefreshToken` instead. S10 has to refresh that way and check that Amplify JS does (§12 item 11). If
  Amplify can't, rotation can be turned off with an update, which brings the flow back without a new client.
  **Settled (S10):** the SPA uses `amazon-cognito-identity-js` 10.1.0 rather than Amplify JS, and it refreshes through
  `GetTokensFromRefreshToken` with rotation on; rotation stays on (§12 item 11).
- **`email_verified` is readable, not writable (S07 D6).** An ID token carries only attributes the client can read,
  and put-preferences saves an address only when `email_verified` is true (§6.3). Users must not be able to set it
  themselves.
- **Interface types.** `UserAuth` exposes `userPool: IUserPool` and `spaClient: IUserPoolClient`, not the concrete
  classes. The lint rule `awscdk/no-construct-in-public-property-of-construct` rejects concrete construct types in
  public properties, and every consumer (the authorizer, `StatefulAuth`) needs only the interfaces, so no lint
  suppression was needed. `TennisFunction` keeps its suppression (§5), because its callers need the concrete types.
- **cdk-nag:** `AwsSolutions-COG2` (MFA not required, a warning) and `AwsSolutions-COG8` (not on Plus, an error) are
  acknowledged on the pool (§8). COG1 complies.
- **Checked in dev (S07):** `describe-user-pool`, `get-user-pool-mfa-config` and `describe-user-pool-client` matched
  every setting above (§10, S07 deploy notes).

**As built (S13): the pool's email goes through SES.** Both stages' pools send their codes (sign-up, email change,
forgot password) through the stage's own SES domain identity (§6.5), which removes the Cognito sender's 50-a-day
limit and puts our domain in the From line (S13 D1). The pool was updated in place: same logical IDs, every "fixed at
creation" setting unchanged, `mfaSecondFactor` and the absence of Lambda triggers unchanged (S13 R1.6, R1.7).

| Property | Dev value (prod: `mail.courtping.net` in place of `mail.dev.courtping.net`) |
|---|---|
| `EmailConfiguration` | `EmailSendingAccount` `DEVELOPER`, `From` `CourtPing <no-reply@mail.dev.courtping.net>`, `SourceArn` `arn:aws:ses:eu-west-2:711801599713:identity/mail.dev.courtping.net`; no `ReplyToEmailAddress`, no `ConfigurationSet` |
| `VerificationMessageTemplate` | `DefaultEmailOption` `CONFIRM_WITH_CODE`, `EmailSubject` `Your CourtPing verification code`, `EmailMessage` `Your CourtPing verification code is {####}. Enter it in CourtPing to continue. If you didn't ask for this code, you can ignore this email.` (also in `EmailVerificationSubject` and `EmailVerificationMessage`) |
| `DependsOn` | The seven `SendingDomain` resources (§6.5) |

- **`SourceArn` names the domain, not the address (S13 D3).** The identity is the stage's mail subdomain, so
  `sesVerifiedDomain` is `config.sesIdentity`. CDK fails synthesis if `fromEmail`'s domain differs from it, and
  `config.test.ts` checks that `authSenderAddress` ends in `@<sesIdentity>`.
- **A separate no-reply address (S13 D2, D4).** Codes come from `no-reply@…`, alerts from `alerts@…`, so users can
  tell them apart and the notifier's `ses:FromAddress` condition is unchanged. No reply-to, because nothing receives
  mail on `courtping.net`.
- **No configuration set (S13 D5, Q3).** The pool's emails aren't reported to the ops topic. The notifier's set is in
  the App stack, so naming it from the Stateful stack would create a cycle anyway. Bounces still reach the account's
  suppression list (§6.5).
- **No expiry in the text (S13 D6).** One template serves the sign-up code (24 hours) and the forgot-password code
  (1 hour). It is one paragraph, because Cognito sends it as HTML and would collapse line breaks.
- **The pool depends on `SendingDomain` (S13 D7).** `StatefulStack` adds `userAuth.userPool.node.addDependency(sendingDomain)`.
  The pool names the identity only as a string in `SourceArn`, so CloudFormation wouldn't order them, and prod's first
  deploy creates both. The dependency is on the construct, so `DependsOn` lists all seven `SendingDomain` resources
  (the identity, DMARC, the three DKIM tokens and the two MAIL FROM records). Only the pool has it; the SPA client
  depends on the pool through its `UserPoolId` reference.
- **Service-linked role.** On the first `DEVELOPER` update Cognito created `AWSServiceRoleForAmazonCognitoIdpEmailService`
  (path `/aws-service-role/email.cognito-idp.amazonaws.com/`, trusted by `email.cognito-idp.amazonaws.com`, allowed
  `ses:SendEmail` and `ses:SendRawEmail`) with the CloudFormation execution role's credentials, which have
  `AdministratorAccess` and so `iam:CreateServiceLinkedRole`. Its `CreateDate` is 2026-12-30T18:10:20Z, during S13's
  `TennisDev-Stateful` deploy. It is account-wide, so prod's pool reuses it. No SES identity policy is needed. It is a
  different role from `AWSServiceRoleForAmazonCognitoIdp` (Pinpoint and app client secrets), which `get-role`
  didn't find in this account (S13 tasks 1 and 10).
- **The sandbox and the quota apply.** With `DEVELOPER`, Cognito's emails count against the account's SES quota and,
  until production access, were limited to verified recipients like the notifier's (§6.5). They aren't covered by the
  notifier's dev recipient guard: after production access anyone can sign up on dev and get a code (S13 D10).
- **Rollback (S13 D8).** Setting `authSenderAddress: null` and redeploying the Stateful stack restores the Cognito
  sender. It is also the way through prod's first deploy if Cognito refuses a `DEVELOPER` configuration whose identity
  isn't verified yet, which hasn't been tested (S11).
- **Checked in dev (§10, S13 deploy notes):** `describe-user-pool` showed exactly the `EmailConfiguration` and
  verification text above, and the forgot-password email arrived through SES. Its headers, and a repeated sign-up,
  weren't recorded.

### 6.3 PreferencesApi (AppStack)

- **API:** `HttpApi` (stable L2 in `aws-cdk-lib/aws-apigatewayv2`) with `createDefaultStage: false`, because the
  default stage can't be throttled or logged. Add an explicit stage instead:
  `new HttpStage(this, 'Default', { httpApi, stageName: '$default', autoDeploy: true, throttle: { rateLimit: 2, burstLimit: 10 }, accessLogSettings: { destination: new LogGroupLogDestination(accessLogs), format: AccessLogFormat.custom(...) } })`.
  `autoDeploy` defaults to `false` on `HttpStage`. The access log group gets 1-month retention.
- **Throttle: 2 requests a second, burst 10 (S07 D3).** The plan said 10/20. Self sign-up is open, so anyone can get
  an ID token and send requests up to the throttle, and the throttle is what bounds that month's bill. At 10/20 the
  sustained worst case was about $60 a month; at 2/10 it is about $21 (§11). Ten users need far less: a page load is
  2 requests. The limit applies to the whole stage, not per client, so an abusive account would also slow real users
  down until it is disabled.
- **`apiName`:** `<stack name>-Preferences` (S07 D22). Without it both stages' APIs show as "Api" in the console. An
  API name isn't a unique identifier, so this isn't a physical name in the sense of §2.
- **Authorizer:** `new HttpUserPoolAuthorizer('Cognito', userPool, { userPoolClients: [spaClient] })`, set as the
  `defaultAuthorizer`. **`userPoolClients` must be passed.** Without it, CDK creates a separate client and the
  audience check points at the wrong client.
- **ID token or access token:** the handlers need `email` and `name`, which are only in the **ID token**. The
  authorizer accepts either token when routes have no scopes. The SPA sends the ID token, and
  `entrypoints/shared/auth.ts` rejects anything where `token_use !== "id"` and reads `email_verified`. There's only one
  first-party client, the audience is pinned to it, and the `token_use` check closes the gap that scopes would
  otherwise cover. The alternative is to put the attributes into the access token with a pre-token-generation trigger,
  which adds a Lambda and a dependency between stacks.
- **CORS (S07 D21):** only when the stage lists origins:
  `corsPreflight: { allowOrigins: config.siteOrigins, allowMethods: [GET, PUT, OPTIONS], allowHeaders: ['authorization', 'content-type'], maxAge: Duration.hours(1) }`.
  Dev lists `http://localhost:5173` and, since S09, `https://dev.courtping.net` (§2). Until S09 prod listed none, so
  its API had no `CorsConfiguration` at all, because an empty allow-list in CloudFormation isn't useful. S09 added
  `https://courtping.net`, so CORS is now on in prod too (S09 D14). API Gateway answers preflight requests itself and
  ignores CORS headers returned by the Lambda.
- **Routes:** `GET /me/preferences`, `PUT /me/preferences`, `GET /me/notifications` and, since S10, `GET /courts`,
  each with its own function, payload format 2.0 and the default authorizer, and no `$default` catch-all route. `/me` makes it plain that the path
  never names a user: the handlers take the user ID only from the token's `sub`.
- **Invoke permissions (S07 R4.8):** each function gets exactly one `AWS::Lambda::Permission`, whose `SourceArn` is
  its own route's ARN, `<api>/*/GET/me/preferences` and so on (S10's is `<api>/*/GET/courts`). The plan assumed `HttpLambdaIntegration`'s
  `scopePermissionToRoute` (default true) did this, but in aws-cdk-lib 2.279 it gives `<api>/*/*<path>`, with any
  method, so the GET and PUT preferences functions could each be invoked through the other's route.
  `scopePermissionToRoute: false` widens the permission instead of removing it: it gives an API-wide `<api>/*/*/*`.
  `PreferencesApi.ts` therefore has an unexported `RouteScopedLambdaIntegration` subclass that keeps the integration
  itself and overrides `completeBind` to add the one route-scoped permission. The permission keeps CDK's ID
  (`<id>-Permission`), so its logical ID is the one CDK would have made.
- **Access-log fields (S07 D23):** one JSON line per request with `requestId`, `requestTimeEpoch`, `routeKey`,
  `status`, `responseLength`, `responseLatency`, `integrationLatency`, `integrationStatus`, `integrationError`,
  `authorizerError`, `sub` and `sourceIp`. That is enough to trace a request and to find the account and address
  behind abuse (the throttle risk above) for a month. It holds no token, request body or email address: a token is a
  credential, the body and address are personal data, and the log group keeps every line for a month. API Gateway
  requires `requestId`.
- **Cost:** about $1 per million requests. The HTTP API's 12-month free tier applies only to new accounts, so this
  account pays from the first request (§11).

**As built (S07).** `PreferencesApi` (construct ID `PreferencesApi` in `AppStack`, created after
`NotificationEngine`) holds the API (`Api`), the `$default` stage (`Default`), the access-log group (`AccessLogs`,
1 month, DESTROY), the authorizer (`Cognito`), three routes with their integrations and permissions, and three
`TennisFunction`s. That is 25 resources per App stack; there is no API key, usage plan, custom domain or VPC link.
The construct IDs are part of the logical IDs and are never renamed. The dev API is `pxdmgzhg42`
(`PreferencesApi76527AEA`), at `https://pxdmgzhg42.execute-api.eu-west-2.amazonaws.com`.

**As built (S09): CORS for the site.** The only change to `PreferencesApi`'s resources is
`PreferencesApi76527AEA`'s `CorsConfiguration`: prod's API gains one, allowing `https://courtping.net`, and dev's
`AllowOrigins` gains `https://dev.courtping.net`. Methods, headers and the 1-hour max age are unchanged.
`PreferencesApi` also exposes `readonly apiEndpoint` for `WebHosting` (§6.6), which adds no resource. Checked in dev
(§10, S09 deploy notes): a preflight from `https://dev.courtping.net` gets `access-control-allow-origin:
https://dev.courtping.net`, and one from `https://example.org` gets no `access-control-allow-origin`.

**As built (S10): `ListCourts` and `GET /courts`.** `PreferencesApi` gains a fourth `TennisFunction`, `ListCourts`
(`entry("api/list-courts")`, 10 s), created after `ListNotifications`. It has no environment beyond the
`TennisFunction` defaults and no grant, because the catalogue and caps are compiled into the bundle and the function
reads no table (SOFTWARE_ARCHITECTURE.md §7). `GET /courts` goes through the same `RouteScopedLambdaIntegration`
(`"ListCourts"`), with the default authorizer and payload format 2.0, and its one invoke permission's `SourceArn` is
`<api>/*/GET/courts`. Its role is in §7. The handler sets `Cache-Control: private, max-age=3600` on the 200 only.
- **Resources.** Seven per App stack, so `PreferencesApi` now has 32: `PreferencesApiListCourtsFunction92FCEE66`,
  its `…FunctionServiceRoleA9EA6ACA` and `…FunctionServiceRoleDefaultPolicy19B7B6B2`, the log group
  `PreferencesApiListCourtsLogs87F2307B`, the route `PreferencesApiGETcourts0EAB2284`, the integration
  `PreferencesApiGETcourtsListCourtsE0A75568` and the permission `PreferencesApiGETcourtsListCourtsPermissionC6335647`.
  No existing resource changed apart from bundle `S3Key`s.
- **cdk-nag.** No new finding or acknowledgement beyond the IAM4 and IAM5 pair every `TennisFunction` acknowledges
  itself (§8); each App stack has 36 acknowledged rules. `GET /courts` complies with APIG4 through the default
  authorizer.
- **Tests.** `PreferencesApi.test.ts` counts four functions, routes, integrations and permissions, and checks the
  route's authorizer, payload version, source ARN, timeout, the absence of extra environment, and a role holding only
  the `TennisFunction` default statements. Its route-key check reads all three `ROUTES` values.
- **Checked in dev (§10, S10 deploy notes):** an ID token gets 200 with `cache-control: private, max-age=3600` and a
  body that passes `CourtsResponse` (3 courts, limits 10 and 50); an access token gets the handler's 401 `an ID token
  is required`; no token gets the authorizer's 401 `Unauthorized`.
- **Cost:** one arm64 256 MB function and one log group (1 month) on the existing API, well under £0.10 a month at
  dev's traffic.

| Function | Route | Timeout | Environment (besides the `TennisFunction` defaults) | Grant |
|---|---|---|---|---|
| `GetPreferences` | `GET /me/preferences` | 10 s | `USER_PREFERENCES_TABLE` | `dynamodb:GetItem` on UserPreferences (AP-09) |
| `PutPreferences` | `PUT /me/preferences` | 10 s | `USER_PREFERENCES_TABLE` | `dynamodb:UpdateItem` on UserPreferences (AP-10) |
| `ListNotifications` | `GET /me/notifications` | 10 s | `NOTIFICATION_HISTORY_TABLE` | `dynamodb:Query` on NotificationHistory (AP-11) |
| `ListCourts` (S10) | `GET /courts` | 10 s | none | none |

- **One function per route** (S07 D8) gives each function a single grant (§7). A shared function would need all
  three actions on both tables.
- **Route paths** are literals in the construct. `PreferencesApi.test.ts` reads `ROUTES` from
  `packages/api-contracts/src/routes.ts` with the TypeScript parser and checks the route keys match, so the API and
  the SPA's contract can't drift apart. It also checks the throttle, the access-log keys, the issuer
  (`https://cognito-idp.eu-west-2.amazonaws.com/<pool ID>`), the audience (the client ID), CORS with and without
  origins, the four permission source ARNs (three until S10) and each role's exact statements.
- **Two kinds of 401.** A missing, expired or foreign token is refused by the authorizer with API Gateway's
  `{"message":"Unauthorized"}`, before any Lambda runs. A valid access token, or an ID token with bad claims, passes
  the authorizer and is refused by the handler with its own JSON error body, such as `{"message":"an ID token is
  required"}`. The body tells you which layer refused the request (§10, S07 deploy notes). A request over the throttle
  gets API Gateway's 429.
- **cdk-nag:** APIG1 (access logs) and APIG4 (route authorization) comply; COG4 checks REST API methods only, so it
  doesn't apply (§8, §12 item 1).

### 6.4 NotificationEngine (AppStack)

**Schedules.** EventBridge's docs call scheduled rules "legacy" and say they always run in UTC. EventBridge Scheduler
supports IANA time zones and adjusts for clock changes, so the polling window follows London time all year. The
15-minute schedule already fires at 22:00, so a separate 22:00 schedule would invoke the orchestrator twice. Two
schedules that don't overlap solve that:

```ts
// aws-cdk-lib/aws-scheduler + aws-scheduler-targets (illustrative)
const target = new LambdaInvoke(orchestrator.fn, {
  retryAttempts: 2,
  maxEventAge: Duration.minutes(10), // a late poll is worthless after the next one is due
  deadLetterQueue: scheduleDlq,
});
new Schedule(this, "Every15Minutes", {
  schedule: ScheduleExpression.cron({ minute: "0/15", hour: "7-21,23", timeZone: TimeZone.EUROPE_LONDON }),
  target,
});
new Schedule(this, "ReleaseWindow", {
  // The newest date opens at about 10pm London (the worker logs show new slots in the 22:00 run), so poll again at 22:05.
  schedule: ScheduleExpression.cron({ minute: "0,5,15,30,45", hour: "22", timeZone: TimeZone.EUROPE_LONDON }),
  target,
});
```

`timeWindow` defaults to off, so schedules fire on time. Precision is 60 seconds. EventBridge Scheduler invokes
Lambda asynchronously ([Lambda developer guide](https://docs.aws.amazon.com/lambda/latest/dg/with-eventbridge-scheduler.html),
§12 item 4), so Lambda's own async retries would apply on top of Scheduler's. The orchestrator therefore has async
`retryAttempts: 0`. Cost: about 2,100 invocations a month, against 14 million free.

**As built (S02, S05).** Both schedules exist. S02 built `Every15Minutes`, and S05 added `ReleaseWindow`:

| Construct ID | `ScheduleExpression` | London times | Runs a day | Built in |
|---|---|---|---|---|
| `Every15Minutes` | `cron(0/15 7-21,23 * * ? *)` | every quarter hour 07:00–21:45 and 23:00–23:45 | 64 | S02 |
| `ReleaseWindow` | `cron(0,5,15,30,45 22 * * ? *)` | 22:00, 22:05, 22:15, 22:30, 22:45 | 5 | S05 |

Together they make 69 runs a day, and no minute is matched by both; `NotificationEngine.test.ts` checks that by
evaluating both synthesised expressions for all 1,440 minutes of a day. Each schedule has
`ScheduleExpressionTimezone` `Europe/London`, `FlexibleTimeWindow.Mode` `OFF`, `State` `ENABLED` and no `Name` or
`GroupName`. Each targets the orchestrator with a retry policy of 2 attempts and a 600 s maximum event age,
`ScheduleDlq` as the dead-letter queue, and the input `{ "scheduledTime": "<aws.scheduler.scheduled-time>" }`, which
the orchestrator logs. The orchestrator's `AWS::Lambda::EventInvokeConfig` has `MaximumRetryAttempts: 0`. The built
construct differs from the sketch in one way: each schedule gets its own `LambdaInvoke` from one `orchestratorTarget()`
function, with the scheduler role below, so the two targets can't drift apart (S05 design D19). CDK merges the
identical grants, so the scheduler role still has exactly two statements (§7). `ReleaseWindow` keeps the 600 s maximum
event age, so a retried 22:00 invoke could land after 22:05. Scheduler retries only after a failed invoke, and a
duplicate run only rewrites the same state. `ReleaseWindow` is deployed to dev, but its runs haven't been checked in
the dev logs yet (§10, S05 deploy notes).

The engine creates its own scheduler role, `NotificationEngine/SchedulerRole`, and passes it to `LambdaInvoke`.
Without it, `LambdaInvoke` creates one at stack scope with a hashed ID (`SchedulerRoleForTarget-<hash>`), and the
cdk-nag acknowledgement on its policy (§8) would depend on that hash. The trust policy allows
`scheduler.amazonaws.com` with the same conditions `LambdaInvoke` adds: `StringEquals` `aws:SourceAccount` = the
account and `aws:SourceArn` = `arn:aws:scheduler:<region>:<account>:schedule-group/default` (§7, §12 item 5).
`LambdaInvoke` still adds the invoke and DLQ grants to it.

**Queues.**

| Queue | Consumer | Visibility timeout | `maxReceiveCount` | Retention | DLQ retention |
|---|---|---|---|---|---|
| court-check | worker (timeout 30 s) | 180 s (6 × timeout) | 5 | 1 hour. A court check older than one cycle is stale. | 14 days |
| user-notification | notifier (timeout 30 s) | 180 s (6 × timeout) | 5 | 4 days (default) | 14 days |
| schedule DLQ | none (in the §6.7 alarm) | n/a | n/a | 14 days | n/a |
| stream on-failure × 2 | none (in the §6.7 alarm) | n/a | n/a | 14 days | n/a |

All queues use `encryption: QueueEncryption.SQS_MANAGED` (explicit, though it's the default) and `enforceSSL: true`
(default false). Lambda checks at creation time that the queue's visibility timeout isn't shorter than the function
timeout, and AWS recommends 6×. DLQ retention must be longer than the source queue's, because a message keeps its
original enqueue time when it moves to the DLQ.

**As built (S02, S05).** `CourtCheckQueue` (with `CourtCheckDlq`), `ScheduleDlq` and `StreamHandlerFailures` exist
with the values in the table. S07 added the second stream on-failure queue, `SyncFailures` (below), and S06 the
user-notification row, `UserNotificationQueue` with `UserNotificationDlq` (below). Each of the seven has SSE-SQS and
exactly one queue policy, the TLS-only deny that `enforceSSL` adds. S05 changed only the court-check
row: the worker timeout from 180 s to 30 s, and the visibility timeout from 1,080 s to 180 s. `maxReceiveCount` 5,
the 1-hour retention and the DLQ's 14 days are unchanged.

**Resolved in S05: a failing court check now reaches its DLQ (S02 design D29).** With S02's values a failed message
became visible again after the 1,080 s (18 minute) visibility timeout, so it was received at about 0, 18, 36 and
54 minutes, and the 1-hour retention deleted it before the 5th receive. It never moved to `CourtCheckDlq`, so the
§6.7 alarm couldn't see it. S05's values fit together:

| Event | Time after send | What happens |
|---|---|---|
| Receives 1–5 | about 0, 3, 6, 9 and 12 minutes | The worker fails within its 30 s timeout; the message stays hidden for 180 s each time |
| Next receive | about 15 minutes | SQS moves the message to `CourtCheckDlq` instead of delivering it a 6th time |
| Retention | 60 minutes | Never reached by a failing message |

The rules behind the numbers, each checked by `NotificationEngine.test.ts` against the synthesised template:
180 s ≥ 6 × 30 s (AWS's 6 × timeout advice); (5 − 1) × 180 s = 720 s, below the worker's 900 s stale age, so the 5th
receive still runs the check and fails visibly instead of being skipped as stale (a skipped record succeeds and SQS
deletes it); and 3,600 s retention > 5 × 180 s = 900 s. The test reads the stale age, `STALE_AGE_MS`, from
`createWorkerHandler.ts`, so a change on either side fails it. The 3-minute gap between the 5th receive and the stale
age absorbs late receives (poller delay, the 2-worker cap). The worker skips any court-check record whose SQS
`SentTimestamp` is more than 15 minutes old, logging `court check skipped` at warn level, because the next run has
already queued a fresh check (SOFTWARE_ARCHITECTURE.md §7). The redrive hasn't been tested end to end in dev yet
(§10, S05 deploy notes), and the §6.7 alarm (S08) covers the failure queues in prod only. In dev, a court check that keeps failing shows up in
the worker's `court check failed` error logs and as a message in `CourtCheckDlq`.

**SQS event sources.**

| Function | `SqsEventSource` props | Handler |
|---|---|---|
| worker | `batchSize: 1`, `reportBatchItemFailures: true`, `maxConcurrency: 2` | Powertools `BatchProcessor(EventType.SQS)`. `maxConcurrency` limits the load on the booking APIs and caps cost without reserved concurrency. |
| notifier | `batchSize: 10`, `reportBatchItemFailures: true`, `maxConcurrency: 2`, no batching window | Powertools `BatchProcessor(EventType.SQS)` with `processInParallel: false`, so a second message for the same user sees the first one's NotificationHistory write. Sends start at least 1,000 ms apart in each execution environment, under the sandbox's 1 email a second (S06 D7, D16). |

The worker row is built (S02) and unchanged in S05. The notifier row is built (S06, below). Its handler also passes `processInParallel: false`, so a batch
larger than 1 would still check courts one after another. Since S05 each check sends its 7 Better requests at once, so
`maxConcurrency: 2` allows up to 14 requests in flight against Better, where S02 had at most 2.

**Better load and unreleased dates (S02 design D32).** Since S19 the worker fetches today to today + 5 (6 London dates) and
adds today + 6 from the 22:00 run (`extraDayFrom`); the release minute is not verified, and the worker logs show new
slots in the 22:00 run. Before S19 it fetched 7 dates all day, and the 7th, not bookable yet, drew HTTP 422 with a
non-empty `errors.date` list (checked live on 2026-12-26). The Better client treats exactly that response as zero slots, so the
check carries on. Every other non-2xx, including a 422 without that shape, still fails the message. After S19 the 422 is an edge case, for a date that opens later than expected. Without this
rule, such a run would fail, and SQS would redeliver the message about 4 times, each
redelivery refetching all 7 dates from Better and multiplying the load.

**Better load per run (S05).** The catalogue holds three courts: `highbury-tennis`, `tennis-court-outdoor` and
`tufnell-park-tennis` (S05 design D3). The orchestrator queues one message per court, and each worker check fetches
its 7 dates in parallel, so every run makes 21 Better requests (7 dates × 3 courts). The mapping's `maxConcurrency: 2`
runs two checks at a time, so up to 14 requests are in flight at once; the third check starts when one of the first
two finishes. At 69 runs a day that is about 1,450 requests a day from the dev stage (S02: 14 a run, about 900 a day),
next to the legacy stack's 1,450 or so, which polls the same three courts. Nothing throttles the requests towards
Better. If Better throttles (429 or 503), those dates fail, the check finishes the other dates, the record fails, and
each retry refetches all 7 dates. A per-court concurrency limit inside the use case is the fix if that happens (S05
design, Risks), and S08's failure-queue alarm will show it. From 27 Dec to 1 Jan Better listed no Tufnell Park sessions on any
date (S05 task 2.1), so Tufnell's 7 requests a run return empty lists for now and its recorded test fixture is still
to be captured.

**DynamoDB stream event sources.**

| Prop | stream-handler (CourtAvailability) | subscription-sync (UserPreferences) |
|---|---|---|
| `startingPosition` | `LATEST`. Old slot changes are worthless, and `TRIM_HORIZON` would replay up to 24 hours of stale changes on the first deploy. | `TRIM_HORIZON`. A missed preferences change means a user silently gets no alerts. |
| `filters` | `FilterCriteria.filter({ eventName: FilterRule.or('INSERT','MODIFY'), dynamodb: { NewImage: { available: { BOOL: FilterRule.isEqual(true) } } } })` | none |
| `batchSize` | 100 | 10 |
| `bisectBatchOnError` | true | true |
| `reportBatchItemFailures` | true | true |
| `retryAttempts` | 2 | 5 |
| `maxRecordAge` | 1 hour | 24 hours |
| `parallelizationFactor` | 1 | 1 (keeps per-user ordering) |
| `onFailure` | `new SqsDlq(streamHandlerFailures)` | `new SqsDlq(syncFailures)` |
| `maxBatchingWindow` | 30 s (S06). The worker checks 2 courts at a time, so one run's writes usually land in one batch and a user is queued once per run. | not set |

`retryAttempts` and `maxRecordAge` both default to −1, meaning unlimited. Left like that, one bad record blocks its
shard until the 24-hour stream retention expires, and then it's lost silently. An SQS on-failure destination receives
only **metadata** (shard ID and sequence-number range), not the record itself. Recovering a record means reading it
back from the stream within 24 hours. An S3 failure destination keeps the full payload. The CDK class exists
(`S3OnFailureDestination` in `aws-lambda-event-sources`, §12 item 6), but subscription-sync doesn't use it (below).

The stream-handler column is built (S02) exactly as listed, on the CourtAvailability stream, with
`StreamHandlerFailures` as the on-failure queue; S06 added the batching window (below). The mapping starts at `LATEST` when it is enabled, a minute or so
after the deploy, so take deploy evidence from a scheduled run that starts after the deploy finished.

**As built (S07): the subscription-sync column.** The column is built exactly as listed, on the UserPreferences
stream, with no filter, because every INSERT, MODIFY and REMOVE changes the user's rows. The function is
`NotificationEngine/SubscriptionSync`, a `TennisFunction` with `COURT_SUBSCRIPTION_TABLE` as its only extra
environment variable, created after the schedules so every S05 logical ID stays where it was.

| Resource | Logical ID (both App stacks) | Settings |
|---|---|---|
| Function | `NotificationEngineSubscriptionSyncFunction7C108AC1` | 60 s timeout, 256 MB |
| Mapping | `NotificationEngineSubscriptionSyncFunctionDynamoDBEventSource<stack name>DataTablesUserPreferences<hash>` (dev `…B52939A1151FA251`, prod `…7008D6064323943B`) | the column above |
| `SyncFailures` | `NotificationEngineSyncFailuresF0DD6F3D` | SSE-SQS, TLS-only policy, 14 days, no consumer |

- **Timeout 60 s, not §5's 10 s (S07 D17).** A record whose save replaces every row runs one `BatchWriteItem` chunk
  of 25 after another, and `DynamoTable.batchWrite` backs off on unprocessed items (up to about 1.55 s a chunk,
  DATA_MODEL.md AP-13). At the original row cap of 500 that was about 1,000 requests in 40 chunks, so about 60 s in
  the worst case. The cap is now 50 (`MAX_SUBSCRIPTION_ROWS`), so a full replacement is about 100 requests in 4
  chunks and 60 s has plenty of room; the timeout wasn't lowered. A timeout only fails the batch, which is then
  bisected and retried. Normal records take well under a second.
- **Records one after another (S07 D16).** The handler runs Powertools' `BatchProcessor` with
  `processInParallel: false`. Two records for one user in one batch must apply in stream order; in parallel, the older
  image's write could land last and leave stale rows. Parallelization factor 1 keeps that order between batches.
- **When every record of a batch fails.** Powertools 2.38 then rejects the invocation with `FullBatchFailureError`
  instead of returning `batchItemFailures` (S07 design D30, R11.6). Lambda treats that as a failed batch, so the
  outcome is the same as reporting every record: the batch is retried and bisected, and after 5 retries or 24 hours
  the shard and sequence range go to `SyncFailures`. A record with no `dynamodb` section at all is reported with an
  empty identifier, which Lambda also reads as a failure of the whole batch. Either way a bad record isn't dropped
  without a trace, and it can't block the shard for longer than 24 hours. `bundles.test.ts` runs the built bundle
  with an undecodable record and checks for `FullBatchFailureError`.
- **On-failure destination: SQS, not S3 (S07 D19).** An S3 destination would keep the whole record, but it adds a
  bucket, its cdk-nag findings and a retention question. The sync reconciles, so the user's next save repairs
  whatever a lost record left, and the SQS message's shard and sequence numbers let the record be read back from the
  stream for 24 hours.
- **`TRIM_HORIZON` on the first deploy.** The UserPreferences stream has existed since S04, so the mapping started
  from the oldest record still in it and replayed any record once. Nothing wrote preferences before S07's API, so
  none was expected.
- **Latency in dev:** a save's subscription rows were in place about 4 s after the PUT (§10, S07 deploy notes).

**As built (S06): the notification path.** The stream handler now looks up the subscribers of every slot a batch
opens (AP-04) and queues each user once on `UserNotificationQueue`; the notifier reads each message, emails the user
their matching open slots and records the email (AP-05 to AP-08). S06 created the new resources after the
subscription-sync block, so every S05 and S07 logical ID stayed where it was. Each App stack went from 60 to 73
resources (dev 74, with the ops subscription, §6.7).

| Resource | Logical ID (both App stacks) | Settings |
|---|---|---|
| `UserNotificationQueue` | `NotificationEngineUserNotificationQueueDD86FFBD` | visibility 180 s (6 × the notifier's 30 s), retention 4 days (345,600 s), redrive to `UserNotificationDlq` after 5 receives, SSE-SQS, TLS-only policy `NotificationEngineUserNotificationQueuePolicy74A71661` |
| `UserNotificationDlq` | `NotificationEngineUserNotificationDlqB120EB76` | retention 14 days, SSE-SQS, TLS-only policy `NotificationEngineUserNotificationDlqPolicyA61D6892`, no consumer |
| Notifier function | `NotificationEngineNotifierFunction9221AF80` | `TennisFunction`, 30 s, 256 MB; `USER_PREFERENCES_TABLE`, `COURT_AVAILABILITY_TABLE`, `NOTIFICATION_HISTORY_TABLE`, `SENDER_ADDRESS`, `SES_CONFIGURATION_SET` |
| Notifier log group | `NotificationEngineNotifierLogsFEC42BA7` | 1 month, DESTROY, like every `TennisFunction` group |
| Notifier mapping | `NotificationEngineNotifierFunctionSqsEventSource<stack name>NotificationEngineUserNotificationQueue<hash>` (dev `…09C67272C6269F54`, prod `…BED4F5707DE2E225`) | `BatchSize` 10, `ReportBatchItemFailures`, `MaximumConcurrency` 2, no batching window |

- **Stream handler.** `NotificationEngineStreamHandlerFunctionBC2EBAD3` keeps its construct ID and 10 s timeout, and
  gains `COURT_SUBSCRIPTION_TABLE` (the Stateful output `PublishOutputRefDataTablesCourtSubscriptionC9E73F907332E229`)
  and `USER_NOTIFICATION_QUEUE_URL` (`Ref` of the queue). Its mapping
  (`NotificationEngineStreamHandlerFunctionDynamoDBEventSource<stack name>DataTablesCourtAvailability<hash>`, dev
  `…76D49D087BBAC293`) gained `MaximumBatchingWindowInSeconds` 30 and was updated in place, so it kept its shard
  position. When AP-04 or the enqueue fails, every decoded record in the batch fails, and bisect narrows the retry; a
  user queued twice is skipped by the notifier's AP-07 check (S06 D15).
- **The batching window (S06 Q4).** It adds up to 30 s before the stream handler runs and costs nothing. It doesn't
  remove every duplicate: a retried stream batch, a court checked more than 30 s after the first write, or records on
  different shards can still split a run, and two notifier invocations can then both read "no email yet" and both
  send. Expect at most an occasional second email.
- **A message that fails every time** is received at about 0, 3, 6, 9 and 12 minutes and moved to
  `UserNotificationDlq` at about 15 minutes, well inside the 4-day retention. The notifier has no stale-age skip.
  Until S13 every send failure, including a permanent SES rejection, took this path (R6.8). Since S13 a
  `MessageRejected` is recorded as a `failed` notification and not retried (below); every other send failure still
  takes this path. The path worked in dev for a real SES error (§10, S06 deploy notes).
- **Pacing and the sandbox.** `PacedEmailSender` starts each send at least 1,000 ms after the previous one in the same
  execution environment, so a batch of 10 takes about 10 s, inside the 30 s timeout. With `maxConcurrency` 2, two
  environments can still send in the same second; SES then throttles, the SDK's standard retry tries again, and if
  that fails SQS retries the record. Production access raised the account's rate to 14 a second (§6.5).
  **S14 Q8 (a): the interval is now 150 ms.** `SEND_INTERVAL_MS` is 150, so one environment sends at most
  about 6.7 a second and two (`maxConcurrency` 2) about 13.3 a second, under the 14 a second quota
  (2 × 1,000 / 150). A batch of 10 takes about 1.5 s. A unit test (`S14 R13.2`) fails if either number changes so
  that the product passes 14, and the comment above the Notifier's `maxConcurrency` says that raising it means
  working out the interval again. `PacedEmailSender` is unchanged, and the Notifier's `batchSize` and
  `maxConcurrency` are unchanged. This amends S06 R6.12.

**As built (S14): the welcome email.** Saving preferences used to send nothing. Now `SubscriptionSync`, after it has
synced a stream record, queues one welcome on `UserNotificationQueue` when the record is an INSERT (the user's first
save), the preferences are active and the record's `ApproximateCreationDateTime` is under 15 minutes old (D1, D4; the
mapping starts at `TRIM_HORIZON` with a 24-hour `maxRecordAge`, so a recreated mapping would otherwise welcome old
saves). The enqueue is best effort (D3): a failure logs `welcome not queued` at warn and the record still succeeds,
because the rows are synced and a retry would only repeat an idempotent sync. The message is
`{ "userId": "…", "kind": "welcome" }`; a message without `kind` is a slot-opened alert, byte for byte as before (D5).
The queue, the Notifier, the table set, the construct IDs and the event source mapping don't change. The new pieces
are `USER_NOTIFICATION_QUEUE_URL` on `SubscriptionSync` (required by its env schema, so a deploy without it fails at
cold start) and the one grant (§7).

The Notifier handler dispatches on `kind`. A `welcome` message runs `SendWelcomeEmail` (D6), in this order:
1. AP-05: skip `no-preferences` or `inactive`.
2. The dev recipient guard (S13 D14): skip `recipient-not-allowed`. The daily cap isn't read (D10): a user with no
   notifications can't be over it.
3. AP-07: skip `already-emailed` if the user has any notification. This stops a second welcome after a retry when the
   first listed courts, and skips the welcome if a slot-opened alert got there first (D7).
4. AP-06 and the same matching as alerts (`wantedOpenSlots`, shared with `NotifyUser`), then drop slots that start at
   or before the current London time today (D9). Alerts don't filter this way.
5. Send the welcome with courts or the no-courts form, through the same paced sender as alerts. A welcome that waits
   behind alerts in the same container waits for the send interval.
6. With courts, record a `sent` notification (AP-08), so History lists it and AP-07 won't email the same set again.
   Without courts nothing is recorded (D8): `Notification` needs a slot, and History lists slots.
`PermanentEmailRejection` follows the alert rule: with courts, a `failed` notification is recorded; either way it is
logged `welcome rejected` at warn and the SQS record succeeds. Other send errors rethrow and take the retry and DLQ
path. Log lines carry the user ID only: `welcome queued` (sync), `welcome sent` (`slotCount`, `sesMessageId`),
`welcome skipped` (`reason`), `welcome rejected`. A rare second no-courts welcome is accepted (D11): it needs a sync
record reprocessed after success, or SQS delivering twice, and preventing it needs a write grant the Notifier doesn't
have. During a deploy, an old Notifier that receives a `kind` message fails its strict parse and SQS redelivers after
180 s, by when the new code is live.

*Dev evidence (2026-12-31):* a first save at 12:33:43.448Z (`subscriptions synced`), `welcome queued` at
12:33:43.570Z and `welcome sent` at 12:33:45.270Z with 13 slots, about 1.8 s from save to send. A second save queued
no welcome. A user with no courts free got the no-courts form and no History record. The allow-list skip was not run
(see SPEC_IMPLEMENTATION_PLAN.md S14).

**As built (S13): the notifier's controls before production access.** S06 and S11 required three controls before
SES production access, and S13 built them (S13 design D12 to D14), with the alerts link (D15) and the CourtPing
sender name (D18, D19). They added no resource, queue, alarm or IAM action; the notifier's environment gained two
variables, and every function that bundles `backend/src/config/env.ts` got new code. The only IAM change in S13 is
dev's send grant losing its sandbox recipient after production access (§7).

| Variable | Dev | Prod | Rule |
|---|---|---|---|
| `ALLOWED_RECIPIENTS` | `winseyjro@googlemail.com` | not set | `allowedRecipients.join(",")`, set only when the list isn't `null`. Optional; when set, comma-separated email addresses, at least one, lower-cased into a set. Empty or a bad entry fails at cold start naming the variable, not its value. |
| `SITE_URL` | `https://dev.courtping.net` | `https://courtping.net` | `https://` + `siteDomain`, built by `AppStack`. Must be an `https` URL with no trailing slash, checked at cold start. |

The notifier's order for one user after S13:
1. AP-05: read preferences; skip `no-preferences` or `inactive`.
2. **Dev recipient guard (D14).** If `ALLOWED_RECIPIENTS` is set and the preferences' email, in lower case, isn't in
   it, skip `recipient-not-allowed`, before any slot read. The guard is code, not an IAM `ses:Recipients` condition,
   so a blocked send is logged as a skip and never reaches SES, instead of showing up as an account-wide
   `AccessDeniedException` in the DLQ. It doesn't cover the user pool's emails, which Cognito sends (D10).
3. AP-06: read slots and match; skip `no-matching-slots`.
4. AP-07: skip `already-notified` when the latest notification covers the same slot set. A `failed` notification
   counts, so a rejected address isn't tried again until its set changes.
5. **Daily cap (D13).** AP-11 with a page limit of `DAILY_EMAIL_CAP` (20). If all 20 are `sent` with `sentAt` inside
   the last 24 hours, skip `daily-cap`, recording and sending nothing, so the user gets the next set once the window
   allows. The read happens only for a user about to be emailed, and the notifier's existing `dynamodb:Query` on
   NotificationHistory covers it (§7). Only `sent` items count, so while a `failed` item is among the newest 20 the
   cap doesn't stop a send: the worst case is 2 × 20 − 1 = 39 emails in 24 hours (19 sent, a rejection, then 20
   more). That errs on the side of sending, and rejections are rare.
6. Send. **Permanent rejections (D12):** `SesEmailSender` turns an SDK error named `MessageRejected` into
   `PermanentEmailRejection` (redacted message, no `cause`, S06 D18). The notifier then records a `failed`
   notification (AP-08, no `sesMessageId`), logs `notification rejected` at warn, and the SQS record succeeds.
   `MessageRejected` is SES refusing that one email. Account-wide errors (`AccountSuspendedException`,
   `SendingPausedException`, `MailFromDomainNotVerifiedException`, throttling, `AccessDeniedException`) can't be fixed
   by dropping one user's email, so they stay `EmailSendError` and keep the retry and DLQ path. If recording the
   `failed` item throws, the record fails and SQS retries it. An address on the suppression list isn't refused: SES
   accepts the email and reports a bounce to the ops topic (§6.5).
7. On success, record `sent` (AP-08), as before.

**Alert email changes (D15, D18, D19).** Alerts come from `"CourtPing" <alerts@mail[.dev].courtping.net>`. The name is
a constant (`SENDER_NAME` in `composition/notifyUser.ts`), and `SENDER_ADDRESS` stays the bare address, because it is
also the grant's `ses:FromAddress` value (§7). SES has a separate `ses:FromDisplayName` key, and the dev alert in
S13 task 14.3 was sent with the display name under the unchanged `ses:FromAddress` condition. The footer gains
`Change or pause these alerts: <SITE_URL>/alerts` (a link in the HTML part), and the sign-off is "The CourtPing team"
instead of "Best regards, Tennis Court Notifier". The subject, heading, greeting, summary and slot list are
unchanged; the golden files in `backend/test/fixtures/emails/` changed only in their footers.

**Checked in dev (§10, S13 deploy notes):** after production access an alert to the verified address arrived, so the
guard let the listed address through and SES accepted the display name. The alert's From line and footer weren't
pasted. The guard's `recipient-not-allowed` skip for an unlisted dev user wasn't run in dev; unit, property and
construct tests cover it.

**Worker cost flag (recomputed in S05, estimate).** Worker duration is the biggest variable cost. These figures are
an **estimate, not a measurement**: the S05 dev evidence that would measure the worker's `AWS/Lambda` `Duration`
Maximums over a release window (S05 task 9.4) hasn't been collected yet (§10). They use the S05 design's guess of
about 5 s per check, now that the 7 dates are fetched in parallel, and the 30 s worker timeout as the upper bound on
each invocation's run time. Per court a month: 69 runs a day × 30 days = 2,070 invocations, at 256 MB (0.25 GB).

| Duration per check | GB-seconds per court a month | 3 courts | Courts inside the 400,000 free GB-seconds |
|---|---|---|---|
| ~5 s (design estimate) | ~2,600 | ~7,800 | ~150 |
| 30 s (timeout, every check) | ~15,500 | ~46,600 | ~25 |

S02's sequential worker was estimated at about 90 s a check, about 47,000 GB-seconds per court, or 8 courts inside
the free tier. A cold start's init time is billed on top of the run time since 1 August 2025
([AWS blog](https://aws.amazon.com/blogs/compute/aws-lambda-standardizes-billing-for-init-phase/)) and isn't part of
`Duration`. Even 10 extra seconds on every invocation (40 s each) gives about 62,100 GB-seconds at 3 courts. The free
tier is per account, so the legacy stack's functions use it too.

**£5 flag: the estimate stays under £5.** At 3 courts the worker fits the free tier even if every check runs to the
timeout. Without any free tier, 46,600 GB-seconds at the us-east-1 Arm list price (about $0.0000133 per GB-second;
eu-west-2's wasn't checked separately, §11) is about $0.62 a month, and the 6,200 invocations cost under $0.01.
**S17: 10 courts (R12.2, R12.3).** S17 added seven Better courts, so the catalogue holds 10, all Better, each with
`daysAhead` 6 (7 dates, today to today + 6). Since S19 it is `daysAhead` 5 with `extraDayFrom` "22:00" (6 dates, 7 from the 22:00 run). The orchestrator, worker, schedules and queues are unchanged: every
catalogue court is queued on every run. The five ClubSpark courts stay commented out in `courts.ts` (Cloudflare
challenges requests from AWS IPs), so ClubSpark receives no requests. Assumptions: 256 MB, 69 runs a day
(`Every15Minutes` 07:00 to 21:45 and 23:00 to 23:45 is 64, `ReleaseWindow` adds 5), 30 days, one worker invocation per
court per run, and no retries. As above, the 5 s figure is a design estimate, not a measurement.
| Duration per check | Invocations a month | GB-seconds a month at 10 courts | Share of the 400,000 free |
|---|---|---|---|
| ~5 s (estimate) | 20,700 | ~25,900 | ~6% |
| 30 s (timeout, every check) | 20,700 | ~155,300 | ~39% |
With 10 extra seconds of cold-start init on every invocation (40 s each) the bound is about 207,000 GB-seconds, still
inside the free tier. **£5 flag: nothing exceeds £5.** Both rows fit the free tier. With no free tier at all, the 30 s
row is about $2.07 a month at $0.0000133 per GB-second (us-east-1 Arm list price; eu-west-2 wasn't checked) and the
invocations cost about $0.004. The extra SQS messages, log lines and DynamoDB writes stay inside their free tiers.
`maxConcurrency` 2 means 10 checks take about 25 s of wall-clock time at 5 s each, and 150 s at 30 s each, well inside
the 15-minute cadence (and inside the 180 s visibility timeout per message, which counts each message separately).
**Request rate to Better (since S19):** 60 runs × 10 courts × 6 dates + 9 runs × 10 courts × 7 dates = 4,230 requests a day, about 127,000 a month. S17 had 10 courts × 7 dates × 69 runs = 4,830 a day, and 3 courts had 1,449. A run sends 60 requests (70 from the 22:00 run), at most 12 at once (2 workers × 6 parallel dates; 14 from 22:00). Each worker run spreads
over a few seconds, so the average is about one request every 18 seconds. Better's `v2/times` endpoint has no
published limit, and the worker's handling of a throttled response is unchanged. **ClubSpark receives no requests** while its
courts are withheld.
`COURT_LIMIT` (8) and its unit test were removed in S12, so nothing in code gates the catalogue's size now. At 137
courts (the orchestrator's "Phase 1") the 30 s bound would cost roughly $23 a month, over budget. Redo this estimate
before adding courts in bulk, and when the S05 task 9.4 Maximums are recorded, recompute it from them: a per-minute
Maximum overstates the average check, so it gives a cautious figure.
### 6.5 EmailSending (AppStack)

The plan imported an existing, already-verified identity (`winseyjro.uk`). After the user registered
`courtping.net`, S06 instead gave each stage its own domain identity there, created by the Stateful stack's
`SendingDomain` (S06 Q11, D36), and the App stack's `EmailSending` imports it by name. The pre-deploy SES check later
found `winseyjro.uk` `FAILED` in eu-west-2, so the original plan would have stopped there (§12 item 14). The new
stacks don't use `winseyjro.uk`; the legacy stack keeps using it unchanged.

**As built (S06): the identity, `SendingDomain` (StatefulStack).** The identity is a small `Identity` subclass that
names the stage's `sesIdentity` inside the parent zone, so `EmailIdentity` writes the DKIM and MAIL FROM records
itself. (`Identity.publicHostedZone` would make the apex the identity, and CDK writes the DKIM records as L1 records
because an L2 record whose name is a token gets the zone name appended, S06 D37.) The DMARC record is S06's own
`TxtRecord`. All six records are in the zone `Z06216701Z8B7HOAH2L28` (`HOSTED_ZONE`, §2); the import creates nothing.

| Construct path | Logical ID (both Stateful stacks) | Type | Dev value |
|---|---|---|---|
| `SendingDomain/Identity` | `SendingDomainIdentity93CB5B91` | `AWS::SES::EmailIdentity` | `mail.dev.courtping.net`; Easy DKIM, `NextSigningKeyLength` `RSA_2048_BIT`; `MailFromDomain` `bounce.mail.dev.courtping.net`; no configuration set, no feedback attributes |
| `SendingDomain/Identity/DkimDnsToken1`–`3` | `SendingDomainIdentityDkimDnsToken14BCC0232`, `SendingDomainIdentityDkimDnsToken2CA317E9E`, `SendingDomainIdentityDkimDnsToken3D2131C9F` | `AWS::Route53::RecordSet` `CNAME`, TTL 1800 | name and value from the identity's `DkimDNSTokenName1`–`3` and `DkimDNSTokenValue1`–`3` |
| `SendingDomain/Identity/MailFromMxRecord` | `SendingDomainIdentityMailFromMxRecord934E15A3` | `MX`, TTL 1800 | `bounce.mail.dev.courtping.net.` → `10 feedback-smtp.eu-west-2.amazonses.com` |
| `SendingDomain/Identity/MailFromTxtRecord` | `SendingDomainIdentityMailFromTxtRecord234B7E7B` | `TXT`, TTL 1800 | `bounce.mail.dev.courtping.net.` → `"v=spf1 include:amazonses.com ~all"` |
| `SendingDomain/Dmarc` | `SendingDomainDmarc44EBED00` | `TXT`, TTL 1800 | `_dmarc.mail.dev.courtping.net.` → `"v=DMARC1; p=none"` |

Prod's are the same with `mail.courtping.net` in every name. Every record name ends in the stage's `sesIdentity`, so
nothing touches `courtping.net` or `dev.courtping.net`, and the two stages never share a record. DKIM and the MAIL
FROM domain both align with the From domain, so DMARC passes; `p=none` with no reporting address can't drop mail
while dev settles (S06 D39). A stricter policy and apex hardening (`v=spf1 -all`, DMARC `p=reject` on `courtping.net`)
are S11's. `SendingDomain.test.ts` and `app.test.ts` lock the seven logical IDs, captured at the first synthesis
(aws-cdk-lib 2.279.0); renaming a construct replaces the identity and its DKIM tokens.

**As built (S06): `EmailSending` (AppStack).** Construct ID `EmailSending`, created with `Monitoring` before
`NotificationEngine`.
- **Identity:** `EmailIdentity.fromEmailIdentityName(this, 'Sender', config.sesIdentity)`, which creates no resource
  and no cross-stack reference. No `AWS::SES::EmailIdentity` is in the App stack.
- **Configuration set:** one `ConfigurationSet` with no name and no properties
  (`EmailSendingConfigurationSetE11EEBF4`), and one event destination, `Reputation`
  (`EmailSendingConfigurationSetReputationA3D79BCE`), sending `bounce` and `complaint` events to the ops topic (§6.7).
  `EventDestination.snsTopic` adds the topic-policy statement that lets `ses.amazonaws.com` publish, limited by
  `AWS:SourceAccount` and `AWS:SourceArn` (the configuration set). At tens of users, an email per bounce is the right
  amount of signal. Handling bounces automatically (pausing a user) is a later feature and would add a consumer here.
- **IAM:** under SESv2, `SendEmail` is authorised against the identity **and** the configuration set, and in the
  sandbox also against the verified recipient's identity. `grantSendEmail()` would add `ses:SendRawEmail` and leave
  out the set and the condition, so the construct exposes `grantSend(fn)` through the `SesSending` interface
  (`senderAddress`, `configurationSetName`, `grantSend`). It adds one statement: `ses:SendEmail` on the identity ARN,
  the configuration-set ARN (built with `Stack.formatArn`, because `ConfigurationSet` has no ARN attribute in
  aws-cdk-lib 2.279.0) and the identity ARN of each `sandboxRecipients` address, with `StringEquals`
  `ses:FromAddress` = `senderAddress`. The recipients are named one by one; `identity/*` would cover every identity
  in the account and need an IAM5 acknowledgement (S06 D41). The synthesised statement is in §7.
- **SDK:** `@aws-sdk/client-sesv2` 3.1197.0 `SendEmailCommand` with `FromEmailAddress` `SENDER_ADDRESS` (since S13
  `"CourtPing" <SENDER_ADDRESS>`, §6.4) and `ConfigurationSetName` `SES_CONFIGURATION_SET`, through one shared
  `SESv2Client` with the SDK's standard retry.
- **Sandbox:** SES sandbox status and identity verification are **per region**, and everything is in eu-west-2. On
  2026-12-28 the account there was in the sandbox (`ProductionAccessEnabled` `false`, `Max24HourSend` 200,
  `MaxSendRate` 1, `SendingEnabled` `true`, `EnforcementStatus` `HEALTHY`). In the sandbox, recipients must be
  verified, and the first dev send showed that the grant must also name each recipient's identity (§10, S06 deploy
  notes). S13 requested production access after deploying the dev recipient guard (S06 Q8), and then emptied dev's
  `sandboxRecipients` (below).
- **Verification:** SES verifies a domain identity once it sees the DKIM CNAMEs. AWS allows up to 72 hours; the dev
  identity passed within minutes of the deploy (§10). Until it passes, every send fails and is retried into
  `UserNotificationDlq`. `mail.courtping.net` is created and verified by the first prod deploy (S11).

**As built (S13): two senders, the suppression list and production access.** No SES resource changed: the identity,
its records, the configuration set and the event destination keep their logical IDs and properties.
- **Cognito is a second sender on each identity.** The user pool sends from `no-reply@<sesIdentity>` through the
  service-linked role (§6.2), and the notifier from `alerts@<sesIdentity>` with the configuration set. Both share the
  identity's reputation and the account's quota. Only the notifier's mail is reported to the ops topic (S13 D5).
- **Account-level suppression list** (eu-west-2): `SuppressedReasons` `[BOUNCE, COMPLAINT]`. It was already set when
  S13 checked on 2026-12-30 (task 1), so no change was needed. SES doesn't send to a suppressed address; it accepts
  the email and reports a bounce, so the notifier records it as `sent` (§6.4).
- **Production access: granted 2026-12-30** (support case 179865530000469). Before: `ProductionAccessEnabled` `false`,
  `Max24HourSend` 200, `MaxSendRate` 1, `EnforcementStatus` `HEALTHY`, no earlier request. After:
  `ProductionAccessEnabled` `true`, `ReviewDetails.Status` `GRANTED`, `Max24HourSend` 50,000, `MaxSendRate` 14. The
  user requested it in the SES console (Account dashboard → Request production access), with mail type
  `TRANSACTIONAL`, contact language `EN` and website `https://courtping.net`, and the use-case text in S13 design.md
  "SES production access request". AWS asked for no more detail and decided the same day. The request describes the
  account emails and alerts only; it deliberately leaves out S14's welcome email, which S14's close-out is to
  consider. Production access is account-wide in the region, so prod's notifier and pool are out of the sandbox too.
- **Dev's `sandboxRecipients` is `[]`** (S13 D17). Out of the sandbox SES no longer checks the recipient's identity,
  so dev's send grant names only the identity and the configuration set, like prod's (§7). Dev's notifier still
  emails only `allowedRecipients` (§6.4).

### 6.6 WebHosting (AppStack)

| Part | Settings |
|---|---|
| `Bucket` | `blockPublicAccess: BLOCK_ALL`, `enforceSSL: true`, `minimumTLSVersion: 1.2`, `encryption: S3_MANAGED`, `versioned: false`, `removalPolicy: DESTROY`. **No** `autoDeleteObjects` (S09 D10; the plan had it): its CDK Lambda's log group never expires. **No** `websiteIndexDocument`, because a website-endpoint origin can't use OAC. |
| Origin | `S3BucketOrigin.withOriginAccessControl(bucket)`, with `originAccessLevels: [READ, LIST]` since S09 (D8), so a missing key is S3's 404 rather than 403. CDK writes a bucket policy limited to this distribution's ARN. OAI is legacy. |
| `Distribution` | `defaultRootObject: 'index.html'`, `viewerProtocolPolicy: REDIRECT_TO_HTTPS`, `httpVersion: HTTP2_AND_3`. **Settled (S09):** `priceClass` stays unset, because the Free plan takes no price class. On pay-as-you-go, `PRICE_CLASS_100` would be the choice. |
| SPA routing | A CloudFront Function (`FunctionRuntime.JS_2_0`, viewer request) rewrites paths with no file extension to `/index.html`. Missing assets and `config.json` still return a real 404, which custom error responses mapping 403/404 to `index.html` would hide. The Free plan includes CloudFront Functions. In prod the same function also 301s `www.courtping.net` to `https://courtping.net` (S09 D9). **Changed in S10:** the function routes from the build's Route_Manifest instead, with canonical-path 301s and a real 404 page (As built (S10), below). |
| Headers | The managed `ResponseHeadersPolicy.SECURITY_HEADERS` policy (HSTS, nosniff, `X-Frame-Options: SAMEORIGIN`, referrer policy). **Settled (S09):** the Free plan allows managed response-headers policies and not custom ones (custom ones need Business tier or above), so this is the policy. The CSP goes in a `<meta http-equiv="Content-Security-Policy">` tag in `index.html` (since S10 in every deployed HTML file), with `connect-src` limited to the API and `cognito-idp.eu-west-2.amazonaws.com`. A meta-tag CSP can't set `frame-ancestors`, so clickjacking protection relies on `X-Frame-Options`. |
| WAF | The Free plan includes a web ACL with up to 5 rules, and **the distribution must have one associated**. A CloudFront web ACL lives in us-east-1. **Settled (S09):** CDK creates it in the stage's us-east-1 Edge stack (`SiteEdge/WebAcl`, three AWS managed rule groups), and the distribution names it through `webAclId`; the PricingPlanManager API doesn't create one. |
| Deploy | Two `BucketDeployment`s, both with `prune: false`; with pruning on, each would delete the other's files. (1) Hashed assets with `max-age=31536000, immutable`. (2) `index.html` plus `Source.jsonData('config.json', { apiUrl, userPoolId, userPoolClientId, region })` with `no-cache`, invalidating only `/index.html` and `/config.json`. The custom-resource Lambda otherwise keeps logs forever, so it gets an explicit `logGroup`. As built (S09), both deployments share one handler and so one log group, `DeployLogs`: the handler is a singleton that ignores a second deployment's `logGroup`. **Changed in S10:** (2) uploads every top-level HTML file and `robots.txt` too, and invalidates exactly the files it uploads (As built (S10), below). |
| Domain | The site names are settled (S06 Q11, handed to S09): `courtping.net` for prod and `dev.courtping.net` for dev, in the existing `courtping.net` hosted zone (`HOSTED_ZONE`, §2), whose $0.50 a month is already a running cost (§11). The mail subdomains are separate (§6.5). Each name needs a CloudFront alias, an ACM certificate **in us-east-1** and the site's URL in that stage's `siteOrigins`. **As built (S09):** the certificate is in the stage's Edge stack, read through a weak cross-region reference with no `crossRegionReferences` flag (§2), and us-east-1 is bootstrapped (§3). Both stages use their custom domain from the first deploy, so the distribution never runs on `*.cloudfront.net` alone (S09 D7). |

`config.json` holds only public values: the API URL, the user pool ID, the client ID and the region. The SPA reads
it at start-up, so the frontend build doesn't depend on stack outputs.

**Pricing plan: CloudFront Free flat-rate plan (decided).**
- **What it gives:** $0 a month with no overage charges. It includes 1 million requests, 100 GB of transfer, WAF
  (5 rules), DDoS protection, CloudFront Functions and a TLS certificate.
- **Constraints to handle:**
  - The subscription was planned as a one-off manual step, outside CloudFormation. **Changed in S09 (D6):**
    aws-cdk-lib 2.279.0 has `AWS::PricingPlanManager::Subscription`, registered in eu-west-2, so the App stack
    subscribes its own distribution and web ACL in the same deploy, and no manual step is needed.
  - Accounts on the AWS *Free Tier account plan* aren't eligible. **Settled (S09):** this account is eligible
    (`PAID`, `ACTIVE`, §12 item 13).
  - The account is limited to 3 Free plans: dev's (S09) is the first, and prod's (S11) will be the second.
- **If the account isn't eligible:** fall back to pay-as-you-go without WAF (pennies a month). Switch to a custom
  response-headers policy with a full CSP, and suppress cdk-nag CFR2. Not needed: the account is eligible.

WAF on pay-as-you-go (about $5 per web ACL plus $1 per rule a month) would break the budget, so WAF is used only
through the Free plan (§11 has the flag and its bounds).

**As built (S09): `SiteEdge` (EdgeStack, us-east-1).** Construct ID `SiteEdge`, which is part of both logical IDs.

| Construct | Logical ID | Settings |
|---|---|---|
| `SiteEdge/Zone` | none | `PublicHostedZone.fromPublicHostedZoneAttributes(config.hostedZone)`; creates nothing |
| `SiteEdge/Certificate` | `SiteEdgeCertificateFEB409CE` | `DomainName` the `siteDomain`; `SubjectAlternativeNames` `["www.<siteDomain>"]` only when `siteWwwRedirect` (prod); DNS validation with `HostedZoneId` the config's zone, so ACM and CloudFormation write the validation CNAME and the template holds no record set; no `CertificateName`; RSA 2048 and transparency logging (the defaults). `Retain`/`Retain` in prod, `Delete`/`Delete` in dev (S09 D4) |
| `SiteEdge/WebAcl` | `SiteEdgeWebAclE9EB0AFE` | `CfnWebACL`, `Scope` `CLOUDFRONT`, default allow, no `Name`, metrics and sampled requests on; priority 0 `AWSManagedRulesCommonRuleSet`, 1 `AWSManagedRulesAmazonIpReputationList`, 2 `AWSManagedRulesKnownBadInputsRuleSet` (vendor `AWS`, `OverrideAction` none), the console's one-click protection set, leaving two of the Free tier's five rules. `Delete`/`Delete` in both stages (S09 D5) |

A change of `siteDomain` or `siteWwwRedirect` replaces the certificate, and CloudFormation can't delete the old one
while the distribution still uses it, so the names were settled at S09's gate 1 (Q1).

**As built (S09): `WebHosting` (AppStack).** Construct ID `WebHosting`, created after `PreferencesApi`. Each logical
ID is pinned in `WebHosting.test.ts`. A renamed `Distribution` would create a second distribution, which would fail
with `CNAMEAlreadyExists` while the old one holds the alias.

| Construct | Logical ID | Settings |
|---|---|---|
| `WebHosting/Bucket` (+ `Policy`) | `WebHostingBucket99388AAB`, `WebHostingBucketPolicy8CD6D0B1` | The plan's `Bucket` row, without `autoDeleteObjects`, no website configuration, no name. The policy holds exactly three statements: the two TLS denies from `enforceSSL` and `minimumTLSVersion: 1.2`, and the OAC allow of `s3:GetObject` and `s3:ListBucket` on the bucket and `bucket/*` to `cloudfront.amazonaws.com` with `StringEquals` `AWS:SourceArn` this distribution |
| `WebHosting/Routing` | `WebHostingRouting627475CA` | `cloudfront-js-2.0`, code from `routingFunctionCode({ canonicalHost: siteDomain, redirectHosts })` (below); since S10 also given `routeManifest` |
| `WebHosting/Distribution` (+ `Origin1/S3OriginAccessControl`) | `WebHostingDistributionD99A5BE6`, `WebHostingDistributionOrigin1S3OriginAccessControlD7163122` | One OAC (`s3`, `always`, `sigv4`), the only origin. `Aliases` the site names; the Edge certificate, `sni-only`, `TLSv1.2_2021`; `WebACLId` the Edge web ACL; `http2and3`; IPv6 on; `DefaultRootObject` `index.html`; `redirect-to-https`; the managed `CachingOptimized` (`658327ea-f89d-4fab-a63d-7e88639e58f6`) and `SecurityHeadersPolicy` (`67f7725c-6f97-4210-82d7-5512b31e9d03`) policies; one viewer-request function association. No `CustomErrorResponses`, `Logging`, `PriceClass`, extra cache behaviours, origin request policy or `ForwardedValues` |
| `WebHosting/SiteA`, `SiteAaaa` | `WebHostingSiteA8808636E`, `WebHostingSiteAaaa55BF5143` | A and AAAA aliases for `siteDomain` in the imported zone |
| `WebHosting/WwwA`, `WwwAaaa` (prod only) | `WebHostingWwwAAE17CCD3`, `WebHostingWwwAaaa97A68E9D` | The same for `www.<siteDomain>` |
| `WebHosting/DeployLogs` | `WebHostingDeployLogsA4D14BF3` | Log group, 1 month, `DESTROY`, passed to both deployments |
| `WebHosting/AssetsDeployment` | `WebHostingAssetsDeploymentCustomResource704E928E` | `<siteDirectory>/assets` to `assets/`, `prune: false`, `public, max-age=31536000, immutable`, no invalidation |
| `WebHosting/EntryDeployment` | `WebHostingEntryDeploymentCustomResource12C33E5A` | `index.html` (rendered with the CSP) and `config.json`, `prune: false`, `no-cache`, invalidates `/index.html` and `/config.json`, depends on `AssetsDeployment` so a new `index.html` never names assets that aren't uploaded yet. Since S10 also `app.html` and `robots.txt` (below) |
| `WebHosting/FreePlan` | `WebHostingFreePlanBD73FED5` | `AWS::PricingPlanManager::Subscription`: `PlanFamily` `CloudFront`, `PlanTier` `FREE`, `ResourceArns` exactly the distribution's ARN and the Edge web ACL's ARN; no `UsageLevel`, no hosted zone (S09 D6, D19) |
| `Custom::CDKBucketDeployment8693BB64968944B69AAFB0CC9EB8756C` (+ `ServiceRole`, `DefaultPolicy`), at stack scope | `CustomCDKBucketDeployment8693BB64968944B69AAFB0CC9EB8756C81C01536`, `…ServiceRole89A01265`, `…ServiceRoleDefaultPolicy88902FDF` | CDK's shared deployment handler: `nodejs24.x`, 128 MB, 900 s, logging to `DeployLogs`, no layer (`@aws-cdk/aws-s3-deployment:modernResource` is on) |

- **Resource counts.** Each Edge stack has 2 resources besides `AWS::CDK::Metadata`. `WebHosting` and the handler add
  14 to dev's App stack and 16 to prod's (the `www` pair): `TennisDev-App` went from 73 to 87 resources and
  `TennisProd-App` from 72 to 88. Each App template also gains a top-level `Mappings` section,
  `AWSCloudFrontPartitionHostedZoneIdMap`, which CDK's `CloudFrontTarget` adds for the alias records' `HostedZoneId`
  (`Fn::FindInMap`) and nothing else uses.
- **The handler's permissions.** The role trusts `lambda.amazonaws.com` only and has `AWSLambdaBasicExecutionRole`.
  Its default policy has three statements: `s3:GetBucket*`, `s3:GetObject*` and `s3:List*` on the CDK assets bucket
  (`cdk-hnb659fds-assets-<account>-<region>`) and its objects; CDK's standard `BucketDeployment` read-write grant on
  the web bucket and its objects (`s3:Abort*`, `s3:DeleteObject*`, `s3:GetBucket*`, `s3:GetObject*`, `s3:List*`,
  `s3:PutObject`, `s3:PutObjectLegalHold`, `s3:PutObjectRetention`, `s3:PutObjectTagging`,
  `s3:PutObjectVersionTagging`); and `cloudfront:CreateInvalidation` and `cloudfront:GetInvalidation` on `*`, which
  have no resource-level permissions. The user accepted the standard read-write grant during S09 (task 4.2); the
  legal-hold and retention puts do nothing, because the bucket has no object lock. The handler runs only during a
  deploy.
- **Routing.** `routingFunctionCode` (`webContent.ts`) returns the function's source as a string. The handler
  returns a 301 with `location` `https://<siteDomain><uri>` (path kept, query dropped, no body) when the lower-cased
  `host` header is a listed redirect host; otherwise it sets `uri` to `/index.html` when the URI's last segment has no
  `.`, and passes everything else through unchanged. A missing `host` header doesn't throw. The source is under
  10 KB (CloudFront Functions' limit) and uses no `import`, `require`, network call or timer.
- **CSP.** `index.html` is rendered at synthesis from `infrastructure/site/index.html` (S09's placeholder template,
  moved to `infrastructure/test/fixtures/site/index.html` in S10 and since then used only by tests), which holds the placeholder
  `{{CONTENT_SECURITY_POLICY}}` once, in a `<meta http-equiv>` directly after `<meta charset>`. The policy is
  `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'
  <API origin> https://cognito-idp.<region>.amazonaws.com; base-uri 'self'; form-action 'self'; object-src 'none';
  upgrade-insecure-requests`, with the stage's exact API origin (a deploy-time value) rather than an
  `*.execute-api` wildcard (S09 D12). `&` and `"` are escaped for the attribute; a template with zero or two
  placeholders fails synthesis, naming the placeholder.
- **`config.json`** is `siteConfig({ apiUrl, userPoolId, userPoolClientId, region })`: exactly those four keys, in
  that order, from `PreferencesApi.apiEndpoint`, the S07 pool and client (outputs the Stateful stacks already
  publish) and `config.env.region`. Dev's: `{"apiUrl":"https://pxdmgzhg42.execute-api.eu-west-2.amazonaws.com",
  "userPoolId":"eu-west-2_hHAKjxxDr","userPoolClientId":"1leqn50rieaqguluotski84j2a","region":"eu-west-2"}`. The
  values are public by design (S09 D22).
- **Caching.** `/assets/*` objects carry `public, max-age=31536000, immutable`; `/index.html` and `/config.json`
  carry `no-cache` and are invalidated on every deploy. Every extensionless path shares `/index.html`'s cache entry,
  because the cache key is the rewritten URI. Every response gets the five `SecurityHeadersPolicy` headers.
- **Free plan facts (S09).** Each plan covers one distribution and at most one apex domain. A web ACL must stay
  associated while the distribution is on a plan, and the plan's CloudFront Function and web ACL can't be shared with
  another distribution. Free plans activate at once (a paid tier would wait in `PENDING_APPROVAL`, which
  CloudFormation never approves) and cancel at once, and the tier can't change in a stack update. A subscribed
  distribution can't be deleted until the plan is cancelled, so `cdk destroy` deletes `FreePlan` before the
  distribution. Usage over the allowance is never billed. The hosted zone isn't attached to any plan; S11 decides
  whether to attach it to prod's (S09 D19). Whether two plans in one account may share the `courtping.net` apex isn't
  in the docs and is handed to S11 (§12 item 13).
- **Dev, as deployed (§10):** distribution `E1D2KXDXVWCHKQ`, bucket
  `tennisdev-app-webhostingbucket99388aab-k1oczfn6kity`, subscription
  `arn:aws:pricingplanmanager::711801599713:subscription:sub_3O91pWZxWDGcy69On0gkWQ58JH0` (`ACTIVE`), web ACL
  `SiteEdgeWebAclE9EB0AFE-5lNPNmxFqUrF`, certificate
  `arn:aws:acm:us-east-1:711801599713:certificate/36ae7237-eda2-4389-b83c-565384f47968`.
- **Hand-off to S10.** S10 replaces `infrastructure/site/` with its build output, keeps the
  `{{CONTENT_SECURITY_POLICY}}` placeholder in its `index.html`, and may widen `style-src` or `img-src` if a library
  needs it; `connect-src` stays limited to the site, the API and Cognito. **Done (S10):** below; `style-src` gained
  two hashes, `img-src` and `connect-src` are unchanged.

**As built (S10): `WebHosting` with the built SPA.** No construct ID, logical ID or resource was added or removed, so
the cost is unchanged; the routing function's code and the two deployments' sources changed. The SPA side (the
prerendered landing page, `app.html`, the Route_Manifest) is in [FRONTEND.md §12](./FRONTEND.md#12-search) and its
security in [FRONTEND.md §10](./FRONTEND.md#10-security).
- **Site directory.** `AppStack` passes `siteDirectory: builtSiteDirectory(frontend/dist)` and `routeManifest:
  builtRouteManifest(siteDirectory)`, both exported from `AppStack.ts`. `builtSiteDirectory` throws
  `<path>/index.html is missing. Run npm run build -w frontend first.`; `builtRouteManifest` throws the same for a
  missing `route-manifest.json`, or `… is not a valid Route_Manifest (<reason>). Run npm run build -w frontend again.`
  `WebHostingProps.routeManifest` is required. S09's `infrastructure/site/` is now the test fixture
  `infrastructure/test/fixtures/site/`, and `infrastructure/test/fixtures/site-s10/` is a built-site fixture with
  `index.html`, `app.html`, `assets/` and a manifest.
- **`AssetsDeployment`** is unchanged and uploads `frontend/dist/assets/` (content-hashed JS, CSS and font files,
  plus the versioned `*.v1.*` icons, manifest and preview image), `immutable`, with no prune or invalidation.
- **`EntryDeployment`** (same ID) lists the top-level regular `*.html` files of the site directory, sorted (today
  `app.html` and `index.html`), and uploads each as `renderIndexHtml(<file>, policy)`, then the unchanged
  `config.json` and `robots.txt`. All are `no-cache`, `prune: false`, and it still depends on `AssetsDeployment`.
  `distributionPaths` is `/<key>` for exactly the uploaded keys: `/app.html`, `/config.json`, `/index.html` and
  `/robots.txt`. `route-manifest.json` is read at synthesis and never deployed. `renderIndexHtml` still fails
  synthesis, naming the placeholder, when any page lacks it or holds it twice.
- **`robots.txt`** is `robotsTxt(config.stage)` (`webContent.ts`): prod `User-agent: *` / `Allow: /`, dev
  `User-agent: *` / `Disallow: /`, LF line ends and no sitemap. Prod doesn't block app routes, because a crawler has
  to fetch `app.html` to see its `noindex` (S10 D38).
- **Routing.** `routingFunctionCode({ canonicalHost, redirectHosts, routeManifest })` embeds the manifest as one
  `ROUTES` map (path → `/<file>` for a public page, `/app.html` for an app route, read with `hasOwnProperty`) and a
  fixed 404 page. Without a manifest it returns S09's source byte for byte, which only tests use. Synthesis fails if
  the code reaches 10 KB; with today's manifest it is about 2.1 kB (2,076 bytes deployed in dev). The handler checks,
  in this order:

  | Request | Outcome |
  |---|---|
  | `host` is a redirect host (prod's `www.courtping.net`) | 301 to `https://<siteDomain><uri>`, path as received, query dropped, no body (S09's rule) |
  | The last path segment holds a `.` (`/assets/…`, `/config.json`, `/robots.txt`) | Passed through unchanged, so a missing file is still S3's 404 |
  | A public page path (`/`) | `uri` rewritten to its file (`/index.html`) |
  | An app route (`/home`, `/sign-in`, …) | `uri` rewritten to `/app.html` |
  | A case or trailing-slash variant of a known path (`/Home`, `/home/`, `//`) | 301 to `https://<siteDomain><canonical path>`, with the query string rebuilt and kept |
  | Anything else | 404 `Not Found`, `content-type: text/html; charset=utf-8`, `cache-control: no-cache`, a fixed "Page not found" page linking to `/`, with no script or style |

  A request with no `host` header routes as a non-redirect host. The 404 page never echoes the path.
  `webContent.test.ts` runs the function in a `node:vm` context, and `webContent.routing.property.test.ts`
  (Property 11) checks every outcome for generated manifests, hosts and paths.
- **CSP (S10 D43).** `contentSecurityPolicy` now gives `style-src 'self'
  'sha256-38RhXrc7EdReTKsOm23ZPOCUgniTUUcjky8QOOrQx6o=' 'sha256-gYiS/BvZvRcK27JIXTuwhZ3hs2+VJ1X+2gUlE+farlg='`. The
  hashes are those of the two fixed `<style>` blocks React Aria injects at run time: usePress's `touch-action` rule
  on the first pressable element, and usePreventScroll's `overscroll-behavior` rule while a modal is open on iOS. A
  static site serves one fixed policy, so a nonce can't work. There's no `style-src-elem`, so `style-src` covers
  `<style>` elements, and without `'unsafe-hashes'` the hashes allow no `style` attribute. There's no
  `'unsafe-inline'` or `'unsafe-eval'`, and the other nine directives are S09's. `infrastructure/test/cspStyleHashes.test.ts`
  recomputes both hashes from the react-aria the frontend resolves and fails if either text changes or another
  react-aria module creates a `<style>`; it also checks that `script-src` is `'self'` alone. The first dev smoke run
  found the blocks (and Zod's `Function("")` probe, fixed in the SPA by running Zod jitless; FRONTEND.md §10), which
  the jsdom tests can't see. The policy is set only here; the managed `SECURITY_HEADERS` policy sets no CSP.
- **Caching.** `/assets/*` keeps `immutable`. `/index.html`, `/app.html`, `/config.json` and `/robots.txt` are
  `no-cache` and invalidated on every deploy. Every app route shares `/app.html`'s cache entry and `/` uses
  `/index.html`'s, because the cache key is the rewritten URI. The 404 page carries `no-cache`.
- **Checked in dev (§10, S10 deploy notes):** `/` and `/home` 200; `/no-such-page` 404 with the "Page not found"
  page; `/home/` and `/Home` 301 to `/home`; `/`'s HTML holds its `<h1>` without JavaScript; dev's `robots.txt`
  disallows all; and the smoke suite saw no CSP violation on any screen in three browsers.

### 6.7 Monitoring (AppStack)

- **Ops topic:** one `sns.Topic` with an `EmailSubscription(config.opsEmail)` (confirm the email link once). It's left
  unencrypted, because CloudWatch alarms can't publish to a topic encrypted with the AWS-managed `aws/sns` key, and a
  customer-managed key costs about $1 a month **(verify)**.
- The alarm calls `addAlarmAction(new SnsAction(topic))` and `addOkAction(...)`, and `Monitoring` adds the topic policy
  statement CloudWatch needs to publish (below).

**As built (S06 and S08): the ops topic and one alarm.** `Monitoring` (construct ID `Monitoring` in `AppStack`)
creates `Monitoring/OpsTopic` (`MonitoringOpsTopicA6651D61`) in both stages, because S06 needs it for SES bounce and
complaint events (§6.5). S08 added one alarm to the same construct without renaming it. The topic is standard
(SES event destinations don't support FIFO topics), unencrypted for the reason above, with `enforceSSL: true`. Its
policy (`MonitoringOpsTopicPolicyAC24F3E7`) holds the TLS-only deny, CDK's SES publish statement (§6.5, §7) and, in
stages where `config.alarms` is true, one CloudWatch publish statement (below). The email subscription exists only when
the stage's `opsEmail` is set (§2):

| Stage | Subscription | State |
|---|---|---|
| dev | `MonitoringOpsTopicwinseyjrogooglemailcomB7DE168F` (`email`, `winseyjro@googlemail.com`) | confirmed 2026-12-28 (§10) |
| prod | none: `opsEmail` is `null` until S11 | n/a |

The dev topic is `arn:aws:sns:eu-west-2:711801599713:TennisDev-App-MonitoringOpsTopicA6651D61-vxmMjUq3Oguu`. Its
subscription's logical ID is built from the address, so changing dev's `opsEmail` replaces the subscription, and the
new address has to confirm AWS's email again.

**The alarm (S08): "a failure queue holds a message".** One `cloudwatch.Alarm`, construct ID `Monitoring/FailureQueueAlarm`,
logical ID `MonitoringFailureQueueAlarm6971CFCC`, created by `Monitoring.addFailureQueueAlarm(engine.failureQueues)`
from `AppStack`. It exists only where `config.alarms` is true (prod), so dev's template has none.

| Setting | Value |
|---|---|
| Metric | Metric math `SUM([m1,m2,m3,m4,m5])`, period 5 minutes. Each `mN` is `AWS/SQS` `ApproximateNumberOfMessagesVisible`, statistic `Maximum`, period 300 s, on `CourtCheckDlq`, `ScheduleDlq`, `StreamHandlerFailures`, `SyncFailures`, `UserNotificationDlq` in that order |
| Condition | `GreaterThanOrEqualToThreshold` 1, one evaluation period, one datapoint |
| Missing data | `notBreaching`. An empty, idle queue stops reporting after about six hours, so missing data is the normal state; a queue that holds a message keeps reporting |
| Actions | `SnsAction(opsTopic)` for alarm and OK. No insufficient-data action |
| Description | Names the five queues and says to search the worker's log group for `court check failed` |
| Timing | SQS publishes every minute and the alarm evaluates a 5-minute period, so a message alarms in about 6 to 7 minutes |

One alarm gives one email for one cause; five alarms would email five times for a burst. The alarm stays in `ALARM` until
the visible count drops, so purge or redrive a failure queue after reading it. An unread message stays for the queue's
14 days and keeps the alarm on, which is the intent.

**Why DLQ alarms matter most:** with partial batch responses, a record that fails is reported back to Lambda instead of
raising an error, so it **doesn't count in the `Errors` metric**. The failure queues catch those failures, and this alarm
watches all five.

**Topic policy for CloudWatch (S08 D11, found in the dev test).** An alarm can't publish to a topic that has an explicit
policy unless the policy allows it. `enforceSSL` and S06's SES statement give the ops topic an explicit policy, which
replaces the default one. The dev alarm's action failed with "CloudWatch Alarms is not authorized to perform:
SNS:Publish". `addFailureQueueAlarm` therefore calls `opsTopic.addToResourcePolicy` with one Allow: principal
`cloudwatch.amazonaws.com`, action `sns:Publish`, resource the ops topic, conditions `ArnLike` `aws:SourceArn` = the alarm's
ARN and `StringEquals` `aws:SourceAccount` = the stack's account. It is added only where `config.alarms` is true. The SES
statement, TLS deny and subscription are unchanged, and the statement adds no billable resource and no cdk-nag finding.

**Not built (S08 D5 to D8).** The design had 12 alarms. The other eleven were dropped for a hobby project:

- **Any Lambda error, any Lambda throttle** (former alarms 1 and 2): with partial batch responses a failed record isn't a
  Lambda error, and the failure queues catch it. A crash that never reaches a queue shows up as a missing email or in the
  logs. Not worth two more alarms.
- **Slot stream and preferences stream iterator age** (7 and 8): a stalled stream ends in a failure queue once its retry
  limits are reached (S05 and S07 set `retryAttempts` and `maxRecordAge`).
- **Polling stopped (heartbeat)** (9): it needed overnight handling (no runs 23:45 to 07:00), which is complexity for a
  signal the owner sees by not getting alerts. Removed, not deferred.
- **API server errors** (10): an API 5xx affects one signed-in user at a time, who sees the error.
- **SES bounce and complaint reputation** (11 and 12): SES bounce and complaint events already email the ops topic
  through S06's event destination, so these duplicate them.
- **Dashboards, custom metrics and per-court metrics:** the console's built-in views are enough.
- The separate DLQ alarms 3 to 6 are covered by the one alarm over five queues.

**Known blind spot (S08 D8):** a single court that starts returning 200 with empty lists raises no alarm, because nothing
fails. The owner notices it as missing alerts for that court.

**Prod has no subscriber yet (S08 D10):** prod's `opsEmail` is `null` until S11 sets it, so the alarm exists from the next
prod deploy but emails nobody until then.

- **Cost:** $0. CloudWatch gives 10 free alarm metrics a month, and a metric math alarm is billed per metric it lists, so
  this alarm counts 5 ([CloudWatch pricing](https://aws.amazon.com/cloudwatch/pricing/)). Without the free tier it would be
  5 × $0.10 = $0.50 a month. Composite alarms ($0.50 each) and dashboards are skipped.
- **Dev stage:** the alarm is off (`config.alarms` is false). Dev verification flips the flag by hand and reverts it (S08 task 5).

### 6.8 CostGuardrails (AccountStack)

- **Budget:** `CfnBudget` with `budgetType: 'COST'`, `timeUnit: 'MONTHLY'`, `budgetLimit: { amount: 6, unit: 'USD' }`
  (about £5). Three email notifications: actual over 50%, actual over 80%, forecast over 100%. Budgets without actions
  are free. The budget covers the **whole account**, not just resources tagged with the project, because some charges
  (data transfer, parts of CloudWatch) aren't tagged. Budgets refresh up to three times a day, so alerts lag spending.
  The Budgets API is global, served from us-east-1. **Settled (S13): it deploys from eu-west-2** (below).
- **Throttles that cap runaway cost:** HTTP API stage throttling (§6.3) and SQS `maxConcurrency` (§6.4). Stream
  concurrency is already limited to shards × parallelization factor.
- **Optional:** Cost Anomaly Detection with an AWS-managed monitor. It needs about 10 days of history per service, so
  it's a backup to the budget, not a replacement.

**As built (S13): the budget, moved forward from S08.** SES production access removes the sandbox's bound on email
cost, and S08 isn't built yet, so S13 built the budget (S13 Q7, D16). `AccountStack` (`TennisAccount`, prod's env,
eu-west-2) holds one construct, `CostGuardrails`, and one resource:

| Resource | Logical ID | Settings |
|---|---|---|
| `CostGuardrails/Budget` (`CfnBudget`, L1: aws-cdk-lib has no L2 budget) | `CostGuardrailsBudget58D809DD` | `BudgetType` `COST`, `TimeUnit` `MONTHLY`, `BudgetLimit` 6 `USD`, no `BudgetName`, no cost filters; three notifications, `ACTUAL` `GREATER_THAN` 50 and 80 `PERCENTAGE` and `FORECASTED` `GREATER_THAN` 100 `PERCENTAGE`, each with one `EMAIL` subscriber, `BUDGET_ALERT_EMAIL` (`winseyjro@googlemail.com`, §2) |

- **Region.** The eu-west-2 CloudFormation resource specification lists `AWS::Budgets::Budget`, which is how AWS says
  to check a type's availability in a region (S13 task 1). The Budgets API itself has only the global endpoint in
  us-east-1, and CloudFormation calls it for the stack, so the budget is account-wide wherever the stack is. That
  closes §12 item 9; `TennisAccount` needs no us-east-1 stack.
- **No budget actions** (S13 R8.3), so nothing is stopped automatically. Budgets without actions, and their email
  notifications, are free; only action-enabled budgets beyond the first two cost $0.10 a day.
- **The name is CloudFormation's** (`CostGuardrailsBudget58D809DD-eu-west-2-1798656364489-zkh9kPznnBe7`), so a
  replacement never clashes on a name. `app.test.ts` locks the logical ID; a new one would replace the budget and
  lose its history. `CostGuardrails.test.ts` checks every property, and `TennisAccount` passes cdk-nag with no
  acknowledgement.
- **Deployed by the user on 2026-12-30** (§10, S13 deploy notes). `describe-budgets` and
  `describe-notifications-for-budget` matched the table. The subscribers weren't listed; that needs
  `describe-subscribers-for-notification` per notification.
- **All three notifications went into `ALARM` on the day of the deploy, as expected.** December 2026's spend was
  $21.29: the one-off yearly registration of `courtping.net` ($17, Amazon Registrar) and its 20% VAT ($3.40 of the
  $3.55 tax), against about $0.75 of running cost month to date (Route 53 $0.50, DynamoDB $0.13, S3 $0.10, SES $0.01).
  **Expect the same alarms every December, when the domain renews**; they clear in January. A December alarm whose
  Cost Explorer breakdown is the registrar and its tax isn't a running-cost problem (§11).

### 6.9 SupportInbox (AccountStack)
Built in S16. `help@courtping.net` is shown in the app (S10 D31) and now receives mail. It's receive only: you reply from
your personal mailbox, so the sender sees that address (S16 Q9). Everything is in `TennisAccount` (eu-west-2) because
SES allows one active receipt rule set per region per account, and dev and prod share the account (S16 D1).
```mermaid
flowchart LR
    S[Sender] -->|MX courtping.net| SES[SES inbound eu-west-2]
    SES -->|store raw| B[(S3 inbound/)]
    SES -->|invoke, Event| F[Forwarder]
    F -->|GetObject| B
    F -->|SendRawEmail from forwarding@| G[Owner's mailbox]
```
| Part | Settings |
|---|---|
| SES identity `courtping.net` | Easy DKIM RSA 2048 (three CNAMEs in the hosted zone), MAIL FROM `bounce.courtping.net` (its own MX and SPF TXT). Separate from both stage identities, so `mail.` and `mail.dev.` keep their own reputation (D2). `RETAIN`. |
| DNS records | Apex `MX` `10 inbound-smtp.eu-west-2.amazonaws.com` (one value). `_dmarc.courtping.net` TXT `v=DMARC1; p=none`. No TXT on the apex itself, so S11's SPF and Search Console can share it (D5). All `RETAIN`. |
| Receipt rule set `courtping-support` | L1 `CfnReceiptRuleSet`. One rule, recipients exactly `help@courtping.net`, `ScanEnabled` true, `TlsPolicy` `Require`. Actions in order: S3 (bucket, prefix `inbound/`), then Lambda (the Forwarder, `Event`). Mail to any other address on the domain matches no rule, so SES blocks it and nobody receives it (R2.6). |
| Activation | An `AwsCustomResource` calls `SetActiveReceiptRuleSet` with the set's name on create and update, and with no name on delete, so a stack delete deactivates it first. Its provider singleton runs on `nodejs26.x`, with its own role and a retained one-month log group. |
| Inbound bucket | Private, SSE-S3 (no KMS key, D4), SSL enforced, 30-day expiry, `RETAIN`. One hand-written SES statement: `s3:PutObject` on `inbound/*` for `ses.amazonaws.com`, with `aws:SourceAccount` and `aws:SourceArn` (this rule set's rules) (D8). |
| Forwarder | `TennisFunction`, `entrypoints/mail/forward-support-email.ts`, 512 MB, 30 s. Environment `INBOUND_BUCKET`, `FORWARD_TO`, `FORWARDING_ADDRESS`. Invocable only by `ses.amazonaws.com` from this account. |
**Forwarding rules** (`ForwardSupportEmail` and `rewriteForForwarding`). A virus `FAIL` drops the message. A message
that already has `X-CourtPing-Forwarded: 1` is dropped (loop guard). Otherwise the Forwarder sends the stored bytes
with a rewritten header block: `From: "<name> via CourtPing" <forwarding@courtping.net>`, `Reply-To` the original
`Reply-To` or else the original `From`, `Return-Path`, `Sender`, `DKIM-Signature` and `Message-ID` removed, the marker
added, and the body untouched. A spam `FAIL` prefixes the subject with `[Suspected spam] `. It logs only `messageId`,
the two verdicts and the outcome (`forwarded`, `dropped-virus` or `dropped-loop`), never an address or subject (D7).
A failed S3 read or send throws, and Lambda retries the `Event` invocation twice; the raw message stays in S3 for
30 days.
- **Why L1 rules.** The CDK `S3` receipt action adds its own `s3:PutObject` statement conditioned on `aws:SourceAccount`
  only. That is weaker than the `aws:SourceArn` one, so the rule's actions are written by hand (S16 R3.3).
- **Why `ses:SendRawEmail`.** SESv2 `SendEmail` with `Content.Raw` is authorised as `ses:SendRawEmail`, not
  `ses:SendEmail`. The first deploy granted `ses:SendEmail` and the first real message failed `AccessDenied`; fixed and
  redeployed on 2027-01-01. `ses:FromAddress` applies to both actions, so the condition holds.
- **Retention and privacy.** Raw support mail holds senders' personal data and is kept 30 days (Q4). The privacy notice
  (S18) must say so.
- **Deployed and evidenced by the user on 2027-01-01** (§10; S16 task 11). The identity's verification, DKIM
  (`RSA_2048`) and MAIL FROM status were `SUCCESS`, and the active rule set matched the table. A forwarded message
  arrived with correct From, Reply-To, To and authentication results; mail to `nobody@courtping.net` arrived nowhere.
  `cdk diff` output wasn't pasted, so the diff check rests on the deployed resources matching. The test sender was an
  SES identity with a `Reply-To` set, so the path that adds `Reply-To` from `From` is covered by unit tests only.
- **Known follow-up.** `TennisFunction` bundles with `minify` and no `keepNames`, so `errorType` in error logs is a
  mangled name (for example `zx`); the message text is intact.
- **Not built:** replying as `help@` (Gmail "Send mail as" through SES SMTP), alarms on forwarding failures (S08).
---

## 7. IAM: least privilege per function

Permissions are granted with `table.grant(fn, ...actions)` or a hand-written `PolicyStatement`, naming the exact
actions from `DATA_MODEL.md` §2. The broad helpers (`grantReadData`, `grantReadWriteData`) are **not** used: they add
`Scan`, `BatchGetItem` and `ConditionCheckItem`, plus `table/index/*`. Stream read permissions come from
`DynamoEventSource`. Queue consume permissions come from `SqsEventSource`. Failure-destination send permissions come
from `SqsDlq`.

| Function | DynamoDB | Other |
|---|---|---|
| orchestrator | none | `sqs:SendMessage` on court-check (`queue.grant(fn, "sqs:SendMessage")`) |
| worker | CourtAvailability: `Query` (AP-01), `PutItem` (AP-02), `UpdateItem` (AP-03, added in S05) | outbound HTTPS only |
| stream-handler | CourtSubscription (table only): `Query` | `sqs:SendMessage` on user-notification |
| notifier | UserPreferences: `GetItem`. CourtAvailability: `Query`. NotificationHistory: `Query` (AP-07, and AP-11 for the daily cap since S13), `PutItem` | `ses:SendEmail` (identity + configuration set + each sandbox recipient's identity, none since S13; `ses:FromAddress` condition) |
| subscription-sync | CourtSubscription: `BatchWriteItem`; index `SubscriptionsByUser`: `Query` | `sqs:SendMessage` on user-notification (S14, the welcome). **No write access to UserPreferences**, so a stream loop is impossible. |
| get-preferences | UserPreferences: `GetItem` | none |
| put-preferences | UserPreferences: `UpdateItem` | none |
| list-notifications | NotificationHistory: `Query` | none |
| list-courts (S10) | none | none |
| support forwarder (S16, `TennisAccount`) | none | `s3:GetObject` on `<inbound bucket>/inbound/*`; `ses:SendRawEmail` on the apex identity (`identity/courtping.net`) with `StringEquals` `ses:FromAddress` = `forwarding@courtping.net`. Nothing broader. |
| SES receipt-rule activation (S16, custom resource) | none | `ses:SetActiveReceiptRuleSet` on `*` (the action has no resource-level permission), on the provider's own role with `AWSLambdaBasicExecutionRole` |

Every function also gets CloudWatch Logs write access and the X-Ray write actions. The log access comes from the AWS
managed policy `AWSLambdaBasicExecutionRole` on each function role (acknowledged as `AwsSolutions-IAM4`, §8). That
policy allows `logs:CreateLogGroup`, `logs:CreateLogStream` and `logs:PutLogEvents` on `Resource: "*"`
([policy reference](https://docs.aws.amazon.com/aws-managed-policy/latest/reference/AWSLambdaBasicExecutionRole.html)),
so the permission isn't limited to the function's own log group, although each function only writes to its
`TennisFunction` `Logs` group (`LoggingConfig.LogGroup`). A later spec could replace the managed policy with a
statement scoped to that group's ARN; nothing has decided that. X-Ray has no resource-level permissions, so those
actions need `*`.

**As built (S02, S05).** The orchestrator, worker and stream-handler roles each trust `lambda.amazonaws.com` and have
`AWSLambdaBasicExecutionRole` attached, which is where their log permissions come from (§8, IAM4). Each role's
`DefaultPolicy`, and the scheduler role's, holds exactly these statements.
`NotificationEngine.test.ts` checks every statement set. S05 added `dynamodb:UpdateItem` to the worker's existing
DynamoDB statement, for AP-03 (closing a vanished slot), and changed no other statement. Both schedules share the
scheduler role, which still has two statements.

| Role | Statements |
|---|---|
| orchestrator | X-Ray write on `*`; `sqs:SendMessage` on CourtCheckQueue |
| worker | X-Ray write on `*`; `dynamodb:PutItem`, `dynamodb:Query` and `dynamodb:UpdateItem` (S05) in one statement on the table ARN, with no `index/*` resource (§12 item 12); `sqs:ChangeMessageVisibility`, `DeleteMessage`, `GetQueueAttributes`, `GetQueueUrl` and `ReceiveMessage` on CourtCheckQueue (from `SqsEventSource`) |
| stream-handler | X-Ray write on `*`; `dynamodb:DescribeStream`, `GetRecords`, `GetShardIterator` and `ListStreams` on the stream ARN (from `DynamoEventSource`); `sqs:GetQueueAttributes`, `GetQueueUrl` and `SendMessage` on StreamHandlerFailures (from `SqsDlq`). No table read. |
| scheduler (`NotificationEngine/SchedulerRole`) | `lambda:InvokeFunction` on the orchestrator ARN and `<ARN>:*`; `sqs:SendMessage` on ScheduleDlq (both from `LambdaInvoke`) |

Across the App stack there are no wildcard actions, and `Resource: *` appears only on the X-Ray statements written
into the template (the managed `AWSLambdaBasicExecutionRole` also grants its log actions on `*`, as above). Until S07
there was no `AWS::Lambda::Permission`; S07 added the API's three and S10 a fourth (below). Three results differ from what the S02
design expected:

- **Orchestrator grant narrowed.** `grantSendMessages` would also add `sqs:GetQueueAttributes` and `sqs:GetQueueUrl`.
  The orchestrator calls only `SendMessageBatch`, which `sqs:SendMessage` authorises, and gets the queue URL from its
  environment. So the construct grants `sqs:SendMessage` alone with `queue.grant`.
- **`SqsDlq` grants three actions.** `SqsDlq` always grants through `grantSendMessages`, so the stream-handler also
  has `GetQueueAttributes` and `GetQueueUrl` on StreamHandlerFailures. They are accepted as CDK-generated.
- **`ListStreams` is scoped to the stream ARN.** With the table in another stack, `DynamoEventSource` puts
  `dynamodb:ListStreams` on the stream ARN, not on `*`. So the stream-handler needs no wildcard acknowledgement beyond
  `TennisFunction`'s X-Ray one (§8).

**As built (S07).** Four new roles, each trusting `lambda.amazonaws.com` with `AWSLambdaBasicExecutionRole`
attached, like the S02 ones. Each `DefaultPolicy` holds exactly these statements, which `PreferencesApi.test.ts` and
`NotificationEngine.test.ts` check with `Match.objectEquals`. None has an `index/*` resource or a wildcard action.

| Role | Statements |
|---|---|
| get-preferences | X-Ray write on `*`; `dynamodb:GetItem` on the UserPreferences table ARN |
| put-preferences | X-Ray write on `*`; `dynamodb:UpdateItem` on the UserPreferences table ARN |
| list-notifications | X-Ray write on `*`; `dynamodb:Query` on the NotificationHistory table ARN, with no index |
| subscription-sync | X-Ray write on `*`; `dynamodb:BatchWriteItem` on the CourtSubscription table ARN; `dynamodb:Query` on `<CourtSubscription ARN>/index/SubscriptionsByUser`; `dynamodb:DescribeStream`, `GetRecords`, `GetShardIterator` and `ListStreams` on the UserPreferences stream ARN (from `DynamoEventSource`); `sqs:GetQueueAttributes`, `GetQueueUrl` and `SendMessage` on `SyncFailures` (from `SqsDlq`); **S14:** `sqs:SendMessage` on `UserNotificationQueue` |

- **CourtSubscription statements are hand-written (S07 D18).** In aws-cdk-lib 2.279.0, `TableV2.grant` adds
  `<table ARN>/index/*` whenever the table has an index, and CourtSubscription has `SubscriptionsByUser`. A
  `table.grant` would therefore let the sync query any future index too. The two statements name the table for the
  write and the one index for the read. The index name is checked against `SUBSCRIPTIONS_BY_USER` in
  `courtSubscriptionKeys.ts` by `NotificationEngine.test.ts`, so a renamed index fails a test rather than a request.
  This settles §12 item 12. UserPreferences and NotificationHistory have no index, so the API functions use
  `table.grant`.
- **No permission on the UserPreferences table for the sync.** The sync can read the stream but not the table, so it
  can never write a record back into the stream it reads (§5: Lambda's recursive-loop detection doesn't cover
  DynamoDB). `NotificationEngine.test.ts` checks that no sync statement names the table ARN.
- **API Gateway invoke permissions.** Each API function has one `AWS::Lambda::Permission` for
  `apigateway.amazonaws.com`, with `SourceArn` `<api>/*/GET/me/preferences`, `<api>/*/PUT/me/preferences` or
  `<api>/*/GET/me/notifications`, so a function can be invoked only through its own route (§6.3).

**As built (S06).** The stream-handler role gained two statements, and the notifier has a new role that trusts
`lambda.amazonaws.com` with `AWSLambdaBasicExecutionRole` attached, like the others. These are the synthesised
`DefaultPolicy` statements, which `NotificationEngine.test.ts` checks with `Match.objectEquals` after normalisation.
Every table ARN is a weak reference to a Stateful output; neither role has an `index/*` resource or a wildcard
action.

| Role (`DefaultPolicy` logical ID) | Statements |
|---|---|
| stream-handler (`NotificationEngineStreamHandlerFunctionServiceRoleDefaultPolicyD8B3A621`) | X-Ray write on `*`; `dynamodb:DescribeStream`, `GetRecords`, `GetShardIterator` and `ListStreams` on the CourtAvailability stream ARN (from `DynamoEventSource`); `sqs:GetQueueAttributes`, `GetQueueUrl` and `SendMessage` on `StreamHandlerFailures` (from `SqsDlq`); **S06:** `dynamodb:Query` on the CourtSubscription table ARN (hand-written, no index); `sqs:SendMessage` on `UserNotificationQueue` |
| notifier (`NotificationEngineNotifierFunctionServiceRoleDefaultPolicyBB8BF9F6`) | X-Ray write on `*`; `dynamodb:GetItem` on the UserPreferences table ARN; `dynamodb:Query` on the CourtAvailability table ARN; `dynamodb:PutItem` and `dynamodb:Query` on the NotificationHistory table ARN; `ses:SendEmail` on `arn:aws:ses:eu-west-2:711801599713:identity/mail.dev.courtping.net`, `arn:aws:ses:eu-west-2:711801599713:identity/winseyjro@googlemail.com` and `arn:aws:ses:eu-west-2:711801599713:configuration-set/` + `Ref` of `EmailSendingConfigurationSetE11EEBF4`, with `StringEquals` `ses:FromAddress` `alerts@mail.dev.courtping.net` (dev; prod has `identity/mail.courtping.net`, no recipient identity and `alerts@mail.courtping.net`); `sqs:ChangeMessageVisibility`, `DeleteMessage`, `GetQueueAttributes`, `GetQueueUrl` and `ReceiveMessage` on `UserNotificationQueue` (from `SqsEventSource`) |

- **The stream handler's CourtSubscription `Query` is hand-written,** for the same reason as subscription-sync's
  (S07 D18): `TableV2.grant` would add `<table ARN>/index/*`. AP-04 queries the table, not the index.
- **`sqs:SendMessage` alone on `UserNotificationQueue`.** The stream handler calls only `SendMessageBatch`, which
  `sqs:SendMessage` authorises, and gets the URL from its environment, so the construct uses
  `queue.grant(fn, "sqs:SendMessage")` rather than `grantSendMessages`, as for the orchestrator.
- **S14: subscription-sync sends the welcome with the same single action.** `SqsUserNotificationQueue.enqueueWelcome`
  uses `SendMessageBatch` with one entry, which `sqs:SendMessage` authorises, so the grant is
  `queue.grant(fn, "sqs:SendMessage")` as for the stream handler. The function still has no statement on the
  UserPreferences table (S07 R13.5), and the Notifier's policy and environment are unchanged. The only logical-ID
  effect is in `SubscriptionSync`'s own environment and default policy.
- **The notifier's table grants use `table.grant`.** None of the three tables has an index, so no `index/*` resource
  is added. The notifier has no permission on CourtSubscription and no write on UserPreferences or
  CourtAvailability.
- **The sandbox recipient's identity (S06 D41).** The first dev send was refused with `AccessDeniedException` on
  `identity/winseyjro@googlemail.com`: in the sandbox SES also checks `ses:SendEmail` against the verified
  recipient's identity. Dev's `sandboxRecipients` adds that one ARN to the same statement, with the same condition.
  CDK reorders a statement's resources when it renders the policy, and writes the recipient ARN as a literal string,
  because the stack's account and region are known. The list authorises sends to the named addresses; it isn't the
  recipient guard, which S13 built in the notifier's code (§6.4). S13 emptied dev's list after production access
  (below).
- **Resource policies (S06):** the two new queues' TLS-only `Deny sqs:*`; the ops topic's TLS-only deny and CDK's
  SES publish statement (`sns:Publish` for `ses.amazonaws.com`, `StringEquals` `AWS:SourceAccount` 711801599713 and
  `AWS:SourceArn` the configuration set's ARN).

**As built (S13).** No new role and no new action.
- **The notifier's daily cap needs no grant.** AP-11 is a `Query` on NotificationHistory, which the notifier already
  had for AP-07. `NotificationEngine.test.ts` checks that its NotificationHistory statement still has exactly
  `dynamodb:Query` and `dynamodb:PutItem` (S13 R5.4).
- **Dev's send grant lost its recipient ARN.** After production access, dev's `sandboxRecipients` is `[]`, so its
  `ses:SendEmail` statement names only `identity/mail.dev.courtping.net` and the configuration set, with the same
  `ses:FromAddress` condition, like prod's. That template change is in the repository; its `TennisDev-App` deploy
  wasn't confirmed (§10, S13 deploy notes). Until it is deployed, the live policy still lists
  `identity/winseyjro@googlemail.com`, which is harmless out of the sandbox.
- **The display name doesn't touch the condition.** `ses:FromAddress` is matched against the bare address, and the
  `"CourtPing"` display name is a separate key (`ses:FromDisplayName`) that no statement names (§6.4).
- **Cognito sends through its service-linked role** `AWSServiceRoleForAmazonCognitoIdpEmailService` (§6.2), which AWS
  manages. It is account-wide and needs no statement in any template, and no SES identity policy is needed.

**As built (S10).** One new role, for `ListCourts`, trusting `lambda.amazonaws.com` with `AWSLambdaBasicExecutionRole`
attached. Its `DefaultPolicy` holds only the X-Ray write statement on `*` that every `TennisFunction` has: no
DynamoDB, SQS or SES statement, because the function reads nothing outside its own bundle. `PreferencesApi.test.ts`
checks that the role holds only the `TennisFunction` default statements. Its one `AWS::Lambda::Permission` lets
`apigateway.amazonaws.com` invoke it with `SourceArn` `<api>/*/GET/courts` only. The IAM4 and IAM5 findings on the
role are the ones `TennisFunction` acknowledges for every function (§8). The dev deploy's IAM changes were exactly
these additions; no existing role or policy changed (§10, S10 deploy notes).

| Role | Statements |
|---|---|
| list-courts | X-Ray write on `*` |

**Confused-deputy protection.** Each API Gateway invoke permission has a `SourceArn` naming its API, method and path
(§6.3), and CDK sets `sourceArn` on the OAC bucket policy. The scheduler role's trust policy has both `aws:SourceAccount` and
`aws:SourceArn` (the default schedule group) conditions (§6.4, §12 item 5), and so does the ops topic's SES publish
statement (the configuration set, S06).

**Secrets.** None are needed. SES uses IAM, the SPA client has no secret, JWT checks need no shared secret, and the
booking APIs are public. If provider logins are ever added, they go in SSM SecureString or Secrets Manager, and are
read at runtime through Powertools Parameters.

**Account basics (outside CDK).** MFA on the root user, short-lived credentials through aws-vault (IAM Identity Center
would be better), and the CloudTrail event history (90 days, free). A trail and GuardDuty are skipped. GuardDuty bills
per event after its 30-day trial, so its cost is unpredictable against a £5 cap.

---

## 8. Compliance: cdk-nag

- **Setup:** `buildApp()` in `lib/app.ts` registers `AwsSolutionsChecks` once on the app (§4). cdk-nag v3 (3.1.0,
  installed) uses `Validations.of(app).addPlugins(new AwsSolutionsChecks(app, { verbose: true }))`, with per-finding
  `Validations.of(construct).acknowledge({ id, reason })`. v2 used `Aspects` and `NagSuppressions`.
- **How a finding fails synthesis:** `app.synth()` throws `ValidationFailed`, whose message only names the report.
  The findings are in `validation-report.json` in the output folder (`pluginReports[].violations[]` with the rule name
  and construct paths). `RequireRetention` errors appear in the same report, because of
  `@aws-cdk/core:annotationsInValidationReport`.
- **Strict mode:** `cdk synth --strict` runs in `npm run synth` and in the `synth` step of `npm run verify` (later
  also in CI), so warnings fail the build.
- **Suppression policy:** one acknowledgement per finding-level ID (for example `AwsSolutions-IAM5[Resource::*]`), on
  the narrowest construct, each with a written reason. No blanket suppressions at stack level.

| Rule | What it checks | Plan |
|---|---|---|
| COG1 | Password policy | **Comply** (§6.2) |
| COG2 | MFA required | Suppress: optional TOTP is enough for a low-risk app. Built (S07); a warning in cdk-nag 3.1.0, acknowledged anyway so the report stays empty. |
| COG8 | Cognito Plus plan | Suppress: Plus has no free tier. Built (S07). |
| APIG1 | API access logging | **Comply** (§6.3). Built (S07): cdk-nag 3.1.0 checks the HTTP API stage's access logs. |
| APIG4 / COG4 | Authorization on routes | **Comply** (default authorizer). Settled in S07 (§12 item 1): APIG4 checks each `AWS::ApiGatewayV2::Route`'s `AuthorizationType`, and `JWT` complies. COG4 checks REST API methods only, so it doesn't apply. |
| DDB3 | PITR | Comply on UserPreferences. Suppress on the other three, which can be rebuilt or are short-lived logs. Built: acknowledged on CourtAvailability (S02), CourtSubscription and NotificationHistory (S04), although cdk-nag 3.1.0 doesn't check `CfnGlobalTable` (§6.1). |
| IAM4 | AWS-managed policy (`AWSLambdaBasicExecutionRole`) | Suppress (decided). `TennisFunction` acknowledges `AwsSolutions-IAM4[Policy::arn:<AWS::Partition>:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole]` on its role: the policy is AWS-maintained and only grants the log actions. |
| IAM5 | Wildcard permissions | Mostly avoided by §7's narrow grants. Suppress only X-Ray `*`, log-stream wildcards and CDK-generated wildcards that grant nothing extra, naming each one. `TennisFunction` acknowledges `AwsSolutions-IAM5[Resource::*]` on its role's `DefaultPolicy` for the X-Ray actions. The scheduler role's `<orchestrator ARN>:*` is acknowledged too (below). |
| L1 | Latest Lambda runtime | **Comply** (Node 26). Acknowledged on CDK's deployment handler only (S09), whose `nodejs24.x` runtime aws-cdk-lib sets. |
| SQS3 / SQS4 | DLQ / TLS enforced | **Comply.** SQS3 is acknowledged on the schedule DLQ and the two stream on-failure queues (`SyncFailures` since S07): cdk-nag 3.1.0 treats a queue as a DLQ only when a redrive policy or a Lambda `DeadLetterConfig` points at it, and these queues are themselves failure destinations. `UserNotificationDlq` (S06) complies without one, because `UserNotificationQueue`'s redrive policy points at it. |
| SNS3 | Publishers must use TLS | **Comply** (S06): the ops topic has `enforceSSL: true`. cdk-nag 3.1.0 has no SNS encryption rule and no SES rule, so `Monitoring`, `EmailSending` and `SendingDomain` need no acknowledgement. |
| S1 | S3 access logs | Suppress: the bucket holds public assets, and the CloudFront access logs are also skipped. Built (S09). |
| S2 / S10 | Public access block / TLS enforced | **Comply** (S09) |
| CFR1 | Geo restriction | Suppress: users are in the UK, and blocking by country adds nothing here. Built (S09); a warning in cdk-nag 3.1.0. |
| CFR2 | WAF | **Comply** (S09): CDK creates the web ACL in the Edge stack and the distribution sets `webAclId` (§6.6), so the plan's "suppress if the plan manages the web ACL" doesn't apply. |
| CFR3 | CloudFront access logs | Suppress: access logs aren't in the Free plan, and cost and noise otherwise. Built (S09). |
| CFR4 | Outdated TLS with the default certificate | **Comply** (S09): both stages use their custom domain from the first deploy, with the Edge certificate, `sni-only` and `TLSv1.2_2021`. cdk-nag 3.1.0 fails CFR4 only for the default certificate, a missing or `vip` support method, or `SSLv3`, `TLSv1` or `TLSv1_2016`. |
| CFR7 | OAC | **Comply** (S09) |

**Acknowledgements as built (S02, S04, S06, S07, S09).** Each has a written reason in the code, and
`NotificationEngine.test.ts`, `DataTables.test.ts`, `UserAuth.test.ts` and `WebHosting.test.ts` check the list is
exactly this, with each ID once per construct:

| Construct | ID | Reason, in short |
|---|---|---|
| Each `TennisFunction` role (orchestrator, worker, stream-handler; S07: subscription-sync, get-preferences, put-preferences, list-notifications; S06: notifier) | `AwsSolutions-IAM4[Policy::arn:<AWS::Partition>:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole]` | AWS-maintained, grants only the log actions |
| Each `TennisFunction` role's `DefaultPolicy` | `AwsSolutions-IAM5[Resource::*]` | X-Ray write actions have no resource-level permissions |
| `DataTables/CourtAvailability` | `AwsSolutions-DDB3` | The next poll rebuilds the table; doesn't fire in cdk-nag 3.1.0 (§6.1) |
| `DataTables/CourtSubscription` (S04) | `AwsSolutions-DDB3` | Derived from UserPreferences, which has PITR; subscription-sync can rebuild every row |
| `DataTables/NotificationHistory` (S04) | `AwsSolutions-DDB3` | 90-day log; losing it at worst sends each user one repeat email |
| `NotificationEngine/ScheduleDlq`, `NotificationEngine/StreamHandlerFailures`, `NotificationEngine/SyncFailures` (S07) | `AwsSolutions-SQS3` | Each is itself a failure destination; `SyncFailures` is the subscription-sync mapping's |
| `NotificationEngine/SchedulerRole/DefaultPolicy` | `AwsSolutions-IAM5[Resource::<{orchestrator logical ID}.Arn>:*]` | `LambdaInvoke` always grants through `fn.grantInvoke`, which adds `<ARN>:*`; that only matches versions and aliases of the one function |
| `UserAuth/UserPool` (S07) | `AwsSolutions-COG2` | MFA is optional with TOTP only; the pool guards notification preferences, not money or sensitive data, so required MFA adds sign-up friction for little gain |
| `UserAuth/UserPool` (S07) | `AwsSolutions-COG8` | Plus's threat protection has no free tier and would cost more than the whole app |
| `WebHosting/Bucket` (S09) | `AwsSolutions-S1` | Holds only public site files; access logs would need a second bucket and record nothing that isn't public |
| `WebHosting/Distribution` (S09) | `AwsSolutions-CFR1` | UK users and public files; geo blocking adds nothing to the web ACL |
| `WebHosting/Distribution` (S09) | `AwsSolutions-CFR3` | Access logs aren't in the Free plan; the web ACL's metrics and sampled requests are enough at this scale |
| `WebHosting/Distribution/Origin1` (S09) | `@aws-cdk/aws-cloudfront-origins:listBucketSecurityRisk` (a CDK annotation, not cdk-nag) | `LIST` makes a missing file a real 404 (S09 D8); a listing can't be reached, because `/` and every extensionless path become `/index.html` and `CachingOptimized` forwards no query string |
| CDK's deployment handler's `ServiceRole` (S09) | `AwsSolutions-IAM4[Policy::arn:<AWS::Partition>:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole]` | AWS-maintained, grants only the log actions; CDK attaches it to its own handler |
| CDK's deployment handler's `ServiceRole/DefaultPolicy` (S09) | `AwsSolutions-IAM5[…]`, eight: `Action::s3:GetBucket*`, `Action::s3:GetObject*`, `Action::s3:List*`, `Action::s3:Abort*`, `Action::s3:DeleteObject*`, `Resource::arn:aws:s3:::cdk-hnb659fds-assets-<account>-<region>/*`, `Resource::<WebHostingBucket99388AAB.Arn>/*`, `Resource::*` | aws-cdk-lib's own `BucketDeployment` grant: read on the CDK assets bucket, read-write on this stage's site bucket, and the two invalidation actions, which have no resource-level permissions |
| CDK's deployment handler (S09) | `AwsSolutions-L1` | The handler's runtime is set by aws-cdk-lib and moves with its upgrades |

S07 added 11 acknowledgements per stage, 22 in all: COG2 and COG8 on the pool, SQS3 on `SyncFailures`, and IAM4 plus
IAM5 on each of the four new functions. The 24 that both stages held before S07 are unchanged. APIG1 and APIG4
needed none, because the API complies. `NotificationEngine.test.ts` compares only the acknowledgements under
`NotificationEngine/`, because the API functions sit in `PreferencesApi`. Their two acknowledgements come from
`TennisFunction` itself, which `TennisFunction.test.ts` checks, and `nag.test.ts` checks that the whole app
synthesises with no finding.

S06 added 2 acknowledgements per stage, 4 in all: IAM4 on `NotificationEngine/Notifier/Function/ServiceRole` and
IAM5 on `NotificationEngine/Notifier/Function/ServiceRole/DefaultPolicy`, both from `TennisFunction`, so no S06 file
calls `acknowledge`. They reach `NotificationEngine.test.ts`' list through its function table. Since S06 each stage
holds 25: 5 in its Stateful stack (DDB3 on the three PITR-off tables, COG2 and COG8 on the pool) and 20 in its App
stack (IAM4 and IAM5 on the 8 `TennisFunction`s, SQS3 on `ScheduleDlq`, `StreamHandlerFailures` and `SyncFailures`,
and IAM5 on `SchedulerRole/DefaultPolicy`); `TennisAccount` holds none. `npm run synth -- --quiet` gives no cdk-nag
or `RequireRetention` finding (S06 task 14).

S09 added 14 acknowledgements per App stack, 28 in all (S09 D16), on the narrowest construct each: S1 on the bucket,
CFR1 and CFR3 on the distribution, the `listBucketSecurityRisk` annotation on the origin, and on CDK's deployment
handler IAM4 (role), the eight IAM5 findings (default policy) and L1 (function). `WebHosting` finds the handler
through `BucketDeployment.handlerRole`, not through its UUID-based construct ID, so the acknowledgements follow the
handler. `WebHosting.test.ts` checks the list is exactly these 14, each with a reason, and no other finding. CFR2,
CFR4 and CFR7 comply, and the Edge stacks need none: `SiteEdge.test.ts` synthesises a bare Edge stack in every
config with no finding. Since S09 each stage holds 39: 5 in its Stateful stack, 34 in its App stack (S06's 20 plus
the 14) and none in its Edge stack; `TennisAccount` still holds none. All seven stacks synthesise with no cdk-nag,
`RequireRetention` or lookup message, so `cdk synth --strict` passes (S09 tasks 5.2, 6 and 7.3).

The ID with the orchestrator's logical ID is built in code with `Stack.getLogicalId`, so it follows the function's
construct path. The S02 design also expected an `AwsSolutions-IAM5[Resource::*]` acknowledgement for
`dynamodb:ListStreams` on the stream-handler policy. It isn't needed, because `ListStreams` lands on the stream ARN
(§7), so `TennisFunction` needs no reason prop. `npm run synth` with these acknowledgements gives a
`validation-report.json` with no plugin reports.

The same rule applies to lint suppressions: one line, with a reason. `NotificationEngine` takes `config` as a prop
that nothing on the S02 path reads, so `awscdk/no-unused-props` is disabled on its constructor with a comment. The
prop stays because it is part of the construct's interface and S08 first planned to read `config.alarms` there (D2 put the gate in `Monitoring` instead). S07's `UserAuth`
needed no suppression: it exposes `IUserPool` and `IUserPoolClient`, which satisfy
`awscdk/no-construct-in-public-property-of-construct` (§6.2).

**Aspect.** `RequireRetention` makes synthesis fail if any `CfnLogGroup` has no retention, or any prod
`CfnTable`/`CfnGlobalTable` isn't set to Retain for both deletion and update-replace. That's a project rule cdk-nag
doesn't check. `buildApp()` adds it to every stack at `AspectPriority.READONLY`, so it sees the tree after mutating
aspects have run, with `requireRetainedTables` equal to the stage's `retainData` (`true` for `TennisAccount`). It only
adds error annotations and never changes the tree.

---

## 9. Infrastructure tests

Tests live in `infrastructure/test/`, one file per construct, using `aws-cdk-lib/assertions`. This is a project rule.

| What | How |
|---|---|
| Least privilege | For each function role, `Match.objectEquals` on the policy statements: exact actions and resources from §7. No `Action: '*'`, and no `Resource: '*'` apart from X-Ray. |
| Logical-ID locks | `Object.keys(template.findResources('AWS::DynamoDB::GlobalTable'))` equals the expected IDs, and the same for `AWS::Cognito::UserPool`. A rename fails the test before it can replace a table. `TableV2` synthesises `GlobalTable` (confirmed in S02, §12 item 10). |
| Retention | `hasResource(..., { DeletionPolicy: 'Retain', UpdateReplacePolicy: 'Retain' })` on stateful resources. Deletion protection is on. |
| Event sources | `hasResourceProperties('AWS::Lambda::EventSourceMapping', ...)` checks `FilterCriteria`, `MaximumRetryAttempts`, `MaximumRecordAgeInSeconds`, `BisectBatchOnFunctionError`, `FunctionResponseTypes: ['ReportBatchItemFailures']`, `DestinationConfig`, and `ScalingConfig.MaximumConcurrency` |
| Queues | Visibility timeout ≥ 6 × the function timeout (read both with `Capture`), `maxReceiveCount: 5`, SSE, and a TLS-only queue policy |
| Schedules | `ScheduleExpressionTimezone: 'Europe/London'`, both expressions, `FlexibleTimeWindow.Mode: 'OFF'`, retry policy, DLQ |
| Auth | Feature plan, MFA second factor not SMS, client has no secret, OAuth disabled, authorizer audience is the SPA client. Built in S07: `UserAuth.test.ts` (one case per fixed-at-creation setting, §6.2) and `PreferencesApi.test.ts` (issuer, audience, throttle, access-log keys, CORS, permission source ARNs). |
| Hosting | OAC present, bucket blocks public access, policy limited to the distribution. Built in S09, in four files. `SiteEdge.test.ts` (a bare us-east-1 stack per stage config): one DNS-validated certificate for exactly the site names, `Retain` or `Delete` from `retainData`; one `CLOUDFRONT` web ACL with exactly the three managed rule groups, `Delete` in both stages; no record set or hosted zone; exactly those two resources; no cdk-nag finding; `EdgeStack`'s region, account and termination protection. `WebHosting.test.ts` (a bare eu-west-2 stack with stub Edge values): the bucket without `Custom::S3AutoDeleteObjects`, the bucket policy's exact three statements, one OAC, every distribution setting of §6.6 and the settings it must not have, the function's code equal to `routingFunctionCode`, A and AAAA records for exactly the site names and none for a mail name, both deployments and the shared `DeployLogs`, the `FreePlan` properties, exactly the 14 acknowledgements (§8). `webContent.test.ts`: the routing function runs in a `node:vm` context on example paths and hosts, the exact CSP, the S09 template (since S10 the fixture `infrastructure/test/fixtures/site/index.html`), escaping, `config.json`'s keys. `webContent.property.test.ts` (fast-check, 100 runs each): the deep-link rewrite, the `www` redirect and the rendered CSP. All logical IDs are pinned. S10 added the routing-with-manifest cases and `webContent.routing.property.test.ts` (Property 11), the entry-deployment and `robots.txt` cases in `WebHosting.test.ts` against `fixtures/site-s10/`, `robotsTxt.test.ts`, `cspStyleHashes.test.ts` (§6.6), and `app.test.ts` cases that the App stack deploys `frontend/dist` with both HTML files rendered. |
| Alarms | One alarm, its expression, five queues, threshold, missing data, actions and the CloudWatch topic policy statement when `alarms: true`; none in dev (S08) |
| Budget | Built in S13: `CostGuardrails.test.ts` asserts every property of the one `AWS::Budgets::Budget` (§6.8), and `app.test.ts` checks that `TennisAccount` holds only that resource under its locked logical ID and that `bin/app.ts` passes `BUDGET_ALERT_EMAIL` |
| cdk-nag | The test synthesises with the checks and expects no errors |
| Bundles | `bundles.test.ts` (S02) builds every function with local esbuild, imports each `index.mjs` in a child Node process with dummy env values and no network access, and checks it exports a `handler`. It also invokes the stream-handler bundle with a stream fixture. This is what would catch a bundle that needs the `createRequire` banner (§12 item 2). S07 added the four new bundles and two invokes that need no network: get-preferences with a claim-less event (401), and subscription-sync with one undecodable record (`FullBatchFailureError`, §6.4). S06 added the notifier bundle, invoked with a `{}` body (`notification failed`, `FullBatchFailureError`), and replaced the stream-handler invoke with two: a record that opens nothing (no failure, no line) and an INSERT that stops at credential resolution (`subscribers lookup failed`, `FullBatchFailureError`). |
| Snapshot | One per stack, as a safety net for unexpected changes. Not a substitute for the assertions above. Seven since S09, with the two Edge stacks. |
| App wiring | `app.test.ts` checks the stack list (seven since S09), each stack's region, tags, protection, dependencies and resource types, and since S09 that every App `Fn::GetStackOutput` names its own stage's Stateful or Edge stack with `Region` `us-east-1` for the Edge ones, and that no template holds a cross-region export, SSM parameter, `Fn::ImportValue` or hosted zone. Its variant stages give each stage its own site names, so a name hard-coded in `lib/` fails. `config.test.ts` checks the `StageConfig` rules (§2). |

`infrastructure/jest.config.mjs` transforms fast-check (ESM-only in version 5) as the root Jest config does, so the
property tests can live next to the infrastructure code (S09 D17). No hosting test calls AWS or the network.

`@aws-cdk/integ-tests-alpha` (deployed integration tests) is left out for now. End-to-end checking happens in the dev stage.

---

## 10. Deployment workflow

Every command that talks to AWS uses the `aws-vault exec tennis --` prefix (project rule). Synthesis doesn't talk to
AWS: every env is explicit and there are no context lookups, so `npm run synth` runs without credentials. The root
`package.json` scripts are:

| Script | Runs |
|---|---|
| `build` | `tsc --noEmit -p <project>` for `backend`, `packages/api-contracts`, `scripts` and `infrastructure`. A type check only, because nothing is compiled ahead of time. |
| `test` | `jest --selectProjects unit`, then `npm test -w infrastructure` |
| `test:unit`, `test:integration` | One Jest project each. Since S02, `integration` starts DynamoDB Local in Docker through Jest's `globalSetup` and removes it in `globalTeardown`; it still passes `--passWithNoTests`. |
| `lint` | `eslint .` |
| `synth` | `cdk synth --strict` in `infrastructure/` with AWS credentials removed (`scripts/synth.ts`); extra arguments are passed on, e.g. `npm run synth -- TennisDev-App` |
| `verify` | The eight checks in [AGENTIC_WORKFLOW.md §3](../development/AGENTIC_WORKFLOW.md#3-verification) (`scripts/verify.ts`) |

The npm scripts run from the repo root, and the `npx cdk` commands from `infrastructure/`:

| Step | Command | Notes |
|---|---|---|
| Verify | `npm run verify` | Must pass before every deploy (project rule: build before deploying). Includes the tests, cdk-nag and `synth --strict`. |
| Synth | `npm run synth` | Credential-free. Warnings fail the build. |
| Bootstrap us-east-1 (once) | `aws-vault exec tennis -- npx cdk bootstrap aws://711801599713/us-east-1 --termination-protection` | Done in S09, before the first diff that named an Edge stack: bootstrap version 34, termination protection on. No `--bootstrap-customer-key`. |
| Diff | `aws-vault exec tennis -- npx cdk diff TennisProd-Stateful TennisProd-Edge TennisProd-App` | Stop if a stateful resource shows `[-]` or "requires replacement" |
| Deploy (dev) | `aws-vault exec tennis -- npx cdk deploy TennisDev-Stateful TennisDev-Edge TennisDev-App` | First run in S01 with the empty stacks: both reached `CREATE_COMPLETE`. S02 deployed the table and the engine, S04 the three new tables, S05 the polling changes, S07 the user pool, the API and subscription-sync, and S06 the email path: both stacks reached `UPDATE_COMPLETE` each time (below). S09 added `TennisDev-Edge` (`CREATE_COMPLETE`) and the site. S13 changed the pool's email and the notifier (below). The CLI deploys the three in this order. |
| Free plan check | `aws-vault exec tennis -- aws pricing-plan-manager get-subscription --arn <subscription ARN> --region us-east-1 --query 'subscription.[planFamily,planTier,status,resourceArns]'` | After every deploy that creates or replaces `WebHosting/FreePlan`: expect `CloudFront`, `FREE`, `ACTIVE` and exactly the distribution's and web ACL's ARNs. `SYNC_IN_PROGRESS`: wait 5 minutes and repeat. Not `ACTIVE` 10 minutes after the deploy: find out why before leaving the stacks deployed, because the web ACL bills meanwhile (§11). The ARN is `WebHostingFreePlanBD73FED5`'s physical ID in `describe-stack-resources`. |
| Deploy | `aws-vault exec tennis -- npx cdk deploy TennisProd-Stateful TennisProd-Edge TennisProd-App` | Run by the user only (S11) |
| Deploy (account) | `aws-vault exec tennis -- npx cdk diff TennisAccount`, then `aws-vault exec tennis -- npx cdk deploy TennisAccount` | Run by the user only. First deployed in S13 with the budget (§6.8); redeployed in S16 for the support inbox (§6.9). |
| App teardown | `aws-vault exec tennis -- aws s3 rm s3://<bucket> --recursive --region eu-west-2`, then `aws-vault exec tennis -- npx cdk destroy TennisDev-App` | The web bucket has no `autoDeleteObjects` (S09 D10), so the destroy fails while it holds files; empty it first. `<bucket>` is `WebHostingBucket99388AAB`'s physical ID. The destroy deletes `FreePlan` first (a Free plan cancels at once), then the distribution. Destroy an App stack before its Edge stack: ACM and WAF refuse to delete a certificate or web ACL that a distribution still uses. |
| Dev loop | `aws-vault exec tennis -- npx cdk watch TennisDev-App` or `deploy --hotswap-fallback` | **Dev stage only.** Hotswap creates drift on purpose, and `cdk deploy --revert-drift` fixes it. Never use hotswap or `--express` against prod. |
| Drift check | `aws-vault exec tennis -- npx cdk drift TennisProd-Stateful --fail` | After any console change |

**Where to run what.** `npx cdk diff` and `npx cdk deploy` run from `infrastructure/`; from the repo root the CLI
stops with "--app is required" (S02, and again in S13 task 9). The infrastructure Jest suites also run from
`infrastructure/` (`npm test -w infrastructure` from the root, or `npx jest test/<file>` inside it); the root
`--selectProjects infrastructure` form finds no tests. Add `--no-cli-pager` to AWS CLI commands (or set
`AWS_PAGER=""`), so output isn't held in a pager that a pasted command block can't get past.

**Empty stacks.** A stack whose only resource is `AWS::CDK::Metadata` deploys normally; the pinned CLI skips a stack
only when its `Resources` section is empty. Keep version reporting on (don't pass `--no-version-reporting` or set
`analyticsReporting: false`) while a stack has no other resource: without the metadata resource, the
`@aws-cdk/core:validateAgainstDefaultRules` check fails synthesis with CloudFormation Validate `F0001` ("Resources
section must exist and be non-empty").

**Deploy notes (S02).**
- Run `npx cdk` commands from `infrastructure/`, where `cdk.json` is. From the repo root the CLI stops with
  "--app is required" and changes nothing.
- `cdk deploy TennisDev-Stateful TennisDev-App` deploys Stateful first, then App, and selects no prod or account
  stack. The CLI still synthesises all five stacks and bundles every function locally; only the dev assets are
  published.
- The default `broadening` approval prompt lists the App stack's IAM changes. For S02 it listed exactly the §7
  statements, the Lambda and Scheduler trust statements, the four TLS-only `Deny sqs:*` queue-policy statements, and
  `AWSLambdaBasicExecutionRole` on the three function roles. It listed nothing for the Stateful stack. Check the
  prompt against §7 before approving.
- Physical names (table, log groups, queue URLs) come from
  `aws-vault exec tennis -- aws cloudformation describe-stack-resources --stack-name <stack> --region eu-west-2`;
  the stacks add no outputs for them.
- The functions use the JSON log format, so Lambda writes no text `REPORT` line, and a `REPORT` filter pattern finds
  nothing. They also set `systemLogLevelV2: WARN` (§5). Lambda maps an invocation's `report` system event to INFO
  when its status is success and to WARN otherwise
  ([log-level filtering](https://docs.aws.amazon.com/lambda/latest/dg/monitoring-cloudwatchlogs-log-level.html)), so
  it writes a JSON `platform.report` record only for an invocation whose report status isn't success (an error or a
  timeout). A `platform.report` filter therefore finds nothing for healthy runs. Use the `AWS/Lambda` `Duration` and
  `Invocations` metrics for durations and invocation counts instead, and find log lines with quoted or JSON filter
  patterns, for example `'{ $.message = "court checked" }'`. (Corrected in S05, design D27: this bullet used to say
  Lambda writes every invocation's report as a `platform.report` record.)
- **First S02 deploy (2026-12-26):** `TennisDev-Stateful` took 42 s and `TennisDev-App` 173 s, and both reached
  `UPDATE_COMPLETE` in eu-west-2. The 21:00 London run logged `court checks queued` (`courtsQueued` 1) and
  `court checked` for `highbury-tennis` with all 7 dates, the 7th counted as zero slots (§6.4). No `court check
  failed` line was logged, and the three failure queues held 0 messages. Better listed no Highbury sessions over
  Christmas, so no scheduled run had written an item yet. A hand-written `put-item` showed the stream path working:
  the stream-handler logged `slot opened` for the INSERT. The evidence was completed after the D33 redeploy below,
  by the scheduled runs from 2026-12-26 23:00 to 2026-12-27 08:45 (S02 task 13.3 in
  [`tasks.md`](../../.kiro/specs/02-walking-skeleton/tasks.md)).
- **Second court (S02 design D33):** a live check at about 21:40 found no Highbury sessions on any of the 7 dates,
  while `tennis-court-outdoor` (Islington Outdoor Tennis, same venue) had bookable slots. It was added to the catalogue
  as a second court. After the redeploy, each run logged `court checks queued` with `courtsQueued` 2 and one
  `court checked` line per court.
- **Trigger a dev run on demand (S02 design D34):** from the repo root,
  `aws-vault exec tennis -- npm run trigger:dev [-- --wait <0–600>]` (default 30 s). `scripts/trigger-dev.ts` can
  only reach `TennisDev-App` in eu-west-2 in account 711801599713: it checks the account, resolves the orchestrator,
  log groups and failure queues from `describe-stack-resources`, invokes the orchestrator once with a
  `{"scheduledTime": …}` payload, waits, and prints the orchestrator, worker and `slot opened` lines and the three
  failure-queue depths. Exit 0 means the run worked; 1 means it failed (invoke error, `court check failed`, or a
  non-empty failure queue); 2 means the script couldn't run or check (usage, wrong account or no credentials, no
  `aws`, a missing resource, a failed read). Each run makes 7 Better requests per court: 14 in S02, 21 since S05
  (§6.4). It needs credentials, so it isn't a
  `verify` step. Use it instead of a hand-built `aws lambda invoke`. First run on 2026-12-27: `courtsQueued` 2, a
  `court checked` line for each court, all failure queues at 0, exit 0 (S02 task 15.3).

**Deploy notes (S04).** S04 deployed to dev only; prod stays on the S02 templates until the user deploys it (S04
design Q7). Evidence is in S04 tasks 12.1 to 12.4 in [`tasks.md`](../../.kiro/specs/04-persistence-adapters/tasks.md).
- **Diff (2026-12-27):** `cdk diff TennisDev-Stateful TennisDev-App` showed three `[+] AWS::DynamoDB::GlobalTable`
  resources in `TennisDev-Stateful` and nothing else. `DataTablesCourtAvailabilityDAB38167` didn't appear, and
  nothing "requires replacement". `TennisDev-App` changed only `Code.S3Key` on the worker and stream-handler, whose
  bundles import the edited `DynamoTable`, `DynamoSlotRepository` and stream-decoder files.
- **Deploy (2026-12-27):** run after `npm run build` and `npm run verify` passed. There was no approval prompt,
  because no IAM statement changed. `TennisDev-Stateful` took 41 s and `TennisDev-App` 16 s, and both reached
  `UPDATE_COMPLETE`. The Stateful outputs are unchanged (still only CourtAvailability's, with the same stream label),
  so the existing table and its stream weren't replaced.
- **Tables:** `describe-stack-resources` gives the dev physical names
  `TennisDev-Stateful-DataTablesUserPreferencesE5A02176-1RJ7G1A2P49S6`,
  `TennisDev-Stateful-DataTablesCourtSubscriptionC9E73F90-U50L5AW3WW0V` and
  `TennisDev-Stateful-DataTablesNotificationHistory5A18C1D8-L860K2KUJHII`. `describe-table`,
  `describe-time-to-live` and `describe-continuous-backups` matched §6.1: the key schemas, the UserPreferences
  `NEW_AND_OLD_IMAGES` stream, `SubscriptionsByUser` `KEYS_ONLY`, TTL on NotificationHistory only, PITR on
  UserPreferences only, `PAY_PER_REQUEST`, deletion protection off.
- **Reading PITR:** `describe-continuous-backups` reports `ContinuousBackupsStatus: ENABLED` on every table, because
  that is DynamoDB's always-on backup capability. Check `PointInTimeRecoveryDescription.PointInTimeRecoveryStatus`
  instead.
- **Trigger:** one `npm run trigger:dev` afterwards gave `courtsQueued` 2, a `court checked` line per court, all
  three failure queues at 0, and exit 0.

**Deploy notes (S05).** S05 deployed to dev only; prod stays on the S02 templates until the user deploys it. The diff
and deploy were run and checked. The checks that need scheduled runs (S05 tasks 9.3 to 9.6) are deferred, so the
release-window runs, AP-03 in AWS, the DLQ redrive and the worker durations are so far shown only by the tests and
the synthesised templates. Evidence is in S05 tasks 9.1 and 9.2 in
[`tasks.md`](../../.kiro/specs/05-court-polling/tasks.md).
- **Diff (2026-12-27, about 20:54 London):** `cdk diff TennisDev-Stateful TennisDev-App` showed "There were no
  differences" for `TennisDev-Stateful`. `TennisDev-App` showed exactly: `[+] AWS::Scheduler::Schedule`
  `NotificationEngineReleaseWindowB28FDEA5`; `CourtCheckQueue` `VisibilityTimeout` 1080 → 180; worker `Timeout`
  180 → 30; the worker policy's DynamoDB statement gaining `dynamodb:UpdateItem` on the same table ARN; and
  `Code.S3Key` on the orchestrator and worker only. Nothing was marked "requires replacement" or "may be replaced",
  and no resource was removed. The new `ScheduleDlq` `AwsSolutions-SQS3` reason doesn't appear in a diff: it is a
  cdk-nag acknowledgement stored in `cdk.out/TennisDev-App.metadata.json`, and `cdk diff` compares templates.
- **Deploy (2026-12-27, finished about 20:59 London):** run straight after `npm run build` and `npm run verify`
  passed (all eight steps). `TennisDev-Stateful` had no changes, and its outputs are unchanged (same stream label
  `2026-12-26T20:53:54.894`), so the table wasn't replaced; it is still `UPDATE_COMPLETE` with S04's
  `LastUpdatedTime` (`2026-12-27T16:54:52Z`). `TennisDev-App` took 103 s and reached `UPDATE_COMPLETE`
  (`LastUpdatedTime` `2026-12-27T20:57:36Z`). Only the orchestrator and worker assets were published.
- **IAM prompt:** for `TennisDev-App` only, one statement shown as `-` and `+`: the worker role's DynamoDB statement,
  actions `PutItem` and `Query` → `PutItem`, `Query` and `UpdateItem`, same resource, no condition. Nothing else was
  listed. In S05 the prompt was approved before it was checked against §7; it matched, but check it first.
- **Physical names** are recorded in S05 task 9.2. The dev worker function is
  `TennisDev-App-NotificationEngineWorkerFunction868C-41ZsZIv9w3qE`.
- **Worker durations** come from the worker's `AWS/Lambda` `Duration` metric, Maximum statistic, 60-second period
  (S05 design D27), not from `platform.report` records (see the log bullet above). For one evening's release window,
  run from `infrastructure/`:

  ```sh
  aws-vault exec tennis -- aws cloudwatch get-metric-statistics --namespace AWS/Lambda --metric-name Duration \
    --dimensions Name=FunctionName,Value=TennisDev-App-NotificationEngineWorkerFunction868C-41ZsZIv9w3qE \
    --statistics Maximum --period 60 \
    --start-time <YYYY-MM-DD>T22:00:00Z --end-time <YYYY-MM-DD>T22:50:00Z --region eu-west-2
  ```

  The times are UTC: London is UTC in winter, so the example covers 22:00–22:50 London; in summer (BST) use
  `21:00:00Z` and `21:50:00Z`. Expect `Unit` `Milliseconds`, a datapoint in the minute of each of the 22:00, 22:05,
  22:15, 22:30 and 22:45 runs (or the minute after), and every `Maximum` at most 20,000 ms, 10 s below the worker's
  30 s timeout (R14.4). The Maximums then replace the 5 s estimate in §6.4's worker cost flag.
- **Deferred checks (S05 tasks 9.3 to 9.6), still to run:**
  - **Release-window runs (9.3, R14.3):** after 22:45 London, the orchestrator log group holds a `court checks
    queued` line with `courtsQueued` 3 for each of 22:00, 22:05, 22:15, 22:30 and 22:45, and none for 22:10, 22:20,
    22:25, 22:35, 22:40, 22:50 or 22:55 (filter `'{ $.message = "court checks queued" }'`).
  - **Worker lines, durations and a closed slot (9.4, R14.4, R14.5):** the 22:00 run logs one `court checked` line
    per court, each with all 7 dates and `slotsClosed`, and no failed or skipped line; the `Duration` command above;
    then a run with `slotsClosed` of 1 or more, and one CourtAvailability item from it with `available` false and an
    `updatedAt` inside that run.
  - **DLQ redrive (9.5, R14.6):** send `{"courtId":"no-such-court"}` to `CourtCheckQueue`; within 20 minutes the
    worker logs 5 `court check failed` lines for its message ID, about 3 minutes apart, and the message is in
    `CourtCheckDlq`; then purge the DLQ. One such message was sent at 21:03 London on 2026-12-27 (`MessageId`
    `c75b1f3b-27f6-46ff-b0b3-96e378ad7021`). S06's read of the worker logs (S06 design D11) found its 5 failure
    lines (`ValidationError` "Unknown court no-such-court") at 21:03:54, 21:06:55, 21:09:54, 21:12:55 and 21:15:55,
    180 s apart, as these settings predict. The same evening the Better `null`-status bug (fixed in S06) failed every
    court check from 21:00 to 21:57: the 21:00, 21:15, 21:30 and 21:45 runs each queued one message per court, and
    each of those 12 was received 5 times and moved to `CourtCheckDlq`. On 2026-12-28 at about 21:10 London, after
    the S06 deploy, `CourtCheckDlq` held **13** messages (12 `null`-status ones plus the `no-such-court` one, the
    count S06 D11 predicted), and the user purged it then (S06 task 15.6). The logs and the count show the redrive
    working for 13 real messages; 9.5 itself, with a fresh message, is still open. It now starts from an empty DLQ
    and expects exactly 1 message before its purge.
  - **Failure queues and trigger (9.6, R14.7, R14.8):** after the purge, `CourtCheckDlq`, `ScheduleDlq` and
    `StreamHandlerFailures` each report `ApproximateNumberOfMessages` 0, and `npm run trigger:dev` exits 0 with
    `courtsQueued` 3 and `slotsClosed` on each `court checked` line.

**Deploy notes (S07).** S07 deployed to dev only; prod stays on the S02 templates until the user deploys it. The
diff, the deploy and every evidence step were run and checked. Evidence is in S07 tasks 15.1 to 15.9 in
[`tasks.md`](../../.kiro/specs/07-auth-and-preferences-api/tasks.md).
- **Diff (2026-12-28):** `cdk diff TennisDev-Stateful TennisDev-App` showed, for `TennisDev-Stateful`, `[+]`
  `UserAuthUserPool8E40F092` and `UserAuthSpaClient6594F4F7` and the 9 outputs of §2, with no
  `AWS::DynamoDB::GlobalTable` line. `TennisDev-App` showed 32 `[+]` resources (25 for `PreferencesApi`, 7 for
  subscription-sync) and only one kind of change, `Code.S3Key` on the orchestrator and worker, whose bundles import
  the edited `config/env.ts`. Nothing was marked "requires replacement" or "may be replaced", and no resource was
  removed. Synthesis also bundled the `TennisProd-App` assets, because it builds every stack.
- **IAM statements in the diff:** only additions. The four Lambda trust statements, X-Ray for each new role, the §7
  statements, `SyncFailures`' TLS-only `Deny sqs:*`, the three API Gateway invoke permissions with their
  route-scoped `SourceArn`s, and `AWSLambdaBasicExecutionRole` on the four new roles. Every table ARN is a weak
  reference.
- **Deploy (2026-12-28):** run after `npm run build` and `npm run verify` passed. Both stacks reached
  `UPDATE_COMPLETE` in eu-west-2. The user approved the IAM prompt without pasting it, so the evidence for the IAM
  changes is the diff above plus that approval, not a check of the prompt itself. Next time, check the prompt against
  §7 before approving, as S05's notes ask.
- **Physical IDs** come from `describe-stack-resources`, because the stacks add no outputs for them (§2): pool
  `eu-west-2_hHAKjxxDr`, SPA client `1leqn50rieaqguluotski84j2a`, API `pxdmgzhg42`, `SyncFailures`
  `TennisDev-App-NotificationEngineSyncFailuresF0DD6F3D-k4xIqjKzdi1h`, and the SubscriptionSync log group
  `TennisDev-App-NotificationEngineSubscriptionSyncLogsEFB4A0B1-dFGBmTPL6UbC`. The pool and client IDs are public
  values, which the SPA's `config.json` will hold anyway (§6.6).
- **Pool and client settings:** `describe-user-pool`, `get-user-pool-mfa-config` and `describe-user-pool-client`
  matched every §6.2 setting. Two values aren't set by `UserAuth`: `WebAuthnConfiguration.FactorConfiguration`
  `SINGLE_FACTOR` is Cognito's default, and `SignInPolicy.AllowedFirstAuthFactors` is `["PASSWORD"]` only, so
  passkeys can't be used. `SmsVerificationMessage` is a default template, not SMS configuration.
- **Test user:** sign up with the CLI and confirm with the emailed code. The address must be one you can read, and
  the password must meet the §6.2 policy:

  ```sh
  aws-vault exec tennis -- aws cognito-idp sign-up --client-id <client> --username <address> --password '<pw>' \
    --user-attributes Name=email,Value=<address> Name=name,Value='S07 Test' --region eu-west-2
  aws-vault exec tennis -- aws cognito-idp confirm-sign-up --client-id <client> --username <address> \
    --confirmation-code <code from the email> --region eu-west-2
  aws-vault exec tennis -- aws cognito-idp admin-get-user --user-pool-id <pool> --username <address> --region eu-west-2
  ```

  `admin-get-user` shows `UserStatus` `CONFIRMED`, `email_verified` `"true"` and the `sub`, which is also the
  `Username` and the UserPreferences key. A password typed on the command line ends up in the shell history; treat a
  test password as throwaway and delete the user afterwards.
- **Tokens:** in the same shell, with the dev client's admin password flow (§6.2). Tokens last 60 minutes; rerun the
  line after an unexpected 401. Never paste or record a token.

  ```sh
  read -r ID_TOKEN ACCESS_TOKEN <<< "$(aws-vault exec tennis -- aws cognito-idp admin-initiate-auth \
    --user-pool-id <pool> --client-id <client> --auth-flow ADMIN_USER_PASSWORD_AUTH \
    --auth-parameters USERNAME=<address>,PASSWORD='<pw>' --region eu-west-2 \
    --query 'AuthenticationResult.[IdToken,AccessToken]' --output text)"
  API=https://<api id>.execute-api.eu-west-2.amazonaws.com
  ```

- **Calls:** the `Authorization` header holds the raw ID token.

  ```sh
  curl -sS -w '\n%{http_code}\n' -H "Authorization: $ID_TOKEN" "$API/me/preferences"
  curl -sS -w '\n%{http_code}\n' -X PUT -H "Authorization: $ID_TOKEN" -H 'content-type: application/json' \
    --data '{"courts":["highbury-tennis","tufnell-park-tennis"],"dayTimeWindows":[{"day":6,"hourStart":10,"hourEnd":14},{"day":0,"hourStart":10,"hourEnd":14}],"active":true}' \
    "$API/me/preferences"
  curl -sS -w '\n%{http_code}\n' -H "Authorization: $ID_TOKEN" "$API/me/notifications"
  ```

  Results on 2026-12-28, all as expected: the first GET gave 404 `No preferences saved for user <sub>`; the PUT gave
  200 with the email and `name` from the token, the courts in the order given and the windows sorted day 0 then day
  6; the GET again gave exactly the PUT's body. The GET with `$ACCESS_TOKEN` gave 401 `an ID token is required`
  (from the handler) and with no header 401 `Unauthorized` (from the authorizer, §6.3). `GET /me/notifications` gave
  200 `{"items":[],"nextCursor":null}`, and `?cursor=not-a-cursor` gave 400 `Invalid page request` with the detail
  `cursor is not JSON`.
- **Subscription rows:** at least 60 s after the PUT, the `SubscriptionsByUser` query below listed exactly the body's
  16 keys (`highbury-tennis#0#10` to `tufnell-park-tennis#6#13`). The same body with `"active": false` gave 200, and
  65 s later the query gave `Count` 0.

  ```sh
  aws-vault exec tennis -- aws dynamodb query --table-name <CourtSubscription> --index-name SubscriptionsByUser \
    --key-condition-expression 'userId = :u' --expression-attribute-values '{":u":{"S":"<sub>"}}' --region eu-west-2
  ```

- **Sync latency and logs:** the PUT's INSERT was synced about 4 s after the PUT, well inside the 60 s the checks
  allow. `filter-log-events` on the SubscriptionSync log group with `'{ $.message = "subscriptions synced" }'`
  returned one line per save, `INSERT` with `added` 16 and then `MODIFY` with `removed` 16, and the same window with
  `'{ $.message = "subscription sync failed" }'` returned none. The lines hold the user ID, event name and counts,
  and no email address or name. `SyncFailures` held 0 messages.
- **Clean-up:** `admin-delete-user` removed the test user, and `delete-item` on its UserPreferences row produced a
  REMOVE record that the sync logged with `added` 0 and `removed` 0, because the pause had already cleared the rows.

**Deploy notes (S06).** S06 deployed to dev only, on 2026-12-28; prod stays on the S02 templates until the user
deploys it, and `mail.courtping.net` doesn't exist in SES until then (S11). Evidence is in S06 tasks 15.1 to 15.10 in
[`tasks.md`](../../.kiro/specs/06-matching-and-notification/tasks.md). The user ended the evidence after 15.10 and
closed S06 out (below).
- **SES before the deploy (about 20:35 London):** `get-account` showed the sandbox (§6.5), and
  `list-email-identities` held only `winseyjro.uk` (`FAILED`) and the user's verified address, so neither the domain
  `mail.dev.courtping.net` nor an address identity `alerts@mail.dev.courtping.net` existed yet. An address identity
  for the sender would be checked by IAM instead of the domain identity and fail the grant, so the check stops if one
  exists.
- **Ops address:** the user gave dev's just before the deploy, and the config guard that fails while it is `null`
  then passed (§2).
- **Diff:** `TennisDev-Stateful` showed only `[+]`, exactly the 7 `SendingDomain` resources (§6.5).
  `TennisDev-App` showed 14 `[+]` (the ops topic, its policy and subscription, the configuration set and its event
  destination, the two user-notification queues and their policies, and the notifier's log group, role, policy,
  function and mapping) and `[~]` only on `Code.S3Key` of the 7 existing functions, the stream handler's two new
  variables and two new statements, and its mapping's `MaximumBatchingWindowInSeconds` 30. Nothing was removed or
  marked "requires replacement". Every IAM change matched §7.
- **Deploy (just after 21:05 London):** run straight after `npm run build` and `npm run verify` passed (all eight
  steps). The user pasted the IAM prompt before approving it, and it matched the reviewed diff. Both stacks reached
  `UPDATE_COMPLETE`.
- **Physical IDs** from `describe-stack-resources` (`TennisDev-App`): ops topic
  `arn:aws:sns:eu-west-2:711801599713:TennisDev-App-MonitoringOpsTopicA6651D61-vxmMjUq3Oguu`; `UserNotificationQueue`
  `https://sqs.eu-west-2.amazonaws.com/711801599713/TennisDev-App-NotificationEngineUserNotificationQueueDD86FFBD-7HmTyZgsrPkU`;
  `UserNotificationDlq`
  `https://sqs.eu-west-2.amazonaws.com/711801599713/TennisDev-App-NotificationEngineUserNotificationDlqB120EB76-bjR1lSHUF87l`;
  `CourtCheckDlq`
  `https://sqs.eu-west-2.amazonaws.com/711801599713/TennisDev-App-NotificationEngineCourtCheckDlqC4171974-qUwAMZDtfkP9`;
  notifier log group `TennisDev-App-NotificationEngineNotifierLogsFEC42BA7-IrgjrHeYU7e9`; stream-handler log group
  `TennisDev-App-NotificationEngineStreamHandlerLogs406CD058-dw8YmjdbxYGw`. The configuration set's name is its
  physical ID in the same listing.
- **Identity verified within minutes:** right after the deploy, `get-email-identity` for `mail.dev.courtping.net`
  printed `True SUCCESS SUCCESS` (`VerifiedForSendingStatus`, DKIM, MAIL FROM), far inside SES's 72 hours. Read it
  with:

  ```sh
  aws-vault exec tennis -- aws sesv2 get-email-identity --email-identity mail.dev.courtping.net --region eu-west-2 \
    --query '[VerifiedForSendingStatus,DkimAttributes.Status,MailFromAttributes.MailFromDomainStatus]' --output text
  ```

- **Ops subscription:** the user confirmed the link in AWS's email, and `list-subscriptions-by-topic` showed the
  address with a subscription ARN, not `PendingConfirmation`.
- **`CourtCheckDlq`:** 13 messages before the purge, purged at about 21:10 London (S05 deferred-check bullet above).
- **First send refused, then the S06 D41 fix:** the first controlled reopening (S06 D32: set one stored open slot
  `available = false`, then trigger a run, so the worker writes it back open) queued the test user, but between 21:32
  and 21:38 the notifier logged 4 `notification failed` lines with `AccessDeniedException` on the recipient's
  identity, `identity/winseyjro@googlemail.com` (§7). The fix added `sandboxRecipients` (§2) and its ARN to the send
  statement. The user redeployed `TennisDev-App`, which reached `UPDATE_COMPLETE` at 21:53:53.
- **IAM propagation took a minute or two:** the next run's send, at 21:55:15, under 90 s after `UPDATE_COMPLETE`, was
  refused again, because the new statement hadn't reached SES's authorisation yet. SQS redelivered the message after the
  180 s visibility timeout and the send succeeded. After an IAM change, wait a couple of minutes before testing a
  send. That retry is also the first real use of the §6.4 retry path.
- **One real email:** the notifier logged `user notified` at 21:58:15 (`slotCount` 1, with the SES message ID),
  NotificationHistory held exactly one item for the test user (`deliveryStatus` `sent`, the same message ID), and the
  user received one email listing the reopened slot. Repeating the reopening at 21:59 logged `notification skipped`
  with reason `already-notified` and sent no second email.
- **Bounce to the ops inbox:** at about 22:05 an `aws sesv2 send-email` from `alerts@mail.dev.courtping.net` to
  `bounce@simulator.amazonses.com` with the configuration set returned a message ID, and the SNS bounce notification
  reached the ops address.
- **Better `null` statuses:** the four trigger runs between 21:38 and 22:01 London checked all three courts' 7 dates
  with no `court check failed` line. Whether Better listed `null` entries during those runs wasn't recorded.
- **Trigger:** `npm run trigger:dev` now also reads the notifier log group and `UserNotificationDlq`. It prints the
  `subscribers queued`, `user notified`, `notification skipped` and `notification failed` counts next to `slot
  opened`, and the `UserNotificationDlq` depth next to the other failure queues; a `notification failed` line or a
  non-empty `UserNotificationDlq` makes it exit 1. Use `--wait 90`, because the notifier runs up to 30 s (the
  batching window) plus a few seconds after the worker.
- **`UserNotificationDlq` holds 2 messages** from the refused sends before the fix (`12264a16…` and `b799ed3f…`), so
  the trigger exits 1 until they are purged. The clean-up commands (S06 task 15.12: read the five failure queues,
  purge, run the trigger) were given to the user; the result is recorded there when it is run.
- **Schedules disabled:** the user disabled the dev schedules `Every15Minutes` and `ReleaseWindow` in the console
  during the test. **Re-enable both by hand** (EventBridge Scheduler console) before relying on dev polling. A later
  deploy won't do it, because the template still says `ENABLED` and CloudFormation only updates resources whose
  template changed; `aws-vault exec tennis -- npx cdk drift TennisDev-App` shows the difference.
- **Not run, by the user's decision at close-out:** an evening of scheduled polling after the deploy (S06 task 15.7),
  a malformed message to `UserNotificationQueue` to watch its 5 receives and DLQ arrival (15.11), and the recorded
  Better `null`-status fixture (2.1, 2.2). The `null`-status fix stays covered by hand-written test entries and a
  property test.

**Deploy notes (S09).** S09 deployed to dev only, on 2026-12-29, from branch `spec/09-web-hosting`; `TennisProd-Edge`
and `TennisProd-App` are synthesised and tested but are deployed in S11, and so is prod's Free plan. Evidence is in
S09 tasks 7.1 to 7.7 in [`tasks.md`](../../.kiro/specs/09-web-hosting/tasks.md).
- **Pre-checks (before the design was approved, 2026-12-29):** `freetier get-account-plan-state` gave `PAID`,
  `ACTIVE` and 0 USD of credits, so the account is eligible for the Free plan; `describe-type` found
  `AWS::PricingPlanManager::Subscription` in eu-west-2 (`PUBLIC`, `FULLY_MUTABLE`); there were no plan subscriptions,
  no CloudFront web ACLs and no distributions; the zone held only `NS` and `SOA` on `courtping.net.` and S06's six
  `mail.dev.courtping.net.` records; and us-east-1 had no `CDKToolkit` stack. The commands are in the S09 design's
  deploy evidence step 1. Your AWS CLI must know `pricing-plan-manager` and `freetier` (AWS CLI v2 from September 2026
  on).
- **us-east-1 bootstrap:** from `infrastructure/`,
  `aws-vault exec tennis -- npx cdk bootstrap aws://711801599713/us-east-1 --termination-protection` printed
  "Environment aws://711801599713/us-east-1 bootstrapped", with the default `AdministratorAccess` execution policy and
  no trusted accounts. Then
  `aws-vault exec tennis -- aws cloudformation describe-stacks --stack-name CDKToolkit --region us-east-1 --query 'Stacks[0].[StackStatus,EnableTerminationProtection]'`
  gave `["CREATE_COMPLETE", true]`, at bootstrap version 34, the same as eu-west-2. It costs about $0 a month.
- **Diff:** `aws-vault exec tennis -- npx cdk diff TennisDev-Stateful TennisDev-Edge TennisDev-App` (with change
  sets, so replacement information is accurate). `TennisDev-Stateful`: "There were no differences". `TennisDev-Edge`,
  a new stack in us-east-1: `[+]` the certificate and the web ACL, `[+]` the two outputs, and CDK's standard
  `BootstrapVersion` parameter, which every new CDK stack carries. `TennisDev-App`: exactly the 14 `[+]` resources of
  §6.6, `[+]` the `AWSCloudFrontPartitionHostedZoneIdMap` mapping, and one `[~]`, `PreferencesApi76527AEA`'s
  `CorsConfiguration.AllowOrigins` gaining `https://dev.courtping.net`. No `S3Key` change, no `[-]` and nothing
  "requires replacement". The IAM tables matched §6.6's handler permissions and bucket policy.
- **Deploy:** run straight after `npm run build` and `npm run verify` passed (all eight steps; seven stacks
  synthesised with no cdk-nag, `RequireRetention` or lookup message).
  `aws-vault exec tennis -- npx cdk deploy TennisDev-Stateful TennisDev-Edge TennisDev-App` took 443 s, mostly the
  certificate's DNS validation and the distribution. `describe-stacks` then gave `TennisDev-Stateful` (eu-west-2)
  `UPDATE_COMPLETE`, `TennisDev-Edge` (us-east-1) `CREATE_COMPLETE` and `TennisDev-App` (eu-west-2)
  `UPDATE_COMPLETE`.
- **IAM prompt:** the user approved it without pasting it, as in S07, so the check was made on the diff's IAM
  statement and managed-policy tables instead. They come from the same synthesised templates (no code changed between
  the diff and the deploy) and matched. Next time, paste the prompt before approving.
- **Physical IDs** from `describe-stack-resources` on the Edge and App stacks: distribution `E1D2KXDXVWCHKQ`; bucket
  `tennisdev-app-webhostingbucket99388aab-k1oczfn6kity`; web ACL
  `arn:aws:wafv2:us-east-1:711801599713:global/webacl/SiteEdgeWebAclE9EB0AFE-5lNPNmxFqUrF/c9e7348f-392e-48dd-b447-cfe8b51b672b`;
  certificate `arn:aws:acm:us-east-1:711801599713:certificate/36ae7237-eda2-4389-b83c-565384f47968`; subscription
  `arn:aws:pricingplanmanager::711801599713:subscription:sub_3O91pWZxWDGcy69On0gkWQ58JH0`; OAC `E15BN1XPNO5BD8`;
  routing function `eu-west-2TennisDevAppWebHostingRouting0DD6ED8F`; deploy log group
  `TennisDev-App-WebHostingDeployLogsA4D14BF3-g3OKprMnA1As`.
- **Free plan `ACTIVE`:** about 5 minutes after the deploy,
  `aws-vault exec tennis -- aws pricing-plan-manager get-subscription --arn arn:aws:pricingplanmanager::711801599713:subscription:sub_3O91pWZxWDGcy69On0gkWQ58JH0 --region us-east-1 --query 'subscription.[planFamily,planTier,status,resourceArns]'`
  gave `CloudFront`, `FREE`, `ACTIVE` and exactly the distribution's and web ACL's ARNs, on the first check.
- **Distribution:** `aws-vault exec tennis -- aws cloudfront get-distribution --id E1D2KXDXVWCHKQ --query
  'Distribution.[Status,DistributionConfig.Aliases.Items,DistributionConfig.WebACLId,DistributionConfig.ViewerCertificate.MinimumProtocolVersion,DistributionConfig.HttpVersion]'`
  gave `Deployed`, `["dev.courtping.net"]`, the web ACL's ARN, `TLSv1.2_2021` and `http2and3`.
- **DNS:** `dig +short A dev.courtping.net` and `dig +short AAAA dev.courtping.net` returned CloudFront addresses.
  `aws-vault exec tennis -- aws route53 list-resource-record-sets --hosted-zone-id Z06216701Z8B7HOAH2L28 --query 'ResourceRecordSets[].[Name,Type]' --output text`
  listed 11 records: the pre-check's eight unchanged, plus `A` and `AAAA` on `dev.courtping.net.` and one validation
  `CNAME` under `dev.courtping.net.` (written by ACM, not by a template). `courtping.net.` still has only `NS` and
  `SOA`, and nothing under `mail.dev.courtping.net.` changed. ACM's validation CNAMEs aren't stack resources, so a
  stack delete may leave them in the zone; they are harmless.
- **Site, with curl and no AWS credentials:** a deep link,
  `curl -sS -D - -o /tmp/s09-deep.html https://dev.courtping.net/preferences/some/deep/link`, gave `200`,
  `content-type: text/html`, `cache-control: no-cache`, the five security headers (`strict-transport-security:
  max-age=31536000`, `x-frame-options: SAMEORIGIN`, `x-content-type-options: nosniff`, `referrer-policy:
  strict-origin-when-cross-origin`, `x-xss-protection: 1; mode=block`) and `alt-svc: h3`; the page held one
  `Content-Security-Policy`, whose `connect-src` was `'self'
  https://pxdmgzhg42.execute-api.eu-west-2.amazonaws.com https://cognito-idp.eu-west-2.amazonaws.com`.
  `/config.json` gave §6.6's dev values. `/assets/placeholder.css` gave `200` with `cache-control: public,
  max-age=31536000, immutable`. `/assets/missing-0000.css` and `/missing.json` gave `404`. The bucket's own endpoint,
  `https://<bucket>.s3.eu-west-2.amazonaws.com/index.html` and its root, gave `403`. `http://dev.courtping.net/` gave
  `301` to `https://dev.courtping.net/`, and `curl --tls-max 1.1` failed the handshake ("tlsv1 alert protocol
  version").
- **CORS:** a preflight to `https://pxdmgzhg42.execute-api.eu-west-2.amazonaws.com/me/preferences` with `Origin:
  https://dev.courtping.net`, `Access-Control-Request-Method: GET` and `Access-Control-Request-Headers:
  authorization` gave `204` with `access-control-allow-origin: https://dev.courtping.net`, methods
  `GET,OPTIONS,PUT`, headers `authorization,content-type` and max age 3600. With `Origin: https://example.org` it gave
  `204` with no `access-control-allow-origin`.
- **No stray web ACL:** `aws-vault exec tennis -- aws wafv2 list-web-acls --scope CLOUDFRONT --region us-east-1`
  listed exactly one, `SiteEdgeWebAclE9EB0AFE-5lNPNmxFqUrF`. The response also carries a `NextMarker` equal to that
  name; WAFv2 returns one even when there are no more results, so it doesn't mean a second page.
- **Teardown (not run):** the web bucket has no `autoDeleteObjects`, so empty it before destroying the App stack, and
  destroy the App stack before the Edge stack:

  ```sh
  aws-vault exec tennis -- aws s3 rm s3://<bucket> --recursive --region eu-west-2
  aws-vault exec tennis -- npx cdk destroy TennisDev-App
  ```

  The destroy deletes `FreePlan` first, then disables and deletes the distribution; the next deploy writes the site
  again from git. A web ACL left behind without its plan bills about $8 a month (§11), so destroy `TennisDev-Edge`
  too if the App stack is to stay down.

**Deploy notes (S10).** S10 deployed `TennisDev-App` only, on 2026-12-30, from branch `spec/10-frontend-app` with
the changes uncommitted; `TennisProd-App` is synthesised and tested and is deployed in S11. Evidence is in S10 tasks
20.1 to 20.5 in [`tasks.md`](../../.kiro/specs/10-frontend-app/tasks.md).
- **Before the deploy:** `npm run build -w frontend`, `npm run build` and `npm run verify` (all nine steps), with
  nothing changed under `frontend/` or `infrastructure/` afterwards, because synthesis reads `frontend/dist` and the
  site's asset keys follow the build.
- **Diff:** `aws-vault exec tennis -- npx cdk diff TennisDev-Stateful TennisDev-App` from `infrastructure/`.
  `TennisDev-Stateful` and `TennisDev-Edge` (pulled in as a dependency): no differences. `TennisDev-App`: the 7 `[+]`
  courts resources of §6.3; `Code.S3Key` updates on the worker and the three S07 functions; the `WebHostingRouting`
  code; and property updates on the two `Custom::CDKBucketDeployment` resources. Nothing removed.
- **"May be replaced" on the bucket deployments.** `cdk diff` marks every property of a custom resource that way,
  because it has no schema for them. CloudFormation replaces a custom resource only if the handler returns a new
  physical ID. The handler in use (`@aws-cdk/aws-s3-deployment:modernResource`, aws-cdk-lib 2.279.0) allocates one
  only on `Create`, so an update keeps the old ID and runs in place. Neither deployment sets `RetainOnDelete`, which
  defaults to true, so no delete runs on update; with `prune: false` the entry deployment only overwrites or adds its
  four files, and the assets deployment adds the new hashed files and keeps the old ones (a few kB of unused
  objects). The bucket is never empty, so there is no downtime.
- **IAM:** only additions: the ListCourts role's trust, `AWSLambdaBasicExecutionRole`, its X-Ray statement and the
  `<api>/*/GET/courts` invoke permission (§7). No existing role or policy changed.
- **Deploy:** `aws-vault exec tennis -- npx cdk deploy TennisDev-App` from `infrastructure/`. CDK deployed the
  dependencies first, `TennisDev-Stateful (no changes)` and `TennisDev-Edge (no changes)`. The IAM prompt
  (`--require-approval broadening`) showed the same statements as the diff, and the user approved it. `TennisDev-App`
  reached `UPDATE_COMPLETE` after 17 resource operations (deployment 68.18 s, total 132.61 s).
- **Courts route:** with a throwaway user created by `admin-create-user` and `admin-set-user-password --permanent`,
  and tokens from `admin-initiate-auth` (`ADMIN_USER_PASSWORD_AUTH`, dev only, §6.2): the ID token got 200 with
  `cache-control: private, max-age=3600` and a body that passed `CourtsResponse` (`highbury-tennis`,
  `tennis-court-outdoor`, `tufnell-park-tennis`; limits 10 and 50); the access token got 401 `an ID token is
  required`; no token got 401 `Unauthorized`. The user was deleted afterwards. `GET /courts` writes nothing.
- **CSP fix and redeploy.** The first smoke run passed the six search checks and failed both smoke tests in all
  three browsers: the main one at the landing page on CSP violations (React Aria's injected `<style>` blocks and
  Zod's `Function("")` probe), and the refresh test as a knock-on. The fix (S10 D43) added the two `style-src` hashes (§6.6) and runs Zod jitless in the SPA.
  The expected diff was only the two bucket deployments' asset keys, with no IAM, function, routing-function or
  distribution change. The user redeployed `TennisDev-App` without pasting the diff or the deploy output, so
  `UPDATE_COMPLETE` is evidenced only for the first deploy; the re-run below shows the fixed build is live.
- **Smoke and search suites** (`npm run test:e2e:dev -w frontend`, one test user per browser project): 12 passed in
  iPhone 15 (WebKit), Pixel 8 (Chromium) and Desktop Chrome, with no CSP violation or axe violation on any screen.
  In each project the refresh test logged that `GetTokensFromRefreshToken` answered 200, the stored refresh token
  changed, and the next API request (`GET /me/preferences`) answered 200 (§12 item 11). The search checks are in
  §6.6.
- **Still open** (S10 task 20.5, deferred by the user): Lighthouse mobile scores, the real-phone checks, Google's
  Rich Results Test and the link preview, best run against prod at S11 because dev's `robots.txt` disallows crawling
  and `og:image` points at `courtping.net`. The clean-up of the three smoke-test users
  `courtping-e2e+{iphone-15,pixel-8,desktop-chrome}@example.com` and their UserPreferences items wasn't evidenced;
  each was left paused, so it has no subscription rows and gets no email. Task 20.5's clean-up block removes them.
- **Turning TOTP off for a user (S10 D21).** The pool still allows optional TOTP (§6.2), but the SPA has no
  enrolment or TOTP sign-in step. A user who turns TOTP on by calling Cognito directly sees "This sign-in method
  isn't supported. Contact help@courtping.net." at sign-in. To let them in again, turn their TOTP off (not yet run;
  `--region` added as in the other commands here):

  ```sh
  aws-vault exec tennis -- aws cognito-idp admin-set-user-mfa-preference --user-pool-id <pool ID> \
    --username <email address> --software-token-mfa-settings Enabled=false,PreferredMfa=false --region eu-west-2
  aws-vault exec tennis -- aws cognito-idp admin-get-user --user-pool-id <pool ID> --username <email address> \
    --query '[UserMFASettingList,PreferredMfaSetting]' --region eu-west-2
  ```

  Dev's pool is `eu-west-2_hHAKjxxDr`. The second command should then list no `SOFTWARE_TOKEN_MFA`. Turning the
  pool's MFA off would close the gap for everyone, but it's a Cognito change S10 didn't need.

**Deploy notes (S13).** S13 deployed `TennisDev-Stateful` and `TennisDev-App` on 2026-12-30 from branch
`spec/13-auth-email-from-domain` with the changes uncommitted, and the user deployed `TennisAccount` the same day.
Nothing was deployed to `TennisProd-*`. Evidence is in S13 tasks 1 and 8 to 14 in
[`tasks.md`](../../.kiro/specs/13-auth-email-from-domain/tasks.md).
- **Pre-checks (task 1):** SES in the sandbox and `HEALTHY`, suppression on for bounces and complaints, no earlier
  production access request; `mail.dev.courtping.net` verified with DKIM and MAIL FROM `SUCCESS`; the CDK execution
  role has `AdministratorAccess`; `AWS::Budgets::Budget` is available in eu-west-2 (§6.8).
- **Before the deploy (task 8):** `npm run verify` passed all nine steps, and `npx cdk synth --strict` passed with no
  credentials. The snapshot diff matched the plan: in both Stateful stacks only the pool's email, verification text
  and `DependsOn`; in both App stacks only the notifier's two variables (`ALLOWED_RECIPIENTS` in dev only) and the
  `S3Key` of the eight functions whose composition imports `backend/src/config/env.ts` (notifier, orchestrator,
  stream handler, subscription-sync, worker, get-preferences, list-notifications and put-preferences; not
  list-courts); in `TennisAccount` only the budget. The new module-level Zod schemas in `env.ts` are calls esbuild
  can't drop, which is why every bundle that includes it changed.
- **Diff (task 9):** `TennisDev-Stateful` showed only `[~] AWS::Cognito::UserPool UserAuthUserPool8E40F092`, updated
  in place (`COGNITO_DEFAULT` → `DEVELOPER`, `From` and `SourceArn` added, the CourtPing text, seven `DependsOn`
  entries). `TennisDev-Edge`: no differences. `TennisDev-App`: the eight `S3Key`s and the notifier's two variables; no
  IAM, alarm or queue change.
- **Deploy (task 9):** `TennisDev-Stateful` in 16.44 s and `TennisDev-App` in 21.76 s. The pool's email configuration
  was accepted first time, so the `authSenderAddress: null` fallback wasn't needed.
- **Pool and role (task 10):** `describe-user-pool` showed exactly §6.2's `EmailConfiguration` and verification text.
  `AWSServiceRoleForAmazonCognitoIdpEmailService` exists with `CreateDate` 2026-12-30T18:10:20Z.
- **Account emails (task 10), partly checked:** a dev forgot-password email arrived through SES. Its `From`,
  `Subject` and `Authentication-Results` headers (DKIM, SPF and DMARC) weren't pasted, and a sign-up email wasn't
  redone.
- **Guard (task 10), not run in dev:** the `recipient-not-allowed` skip for a dev user whose address isn't listed
  wasn't tried (the user chose to move on). Unit, property and construct tests cover it.
- **Budget (task 11):** `describe-budgets` showed one `COST` `MONTHLY` budget of 6.0 USD, and
  `describe-notifications-for-budget` the three notifications (§6.8). The `cdk diff` and deploy output weren't pasted.
  All three notifications were in `ALARM` straight after the deploy because of the domain registration (§6.8, §11).
- **Production access (tasks 12 and 13):** requested in the SES console and granted the same day (§6.5).
- **After approval (task 14):** dev's `sandboxRecipients` emptied and `npm run verify` passed. The `cdk diff` and
  `cdk deploy TennisDev-App` for that policy change weren't pasted, so the deploy isn't confirmed (§7). An alert to the
  verified address then arrived after a slot opened inside its Thursday 12:00–17:00 window (R11.2), with SES out of
  the sandbox and the guard letting the listed address through; SES accepted the `"CourtPing"` display name. Its From
  line and footer weren't pasted. Two earlier reopenings at 10:00 and 11:00 queued nobody, because no saved window
  covered them. A sign-up with an address that isn't SES-verified (R10.7) wasn't tried.
- **An earlier alert wasn't S13's:** the 18:09 alert that day came from the bare `alerts@mail.dev.courtping.net` with
  the old sign-off; the notifier from before task 9's App deploy (about 18:12) sent it.

**Deploy notes (S14).** S14 deployed `TennisDev-App` only, on 2026-12-31 from branch `spec/14-welcome-email`. Nothing
was deployed to `TennisProd-*`. Evidence is in S14 tasks 10 to 12 in
[`tasks.md`](../../.kiro/specs/14-welcome-email/tasks.md).
- **Diff and deploy (task 11):** changes limited to `SubscriptionSync`'s environment and policy and the functions' code
  (the Notifier's send interval, the sync handler, the shared matching).
- **With courts (task 12):** `subscriptions synced` 12:33:43.448Z, `welcome queued` 12:33:43.570Z, `welcome sent`
  12:33:45.270Z (13 slots), so about 1.8 s from save to send. The NotificationHistory record existed.
- **Second save:** no `welcome queued` line. **No courts:** the no-courts welcome was sent (`slotCount` 0) and
  NotificationHistory had no record for the user.
- **Not run:** the allow-list skip (`recipient-not-allowed`, R11.6). Unit and property tests cover it.
- **SES production access:** the S13 request described only Cognito account emails and alerts. The welcome is the same
  kind (transactional, to a user who verified the address and saved alert preferences, from the alerts address, with
  the change-or-pause link) and adds at most one email per sign-up, so no new request is needed. Mention it only if AWS
  asks about the account's use or when the quota is raised.
**CI (later):** GitHub Actions with OIDC (`aws-actions/configure-aws-credentials`, `role-to-assume`). Use no stored
keys, and a trust policy limited to this repo and branch. Pull requests run tests, `synth --strict` and `diff`. A push
to `main` runs the deploy.

**Cut-over from the current stack.** The new stacks have no hard-coded names, so they can run alongside
`TennisNotifierStack`. Deploy, check end to end in prod with a test user, then pause the old schedule and
`cdk destroy` the old stack. Its users table is RETAIN, so delete it by hand once it's no longer needed.

---

## 11. Cost summary

Estimates are for today's scale: 10 users, 3 courts. Free-tier figures come from the AWS pricing pages; eu-west unit
prices weren't checked separately.

| Service | Expected | Basis |
|---|---|---|
| Lambda | $0 | At 3 courts the worker uses about 7,800 GB-seconds a month at the design's 5 s estimate and at most about 46,600 if every check hit the 30 s timeout, inside the 400,000 free (§6.4 cost flag, an estimate until the S05 `Duration` measurement). The orchestrator's ~2,100 invocations a month are inside the 1 million free, and so are S07's ~3,150 API and sync invocations and S06's ≤ ~9,200 notifier and stream-handler invocations. |
| DynamoDB | < $0.50 | On-demand, small items; PITR on a table of a few KB. S07's API and sync add a few hundred reads and writes a month at 10 users (under $0.01); a full replacement of one user's rows at the cap of 50 is about 100 write units. |
| Cognito (Essentials) | $0 | 10,000 monthly active users free, then $0.015 each; both pools together have about 20. Since S13 the pools' emails go through SES and are billed there; the service-linked role is free. |
| HTTP API | ~$0.003 | About 3,000 requests a month at $1 per million. The 12-month free tier applies only to new accounts, so it doesn't apply here. |
| EventBridge Scheduler | $0 | 14 million free |
| SQS | $0–$0.95 | 1 million requests free, shared with the legacy stack's queues. Idle polling by event source mappings uses most of it, and S06's notifier mapping adds up to $0.64 (below). |
| SES | ~$0.09 | About 900 emails a month at $0.10 per 1,000 (S06), plus a few codes from the user pools since S13. The sandbox capped dev at 200 a day until production access (S13, 2026-12-30); the quota is now 50,000 a day, so the bound is the £5 flag below. December 2026 measured $0.01. Identities and their DNS records cost nothing. |
| Route 53 | $0.50 | The `courtping.net` hosted zone, created by the domain registration on 2026-12-28, not by CDK. Queries for the mail records (six per stage) are far below $0.40 per million. Alias queries to CloudFront (S09) are free. The domain's yearly registration is paid separately through Route 53 Domains. |
| CloudFront + WAF | $0 | Free flat-rate plan, no overage charges (§6.6), subscribed by the App stack (S09). A web ACL without an active plan costs about $8 a month per stage (below). |
| ACM | $0 | Public certificates are free (S09) |
| S3 | ~$0 | A few MB of SPA assets. Invalidations: two paths per deploy, inside the plan (and the first 1,000 paths a month are free). |
| CloudWatch | ~$0 | One alarm counting 5 alarm metrics (10 free). Logs within 5 GB. X-Ray within 100,000 traces. |
| Budgets | $0 | One budget, no actions (S13, §6.8) |
| Support inbox (S16) | ~$0 | SES receiving $0.10 per 1,000 messages plus $0.09 per 1,000 incoming 256 KB chunks, sending $0.10 per 1,000, a few MB of S3 for 30 days, Forwarder inside the Lambda free tier, no KMS key (§6.9) |
| **Total** | **≈ $1.50 a month** | Up to about $2.75 at the top of every range, under the $6 (about £5) budget. Since S06 the hosted zone is a running cost, not a deferred one. S09's hosting adds about $0 while each stage's Free plan is `ACTIVE`. Measured in December 2026: about $0.75 of running cost month to date (Route 53 $0.50, DynamoDB $0.13, S3 $0.10, SES $0.01; S13 task 11). |

**The domain registration isn't in the monthly total.** `courtping.net` costs $17 a year through Route 53 Domains,
plus 20% VAT ($3.40), charged each December. That alone is over the $6 budget, so the budget's three notifications go
into `ALARM` every December and clear in January (§6.8). December 2026's spend to 30 December was $21.29, almost all
of it the registration and its tax.

**SQS idle polling.** An SQS event source mapping keeps long-polling its queue even when the queue is empty. When
traffic is low, Lambda scales back to a few pollers, as few as 2
([SQS scaling](https://docs.aws.amazon.com/lambda/latest/dg/services-sqs-scaling.html)). With 20-second long polls,
that comes to roughly hundreds of thousands of `ReceiveMessage` requests a month per mapped queue, whether or not any
message arrives. The account's 1 million free requests are shared with the legacy stack's two queues. In the S02 dev
stage only `CourtCheckQueue` has a mapping. The failure queues (four since S07 added `SyncFailures`) have no
consumer, and DynamoDB stream polling by Lambda is free, so subscription-sync adds no idle polling. Until S06 the dev
stage's estimate was about $0–$0.30 a month. S06's notifier mapping long-polls `UserNotificationQueue` even when it
is empty: about 260,000 to 650,000 requests a month (2 to 5 pollers). With `CourtCheckQueue`'s mapping and the legacy
stack's two queues, the free 1 million may then run out; the overage is $0.40 per million, and the S06 design puts
the new mapping at up to about $0.64 a month. Check Cost Explorer for SQS a week after the S02 deploy (from
2027-01-02) and record the real figure here.

**Better load (S05).** Better's API is free to call, so the load costs nothing in AWS, but it is the main external
effect of polling. Each run makes 21 requests (7 dates × 3 courts), with up to 14 in flight at once (2 workers × 7
parallel dates). At 69 runs a day the dev stage makes about 1,450 requests a day, the same as the legacy stack. A
prod deploy alongside both would add about 1,450 more until the legacy stack is removed (cut-over, §10). Nothing
throttles the requests; §6.4 describes what happens if Better throttles.

**Auth and API (S07).** At 10 users, S07 adds about $0.01 a month: about 3,000 API requests ($0.003), their access-log
lines and traces inside the free tiers, a few hundred DynamoDB reads and writes, and no Cognito charge. `SyncFailures`
has no consumer, so it costs nothing. Normal use is effectively $0, and the total above doesn't change.

**Notification path (S06).** At 10 users, each watching about 20 court-hours, S06's additions cost about
**$0.10–$0.75 a month** (estimates at us-east-1 list prices):

| Item | Normal month | Basis |
|---|---|---|
| SES | ~$0.09 | ~900 emails at $0.10 per 1,000 (a user's set changes a few times a day); at most ~$0.60 under the sandbox's 200 a day |
| Notifier Lambda | $0 | ≤ 3,000 invocations, ~0.5 s at 256 MB (~375 GB-s), inside the free tier the worker shares |
| Stream-handler Lambda | $0 | ≤ ~6,200 invocations a month, well under a second each |
| SQS messages | $0 | ~3,000 messages, sent and received in batches |
| SQS idle polling | $0–$0.64 | The notifier mapping (above) |
| DynamoDB | ~$0.02 | Per message 1 `GetItem`, 21 `Query`s (3 courts × 7 dates) and 1 `Query`, about 23 read units; ~70,000 read units and ≤ 900 writes a month |
| SNS | $0 | Bounce emails are rare; the first 1,000 email notifications a month are free |
| CloudWatch Logs, X-Ray | $0 | ~10,000 lines and ~9,000 traces, inside the free tiers |
| SES identities, Route 53 records | $0 | Identities and records in an existing zone cost nothing |

The hosted zone ($0.50) and the domain's yearly registration started with the user's registration, not with S06, so
they aren't in S06's figure; the zone is a row of the table above.

**£5 flag: open sign-up and email (accepted in S06).** Self sign-up is open (S07), so the number of users is bounded only by
Cognito's default sender, 50 emails a day for the account, about 1,500 new verified users a month. A scripted user
can subscribe to 50 court-hours (the S07 row cap) and is then queued on about every stream batch with an opening, up
to about 200 messages a day.
- **In the sandbox (now).** Sends to addresses SES hasn't verified are rejected, so each such message is retried 5
  times and ends in `UserNotificationDlq`. The notifier's `maxConcurrency` 2 and 1 s pacing allow about 2 send
  attempts a second, about 5.2 million a month: about 120 million DynamoDB read units (~$15–$36), ~1.3 million GB-s
  of Lambda (~$12), ~2.6 million X-Ray traces (~$13) and a few dollars of SQS, so about **$45–$65 a month**. The
  bounds are the notifier's concurrency and pacing, the 4-day queue retention, the 50-row cap and Cognito's 50 emails
  a day.
- **After production access.** Sends succeed, so each user can get an email every time their set changes, up
  to about 200 a day. 1,500 such users would be 300,000 emails a day, which SES's starting production quota (often
  50,000 a day) caps at about 1.5 million a month, about **$150 a month** in SES alone. The bound is the SES quota.
- **Status.** The user accepted this for S06 as is on 2026-12-28: both worst cases apply only under attack or
  abuse, the dev pool's client ID and API URL aren't published, and S08's $6 budget alerts (§6.8) are the backstop.
  S06 added no control. The two controls it handed on (a per-user daily email cap, and treating permanent SES
  rejections as a recorded `failed` notification instead of 5 retries) were built in S13, not S11, before
  production access; S13 revised this flag (below).

**£5 flag: open sign-up (accepted in S07).** Self sign-up is open, so anyone can create an account, get an ID token
and send requests up to the stage throttle. These are estimates at us-east-1 list prices; eu-west-2's weren't checked.
- **API requests.** At the 2 requests a second throttle sustained for a month (about 5.2 million requests): HTTP API
  about $5.2, Lambda requests about $1.0, DynamoDB reads about $0.7, access logs about $1.5 and X-Ray about $13
  (Lambda's default sampling records about 1.05 requests a second at that rate), so about **$21 a month**. The plan's
  10/20 throttle would have allowed about $60, which is why S07 lowered it (§6.3). No throttle keeps this under £5
  while active tracing is on. Whether API Gateway bills requests that the authorizer or the throttle refuses wasn't
  checked; the figures assume it does.
- **Sync writes.** A script alternating its PUT between two maximal preference sets makes subscription-sync remove
  and add every one of the user's rows on each save. With `MAX_SUBSCRIPTION_ROWS` at 50 that is about 100 rows a save,
  bounded only by the PUT throttle. At the earlier cap of 500 it was about 1,000 rows a save, which S07 task 13.2
  estimated at about $3,600 a month; lowering the cap to 50 cuts that to about a tenth, still far above £5. There is
  no per-user save limit.
- **Backstops.** The user accepted both risks for S07. S08's $6 budget alerts (§6.8) are the backstop, and the access
  logs' `sub` and `sourceIp` identify the account to disable with `admin-disable-user`. A per-user save limit or a
  lower throttle would bound the cost further if it ever happens.

**Web hosting (S09).** For the dev stage at 10 users, S09's additions cost **about $0 a month** (estimates at
us-east-1 list prices); prod's are the same once S11 deploys it. The hosted zone's $0.50 is already in the table
above.

| Item | Normal month | Basis |
|---|---|---|
| CloudFront, WAF (web ACL, 3 rules, requests), CloudFront Function, TLS | $0 | Free plan, no overage charges; blocked requests don't count against the allowance |
| ACM certificates | $0 | Public certificates are free |
| Route 53 | $0 | Alias queries to CloudFront are free; records in an existing zone cost nothing; the validation CNAME's queries are negligible |
| S3 | ~$0 | A few KB stored; GETs only on cache misses; the plan also gives 5 GB of S3 Standard credit |
| Deployment handler (Lambda, logs) | $0 | Runs only during a deploy, a few seconds at 128 MB, inside the free tier |
| Invalidations | $0 | Two paths per deploy, included in the plan (and the first 1,000 paths a month are free) |
| us-east-1 bootstrap | ~$0 | Templates of a few KB in the staging bucket; empty ECR repository; no KMS key |

**£5 flag: a web ACL without an active Free plan costs about $8 a month per stage (S09).** On pay-as-you-go a web
ACL costs $5 a month plus $1 per rule (3 rules), prorated by the hour, plus $0.60 per million requests. That applies
between the Edge deploy and the subscription becoming `ACTIVE`, and indefinitely if the subscription fails, is
cancelled, or is missing while the Edge stack stays deployed (for example after an App-only teardown, §10). The
bounds:
- The App stack creates the subscription in the same deploy (S09 D6), so the gap is minutes (about $0.01). In dev the
  plan was `ACTIVE` on the first check, about 5 minutes after the deploy (§10).
- The pre-checks on 2026-12-29 found the account eligible, the resource type registered in eu-west-2, no existing
  plan and no web ACL.
- The runbook checks the plan is `ACTIVE` after a deploy, and that the Edge stack's web ACL is the only one (§10). It
  was in dev.
- The web ACL is never retained (S09 D5), so destroying the Edge stack removes it.

**Settled: account eligibility.** An account on the AWS Free Tier plan can't subscribe, and the web ACL would then
cost the above for nothing. Pre-check (a) on 2026-12-29 gave `PAID` and `ACTIVE`, so this doesn't apply (§12 item 13).

**£5 flag, restated in S09: open sign-up now has a published dev entry point and no budget alert until S08.** S06
and S07 accepted worst cases of about $45–$65 a month (email in the sandbox) and about $21 a month (API abuse up to
the throttle), partly because the dev pool's client ID and API URL weren't published, with S08's $6 budget alert as
the backstop (above). S09 publishes them at `https://dev.courtping.net/config.json`, and S08 now comes after S10, so
until then nothing alerts on spend. The bounds themselves don't change: the 2/10 stage throttle, Cognito's 50 emails
a day, the SES sandbox and the 50-row cap. The values are public in any SPA anyway, and certificate transparency logs
already publish `dev.courtping.net`. The user accepted this as is at S09's gate 1 on 2026-12-29 (S09 Q7 (a), D22).
S13 later deployed the budget alert (2026-12-30, §6.8) and replaced the sandbox and Cognito bounds with production
access, the daily cap and the rejection rule (S13's revised flag, below).

No other S09 change can exceed £5: the Free plan has no overage charges, and nothing else in S09 bills per request at
any scale this site will see.

**Auth email and SES production access (S13).** In a normal month S13 adds about $0.01: the codes and alerts for
10 users are a few hundred emails at $0.10 per 1,000, the cap's AP-11 query runs only before a send (a few hundred
read units a month), and the budget and the service-linked role are free.

**£5 flag, revised in S13: production access removes the sandbox bound on email cost.** S06's flag above estimated
about $150 a month in SES alone under open-sign-up abuse after production access. S13 changes it as follows:
- **The daily cap bounds alerts per account,** to 20 a day (39 in the worst case, when a rejection is among the
  newest 20, §6.4). The number of accounts is bounded only by sign-ups, which since S13 go through SES instead of
  Cognito's 50 a day. A script can also call `SignUp` or `ResendConfirmationCode` for addresses it doesn't own, which
  sends codes to strangers and costs reputation as well as money.
- **The worst case is still about $150 a month.** The granted quota is 50,000 emails a day at 14 a second (S13 task
  13), the figure S06 assumed: 50,000 × 30 × $0.10 per 1,000. The send rate doesn't change the monthly bound.
- **The permanent-rejection rule removes the sandbox retry cost** (5 attempts per rejected email) that S06 estimated
  at $45–$65 a month. An address SES refuses is now one attempt and one `failed` item.
- **Backstops:** the $6 budget alert (§6.8), now deployed, and SES's own enforcement, which pauses sending when
  bounce or complaint rates get too high. A WAF web ACL on the user pool would rate-limit `SignUp` but costs at least
  $5 a month, so it isn't proposed. The budget can't tell abuse from the December domain renewal by itself: a
  December alarm needs a Cost Explorer look at which service it is (§6.8).
- **Status.** S13's design raised this flag in its "Cost" section. At gate 1 (2026-12-30) the user chose production
  access with these controls (Q1 (c)) and the budget before it (Q7), and later requested production access (S13
  task 12).

**Things that would break the £5 budget, each kept out or gated:**
- **Abuse through open sign-up** (above): accepted, bounded only by the API stage throttle, with the $6 budget alert
  as the backstop. Since S09 the dev client ID and API URL are published in `config.json`. There was no budget alert
  until S13 deployed it on 2026-12-30 (§6.8), ahead of S08.
- **Email under open sign-up** (S06 and S13, above): about $150 a month at the granted 50,000-a-day quota. S13's
  per-user cap (20 a day) and permanent-rejection rule came before production access, which removed the $45–$65
  sandbox retry cost; the $6 budget alert is the backstop.
- **Worker duration at many courts** (§6.4): S05 fetches the 7 dates in parallel. On the estimate, about 25 courts
  fit the free tier at 256 MB even if every check ran to the 30 s timeout, and about 150 at 5 s a check. S17's 10
  courts use about 39% of the free tier at the 30 s bound. Nothing gates the catalogue's size in code (S12 removed
  `COURT_LIMIT`); redo the estimate, from measured `Duration` Maximums, before adding courts in bulk.
- **WAF on pay-as-you-go** (about $8 a month per stage for the 3-rule web ACL): gated by the Free plan subscription
  in the same App deploy, the `ACTIVE` and web-ACL-count checks after each deploy, and a web ACL that is never
  retained (S09, above).
- **GuardDuty** (unpredictable).
- **Cognito Plus**.
- **Customer-managed KMS keys** (~$1 each a month).
- **Contributor Insights**.
- **Composite alarms** ($0.50 each).
- **A dev stage with alarms on**.
- **DEBUG log level left on**.

---

## 12. Items to verify while building

These came up during research but couldn't be confirmed in documentation. Items settled while building say what was
found.

1. cdk-nag v3 API names (`Validations.of(...).addPlugins`, `acknowledge`), and how APIG4/COG4 treat HTTP API JWT routes.
   **API names confirmed (S01)** against cdk-nag 3.1.0; acknowledgement IDs are finding-level, e.g.
   `AwsSolutions-IAM5[Resource::*]`, and an unacknowledged finding makes `app.synth()` throw `ValidationFailed` (§8).
   cdk-nag `AwsSolutions-L1` reports nothing for `Runtime.NODEJS_26_X` (`nodejs26.x`, present in aws-cdk-lib 2.279.0).
   **APIG4/COG4 settled (S07):** in cdk-nag 3.1.0, `AwsSolutions-APIG4` checks each `AWS::ApiGatewayV2::Route`'s
   `AuthorizationType`, and the API's `JWT` routes comply. `AwsSolutions-COG4` checks only REST API
   `AWS::ApiGateway::Method`s, so it doesn't apply to an HTTP API. Neither needs an acknowledgement (§8).
2. `NodejsFunction` falls back to Docker only when local esbuild is missing. Whether ESM output needs a `createRequire` banner.
   **Docker fallback confirmed (S01):** aws-cdk-lib's bundling uses Docker only when `forceDockerBundling` is set or no
   local esbuild is found; with the `esbuild` devDependency the `TennisFunction` tests bundle with `CDK_DOCKER`
   pointing at a missing binary. **Banner not needed (S02):** S02 added the first runtime dependencies (AWS SDK v3,
   Powertools Logger and Batch, Zod). The only CommonJS-only packages in the bundles are `mnemonist` and
   `obliterator`, pulled in by `@aws-sdk/client-dynamodb`, and they `require()` only their own files, which esbuild
   inlines. All three engine bundles load in Node with no banner, and `bundles.test.ts` (§9) checks that on every
   run. A bundled CommonJS dependency that calls `require()` on a Node built-in would fail at load with esbuild's
   "Dynamic require of … is not supported". That test would catch it, and the fix is
   `banner: "import { createRequire } from 'module'; const require = createRequire(import.meta.url);"` in
   `TennisFunction`.
3. Whether `NODE_OPTIONS=--enable-source-maps` is set automatically when `sourceMap: true`. **No (S01):**
   `sourceMap: true` only adds `--sourcemap` to esbuild, so `TennisFunction` sets `NODE_OPTIONS` itself.
4. Whether EventBridge Scheduler invokes Lambda asynchronously, which means the orchestrator's async retries should be 0.
   **Yes (S02):** the [Lambda developer guide](https://docs.aws.amazon.com/lambda/latest/dg/with-eventbridge-scheduler.html)
   says Scheduler invokes Lambda asynchronously, so the orchestrator has `MaximumRetryAttempts: 0` (§6.4).
5. Whether the Scheduler execution role's trust policy includes `aws:SourceAccount`. **Yes (S02):** in aws-cdk-lib
   2.279.0, `LambdaInvoke`'s role trusts `scheduler.amazonaws.com` with `StringEquals` `aws:SourceAccount` and
   `aws:SourceArn` (the schedule group). `NotificationEngine` creates its own role with the same two conditions
   (§6.4), and `NotificationEngine.test.ts` checks them.
6. The CDK class for an S3 on-failure destination on stream event sources. **Settled (S07):** aws-cdk-lib 2.279.0 has
   `S3OnFailureDestination` in `aws-lambda-event-sources`. Subscription-sync uses `SqsDlq` anyway, because the sync
   reconciles and the next save repairs a lost record (§6.4, S07 design D19).
7. SES reputation metric names in CloudWatch.
8. Whether CloudWatch can publish to an SNS topic encrypted with `aws/sns`.
9. Whether `CfnBudget` deploys from a eu-west region. **Settled (S13): yes.** The eu-west-2 CloudFormation resource
   specification lists `AWS::Budgets::Budget` (version 275.0.0, checked 2026-12-30), and S13 deployed
   `TennisAccount` with the budget in eu-west-2. The budget is account-wide because the Budgets API is global (§6.8).
10. `TableV2` synthesises `AWS::DynamoDB::GlobalTable`, which the logical-ID tests depend on. **Confirmed (S02):**
    aws-cdk-lib 2.279.0 emits `AWS::DynamoDB::GlobalTable` with one replica in the stack region. CourtAvailability's
    logical ID is `DataTablesCourtAvailabilityDAB38167` in both Stateful stacks (§6.1).
11. Whether refresh-token rotation works with the Amplify JS refresh flow. **Handed to S10 (S07 design D5):** the
    client has rotation on and no `ALLOW_REFRESH_TOKEN_AUTH`, so the SPA must refresh through
    `GetTokensFromRefreshToken` (§6.2). S10 checks whether Amplify JS does; if it can't, rotation can be turned off
    with an update. **Settled (S10): rotation works, and stays on.** The SPA doesn't use Amplify JS; it uses
    `amazon-cognito-identity-js` 10.1.0 (S10 D4), which refreshes through `GetTokensFromRefreshToken` and keeps the
    rotated refresh token (S10 D5). On 2026-12-30 the smoke suite's R28.5 test ran against dev in iPhone 15 (WebKit),
    Pixel 8 (Chromium) and Desktop Chrome: it forced a refresh, and in all three `GetTokensFromRefreshToken` answered
    200, the stored refresh token changed, and the next API request (`GET /me/preferences`, with the new ID token)
    answered 200 (S10 task 20.4, §10). The client needs no change.
12. Whether `table.grant()` on a table with a GSI adds `index/*` resources. If it does, use hand-written statements for CourtSubscription.
    **Partly settled (S02):** on CourtAvailability, which has no GSI, `table.grant(fn, "dynamodb:Query",
    "dynamodb:PutItem")` gives exactly those actions on the table ARN, with no `index/*` resource. The GSI case is
    still open: S04 created CourtSubscription with the `SubscriptionsByUser` GSI but granted nothing on it, so
    whichever of S06 (stream-handler, AP-04) and S07 (subscription-sync, AP-12 and AP-13) grants on CourtSubscription
    first settles it. **Settled (S07):** yes. In aws-cdk-lib 2.279.0, `TableV2.grant` adds `<table ARN>/index/*`
    whenever the table has an index. Subscription-sync therefore has two hand-written statements: `BatchWriteItem` on
    the table ARN and `Query` on `<table ARN>/index/SubscriptionsByUser` (§7, S07 design D18). S06's stream-handler
    grant on CourtSubscription (AP-04, a `Query` on the table) is hand-written for the same reason (§7).
13. CloudFront Free plan details:
    - whether this account is eligible (it must not be on the AWS Free Tier account plan);
    - whether managed response-headers policies and `priceClass` are allowed on the plan;
    - how the required web ACL is created and associated (by the plan subscription, or by CDK in us-east-1);
    - whether the subscription has a CloudFormation resource yet.

    **Settled (S09):**
    - **Eligible.** Pre-check (a) on 2026-12-29, `aws-vault exec tennis -- aws freetier get-account-plan-state
      --region us-east-1`, gave `accountPlanType` `PAID` and `accountPlanStatus` `ACTIVE` (0 USD of credits left), so
      the account isn't on the Free Tier account plan. Dev's plan then reached `ACTIVE` (§10).
    - **Managed policies only, no price class.** The Free plan includes managed response-headers policies and the
      default caching rules, not custom ones (custom response-headers policies need Business tier or above), and
      takes no price class. The
      distribution uses the managed `SecurityHeadersPolicy` and `CachingOptimized` and sets no `PriceClass`, which
      `WebHosting.test.ts` checks (§6.6).
    - **The web ACL is created by CDK** in the stage's us-east-1 Edge stack (`SiteEdge/WebAcl`) and associated through
      the distribution's `webAclId`. The PricingPlanManager API doesn't create one, and CFR2 complies (§8).
    - **The subscription is a CloudFormation resource.** aws-cdk-lib 2.279.0 has
      `aws-pricingplanmanager.CfnSubscription`, and pre-check (b) found `AWS::PricingPlanManager::Subscription`
      registered in eu-west-2 (`PUBLIC`, `FULLY_MUTABLE`). The App stack holds it (`WebHosting/FreePlan`, `FREE`,
      the distribution and the web ACL), so there is no manual subscription step (§6.6, S09 D6).
    - **Still open, handed to S11:** each plan allows one apex domain, and both stages' names are under
      `courtping.net`. The docs don't say whether two plans in one account may use the same apex. If S11's prod
      subscription is refused for that reason, S11 cancels dev's plan (and removes dev's web ACL or accepts its cost)
      before subscribing prod.
14. Whether `winseyjro.uk` is verified in SES in eu-west-2, and what the account's SES sandbox status is there.
    **Settled (S06):** `winseyjro.uk` is **not** verified there. On 2026-12-28, before the dev deploy,
    `list-email-identities` in eu-west-2 showed it as a `DOMAIN` identity with `VerificationStatus` `FAILED` and
    `SendingEnabled` `false`, so the plan to send from it would have stopped at that check. S06 had already moved to
    `courtping.net` (Q11), so the question no longer blocks anything: each stage's identity is created by its
    Stateful stack (§6.5). The same check found the account in the sandbox in eu-west-2: `ProductionAccessEnabled`
    `false`, `Max24HourSend` 200, `MaxSendRate` 1, `SendingEnabled` `true`, `EnforcementStatus` `HEALTHY`, with the
    user's own address verified as an `EMAIL_ADDRESS` identity. After the deploy, `mail.dev.courtping.net` verified
    within minutes (`True SUCCESS SUCCESS` for sending, DKIM and MAIL FROM, §10). The prod identity's verification
    at the first prod deploy is S11's. **Production access: granted (S13)** on 2026-12-30, 50,000 emails a day at 14 a
    second (§6.5).

---

## 13. Sources

**Installed AWS skills:** `aws-cdk`, `aws-serverless`, `aws-auth`, `aws-observability`, `aws-iam`, `aws-networking`,
`aws-billing-and-cost-management`, `aws-sdk-js-v3-usage`, `amazon-dynamodb` (through the AWS MCP server).

**CDK:**
- [Best practices](https://docs.aws.amazon.com/cdk/v2/guide/best-practices.html)
- [Environments](https://docs.aws.amazon.com/cdk/v2/guide/configure-env.html)
- [Testing](https://docs.aws.amazon.com/cdk/v2/guide/testing.html)
- [Aspects](https://docs.aws.amazon.com/cdk/v2/guide/aspects.html)
- [`cdk refactor`](https://docs.aws.amazon.com/cdk/v2/guide/ref-cli-cmd-refactor.html)
- [`cdk drift`](https://docs.aws.amazon.com/cdk/v2/guide/ref-cli-cmd-drift.html)
- [Feature flags](https://github.com/aws/aws-cdk/blob/main/packages/aws-cdk-lib/cx-api/FEATURE_FLAGS.md)
- [cdk-nag rules](https://github.com/cdklabs/cdk-nag/blob/main/RULES.md)

**CDK API reference (v2):**
- [aws-lambda-nodejs](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_lambda_nodejs-readme.html)
- [aws-lambda-event-sources](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_lambda_event_sources-readme.html)
- [aws-dynamodb](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_dynamodb-readme.html)
- [aws-cognito](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_cognito-readme.html)
- [aws-apigatewayv2](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_apigatewayv2-readme.html)
- [aws-apigatewayv2-authorizers](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_apigatewayv2_authorizers-readme.html)
- [aws-scheduler](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_scheduler.ScheduleProps.html)
- [aws-sqs](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_sqs.QueueProps.html)
- [aws-ses](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_ses-readme.html)
- [aws-cloudfront](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_cloudfront-readme.html)
- [aws-s3-deployment](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_s3_deployment-readme.html)
- [aws-budgets](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_budgets.CfnBudget.html)

**Service guides:**
- Lambda: [runtimes](https://docs.aws.amazon.com/lambda/latest/dg/lambda-runtimes.html), [SQS event source configuration](https://docs.aws.amazon.com/lambda/latest/dg/services-sqs-configure.html), [DynamoDB event filtering](https://docs.aws.amazon.com/lambda/latest/dg/with-ddb-filtering.html), [DynamoDB error handling](https://docs.aws.amazon.com/lambda/latest/dg/services-dynamodb-errors.html), [partial batch responses](https://docs.aws.amazon.com/lambda/latest/dg/services-ddb-batchfailurereporting.html), [recursive loops](https://docs.aws.amazon.com/lambda/latest/dg/invocation-recursion.html)
- EventBridge: [Scheduler schedule types](https://docs.aws.amazon.com/scheduler/latest/UserGuide/schedule-types.html), [scheduled rules (legacy)](https://docs.aws.amazon.com/eventbridge/latest/userguide/eb-create-rule-schedule.html)
- SQS: [dead-letter queues](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-dead-letter-queues.html), [security best practices](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-security-best-practices.html)
- DynamoDB: [PITR](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/Point-in-time-recovery.html), [TTL](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/TTL.html), [encryption at rest](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/EncryptionAtRest.html)
- Cognito: [feature plans](https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-sign-in-feature-plans.html), [email](https://docs.aws.amazon.com/cognito/latest/developerguide/user-pool-email.html), [settings you can't change](https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pool-updating.html), [refresh tokens and rotation](https://docs.aws.amazon.com/cognito/latest/developerguide/amazon-cognito-user-pools-using-the-refresh-token.html), [service-linked roles](https://docs.aws.amazon.com/cognito/latest/developerguide/using-service-linked-roles.html) (S13)
- Budgets: [`AWS::Budgets::Budget`](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-budgets-budget.html), [CloudFormation resource specification](https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/cfn-resource-specification.html) (regional availability, S13), [Billing and Cost Management endpoints](https://docs.aws.amazon.com/general/latest/gr/billing.html)
- API Gateway: [JWT authorizers](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-jwt-authorizer.html), [CORS](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-cors.html), [throttling](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-throttling.html)
- SES: [IAM](https://docs.aws.amazon.com/ses/latest/dg/control-user-access.html), [SESv2 authorization](https://docs.aws.amazon.com/service-authorization/latest/reference/list_amazonsimpleemailservicev2.html), [production access](https://docs.aws.amazon.com/ses/latest/dg/request-production-access.html)
- CloudFront: [OAC](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/private-content-restricting-access-to-s3.html), [flat-rate plans](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/flat-rate-pricing-plan.html)

**Pricing:** [Lambda](https://aws.amazon.com/lambda/pricing/), [CloudWatch](https://aws.amazon.com/cloudwatch/pricing/), [Cognito](https://aws.amazon.com/cognito/pricing/), [API Gateway](https://aws.amazon.com/api-gateway/pricing/), [Budgets](https://aws.amazon.com/aws-cost-management/aws-budgets/pricing/), [GuardDuty](https://aws.amazon.com/guardduty/pricing/)

**Powertools for AWS Lambda (TypeScript):** [Batch Processing](https://docs.aws.amazon.com/powertools/typescript/latest/features/batch/), [HTTP Event Handler](https://docs.aws.amazon.com/powertools/typescript/latest/features/event-handler/http/)

---

## 14. Infrastructure decisions

**Decided (December 2026):**

1. **Region: `eu-west-2` (London)** for every stage. SES sandbox status and identity verification are per region, so
   each stage's `courtping.net` mail identity must be verified in eu-west-2 (dev's is, since S06; prod's at its
   first deploy, §12 item 14), and SES production access was granted there (S13, §6.5). The budget's
   `TennisAccount` stack is in eu-west-2 too; the Budgets API is global, so the budget is account-wide (§6.8). The exceptions are the two
   resources CloudFront reads only from us-east-1: the site's ACM certificate and the CloudFront web ACL, which live in
   each stage's `<prefix>-Edge` stack there (S09, §2, §6.6). us-east-1 is bootstrapped for them (§3). The Free plan
   subscription itself is in the eu-west-2 App stack.
2. **Runtime: Node.js 26** (`Runtime.NODEJS_26_X`), which satisfies cdk-nag L1.
3. **CloudFront: Free flat-rate plan,** with the managed security-headers policy and a CSP `<meta>` tag (§6.6).
4. **Dev stage: exists (S01).** `TennisDev-Stateful` and `TennisDev-App` use the same account and region as prod, with
   `alarms: false` to stay in budget and `retainData: false` (DESTROY, no termination protection). Both were deployed
   empty in S01. The implementation plan
   ([`docs/development/SPEC_IMPLEMENTATION_PLAN.md`](../development/SPEC_IMPLEMENTATION_PLAN.md)) relies on it, because
   it's the stage that later specs deploy to first. A dev distribution will use one of the account's 3 Free plans.
