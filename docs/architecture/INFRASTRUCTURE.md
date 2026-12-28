# Infrastructure plan (AWS CDK)

> **Status:** partly built. S01 (`01-foundation`) built the project setup (§3), the empty stacks (§2), `TennisFunction`
> (§5), cdk-nag and `RequireRetention` (§8). S02 (`02-walking-skeleton`) built the CourtAvailability table in
> `DataTables` (§6.1) and the polling path of `NotificationEngine` (§6.4, §7), and deployed both to dev (§10). S04
> (`04-persistence-adapters`) added the other three tables to `DataTables` and deployed them to dev (§6.1, §10). S05
> (`05-court-polling`) added the `ReleaseWindow` schedule, shortened the worker and court-check queue timing, gave the
> worker `dynamodb:UpdateItem`, and deployed to dev (§5, §6.4, §7, §10). S07 (`07-auth-and-preferences-api`) added
> the user pool and SPA client to `StatefulStack` (§6.2), the HTTP API with its three functions to `AppStack` (§6.3),
> and subscription-sync with its failure queue to `NotificationEngine` (§6.4, §7), and deployed them to dev (§10).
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
| Stacks | `StatefulStack` (Cognito, DynamoDB) and `AppStack` (everything else) per stage, plus an `AccountStack` deployed once (budget) |
| Cross-stack references | Typed stack props, one direction only (Stateful → App), weak references by default (`@aws-cdk/core:defaultCrossStackReferences: "weak"`) |
| Physical names | None hard-coded. Generated names reach Lambdas through environment variables. |
| Stateful protection | Termination protection on `StatefulStack`. `deletionProtection: true` and `RETAIN` on every table and the user pool. Tests lock their logical IDs. |
| Lambda | `NodejsFunction`, one shared `TennisFunction` construct: ARM64, Node.js 26, ESM + minify + source maps, AWS SDK bundled, JSON logs, explicit log group (1 month), X-Ray active |
| DynamoDB | `TableV2`, on-demand, AWS-owned key, PITR on UserPreferences only |
| Scheduling | **EventBridge Scheduler** (not an EventBridge Rule) in `Europe/London`, so the polling window and the 22:00 release follow British Summer Time |
| Queues | SSE-SQS, `enforceSSL`, visibility at least 6× the function timeout, `maxReceiveCount: 5`, DLQ alarms |
| Stream consumers | Source filter, bounded retries and record age, bisect on error, partial batch responses, SQS on-failure destination, iterator-age alarms |
| Auth | Cognito user pool on the Essentials plan (10,000 monthly active users free), email sign-in, an SPA client with no secret using SRP, token rotation and revocation, no `ALLOW_REFRESH_TOKEN_AUTH`. Dev's client also allows admin password auth, so the CLI can get a token (§6.2). |
| API | `HttpApi` L2, Cognito user-pool authorizer tied to the SPA client, explicit `$default` stage throttled to 2 requests a second (burst 10) with JSON access logs, CORS only for the stage's listed origins (§6.3) |
| Email | Import the existing SES identity, one configuration set, bounce and complaint events to the ops topic, `ses:SendEmail` scoped to the identity, configuration set and sender address |
| Region and hosting plan | `eu-west-2` (London) for everything except the CloudFront web ACL (us-east-1). CloudFront on the Free flat-rate plan. |
| Hosting | Private S3 bucket + CloudFront with origin access control (OAC), a CloudFront Function for SPA routes, `config.json` written at deploy time |
| Monitoring | 12 alarm metrics, 10 of them in the free tier, sent to one SNS email topic. The orchestrator gets a heartbeat alarm. |
| Cost guardrails | AWS Budget ($6/month, three alerts), API stage throttling, SQS `maxConcurrency`. No reserved concurrency. |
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
            SP["TennisProd-Stateful<br/>terminationProtection: true<br/>UserAuth, DataTables"]
            AP["TennisProd-App<br/>NotificationEngine, PreferencesApi,<br/>EmailSending, WebHosting, Monitoring"]
            SP -- "typed props<br/>(tables, userPool, client)" --> AP
        end
        subgraph DEV["Stage: dev"]
            SD["TennisDev-Stateful"]
            AD["TennisDev-App<br/>alarms off, DESTROY policies"]
            SD --> AD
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

**Environments.** Each stage has `env: { account, region }` written explicitly in `infrastructure/lib/config.ts`.
Using `CDK_DEFAULT_*` makes the synthesised template depend on whoever runs it, which CDK guidance says not to do for
production. Only `bin/app.ts` imports config values and passes them to `buildApp()` in `lib/app.ts`; files under
`lib/` may only `import type` from `config.ts`, and nothing under `lib/` reads `process.env`. `infrastructure/test/app.test.ts`
checks both rules.

**Stages.** Stack IDs carry a stage prefix (`TennisProd-…`), and the construct IDs inside them are the same across
stages. The stacks are plain `Stack`s, not `cdk.Stage`s, so CLI commands name them directly. The dev stage exists
(§14 item 4): same account and region as prod, `alarms: false` (alarms would double their cost), `retainData: false`, so
its tables use `DESTROY` and `TennisDev-Stateful` has no termination protection. `TennisAccount` uses the prod env.
Every stack is tagged `Project=tennis-notifier`, `ManagedBy=cdk` and `Stage=prod|dev|account` through its `tags` prop
(with `@aws-cdk/core:explicitStackTags`, `Tags.of(stack)` doesn't produce stack-level tags).

```ts
// infrastructure/lib/config.ts (illustrative)
export interface StageConfig {
  readonly stage: "prod" | "dev";
  readonly env: { readonly account: string; readonly region: string };
  readonly senderAddress: string;          // e.g. alerts@winseyjro.uk
  readonly sesIdentity: string;            // winseyjro.uk, already verified in `region`
  readonly opsEmail: string;               // alarm + budget notifications
  readonly alarms: boolean;
  readonly retainData: boolean;            // RETAIN + deletionProtection when true
  readonly siteOrigins: readonly string[]; // CORS allow-list (CloudFront URL, localhost in dev)
  readonly adminPasswordAuth: boolean;     // dev only: lets the CLI get a token (§6.2)
}
```

The built `StageConfig` holds `stage`, `env`, `alarms` and `retainData`, plus `siteOrigins` and `adminPasswordAuth`
since S07. Each later field is added by the spec that first uses it.

| Stage | `siteOrigins` | `adminPasswordAuth` |
|---|---|---|
| prod | `[]` | `false` |
| dev | `["http://localhost:5173"]` | `true` |

`http://localhost:5173` is Vite's default dev-server address, and S10's SPA uses Vite. Prod lists no origin, because
there is no prod site yet; S09 adds the CloudFront URL, which turns CORS on in prod (§6.3). Both are flags that the
constructs read instead of the stage name, like `alarms` and `retainData`. `app.test.ts` swaps their values between
the stages, so a value read from the wrong stage, or hard-coded in `lib/`, fails a test.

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
| Log groups | DESTROY | n/a | n/a | Retention-limited anyway |
| Web bucket | DESTROY + `autoDeleteObjects` | n/a | n/a | Rebuilt from git on every deploy |
| Queues, topics, schedules | default (DESTROY) | n/a | n/a | No durable state |

In the dev stage (`retainData: false`), every row uses DESTROY with no deletion protection. The four table rows are
built: CourtAvailability in S02, the other three in S04. The user pool row is built too (S07): `UserAuth` keys the
pool's `removalPolicy` and `DeletionProtection` off `retainData` in the same way, and `UserAuth.test.ts` checks all
four `retainData`/stage combinations. The SPA client has no retention policy in either stage, so CloudFormation's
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
| Bootstrap | eu-west-2 was already bootstrapped by the legacy app, so S01 upgraded it with `aws-vault exec tennis -- npx cdk bootstrap aws://711801599713/eu-west-2 --termination-protection`, run from `infrastructure/` with the pinned CLI | Default qualifier (`hnb659fds`). `CDKToolkit` is at bootstrap version 34 with termination protection on, and `FileAssetsBucketKmsKeyId` is `AWS_MANAGED_KEY` (no customer KMS key). Don't pass `--bootstrap-customer-key`, which adds a KMS key (~$1 a month). No permissions boundary needed for a single-person account. |

---

## 4. Constructs

```
infrastructure/
├── bin/app.ts                         # the only importer of config values; calls buildApp(new App(), stages)
├── lib/
│   ├── app.ts                         # buildApp(): creates the stacks, applies tags, RequireRetention and cdk-nag
│   ├── config.ts                      # StageConfig per stage (§2)
│   ├── stacks/
│   │   ├── StatefulStack.ts           # UserAuth + DataTables
│   │   ├── AppStack.ts                # NotificationEngine, PreferencesApi, EmailSending, WebHosting, Monitoring
│   │   └── AccountStack.ts            # CostGuardrails
│   ├── constructs/
│   │   ├── TennisFunction.ts          # shared Lambda defaults (§5)
│   │   ├── DataTables.ts              # four TableV2s (§6.1); S02 built CourtAvailability, S04 the other three
│   │   ├── UserAuth.ts                # user pool + SPA client (§6.2); built in S07
│   │   ├── PreferencesApi.ts          # HttpApi, authorizer, stage, three API functions (§6.3); built in S07
│   │   ├── NotificationEngine.ts      # schedules, queues, five engine functions, event sources (§6.4); S02 built the polling path, S07 subscription-sync
│   │   ├── EmailSending.ts            # identity import, configuration set, grantSend() helper (§6.5)
│   │   ├── WebHosting.ts              # bucket, distribution, routing function, deployment (§6.6)
│   │   ├── Monitoring.ts              # ops topic + alarms (§6.7)
│   │   └── CostGuardrails.ts          # CfnBudget (§6.8)
│   └── aspects/
│       └── RequireRetention.ts        # synth fails on a log group without retention or a table without RETAIN in prod
└── test/                              # one test file per construct (§9)
```

The wiring sits in `lib/app.ts` rather than in `bin/app.ts`, so the tests build exactly the app that `cdk synth`
produces. S01 built `config.ts`, `app.ts`, the three stacks (then empty), `TennisFunction` and `RequireRetention`.
S02 added `DataTables` (CourtAvailability only) to `StatefulStack` and `NotificationEngine` (one schedule, four
queues, the orchestrator, worker and stream-handler) to `AppStack`; `AccountStack` is still empty. S04 added
UserPreferences, CourtSubscription and NotificationHistory to `DataTables`. S05 added the second schedule,
`ReleaseWindow`, to `NotificationEngine`. S07 added `UserAuth` to `StatefulStack` after `DataTables`,
`PreferencesApi` to `AppStack` after `NotificationEngine`, and subscription-sync to `NotificationEngine` after its
schedules. Each was added after the existing constructs, so no existing construct ID or logical ID moved. The other
constructs arrive with the specs that use them.

Each construct takes its dependencies as typed, readonly props and exposes only what other constructs need, for
example `DataTables.userPreferences: ITableV2` and `EmailSending.grantSend(fn)`. Function permissions are granted
inside the construct that creates the function. That way the permissions in §7 sit next to the code they cover.

---

## 5. Lambda: the `TennisFunction` construct

All eight functions use one wrapper around `NodejsFunction`, so the defaults live in one place. CDK's property
injection feature can do the same job, but for eight functions a plain wrapper is easier to read.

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
  need (§7). S06 adds the notifier's and stream-handler's grants on them.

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
| `email` | `UserPoolEmail.withCognito()` (the Cognito default sender) for now | **Limit: 50 emails a day for the account**, which can't be raised. Move to `UserPoolEmail.withSES(...)` using the existing identity when sign-ups outgrow that. |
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
  Dev lists `http://localhost:5173` (§2). Prod lists none, so its API has no `CorsConfiguration` at all, because an
  empty allow-list in CloudFormation isn't useful; S09 adds the CloudFront URL. API Gateway answers preflight requests
  itself and ignores CORS headers returned by the Lambda.
- **Routes:** `GET /me/preferences`, `PUT /me/preferences` and `GET /me/notifications`, each with its own function,
  payload format 2.0 and the default authorizer, and no `$default` catch-all route. `/me` makes it plain that the path
  never names a user: the handlers take the user ID only from the token's `sub`.
- **Invoke permissions (S07 R4.8):** each function gets exactly one `AWS::Lambda::Permission`, whose `SourceArn` is
  its own route's ARN, `<api>/*/GET/me/preferences` and so on. The plan assumed `HttpLambdaIntegration`'s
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

| Function | Route | Timeout | Environment (besides the `TennisFunction` defaults) | Grant |
|---|---|---|---|---|
| `GetPreferences` | `GET /me/preferences` | 10 s | `USER_PREFERENCES_TABLE` | `dynamodb:GetItem` on UserPreferences (AP-09) |
| `PutPreferences` | `PUT /me/preferences` | 10 s | `USER_PREFERENCES_TABLE` | `dynamodb:UpdateItem` on UserPreferences (AP-10) |
| `ListNotifications` | `GET /me/notifications` | 10 s | `NOTIFICATION_HISTORY_TABLE` | `dynamodb:Query` on NotificationHistory (AP-11) |

- **One function per route** (S07 D8) gives each function a single grant (§7). A shared function would need all
  three actions on both tables.
- **Route paths** are literals in the construct. `PreferencesApi.test.ts` reads `ROUTES` from
  `packages/api-contracts/src/routes.ts` with the TypeScript parser and checks the route keys match, so the API and
  the SPA's contract can't drift apart. It also checks the throttle, the access-log keys, the issuer
  (`https://cognito-idp.eu-west-2.amazonaws.com/<pool ID>`), the audience (the client ID), CORS with and without
  origins, the three permission source ARNs and each role's exact statements.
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
  // 22:00 London is when Better releases the next day's slots, so poll again at 22:05.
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
| schedule DLQ | none (alarmed) | n/a | n/a | 14 days | n/a |
| stream on-failure × 2 | none (alarmed) | n/a | n/a | 14 days | n/a |

All queues use `encryption: QueueEncryption.SQS_MANAGED` (explicit, though it's the default) and `enforceSSL: true`
(default false). Lambda checks at creation time that the queue's visibility timeout isn't shorter than the function
timeout, and AWS recommends 6×. DLQ retention must be longer than the source queue's, because a message keeps its
original enqueue time when it moves to the DLQ.

**As built (S02, S05).** `CourtCheckQueue` (with `CourtCheckDlq`), `ScheduleDlq` and `StreamHandlerFailures` exist
with the values in the table. S07 added the second stream on-failure queue, `SyncFailures` (below); the
user-notification queue arrives in S06. Each of the five has SSE-SQS and exactly one queue policy, the TLS-only deny
that `enforceSSL` adds. S05 changed only the court-check
row: the worker timeout from 180 s to 30 s, and the visibility timeout from 1,080 s to 180 s. `maxReceiveCount` 5,
the 1-hour retention and the DLQ's 14 days are unchanged.

**Resolved in S05: a failing court check now reaches its DLQ (S02 design D29).** With S02's values a failed message
became visible again after the 1,080 s (18 minute) visibility timeout, so it was received at about 0, 18, 36 and
54 minutes, and the 1-hour retention deleted it before the 5th receive. It never moved to `CourtCheckDlq`, so alarm 3
(§6.7) couldn't see it. S05's values fit together:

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
(§10, S05 deploy notes), and the DLQ alarm arrives in S08. Until then a court check that keeps failing shows up in
the worker's `court check failed` error logs and as a message in `CourtCheckDlq`.

**SQS event sources.**

| Function | `SqsEventSource` props | Handler |
|---|---|---|
| worker | `batchSize: 1`, `reportBatchItemFailures: true`, `maxConcurrency: 2` | Powertools `BatchProcessor(EventType.SQS)`. `maxConcurrency` limits the load on the booking APIs and caps cost without reserved concurrency. |
| notifier | `batchSize: 10`, `reportBatchItemFailures: true`, `maxConcurrency: 2` | `processInParallel: false` while SES is in the sandbox, which allows 1 email per second |

The worker row is built (S02) and unchanged in S05. Its handler also passes `processInParallel: false`, so a batch
larger than 1 would still check courts one after another. Since S05 each check sends its 7 Better requests at once, so
`maxConcurrency: 2` allows up to 14 requests in flight against Better, where S02 had at most 2.

**Better load and unreleased dates (S02 design D32).** The worker fetches today plus the next 6 London dates. Before
Better's 22:00 release, the 7th date isn't bookable yet, and Better answers it with HTTP 422 and a non-empty
`errors.date` list (checked live on 2026-12-26). The Better client treats exactly that response as zero slots, so the
check carries on. Every other non-2xx, including a 422 without that shape, still fails the message. Without this
rule, every daytime run (07:00–21:45) would fail on date 7, and SQS would redeliver the message about 4 times, each
redelivery refetching all 7 dates from Better and multiplying the load.

**Better load per run (S05).** The catalogue holds three courts: `highbury-tennis`, `tennis-court-outdoor` and
`tufnell-park-tennis` (S05 design D3). The orchestrator queues one message per court, and each worker check fetches
its 7 dates in parallel, so every run makes 21 Better requests (7 dates × 3 courts). The mapping's `maxConcurrency: 2`
runs two checks at a time, so up to 14 requests are in flight at once; the third check starts when one of the first
two finishes. At 69 runs a day that is about 1,450 requests a day from the dev stage (S02: 14 a run, about 900 a day),
next to the legacy stack's 1,450 or so, which polls the same three courts. Nothing throttles the requests towards
Better. If Better throttles (429 or 503), those dates fail, the check finishes the other dates, the record fails, and
each retry refetches all 7 dates. A per-court concurrency limit inside the use case is the fix if that happens (S05
design, Risks), and S08's DLQ alarm will show it. From 27 Dec to 1 Jan Better listed no Tufnell Park sessions on any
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

`retryAttempts` and `maxRecordAge` both default to −1, meaning unlimited. Left like that, one bad record blocks its
shard until the 24-hour stream retention expires, and then it's lost silently. An SQS on-failure destination receives
only **metadata** (shard ID and sequence-number range), not the record itself. Recovering a record means reading it
back from the stream within 24 hours. An S3 failure destination keeps the full payload. The CDK class exists
(`S3OnFailureDestination` in `aws-lambda-event-sources`, §12 item 6), but subscription-sync doesn't use it (below).

The stream-handler column is built (S02) exactly as listed, on the CourtAvailability stream, with
`StreamHandlerFailures` as the on-failure queue. The mapping starts at `LATEST` when it is enabled, a minute or so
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
The `COURT_LIMIT` of 8 in `backend/src/config/courtLimit.ts` is the review gate: a unit test fails if `COURTS` holds
more than 8 courts, with a message that points here (S05 design D5). At 8 courts the 30 s bound is about 124,000 GB-seconds, still inside the free tier. At 137 courts (the
orchestrator's "Phase 1") it would cost about $0 at 5 s, but roughly $23 a month at the 30 s bound, over budget. Redo
this estimate before raising the limit. When the 9.4 Maximums are recorded, recompute this table from them: a
per-minute Maximum overstates the average check, so it gives a cautious figure.

### 6.5 EmailSending (AppStack)

- **Identity:** import the domain that's already verified, with
  `EmailIdentity.fromEmailIdentityName(this, 'Sender', config.sesIdentity)`. Creating it with `new EmailIdentity`
  would clash with the existing identity and take over its DNS and DKIM settings.
- **Configuration set:** one `ConfigurationSet`, with bounce and complaint events sent to the ops SNS topic
  (`addEventDestination('Reputation', { destination: EventDestination.snsTopic(opsTopic), events: [BOUNCE, COMPLAINT] })`).
  At tens of users, an email per bounce is the right amount of signal. Handling bounces automatically (pausing a user)
  is a later feature and would add a consumer here.
- **IAM:** under SESv2, `SendEmail` is authorised against the identity **and** the configuration set, so
  `grantSendEmail()` alone isn't enough. The construct exposes `grantSend(fn)`, which adds:
  `actions: ['ses:SendEmail']`, `resources: [identityArn, configurationSetArn]`,
  `conditions: { StringEquals: { 'ses:FromAddress': config.senderAddress } }`. This replaces today's
  `resources: ['*']` with `ses:FromAddress: '*'`, which restricts nothing.
- **SDK:** `@aws-sdk/client-sesv2` `SendEmailCommand` with `ConfigurationSetName`.
- **Sandbox:** SES sandbox status and identity verification are **per region**. Deploy to the region where
  `winseyjro.uk` is verified. In the sandbox, recipients must be verified, and sending is limited to 200 emails a day
  and 1 a second. Production access is requested with `aws sesv2 put-account-details`, and AWS replies within about
  96 hours.

### 6.6 WebHosting (AppStack)

| Part | Settings |
|---|---|
| `Bucket` | `blockPublicAccess: BLOCK_ALL`, `enforceSSL: true`, `minimumTLSVersion: 1.2`, `encryption: S3_MANAGED`, `versioned: false`, `removalPolicy: DESTROY`, `autoDeleteObjects: true`. **No** `websiteIndexDocument`, because a website-endpoint origin can't use OAC. |
| Origin | `S3BucketOrigin.withOriginAccessControl(bucket)`. CDK writes a bucket policy limited to this distribution's ARN. OAI is legacy. |
| `Distribution` | `defaultRootObject: 'index.html'`, `viewerProtocolPolicy: REDIRECT_TO_HTTPS`, `httpVersion: HTTP2_AND_3`. Leave `priceClass` unset unless the Free plan accepts one **(verify)**. On pay-as-you-go, `PRICE_CLASS_100` would be the choice. |
| SPA routing | A CloudFront Function (`FunctionRuntime.JS_2_0`, viewer request) rewrites paths with no file extension to `/index.html`. Missing assets and `config.json` still return a real 404, which custom error responses mapping 403/404 to `index.html` would hide. The Free plan includes CloudFront Functions. |
| Headers | The managed `ResponseHeadersPolicy.SECURITY_HEADERS` policy (HSTS, nosniff, `X-Frame-Options: SAMEORIGIN`, referrer policy). The Free plan only allows custom response-headers policies on Business tier and above, so this assumes managed policies are allowed on Free **(verify)**. The CSP goes in a `<meta http-equiv="Content-Security-Policy">` tag in `index.html`, with `connect-src` limited to the API and `cognito-idp.eu-west-2.amazonaws.com`. A meta-tag CSP can't set `frame-ancestors`, so clickjacking protection relies on `X-Frame-Options`. |
| WAF | The Free plan includes a web ACL with up to 5 rules, and **the distribution must have one associated**. A CloudFront web ACL lives in us-east-1. Decide while building whether the plan subscription creates and manages it, or whether CDK does through a small us-east-1 stack and `webAclId` **(verify)**. |
| Deploy | Two `BucketDeployment`s, both with `prune: false`; with pruning on, each would delete the other's files. (1) Hashed assets with `max-age=31536000, immutable`. (2) `index.html` plus `Source.jsonData('config.json', { apiUrl, userPoolId, userPoolClientId, region })` with `no-cache`, invalidating only `/index.html` and `/config.json`. Each deployment gets an explicit `logGroup`, since its custom-resource Lambda otherwise keeps logs forever. |
| Domain | Start on `*.cloudfront.net`. A custom domain later needs an ACM certificate **in us-east-1**: a small certificate stack with `crossRegionReferences: true` and bootstrapping in us-east-1. A Route 53 hosted zone costs about $0.50 a month. |

`config.json` holds only public values: the API URL, the user pool ID and the client ID. The SPA reads it at start-up,
so the frontend build doesn't depend on stack outputs.

**Pricing plan: CloudFront Free flat-rate plan (decided).**
- **What it gives:** $0 a month with no overage charges. It includes 1 million requests, 100 GB of transfer, WAF
  (5 rules), DDoS protection, CloudFront Functions and a TLS certificate.
- **Constraints to handle:**
  - The subscription is made through the console, CLI or PricingPlanManager API, so it's outside CloudFormation. It
    becomes a one-off manual step in the deploy runbook, done after the first deploy of `WebHosting`.
  - Accounts on the AWS *Free Tier account plan* aren't eligible, so check this account's plan first **(verify)**.
  - The account is limited to 3 Free plans: prod uses one, and a dev distribution would use a second.
- **If the account isn't eligible:** fall back to pay-as-you-go without WAF (pennies a month). Switch to a custom
  response-headers policy with a full CSP, and suppress cdk-nag CFR2.

WAF on pay-as-you-go (about $5 per web ACL plus $1 per rule a month) would break the budget, so WAF is used only
through the Free plan.

### 6.7 Monitoring (AppStack)

- **Ops topic:** one `sns.Topic` with an `EmailSubscription(config.opsEmail)` (confirm the email link once). It's left
  unencrypted, because CloudWatch alarms can't publish to a topic encrypted with the AWS-managed `aws/sns` key, and a
  customer-managed key costs about $1 a month **(verify)**.
- Each alarm calls `addAlarmAction(new SnsAction(topic))` and `addOkAction(...)`.

| # | Alarm | Metric (CDK) | Condition | Missing data |
|---|---|---|---|---|
| 1 | Any Lambda error | `Function.metricAllErrors()` (one metric for every function in the region) | Sum ≥ 1 in 15 min | not breaching |
| 2 | Any Lambda throttle | `Function.metricAllThrottles()` | Sum ≥ 1 in 5 min | not breaching |
| 3–6 | DLQ not empty | `metricApproximateNumberOfMessagesVisible()` on court-check DLQ, user-notification DLQ, stream-handler failures, sync failures | Max ≥ 1 in 5 min | not breaching |
| 7 | Slot stream falling behind | stream-handler `IteratorAge` | Max > 10 min for 2 × 5 min | not breaching |
| 8 | Preferences stream falling behind | subscription-sync `IteratorAge` | Max > 30 min | not breaching |
| 9 | **Polling stopped (heartbeat)** | orchestrator `metricInvocations()` | Sum < 1 in 30 min | **breaching** |
| 10 | API errors | `httpApi.metricServerError()` | Sum ≥ 1 in 5 min | not breaching |
| 11–12 | Email reputation | `AWS/SES` `Reputation.BounceRate` / `Reputation.ComplaintRate` **(verify names)** | ≥ 4% / ≥ 0.1% over 1 h | not breaching |

- **Why DLQ alarms matter most:** with partial batch responses, a record that fails is reported back to Lambda instead
  of raising an error. So it **doesn't count in the `Errors` metric**. The DLQ alarms are what catch those failures.
- **Heartbeat at night:** the schedule doesn't run between 23:45 and 07:00, so the heartbeat would fire every night.
  Options: a 9-hour period overnight, or a metric-math expression that ignores the overnight window. Pick one at build time.
- **Bounce threshold:** SES advises keeping bounces below 2%. With tens of users, a single bounce swings the rate a lot, hence 4%.
- **Cost:** 12 alarm metrics, against 10 free, is about $0.20 a month. Composite alarms ($0.50 each) are skipped,
  because every alarm goes to the same inbox anyway. Dashboards are skipped too; the console's built-in views are enough.
- **Dev stage:** alarms are off (`config.alarms`).

### 6.8 CostGuardrails (AccountStack)

- **Budget:** `CfnBudget` with `budgetType: 'COST'`, `timeUnit: 'MONTHLY'`, `budgetLimit: { amount: 6, unit: 'USD' }`
  (about £5). Three email notifications: actual over 50%, actual over 80%, forecast over 100%. Budgets without actions
  are free. The budget covers the **whole account**, not just resources tagged with the project, because some charges
  (data transfer, parts of CloudWatch) aren't tagged. Budgets refresh up to three times a day, so alerts lag spending.
  The Budgets API is global, served from us-east-1. Check that it deploys from the stack's region **(verify)**.
- **Throttles that cap runaway cost:** HTTP API stage throttling (§6.3) and SQS `maxConcurrency` (§6.4). Stream
  concurrency is already limited to shards × parallelization factor.
- **Optional:** Cost Anomaly Detection with an AWS-managed monitor. It needs about 10 days of history per service, so
  it's a backup to the budget, not a replacement.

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
| notifier | UserPreferences: `GetItem`. CourtAvailability: `Query`. NotificationHistory: `Query`, `PutItem` | `ses:SendEmail` (identity + configuration set, `ses:FromAddress` condition) |
| subscription-sync | CourtSubscription: `BatchWriteItem`; index `SubscriptionsByUser`: `Query` | none. **No write access to UserPreferences**, so a stream loop is impossible. |
| get-preferences | UserPreferences: `GetItem` | none |
| put-preferences | UserPreferences: `UpdateItem` | none |
| list-notifications | NotificationHistory: `Query` | none |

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
there was no `AWS::Lambda::Permission`; S07 added the API's three (below). Three results differ from what the S02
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
| subscription-sync | X-Ray write on `*`; `dynamodb:BatchWriteItem` on the CourtSubscription table ARN; `dynamodb:Query` on `<CourtSubscription ARN>/index/SubscriptionsByUser`; `dynamodb:DescribeStream`, `GetRecords`, `GetShardIterator` and `ListStreams` on the UserPreferences stream ARN (from `DynamoEventSource`); `sqs:GetQueueAttributes`, `GetQueueUrl` and `SendMessage` on `SyncFailures` (from `SqsDlq`) |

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

**Confused-deputy protection.** Each API Gateway invoke permission has a `SourceArn` naming its API, method and path
(§6.3), and CDK sets `sourceArn` on the OAC bucket policy. The scheduler role's trust policy has both `aws:SourceAccount` and
`aws:SourceArn` (the default schedule group) conditions (§6.4, §12 item 5).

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
| L1 | Latest Lambda runtime | **Comply** (Node 26) |
| SQS3 / SQS4 | DLQ / TLS enforced | **Comply.** SQS3 is acknowledged on the schedule DLQ and the two stream on-failure queues (`SyncFailures` since S07): cdk-nag 3.1.0 treats a queue as a DLQ only when a redrive policy or a Lambda `DeadLetterConfig` points at it, and these queues are themselves failure destinations. |
| S1 | S3 access logs | Suppress: the bucket holds public assets, and the CloudFront access logs are also skipped |
| S2 / S10 | Public access block / TLS enforced | **Comply** |
| CFR1 | Geo restriction | Suppress: users are in the UK, and blocking by country adds nothing here |
| CFR2 | WAF | **Comply** through the Free plan's included web ACL (§6.6). If the web ACL is managed by the plan rather than CDK, suppress with that reason. |
| CFR3 | CloudFront access logs | Suppress for cost and noise |
| CFR4 | Outdated TLS with the default certificate | Suppress until there's a custom domain |
| CFR7 | OAC | **Comply** |

**Acknowledgements as built (S02, S04, S07).** Each has a written reason in the code, and
`NotificationEngine.test.ts`, `DataTables.test.ts` and `UserAuth.test.ts` check the list is exactly this, with each
ID once per construct:

| Construct | ID | Reason, in short |
|---|---|---|
| Each `TennisFunction` role (orchestrator, worker, stream-handler; S07: subscription-sync, get-preferences, put-preferences, list-notifications) | `AwsSolutions-IAM4[Policy::arn:<AWS::Partition>:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole]` | AWS-maintained, grants only the log actions |
| Each `TennisFunction` role's `DefaultPolicy` | `AwsSolutions-IAM5[Resource::*]` | X-Ray write actions have no resource-level permissions |
| `DataTables/CourtAvailability` | `AwsSolutions-DDB3` | The next poll rebuilds the table; doesn't fire in cdk-nag 3.1.0 (§6.1) |
| `DataTables/CourtSubscription` (S04) | `AwsSolutions-DDB3` | Derived from UserPreferences, which has PITR; subscription-sync can rebuild every row |
| `DataTables/NotificationHistory` (S04) | `AwsSolutions-DDB3` | 90-day log; losing it at worst sends each user one repeat email |
| `NotificationEngine/ScheduleDlq`, `NotificationEngine/StreamHandlerFailures`, `NotificationEngine/SyncFailures` (S07) | `AwsSolutions-SQS3` | Each is itself a failure destination; `SyncFailures` is the subscription-sync mapping's |
| `NotificationEngine/SchedulerRole/DefaultPolicy` | `AwsSolutions-IAM5[Resource::<{orchestrator logical ID}.Arn>:*]` | `LambdaInvoke` always grants through `fn.grantInvoke`, which adds `<ARN>:*`; that only matches versions and aliases of the one function |
| `UserAuth/UserPool` (S07) | `AwsSolutions-COG2` | MFA is optional with TOTP only; the pool guards notification preferences, not money or sensitive data, so required MFA adds sign-up friction for little gain |
| `UserAuth/UserPool` (S07) | `AwsSolutions-COG8` | Plus's threat protection has no free tier and would cost more than the whole app |

S07 added 11 acknowledgements per stage, 22 in all: COG2 and COG8 on the pool, SQS3 on `SyncFailures`, and IAM4 plus
IAM5 on each of the four new functions. The 24 that both stages held before S07 are unchanged. APIG1 and APIG4
needed none, because the API complies. `NotificationEngine.test.ts` compares only the acknowledgements under
`NotificationEngine/`, because the API functions sit in `PreferencesApi`. Their two acknowledgements come from
`TennisFunction` itself, which `TennisFunction.test.ts` checks, and `nag.test.ts` checks that the whole app
synthesises with no finding.

The ID with the orchestrator's logical ID is built in code with `Stack.getLogicalId`, so it follows the function's
construct path. The S02 design also expected an `AwsSolutions-IAM5[Resource::*]` acknowledgement for
`dynamodb:ListStreams` on the stream-handler policy. It isn't needed, because `ListStreams` lands on the stream ARN
(§7), so `TennisFunction` needs no reason prop. `npm run synth` with these acknowledgements gives a
`validation-report.json` with no plugin reports.

The same rule applies to lint suppressions: one line, with a reason. `NotificationEngine` takes `config` as a prop
that nothing on the S02 path reads, so `awscdk/no-unused-props` is disabled on its constructor with a comment. The
prop stays because it is part of the construct's interface and S08 reads `config.alarms` there. S07's `UserAuth`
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
| Hosting | OAC present, bucket blocks public access, policy limited to the distribution |
| Alarms | Count and names when `alarms: true`; none in dev |
| cdk-nag | The test synthesises with the checks and expects no errors |
| Bundles | `bundles.test.ts` (S02) builds every function with local esbuild, imports each `index.mjs` in a child Node process with dummy env values and no network access, and checks it exports a `handler`. It also invokes the stream-handler bundle with a stream fixture. This is what would catch a bundle that needs the `createRequire` banner (§12 item 2). S07 added the four new bundles and two invokes that need no network: get-preferences with a claim-less event (401), and subscription-sync with one undecodable record (`FullBatchFailureError`, §6.4). |
| Snapshot | One per stack, as a safety net for unexpected changes. Not a substitute for the assertions above. |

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
| Diff | `aws-vault exec tennis -- npx cdk diff TennisProd-Stateful TennisProd-App` | Stop if a stateful resource shows `[-]` or "requires replacement" |
| Deploy (dev) | `aws-vault exec tennis -- npx cdk deploy TennisDev-Stateful TennisDev-App` | First run in S01 with the empty stacks: both reached `CREATE_COMPLETE`. S02 deployed the table and the engine, S04 the three new tables, S05 the polling changes, and S07 the user pool, the API and subscription-sync: both stacks reached `UPDATE_COMPLETE` each time (below). |
| Deploy | `aws-vault exec tennis -- npx cdk deploy TennisProd-Stateful TennisProd-App` | Run by the user only |
| Dev loop | `aws-vault exec tennis -- npx cdk watch TennisDev-App` or `deploy --hotswap-fallback` | **Dev stage only.** Hotswap creates drift on purpose, and `cdk deploy --revert-drift` fixes it. Never use hotswap or `--express` against prod. |
| Drift check | `aws-vault exec tennis -- npx cdk drift TennisProd-Stateful --fail` | After any console change |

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
    `CourtCheckDlq`; then purge the DLQ. One such message was already sent at 21:03 London on 2026-12-27
    (`MessageId` `c75b1f3b-27f6-46ff-b0b3-96e378ad7021`), but its failure lines and its arrival in the DLQ weren't
    recorded. It may still be in `CourtCheckDlq` (14 days from the send, so until about 2027-01-10), and the worker
    logs keep its failure lines for a month. Read the DLQ count before sending another message, because the check
    expects exactly 1 before the purge.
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
| Lambda | $0 | At 3 courts the worker uses about 7,800 GB-seconds a month at the design's 5 s estimate and at most about 46,600 if every check hit the 30 s timeout, inside the 400,000 free (§6.4 cost flag, an estimate until the S05 `Duration` measurement). The orchestrator's ~2,100 invocations a month are inside the 1 million free, and so are S07's ~3,150 API and sync invocations. |
| DynamoDB | < $0.50 | On-demand, small items; PITR on a table of a few KB. S07's API and sync add a few hundred reads and writes a month at 10 users (under $0.01); a full replacement of one user's rows at the cap of 50 is about 100 write units. |
| Cognito (Essentials) | $0 | 10,000 monthly active users free, then $0.015 each; both pools together have about 20. The default sender's emails cost nothing. |
| HTTP API | ~$0.003 | About 3,000 requests a month at $1 per million. The 12-month free tier applies only to new accounts, so it doesn't apply here. |
| EventBridge Scheduler | $0 | 14 million free |
| SQS | $0–$0.30 | 1 million requests free, shared with the legacy stack's queues. Idle polling by event source mappings uses most of it (below). |
| SES | ~$0.10 | $0.10 per 1,000 emails |
| CloudFront + WAF | $0 | Free flat-rate plan, no overage charges (§6.6) |
| S3 | ~$0 | A few MB of SPA assets. Invalidations: first 1,000 paths a month free. |
| CloudWatch | ~$0.20 | 12 alarm metrics (10 free). Logs within 5 GB. X-Ray within 100,000 traces. |
| Budgets | $0 | No actions |
| **Total** | **≈ $1 a month** | |

**SQS idle polling.** An SQS event source mapping keeps long-polling its queue even when the queue is empty. When
traffic is low, Lambda scales back to a few pollers, as few as 2
([SQS scaling](https://docs.aws.amazon.com/lambda/latest/dg/services-sqs-scaling.html)). With 20-second long polls,
that comes to roughly hundreds of thousands of `ReceiveMessage` requests a month per mapped queue, whether or not any
message arrives. The account's 1 million free requests are shared with the legacy stack's two queues. In the S02 dev
stage only `CourtCheckQueue` has a mapping. The failure queues (four since S07 added `SyncFailures`) have no
consumer, and DynamoDB stream polling by Lambda is free, so subscription-sync adds no idle polling. The dev stage's estimate stays at about $0–$0.30 a month. Check Cost Explorer for SQS a week after
the S02 deploy (from 2027-01-02) and record the real figure here. Each later queue with a mapping (user-notification
in S06) adds its own idle polling.

**Better load (S05).** Better's API is free to call, so the load costs nothing in AWS, but it is the main external
effect of polling. Each run makes 21 requests (7 dates × 3 courts), with up to 14 in flight at once (2 workers × 7
parallel dates). At 69 runs a day the dev stage makes about 1,450 requests a day, the same as the legacy stack. A
prod deploy alongside both would add about 1,450 more until the legacy stack is removed (cut-over, §10). Nothing
throttles the requests; §6.4 describes what happens if Better throttles.

**Auth and API (S07).** At 10 users, S07 adds about $0.01 a month: about 3,000 API requests ($0.003), their access-log
lines and traces inside the free tiers, a few hundred DynamoDB reads and writes, and no Cognito charge. `SyncFailures`
has no consumer, so it costs nothing. Normal use is effectively $0, and the total above doesn't change.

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

**Things that would break the £5 budget, each kept out or gated:**
- **Abuse through open sign-up** (above): accepted, bounded only by the API stage throttle, with S08's budget alerts
  as the backstop.
- **Worker duration at many courts** (§6.4): S05 fetches the 7 dates in parallel. On the estimate, about 25 courts
  fit the free tier at 256 MB even if every check ran to the 30 s timeout, and about 150 at 5 s a check. `COURT_LIMIT`
  (8) fails a unit test before the catalogue can grow past it; redo the estimate, from measured `Duration` Maximums,
  before raising it.
- **WAF on pay-as-you-go** (~$5+ a month).
- **GuardDuty** (unpredictable).
- **Cognito Plus**.
- **Customer-managed KMS keys** (~$1 each a month).
- **Contributor Insights**.
- **A Route 53 hosted zone** ($0.50).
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
9. Whether `CfnBudget` deploys from a eu-west region.
10. `TableV2` synthesises `AWS::DynamoDB::GlobalTable`, which the logical-ID tests depend on. **Confirmed (S02):**
    aws-cdk-lib 2.279.0 emits `AWS::DynamoDB::GlobalTable` with one replica in the stack region. CourtAvailability's
    logical ID is `DataTablesCourtAvailabilityDAB38167` in both Stateful stacks (§6.1).
11. Whether refresh-token rotation works with the Amplify JS refresh flow. **Handed to S10 (S07 design D5):** the
    client has rotation on and no `ALLOW_REFRESH_TOKEN_AUTH`, so the SPA must refresh through
    `GetTokensFromRefreshToken` (§6.2). S10 checks whether Amplify JS does; if it can't, rotation can be turned off
    with an update.
12. Whether `table.grant()` on a table with a GSI adds `index/*` resources. If it does, use hand-written statements for CourtSubscription.
    **Partly settled (S02):** on CourtAvailability, which has no GSI, `table.grant(fn, "dynamodb:Query",
    "dynamodb:PutItem")` gives exactly those actions on the table ARN, with no `index/*` resource. The GSI case is
    still open: S04 created CourtSubscription with the `SubscriptionsByUser` GSI but granted nothing on it, so
    whichever of S06 (stream-handler, AP-04) and S07 (subscription-sync, AP-12 and AP-13) grants on CourtSubscription
    first settles it. **Settled (S07):** yes. In aws-cdk-lib 2.279.0, `TableV2.grant` adds `<table ARN>/index/*`
    whenever the table has an index. Subscription-sync therefore has two hand-written statements: `BatchWriteItem` on
    the table ARN and `Query` on `<table ARN>/index/SubscriptionsByUser` (§7, S07 design D18). S06's stream-handler
    grant on CourtSubscription (AP-04, a `Query` on the table) has to be hand-written for the same reason.
13. CloudFront Free plan details:
    - whether this account is eligible (it must not be on the AWS Free Tier account plan);
    - whether managed response-headers policies and `priceClass` are allowed on the plan;
    - how the required web ACL is created and associated (by the plan subscription, or by CDK in us-east-1);
    - whether the subscription has a CloudFormation resource yet.
14. Whether `winseyjro.uk` is verified in SES in eu-west-2, and what the account's SES sandbox status is there.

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
- Cognito: [feature plans](https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-sign-in-feature-plans.html), [email](https://docs.aws.amazon.com/cognito/latest/developerguide/user-pool-email.html), [settings you can't change](https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pool-updating.html), [refresh tokens and rotation](https://docs.aws.amazon.com/cognito/latest/developerguide/amazon-cognito-user-pools-using-the-refresh-token.html)
- API Gateway: [JWT authorizers](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-jwt-authorizer.html), [CORS](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-cors.html), [throttling](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-throttling.html)
- SES: [IAM](https://docs.aws.amazon.com/ses/latest/dg/control-user-access.html), [SESv2 authorization](https://docs.aws.amazon.com/service-authorization/latest/reference/list_amazonsimpleemailservicev2.html), [production access](https://docs.aws.amazon.com/ses/latest/dg/request-production-access.html)
- CloudFront: [OAC](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/private-content-restricting-access-to-s3.html), [flat-rate plans](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/flat-rate-pricing-plan.html)

**Pricing:** [Lambda](https://aws.amazon.com/lambda/pricing/), [CloudWatch](https://aws.amazon.com/cloudwatch/pricing/), [Cognito](https://aws.amazon.com/cognito/pricing/), [API Gateway](https://aws.amazon.com/api-gateway/pricing/), [Budgets](https://aws.amazon.com/aws-cost-management/aws-budgets/pricing/), [GuardDuty](https://aws.amazon.com/guardduty/pricing/)

**Powertools for AWS Lambda (TypeScript):** [Batch Processing](https://docs.aws.amazon.com/powertools/typescript/latest/features/batch/), [HTTP Event Handler](https://docs.aws.amazon.com/powertools/typescript/latest/features/event-handler/http/)

---

## 14. Infrastructure decisions

**Decided (December 2026):**

1. **Region: `eu-west-2` (London)** for every stage. SES sandbox status and identity verification are per region, so
   check that `winseyjro.uk` is verified in eu-west-2, and request SES production access there. The only exception is
   the CloudFront web ACL, which AWS requires in us-east-1 (§6.6).
2. **Runtime: Node.js 26** (`Runtime.NODEJS_26_X`), which satisfies cdk-nag L1.
3. **CloudFront: Free flat-rate plan,** with the managed security-headers policy and a CSP `<meta>` tag (§6.6).
4. **Dev stage: exists (S01).** `TennisDev-Stateful` and `TennisDev-App` use the same account and region as prod, with
   `alarms: false` to stay in budget and `retainData: false` (DESTROY, no termination protection). Both were deployed
   empty in S01. The implementation plan
   ([`docs/development/SPEC_IMPLEMENTATION_PLAN.md`](../development/SPEC_IMPLEMENTATION_PLAN.md)) relies on it, because
   it's the stage that later specs deploy to first. A dev distribution will use one of the account's 3 Free plans.
