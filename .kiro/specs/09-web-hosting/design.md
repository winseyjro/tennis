# Design Document: 09-web-hosting

## Overview

S09 puts a static site in front of the API: a private S3 bucket served by CloudFront on the project domain, with a
placeholder `index.html` that S10's React app replaces. After S09:

1. **Two new us-east-1 stacks (D1–D5).** `TennisDev-Edge` and `TennisProd-Edge` each hold the stage's ACM
   certificate (DNS-validated in the imported `courtping.net` zone) and its CloudFront web ACL, the two resources
   that AWS requires in us-east-1. Each App stack reads both values through CDK's weak cross-stack references, which
   in aws-cdk-lib 2.279.0 become `Fn::GetStackOutput` with a `Region`: no SSM parameters and no custom resources.
2. **`WebHosting` in each App stack (D6–D15).** A private bucket with origin access control (OAC, read and list), a
   CloudFront distribution on `dev.courtping.net` (dev) or `courtping.net` (prod, plus a `www.courtping.net`
   redirect, Q1), TLS 1.2 minimum with the stage's certificate, the web ACL, a CloudFront Function that sends every path with no
   file extension to `/index.html`, the managed security-headers policy, Route 53 alias records, and two bucket
   deployments: hashed assets cached for a year, and `index.html` plus `config.json` (API URL, user pool ID, client ID,
   region) with `no-cache`, written at deploy time.
3. **The CloudFront Free plan (D6, Q4).** aws-cdk-lib 2.279.0 now ships `AWS::PricingPlanManager::Subscription`, and
   pre-check (b) found the type in eu-west-2. The App stack subscribes its own distribution and web ACL to the Free
   tier in the same deploy, so the web ACL is never billed on pay-as-you-go for longer than the deploy takes, and
   `cdk destroy` cancels the plan before it deletes the distribution. The plan's original manual CLI step isn't
   needed.
4. **CORS (D14).** Each stage's `siteOrigins` gains its site's origin: `https://dev.courtping.net` and
   `https://courtping.net`. That turns CORS on in prod for the first time. No `*.cloudfront.net` origin is added.
5. **Evidence and docs.** You bootstrap us-east-1, deploy the three dev stacks, and record curl results for a deep
   link (200, `index.html` with the CSP), a missing asset (404) and a direct bucket request (403), plus the Free plan
   subscription's state. The close-out settles INFRASTRUCTURE.md §12 item 13 and adds the Free plan step to the deploy
   runbook (INFRASTRUCTURE.md §10 and README.md, D18).

No backend code changes. The Stateful stacks don't change. In the existing App resources, only the HTTP API's CORS
allow-list changes. Nothing S06 created under `mail.courtping.net` or `mail.dev.courtping.net` is touched.

Gate-1 questions Q1–Q7 were answered on 2026-12-29: you accepted every recommendation, so D1–D7 are confirmed. The
answers are at the end ("Gate 1 questions (answered)"), and the pre-check results that Q5 asked for are under
"Confirmed facts" and in deploy evidence step 1.

## Scope

- **Infrastructure, new:** `lib/stacks/EdgeStack.ts` (per-stage us-east-1 stack), `lib/constructs/SiteEdge.ts`
  (certificate and web ACL), `lib/constructs/WebHosting.ts` (bucket, OAC, routing function, distribution, records,
  deployments, Free plan subscription), `lib/constructs/webContent.ts` (pure functions: the routing function's
  source, the CSP, the rendered `index.html`, the `config.json` object).
- **Infrastructure, changed:** `lib/config.ts` (`siteDomain`, `siteWwwRedirect`, new `siteOrigins` values),
  `lib/app.ts` (creates the Edge stacks, `StageStacks.edge`, the App → Edge dependency), `lib/stacks/AppStack.ts`
  (`edge` prop, creates `WebHosting`), `lib/constructs/PreferencesApi.ts` (exposes `apiEndpoint`, no resource change),
  `infrastructure/jest.config.mjs` (the fast-check transform the root config already has, D17).
- **Site placeholder:** `infrastructure/site/index.html` (template with the CSP `<meta>` placeholder) and
  `infrastructure/site/assets/placeholder.css`.
- **Tests:** new `SiteEdge.test.ts`, `WebHosting.test.ts`, `webContent.test.ts`, `webContent.property.test.ts`; the
  changes listed in "Existing tests that change"; two new snapshots.
- **Deploy (user-run):** read-only checks (run at gate 1, 2026-12-29), the us-east-1 CDK bootstrap, then
  `TennisDev-Stateful`, `TennisDev-Edge` and `TennisDev-App`.
- **Close-out:** INFRASTRUCTURE.md (§1, §2, §4, §6.3, §6.6, §8, §9, §10, §11, §12 item 13, §14), README.md,
  SPEC_IMPLEMENTATION_PLAN.md. The build-order change (S09, S10, S08, S11) was already made when this spec was created.

## Out of scope

- **The React app** (S10). S09's page is a placeholder. S10 replaces `infrastructure/site/` with its build output and
  keeps the CSP placeholder in its `index.html` (hand-off).
- **Alarms and the budget** (S08, now after S10). S09 adds no alarm and doesn't depend on any. `Monitoring/OpsTopic`
  is S06's and isn't touched.
- **The prod deploy** (S11). The prod Edge and App templates are built and tested here; `TennisProd-Edge`,
  `TennisProd-App` and the prod Free plan subscription are created by S11's deploy.
- **Attaching the hosted zone to a plan** (D19). The plan can cover the zone's $0.50 a month; S11 decides whether to
  attach it to prod's plan.
- **Apex mail hardening** (`v=spf1 -all`, DMARC `p=reject` on `courtping.net`; S06's hand-off to S11). S09 adds A
  and AAAA records on the apex, which don't conflict with those TXT records.
- **CloudFront and WAF access logs, geo restriction, a rate-based WAF rule.** Access logs aren't in the Free tier;
  the other two are possible on Free but not needed at this scale (CFR1, CFR3 acknowledgements).
- **Putting the API behind CloudFront** (a `/me/*` behaviour). The plan keeps the API on its own URL with CORS.
- **Root `SPEC.md` and `ARCHITECTURE.md`**, as in S05 to S07.

## Must not change

| Item | Rule | How it's checked |
|---|---|---|
| Backend | No file under `backend/`, `packages/` or `scripts/` changes | `git diff --stat main -- backend packages scripts` is empty |
| API CORS | `siteOrigins` changes only by adding each stage's site origin; dev keeps `http://localhost:5173`. No other `PreferencesApi` setting or resource changes | `config.test.ts`; `PreferencesApi.test.ts` unchanged; App snapshot diff shows only `CorsConfiguration` on `PreferencesApi76527AEA` among existing resources |
| Stateful stacks | No change at all: no resource, output or parameter added, changed or removed | Both Stateful snapshot entries equal `main` |
| Existing App resources | Unchanged except the API's `CorsConfiguration`; every existing logical ID and type kept; no `S3Key` changes | App snapshot diff; `NotificationEngine.test.ts` S05/S06/S07 lock cases |
| Mail records | No record created, changed or deleted under `mail.courtping.net` or `mail.dev.courtping.net`; `SendingDomain` untouched | `WebHosting.test.ts` and `SiteEdge.test.ts` record-name checks; `git diff --stat main -- infrastructure/lib/constructs/SendingDomain.ts` empty; evidence step 7 |
| Hosted zone | Imported by `hostedZone`, never created, changed or deleted by CloudFormation; no `AWS::Route53::HostedZone` anywhere | `app.test.ts` resource lists; construct tests |
| Domain names in code | The site names are config values; no file under `infrastructure/lib/` other than `config.ts` names the zone, a site or a mail identity | S06's R10.8 source scan, unchanged, covers the new files |
| `TennisAccount` | Unchanged | Snapshot equals `main` |
| Monitoring and email | `Monitoring`, `EmailSending`, `NotificationEngine` untouched | `git diff --stat main` on their files is empty |
| Legacy stack, `legacy/`, `har/`, `docs/reference/`, root `SPEC.md`, `ARCHITECTURE.md` | Untouched | `git diff --stat` |

## References

- [SPEC_IMPLEMENTATION_PLAN.md](../../../docs/development/SPEC_IMPLEMENTATION_PLAN.md): §1 (build order, updated
  2026-12-28), §2 (what every spec has), §3 S09 (scope, key criteria, deploy) and the S06 and S07 hand-offs to S09.
- [INFRASTRUCTURE.md](../../../docs/architecture/INFRASTRUCTURE.md): §2 (stacks, weak references, `StageConfig`,
  `HOSTED_ZONE`, the `courtping.net` name plan, removal policies), §3 (bootstrap), §4 (construct layout), §6.3 (CORS),
  §6.6 (`WebHosting`, the Free plan), §8 (cdk-nag, CFR1–CFR4, S1), §9 (hosting tests), §10 (deploy), §11 (cost),
  §12 item 13, §14 items 1 and 3.
- [06-matching-and-notification design](../06-matching-and-notification/design.md): Q11, D36–D40 (the project domain,
  `HOSTED_ZONE`, `hostedZone` as a `StageConfig` field, the R10.8 source scan).
- [07-auth-and-preferences-api design](../07-auth-and-preferences-api/design.md): D21 (CORS from `siteOrigins`),
  D24 (no `CfnOutput`s for IDs); this document's format.
- AWS documentation, paraphrased:
  - [CloudFront flat-rate pricing plans](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/flat-rate-pricing-plan.html):
    each plan covers one distribution and up to one apex domain; Free includes managed (not custom) response headers
    policies, default (not custom) caching rules, 5 cache behaviours, 5 WAF rules, CloudFront Functions, a free TLS
    certificate and OAC, but no access logs; a web ACL must stay associated while the distribution is on a plan;
    CloudFront Functions and web ACLs on a plan can't be shared with another distribution; accounts on the AWS Free
    Tier aren't eligible; an account can hold 3 Free plans; a subscribed distribution can't be deleted until the plan
    is cancelled, and Free plans cancel immediately; usage over the allowance is never billed.
  - [`AWS::PricingPlanManager::Subscription`](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-pricingplanmanager-subscription.html):
    `PlanFamily` `CloudFront`, `PlanTier` `FREE`, `ResourceArns` with the distribution ARN and a `CLOUDFRONT`-scope
    web ACL ARN (optionally a hosted zone); Free subscriptions activate at once, paid ones wait in `PENDING_APPROVAL`
    and CloudFormation never approves them; the tier can't change in a stack update.
  - [Getting started with the PricingPlanManager API](https://docs.aws.amazon.com/PricingPlanManager/latest/UserGuide/getting-started-pricingplanmanager-api.html):
    the API is served in us-east-1; the web ACL must exist first and the API doesn't create one; the console's
    one-click protection uses `AWSManagedRulesCommonRuleSet`, `AWSManagedRulesAmazonIpReputationList` and
    `AWSManagedRulesKnownBadInputsRuleSet`; a change syncs in about 2–5 minutes.
  - [`Fn::GetStackOutput`](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/intrinsic-function-reference-getstackoutput.html):
    supports cross-Region references through its `Region` parameter, is a weak reference resolved at create or update
    time, and replaces CDK's older `crossRegionReferences` custom resources.
  - [Managed response headers policies](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/using-managed-response-headers-policies.html):
    `SecurityHeadersPolicy` (`67f7725c-6f97-4210-82d7-5512b31e9d03`) adds `Referrer-Policy:
    strict-origin-when-cross-origin`, `Strict-Transport-Security: max-age=31536000`, `X-Content-Type-Options: nosniff`
    (always), `X-Frame-Options: SAMEORIGIN` and `X-XSS-Protection: 1; mode=block`.
  - [S3 GetObject](https://docs.aws.amazon.com/AmazonS3/latest/API/API_GetObject.html): a missing key gives 404 only
    when the caller has `s3:ListBucket`, and 403 otherwise.
  - [AWS Free Tier `get-account-plan-state`](https://docs.aws.amazon.com/cli/latest/reference/freetier/get-account-plan-state.html):
    returns `accountPlanType` `FREE` or `PAID`.
  - [Route 53 pricing](https://aws.amazon.com/route53/pricing/): alias queries to a CloudFront distribution are free.

## Confirmed facts

Checked on branch `spec/09-web-hosting` (`main` at `54ad189`, after S06 merged) and in the installed packages on
2026-12-29. A scratch app outside the repository (`/tmp/s09-probe`, deleted afterwards) synthesised a candidate
layout with the repository's `cdk.json` context and cdk-nag 3.1.0, with no AWS credentials.

- **Versions.** aws-cdk-lib 2.279.0, the CDK CLI 2.1152.0, cdk-nag 3.1.0, fast-check 5.0.1 (root devDependency).
- **The Free plan has a CloudFormation resource.** aws-cdk-lib 2.279.0 has `aws-pricingplanmanager` with
  `CfnSubscription` (`planFamily`, `planTier`, `resourceArns`, `usageLevel`). AWS announced CloudFormation and CDK
  support for flat-rate plans in September 2026. This answers INFRASTRUCTURE.md §12 item 13's last sub-question.
  Whether the resource type is registered in eu-west-2 isn't in the docs: the PricingPlanManager API is in us-east-1,
  and the docs' CloudFormation example is deployed in us-east-1 because of the web ACL. Pre-check (b), which you ran
  on 2026-12-29, found it registered in eu-west-2 (`PUBLIC`, `FULLY_MUTABLE`), so D6 holds with no fallback.
- **Pre-checks (you ran evidence step 1 on 2026-12-29, Q5).**
  - (a) `freetier get-account-plan-state`: `accountPlanType` `PAID`, `accountPlanStatus` `ACTIVE`, remaining credits
    0 USD. The account is eligible for flat-rate plans.
  - (b) `describe-type AWS::PricingPlanManager::Subscription` in eu-west-2: `PUBLIC`, `FULLY_MUTABLE`. D6 holds; the
    Q4 fallback isn't built.
  - (c) `pricing-plan-manager list-subscriptions` in us-east-1: `[]`. No plan exists, so dev's is the account's first
    of 3 Free plans.
  - (d) `describe-stacks CDKToolkit` in us-east-1: "Stack with id CDKToolkit does not exist". us-east-1 isn't
    bootstrapped, so evidence step 2 is a USER-RUN step before the first deploy.
  - (e) Records in zone `Z06216701Z8B7HOAH2L28`: `courtping.net.` `NS` and `SOA`; `_dmarc.mail.dev.courtping.net.`
    `TXT`; three `…._domainkey.mail.dev.courtping.net.` `CNAME`s; `bounce.mail.dev.courtping.net.` `MX` and `TXT`.
    Nothing on `courtping.net.` or `dev.courtping.net.` besides `NS` and `SOA`, as expected: S06's six dev mail
    records and nothing else.
  - (f) `wafv2 list-web-acls --scope CLOUDFRONT` in us-east-1: none. No web ACL is billing yet.
  - (g) `cloudfront list-distributions`: `null`. No distribution exists, so no `CNAMEAlreadyExists` is possible.
  - Still not settleable from the docs: whether two plans in one account may use the same apex domain (Risks; S11
    finds out when it subscribes prod).
- **Cross-region references need no custom resources.** With `@aws-cdk/core:defaultCrossStackReferences: "weak"`
  (already in `cdk.json`), a eu-west-2 stack that reads a us-east-1 stack's certificate ARN and web ACL ARN gets
  `{"Fn::GetStackOutput": {"StackName": "<edge stack>", "Region": "us-east-1", "OutputName": "PublishOutput…"}}`, and
  the producer gets one plain output per value. The templates were identical with and without
  `crossRegionReferences: true` on the stacks, and neither held `Custom::CrossRegionExportWriter`/`Reader`, an SSM
  parameter or a Lambda. In `core/lib/private/refs.js`, the weak branch for a different producer region calls
  `createGetStackOutput` and `addStackDependency`; only strong references use the SSM path. So INFRASTRUCTURE.md
  §6.6's "certificate stack with `crossRegionReferences: true`" isn't needed (D2).
- **The certificate validates itself in the imported zone.** `Certificate` with `CertificateValidation.fromDns(zone)`
  on `HostedZone.fromPublicHostedZoneAttributes` synthesises `DomainValidationOptions: [{ DomainName, HostedZoneId:
  "Z06216701Z8B7HOAH2L28" }]`, `ValidationMethod: DNS`, and no record set: ACM and CloudFormation write the
  validation CNAMEs. The deploy waits until the certificate is issued.
- **CFR4 complies with a custom certificate.** cdk-nag 3.1.0's `AwsSolutions-CFR4`
  (`CloudFrontDistributionHttpsViewerNoOutdatedSSL`) fails when the viewer certificate is CloudFront's default, the
  support method is missing or `vip`, or the minimum protocol is `SSLv3`, `TLSv1` or `TLSv1_2016`. With
  `certificate`, `domainNames` and `minimumProtocolVersion: TLS_V1_2_2021`, the distribution synthesises
  `AcmCertificateArn`, `SslSupportMethod: sni-only` and `MinimumProtocolVersion: TLSv1.2_2021`, and no CFR4 finding
  is reported. CFR2 (WAF) complies with `webAclId` set, CFR7 (OAC) complies, and the Edge stack has no finding at all.
- **cdk-nag findings for the candidate App layout.** `AwsSolutions-S1` (bucket access logs), `AwsSolutions-CFR1`
  (warning, geo restriction), `AwsSolutions-CFR3` (distribution access logs), and on the bucket deployments' shared
  handler (`Custom::CDKBucketDeployment8693BB64968944B69AAFB0CC9EB8756C`, created at stack scope): `IAM4`
  (`AWSLambdaBasicExecutionRole`), eight `IAM5` findings (`Action::s3:GetBucket*`, `Action::s3:GetObject*`,
  `Action::s3:List*`, `Action::s3:Abort*`, `Action::s3:DeleteObject*`,
  `Resource::arn:aws:s3:::cdk-hnb659fds-assets-<account>-<region>/*`, `Resource::<bucket logical ID.Arn>/*`,
  `Resource::*` for `cloudfront:CreateInvalidation` and `GetInvalidation`) and `L1` (the handler runs
  `nodejs24.x`). Plus the CDK annotation `@aws-cdk/aws-cloudfront-origins:listBucketSecurityRisk` (warning) on the
  origin. With these 14 acknowledged through `Validations.of(...).acknowledge`, both stacks synthesised with no
  message of any level, so `cdk synth --strict` passes (D16).
- **The two bucket deployments share one handler and one log group.** `BucketDeployment`'s singleton UUID depends
  only on `memoryLimit`, `ephemeralStorageSize`, `vpc` and `securityGroups`, not on `logGroup`. In the probe the
  second deployment's `logGroup` was silently ignored and left an unused log group. So both deployments get the same
  `LogGroup` object (D11).
- **`autoDeleteObjects` adds a Lambda whose log group never expires.** `Custom::S3AutoDeleteObjects` is a
  `CustomResourceProvider` (`nodejs24.x`, a raw `AWS::Lambda::Function` with no `LoggingConfig`).
  `CustomResourceProviderOptions` has no log-group option, so Lambda creates `/aws/lambda/<name>` with no retention.
  `RequireRetention` checks only `CfnLogGroup`s, so it can't see this, and cdk-nag doesn't report the raw function
  either (Q6, D10).
- **OAC with list access.** `S3BucketOrigin.withOriginAccessControl(bucket, { originAccessLevels: [READ, LIST] })`
  writes one bucket-policy statement: `s3:GetObject` and `s3:ListBucket` on the bucket and `bucket/*`, principal
  `cloudfront.amazonaws.com`, `StringEquals AWS:SourceArn` this distribution's ARN. The bucket's `enforceSSL` and
  `minimumTLSVersion: 1.2` add the two deny statements.
- **Managed policy IDs.** The L2 distribution's default cache policy is the managed `CachingOptimized`
  (`658327ea-f89d-4fab-a63d-7e88639e58f6`), and `ResponseHeadersPolicy.SECURITY_HEADERS` synthesises
  `67f7725c-6f97-4210-82d7-5512b31e9d03`. Neither creates a resource, which suits the Free tier's "managed only".
- **Alias records.** `ARecord`/`AaaaRecord` with `CloudFrontTarget` synthesise an `AliasTarget` of the distribution's
  `DomainName` and the `AWSCloudFrontPartitionHostedZoneIdMap` mapping, in the given zone, with the literal name and a
  trailing dot (for example `dev.courtping.net.`).
- **Deploy-time values in `config.json` and `index.html`.** `Source.jsonData` and `Source.data` with a value from
  another stack (the user pool ID) and from the same stack (the API's `ApiEndpoint`) render as `SourceMarkers`
  entries whose values are `Fn::GetStackOutput` and `Fn::GetAtt`, as direct property values, which
  `Fn::GetStackOutput` supports. `jsonData` sets `jsonEscape: true`.
- **No new Stateful output.** `config.json` needs the pool `Ref` and the SPA client `Ref`, which the Stateful stacks
  already publish for the S07 authorizer; the API endpoint is in the App stack.
- **Web ACL and function names.** `CfnWebACL`'s `name` is optional, so no physical name is set. `cloudfront.Function`
  generates its name from the region and the construct path.
- **`.gitignore` ignores `*.js` and `dist/`.** The CloudFront Function's source can't be a committed `.js` file, so a
  TypeScript module builds it as a string (D9), and the placeholder's asset is a `.css` file.
- **The infrastructure Jest config doesn't transform fast-check.** `infrastructure/jest.config.mjs` has no
  `transformIgnorePatterns` exception, and fast-check 5 ships only ESM; the root config's transform for it is copied
  (D17). No existing test pins either Jest config's text.
- **Existing tests this touches.** `app.test.ts` expects exactly five stacks, an App stack that depends only on its
  Stateful stack, and per-kind resource lists; `NotificationEngine.test.ts` expects every `Fn::GetStackOutput` in an
  App template to name its own Stateful stack; `config.test.ts` pins `siteOrigins` (prod `[]`, dev
  `["http://localhost:5173"]`); `snapshot.test.ts` lists five stacks; `DataTables.test.ts` builds an `AppStack`
  directly. See "Existing tests that change".
- **No deploy runbook file.** S00 (deferred) was to add `.kiro/steering/deploy-runbook.md`; it doesn't exist. The
  deploy steps live in INFRASTRUCTURE.md §10 and README.md's "Bootstrap and deploy (user-run)" (D18).
- **Test tooling.** As in S06: ts-jest in `infrastructure/` doesn't type-check, so each infrastructure sub-task also
  runs `npx tsc -p infrastructure`; snapshot diffs are read with `git diff --patience`.

## Architecture

### After S09

```mermaid
flowchart TB
    subgraph R53["Route 53 (global): imported zone courtping.net (Z06216701Z8B7HOAH2L28)"]
        ALIAS["A + AAAA alias<br/>dev.courtping.net (dev)<br/>courtping.net, www (prod)"]
        VAL["_… CNAMEs<br/>(written by ACM)"]
        MAIL["mail.* records (S06, untouched)"]
    end
    subgraph USE1["us-east-1"]
        subgraph EDGE["TennisDev-Edge / TennisProd-Edge"]
            CERT["SiteEdge/Certificate<br/>ACM, DNS-validated"]
            ACL["SiteEdge/WebAcl<br/>CLOUDFRONT scope, 3 managed rule groups"]
        end
    end
    subgraph EUW2["eu-west-2"]
        subgraph STATEFUL["TennisDev-Stateful (unchanged)"]
            POOL["UserAuth: pool + SPA client"]
        end
        subgraph APP["TennisDev-App"]
            API["PreferencesApi<br/>CORS: siteOrigins"]
            subgraph WH["WebHosting"]
                BUCKET["Bucket (private, SSE-S3)"]
                FN["Routing (CloudFront Function)"]
                DIST["Distribution<br/>TLSv1.2_2021, HTTP/2+3"]
                DEP["AssetsDeployment + EntryDeployment<br/>(shared handler, DeployLogs)"]
                PLAN["FreePlan (PricingPlanManager)"]
            end
        end
    end
    CERT -- "Fn::GetStackOutput (Region us-east-1)" --> DIST
    ACL -- "Fn::GetStackOutput (Region us-east-1)" --> DIST
    ACL --> PLAN
    DIST --> PLAN
    POOL -- "Fn::GetStackOutput" --> DEP
    API -- "ApiEndpoint" --> DEP
    DIST -- "OAC (read + list)" --> BUCKET
    FN --> DIST
    ALIAS --> DIST
    CERT -.-> VAL
```

Stack dependencies after S09: `<prefix>-App` depends on `<prefix>-Stateful` and `<prefix>-Edge`; nothing depends on
the App stack; the Edge stack depends on nothing. `cdk deploy TennisDev-Stateful TennisDev-Edge TennisDev-App` deploys
them in that order.

### A deep link (the key criterion "no file extension serves `index.html`")

```mermaid
sequenceDiagram
    participant B as Browser
    participant CF as CloudFront (edge)
    participant W as Web ACL
    participant F as Routing function
    participant S3 as Bucket (OAC)
    B->>CF: GET https://dev.courtping.net/preferences
    CF->>W: inspect (3 managed rule groups)
    W-->>CF: allow
    CF->>F: viewer request, uri /preferences
    F-->>CF: uri /index.html (last segment has no ".")
    Note over CF: cache key is the rewritten URI, so every deep link shares /index.html's cache entry
    CF->>S3: GET /index.html (SigV4, OAC), on a cache miss
    S3-->>CF: 200, Cache-Control no-cache
    CF-->>B: 200 index.html + SecurityHeadersPolicy headers
```

### A missing asset and a direct bucket request

```mermaid
sequenceDiagram
    participant B as Browser
    participant CF as CloudFront
    participant F as Routing function
    participant S3 as Bucket
    B->>CF: GET /assets/missing-0000.css
    CF->>F: viewer request
    F-->>CF: unchanged (last segment has a ".")
    CF->>S3: GET /assets/missing-0000.css (OAC)
    S3-->>CF: 404 NoSuchKey (the distribution has s3:ListBucket)
    CF-->>B: 404 (no custom error response hides it)
    B->>S3: GET https://<bucket>.s3.eu-west-2.amazonaws.com/index.html
    S3-->>B: 403 AccessDenied (Block Public Access; policy allows only cloudfront.amazonaws.com from this distribution)
```

### A `www` request (prod, Q1)

```mermaid
sequenceDiagram
    participant B as Browser
    participant CF as CloudFront
    participant F as Routing function
    B->>CF: GET https://www.courtping.net/preferences?x=1
    CF->>F: viewer request, host www.courtping.net
    F-->>CF: 301, Location https://courtping.net/preferences (path kept, query dropped, D9)
    CF-->>B: 301
```

### One deploy (dev)

```mermaid
sequenceDiagram
    participant U as You (aws-vault exec tennis --)
    participant E as TennisDev-Edge (us-east-1)
    participant A as TennisDev-App (eu-west-2)
    participant ACM as ACM
    participant PPM as PricingPlanManager
    U->>E: cdk deploy (after Stateful, unchanged)
    E->>ACM: request certificate dev.courtping.net, DNS validation in the zone
    ACM-->>E: ISSUED (minutes)
    E->>E: create web ACL (billed pay-as-you-go from here)
    U->>A: cdk deploy (reads Edge outputs through Fn::GetStackOutput)
    A->>A: bucket, OAC, function, distribution (minutes), alias records
    A->>A: AssetsDeployment, then EntryDeployment (index.html, config.json, invalidation)
    A->>PPM: FreePlan: CloudFront FREE, [distribution ARN, web ACL ARN]
    PPM-->>A: ACTIVE (the web ACL is now covered by the plan)
```

## Components and Interfaces

### `StageConfig` (`lib/config.ts`)

Two new fields and new `siteOrigins` values. Both stages keep `hostedZone: HOSTED_ZONE`; the site names are config
values, so S06's source scan keeps them out of every other file under `lib/`.

```typescript
export interface StageConfig {
  // … existing fields unchanged …
  /** CORS allow-list for the API (S07). Includes this stage's site origin, https://<siteDomain> (S09 D14). */
  readonly siteOrigins: readonly string[];
  /** The stage's website name in hostedZone: the zone apex in prod, dev.<zone> in dev (S06 Q11, S09). */
  readonly siteDomain: string;
  /** When true, www.<siteDomain> is a second name on the certificate and distribution that 301s to siteDomain (Q1). */
  readonly siteWwwRedirect: boolean;
}
```

| Stage | `siteDomain` | `siteWwwRedirect` (Q1) | `siteOrigins` |
|---|---|---|---|
| prod | `courtping.net` | `true` | `["https://courtping.net"]` |
| dev | `dev.courtping.net` | `false` | `["http://localhost:5173", "https://dev.courtping.net"]` |

Rules checked by `config.test.ts` (each with a failing example): `siteDomain` is `hostedZone.zoneName` or a subdomain
of it; it isn't `sesIdentity`, `mail.<zone>` or a name under any stage's `sesIdentity`; the two stages' `siteDomain`s
differ; `siteOrigins` contains `https://<siteDomain>` exactly once and every entry is an origin (scheme, host, optional
port, no path); `siteWwwRedirect` is `true` only when `siteDomain` is the zone apex (a `www.dev.` name is pointless).

### `EdgeStack` and `SiteEdge` (us-east-1, D1, D3–D5)

```typescript
// lib/stacks/EdgeStack.ts
/** CloudFront reads ACM certificates and CLOUDFRONT-scope web ACLs only from us-east-1; not a stage setting. */
export const CLOUDFRONT_REGION = "us-east-1";

export interface EdgeStackProps extends StackProps {
  readonly config: StageConfig;
}

/** The stage's us-east-1 resources, read by its App stack through weak references (Fn::GetStackOutput). */
export interface SiteEdgeOutputs {
  readonly certificate: ICertificate;
  readonly webAclArn: string;
}

export class EdgeStack extends Stack {
  readonly edge: SiteEdgeOutputs;
  // super(scope, id, { ...stackProps, env: { account: config.env.account, region: CLOUDFRONT_REGION },
  //   terminationProtection: config.retainData });
  // new SiteEdge(this, "SiteEdge", { config })
}

// lib/constructs/SiteEdge.ts
export interface SiteEdgeProps {
  readonly config: StageConfig;
}
export class SiteEdge extends Construct {
  readonly certificate: ICertificate; // SiteEdge/Certificate
  readonly webAclArn: string;         // SiteEdge/WebAcl attrArn
}
```

| Child | Settings |
|---|---|
| `Zone` | `PublicHostedZone.fromPublicHostedZoneAttributes(config.hostedZone)`; creates nothing |
| `Certificate` | `acm.Certificate`: `domainName: config.siteDomain`; `subjectAlternativeNames: ["www." + siteDomain]` only when `siteWwwRedirect`; `validation: CertificateValidation.fromDns(zone)`; no `certificateName`, default key algorithm (RSA 2048), transparency logging on (the default). Removal policy `RETAIN` when `retainData`, else `DESTROY` (Q3) |
| `WebAcl` | `wafv2.CfnWebACL`: `scope: CLOUDFRONT`; `defaultAction: { allow: {} }`; no `name`; `visibilityConfig` with metrics and sampled requests on; rules, each `overrideAction: { none: {} }` and its own visibility config: priority 0 `AWS-AWSManagedRulesCommonRuleSet`, 1 `AWS-AWSManagedRulesAmazonIpReputationList`, 2 `AWS-AWSManagedRulesKnownBadInputsRuleSet` (vendor `AWS`). Removal policy `DESTROY` in both stages (D5) |

Two outputs per Edge stack, created by CDK for the weak references (the certificate's `Ref` and the web ACL's `Arn`).
No other output.

### `WebHosting` (AppStack, D6–D15)

```typescript
export interface WebHostingProps {
  readonly config: StageConfig;
  /** From the stage's Edge stack (us-east-1). */
  readonly certificate: ICertificate;
  readonly webAclArn: string;
  /** PreferencesApi.apiEndpoint: https://<api id>.execute-api.<region>.amazonaws.com */
  readonly apiEndpoint: string;
  readonly userPool: IUserPool;
  readonly spaClient: IUserPoolClient;
  /** Directory with index.html (the template) and assets/; S09's placeholder, S10's build output later. */
  readonly siteDirectory: string;
}
export class WebHosting extends Construct {
  readonly distributionDomainName: string; // for the evidence steps only; no output is created (S07 D24)
}
```

| Child (construct ID) | Settings |
|---|---|
| `Zone` | imported, as in `SiteEdge` |
| `Bucket` | `blockPublicAccess: BLOCK_ALL`, `enforceSSL: true`, `minimumTLSVersion: 1.2`, `encryption: S3_MANAGED`, `versioned: false`, `removalPolicy: DESTROY`, **no** `autoDeleteObjects` (Q6), no website configuration, no name |
| `Routing` | `cloudfront.Function`, `runtime: JS_2_0`, `code: FunctionCode.fromInline(routingFunctionCode({ canonicalHost: siteDomain, redirectHosts }))`, where `redirectHosts` is `["www." + siteDomain]` when `siteWwwRedirect`, else `[]` |
| `Distribution` | `defaultBehavior`: origin `S3BucketOrigin.withOriginAccessControl(bucket, { originAccessLevels: [READ, LIST] })`, `viewerProtocolPolicy: REDIRECT_TO_HTTPS`, default cache policy (managed `CachingOptimized`), `responseHeadersPolicy: SECURITY_HEADERS`, `functionAssociations: [{ function: routing, eventType: VIEWER_REQUEST }]`; `defaultRootObject: "index.html"`; `domainNames: [siteDomain, …redirectHosts]`; `certificate`; `minimumProtocolVersion: TLS_V1_2_2021`; `httpVersion: HTTP2_AND_3`; IPv6 on (default); `webAclId`; no `priceClass`, no `errorResponses`, no `enableLogging`, no extra behaviours |
| `SiteA`, `SiteAaaa` | `ARecord`/`AaaaRecord`, `recordName: siteDomain`, alias to the distribution |
| `WwwA`, `WwwAaaa` | Only when `siteWwwRedirect`: the same for `www.<siteDomain>` |
| `DeployLogs` | `LogGroup`, 1 month, `DESTROY`; passed to both deployments |
| `AssetsDeployment` | `Source.asset(<siteDirectory>/assets)`, `destinationKeyPrefix: "assets/"`, `prune: false`, `cacheControl: ["public, max-age=31536000, immutable"]`, `logGroup: DeployLogs`, no distribution |
| `EntryDeployment` | `Source.data("index.html", renderIndexHtml(template, contentSecurityPolicy({ apiOrigin: apiEndpoint, region })))` and `Source.jsonData("config.json", siteConfig(...))`; `prune: false`; `cacheControl: [CacheControl.noCache()]`; `distribution`, `distributionPaths: ["/index.html", "/config.json"]`; `logGroup: DeployLogs`; `node.addDependency(AssetsDeployment)` |
| `FreePlan` | `pricingplanmanager.CfnSubscription`: `planFamily: "CloudFront"`, `planTier: "FREE"`, `resourceArns: [distribution.distributionArn, webAclArn]`, no `usageLevel` (Q4) |

The construct path `WebHosting/…` is part of every logical ID. The IDs are captured at the first synthesis and pinned
in `WebHosting.test.ts`. A renamed `Distribution` would create a second distribution, which would then fail with
`CNAMEAlreadyExists` on the alias while the old one holds it.

### `webContent.ts` (pure functions)

```typescript
export interface RoutingOptions {
  /** The name every redirect points at, the stage's siteDomain. */
  readonly canonicalHost: string;
  /** Hosts that get a 301 to canonicalHost: ["www.<siteDomain>"] or []. Lower case. */
  readonly redirectHosts: readonly string[];
}
/** JavaScript source for a CloudFront Functions (cloudfront-js-2.0) viewer-request handler. */
export function routingFunctionCode(options: RoutingOptions): string;

export interface CspOptions {
  /** The API's origin, a deploy-time token in the stack (PreferencesApi.apiEndpoint). */
  readonly apiOrigin: string;
  /** The user pool's region, for https://cognito-idp.<region>.amazonaws.com. */
  readonly region: string;
}
/** The Content-Security-Policy value for the <meta> tag. */
export function contentSecurityPolicy(options: CspOptions): string;

/** Replaces the single {{CONTENT_SECURITY_POLICY}} placeholder in the template with the policy, attribute-escaped. */
export function renderIndexHtml(template: string, policy: string): string;

export interface SiteConfig {
  readonly apiUrl: string;
  readonly userPoolId: string;
  readonly userPoolClientId: string;
  readonly region: string;
}
/** The config.json body: exactly these four public values. */
export function siteConfig(values: SiteConfig): SiteConfig;
```

### `AppStack`, `buildApp` and `PreferencesApi`

- `buildApp()` creates, per stage, `<prefix>-Stateful`, then `<prefix>-Edge` (`env: { account: config.env.account,
  region: CLOUDFRONT_REGION }`, the stage's tags, `terminationProtection: config.retainData`, `RequireRetention` with
  `retainData`), then `<prefix>-App` with the new prop `edge: edgeStack.edge`, and adds
  `appStack.addStackDependency(edgeStack)` next to the existing Stateful dependency. `StageStacks` gains
  `readonly edge: EdgeStack`.
- `AppStack` creates `WebHosting` (construct ID `WebHosting`) after `PreferencesApi`, with `siteDirectory`
  `path.join(__dirname, "..", "..", "site")`.
- `PreferencesApi` gains `readonly apiEndpoint: string` (`api.apiEndpoint`). No resource changes; the CORS
  allow-list already comes from `siteOrigins`.

## Data Models

### `config.json` (public values only, INFRASTRUCTURE.md §6.6)

```json
{
  "apiUrl": "https://pxdmgzhg42.execute-api.eu-west-2.amazonaws.com",
  "userPoolId": "eu-west-2_hHAKjxxDr",
  "userPoolClientId": "1leqn50rieaqguluotski84j2a",
  "region": "eu-west-2"
}
```

The dev values shown are S07's deployed IDs. Prod's are created by S11's deploy.

### Content-Security-Policy (D12)

```
default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self';
connect-src 'self' <apiOrigin> https://cognito-idp.<region>.amazonaws.com; base-uri 'self'; form-action 'self';
object-src 'none'; upgrade-insecure-requests
```

One line in the attribute, directives in this order, separated by `; `. A `<meta>` CSP can't carry
`frame-ancestors`, so framing is covered by the managed policy's `X-Frame-Options: SAMEORIGIN`. S10 may widen
`style-src` or `img-src` if its libraries need it; `connect-src` stays limited to the site, the API and Cognito.

### `infrastructure/site/index.html` (template)

```html
<!doctype html>
<html lang="en-GB">
  <head>
    <meta charset="utf-8" />
    <meta http-equiv="Content-Security-Policy" content="{{CONTENT_SECURITY_POLICY}}" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>CourtPing</title>
    <link rel="stylesheet" href="/assets/placeholder.css" />
  </head>
  <body>
    <main><h1>CourtPing</h1><p>Coming soon.</p></main>
  </body>
</html>
```

The CSP `<meta>` is the first element after `charset`, so it applies before anything else loads.

### Response headers and cache settings

| Path | Object `Cache-Control` | Edge caching (CachingOptimized: min 1 s, default 1 day, max 1 year) |
|---|---|---|
| `/assets/*` | `public, max-age=31536000, immutable` | up to 1 year |
| `/index.html`, `/config.json` | `no-cache` | about 1 s, and invalidated on every deploy |
| any extensionless path | served as `/index.html` | shares `/index.html`'s entry |

Every response also gets the five `SecurityHeadersPolicy` headers.

### Infrastructure values

| Construct path | Type | Notes |
|---|---|---|
| `<prefix>-Edge/SiteEdge/Certificate` | `AWS::CertificateManager::Certificate` | `Retain` in prod, `Delete` in dev |
| `<prefix>-Edge/SiteEdge/WebAcl` | `AWS::WAFv2::WebACL` | `Delete` in both |
| `<prefix>-App/WebHosting/Bucket` (+ `Policy`) | `AWS::S3::Bucket`, `AWS::S3::BucketPolicy` | |
| `<prefix>-App/WebHosting/Distribution` (+ `Origin1/S3OriginAccessControl`) | `AWS::CloudFront::Distribution`, `AWS::CloudFront::OriginAccessControl` | |
| `<prefix>-App/WebHosting/Routing` | `AWS::CloudFront::Function` | |
| `<prefix>-App/WebHosting/SiteA`, `SiteAaaa` (+ `WwwA`, `WwwAaaa` in prod) | `AWS::Route53::RecordSet` | |
| `<prefix>-App/WebHosting/DeployLogs` | `AWS::Logs::LogGroup` | 1 month |
| `<prefix>-App/WebHosting/AssetsDeployment`, `EntryDeployment` | `Custom::CDKBucketDeployment` | |
| `<prefix>-App/Custom::CDKBucketDeployment8693BB64968944B69AAFB0CC9EB8756C` (+ `ServiceRole`, `DefaultPolicy`) | `AWS::Lambda::Function`, `AWS::IAM::Role`, `AWS::IAM::Policy` | CDK's shared handler at stack scope: `nodejs24.x`, 128 MB, 900 s, logging to `DeployLogs`, no layer (`@aws-cdk/aws-s3-deployment:modernResource` is on) |
| `<prefix>-App/WebHosting/FreePlan` | `AWS::PricingPlanManager::Subscription` | Q4 |

So each Edge stack holds 2 resources besides `AWS::CDK::Metadata`. Each App stack gains 14 in dev and 16 in prod
(the `www` pair), and changes only `PreferencesApi76527AEA`'s `CorsConfiguration`. The exact lists are captured at
the first synthesis and recorded in the task.

## Key Functions with Formal Specifications

### `routingFunctionCode(options)` and the generated `handler(event)`

```typescript
function routingFunctionCode({ canonicalHost, redirectHosts }: RoutingOptions): string {
  return [
    `var CANONICAL_HOST = ${JSON.stringify(canonicalHost)};`,
    `var REDIRECT_HOSTS = ${JSON.stringify(redirectHosts)};`,
    "function handler(event) {",
    "  var request = event.request;",
    "  var host = request.headers.host ? request.headers.host.value.toLowerCase() : '';",
    "  if (REDIRECT_HOSTS.indexOf(host) !== -1) {",
    "    return { statusCode: 301, statusDescription: 'Moved Permanently',",
    "      headers: { location: { value: 'https://' + CANONICAL_HOST + request.uri } } };",
    "  }",
    "  var last = request.uri.substring(request.uri.lastIndexOf('/') + 1);",
    "  if (last.indexOf('.') === -1) request.uri = '/index.html';",
    "  return request;",
    "}",
  ].join("\n");
}
```

(The sketch ran in a Node `vm` context with CloudFront-shaped events: `/preferences` and `/` became `/index.html`,
`/assets/a.css` and `/config.json` passed through unchanged, and host `WWW.courtping.net` got a 301 to
`https://courtping.net/x/y`. It is 576 bytes; CloudFront Functions allow 10 KB.)

**Preconditions:** `canonicalHost` is a lower-case DNS name with no scheme, port or path; every `redirectHosts` entry
is lower case and differs from `canonicalHost`. The event is a CloudFront Functions viewer-request event whose
`request.uri` starts with `/`.

**Postconditions:**
- The result is a string that defines a global `handler` and nothing else that the runtime calls; it uses only
  syntax and built-ins of `cloudfront-js-2.0` (no `import`, `require`, network or timers).
- `handler` returns a 301 response exactly when the lower-cased `host` header is in `redirectHosts`; its `location` is
  `https://<canonicalHost><uri>` (the query string is dropped, D9) and the response has no body.
- Otherwise it returns the same request object, with `uri` set to `/index.html` exactly when the URI's last segment
  (after the last `/`) has no `.`, and every other field (method, query string, headers, cookies) unchanged.
- `handler` doesn't throw for any URI or a missing `host` header.

**Loop invariants:** none (no loops).

### `contentSecurityPolicy(options)` and `renderIndexHtml(template, policy)`

```typescript
const COGNITO = (region: string): string => `https://cognito-idp.${region}.amazonaws.com`;

function contentSecurityPolicy({ apiOrigin, region }: CspOptions): string {
  return [
    "default-src 'self'", "script-src 'self'", "style-src 'self'", "img-src 'self' data:", "font-src 'self'",
    `connect-src 'self' ${apiOrigin} ${COGNITO(region)}`,
    "base-uri 'self'", "form-action 'self'", "object-src 'none'", "upgrade-insecure-requests",
  ].join("; ");
}

const PLACEHOLDER = "{{CONTENT_SECURITY_POLICY}}";
function renderIndexHtml(template: string, policy: string): string {
  const parts = template.split(PLACEHOLDER);
  if (parts.length !== 2) throw new Error(`index.html must hold ${PLACEHOLDER} exactly once`);
  return parts.join(policy.replaceAll("&", "&amp;").replaceAll('"', "&quot;"));
}
```

**Preconditions:** `apiOrigin` is an `https://` origin or a CDK token string; `region` is a region name. The template
holds the placeholder exactly once, inside a double-quoted attribute.

**Postconditions:** the policy has exactly the ten directives above, in order, and `connect-src` names exactly
`'self'`, `apiOrigin` and the Cognito endpoint. The rendered HTML equals the template with only the placeholder
replaced; a template with zero or two placeholders throws, naming the placeholder. A token string passes through
unchanged (it has no `&` or `"`), so CDK resolves it at deploy time.

### `siteConfig(values)`

**Preconditions:** none beyond the types. **Postconditions:** returns a new object with exactly the keys `apiUrl`,
`userPoolId`, `userPoolClientId` and `region`, in that order, with the given values, so `config.json` can't grow a
field by accident.

## Example Usage

```typescript
// AppStack (sketch)
const api = new PreferencesApi(this, "PreferencesApi", { /* … unchanged … */ });
new WebHosting(this, "WebHosting", {
  config: props.config,
  certificate: props.edge.certificate,
  webAclArn: props.edge.webAclArn,
  apiEndpoint: api.apiEndpoint,
  userPool: props.auth.userPool,
  spaClient: props.auth.spaClient,
  siteDirectory: path.join(__dirname, "..", "..", "site"),
});

// A unit test of the generated function (sketch)
const context = vm.createContext({});
vm.runInContext(routingFunctionCode({ canonicalHost: "site.test", redirectHosts: ["www.site.test"] }), context);
const result = (context as { handler: (e: unknown) => unknown }).handler(viewerRequest("/preferences", "site.test"));
expect(result).toMatchObject({ uri: "/index.html" });
```

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system, a formal
statement about what the system should do. Properties serve as the bridge between human-readable specifications and
machine-verifiable correctness guarantees.*

The properties cover the pure code S09 writes. The CloudFront, S3, ACM, WAF and Route 53 behaviour is infrastructure:
it is checked by construct tests against the synthesised templates and by the dev evidence, not by property tests.
After the prework analysis of every criterion, R7.2, R7.3 and R7.9 are one rule over the same inputs (Property 1),
R7.4, R7.5 and R7.10 another (Property 2, with a missing `host` header among the generated cases), and R10.2 to R10.5
a third (Property 3, with token-shaped origins and origins holding `&` or `"` among the generated cases).

### Property 1: Paths with no file extension serve `index.html`; every other path passes through

*For any* request URI starting with `/` and any non-redirect host, the generated handler returns the request with
`uri` `/index.html` when the URI's last segment has no `.`, and returns it with `uri` unchanged otherwise; in both
cases method, query string, headers and cookies are unchanged.

**Validates: Requirements 7.2, 7.3, 7.9**

### Property 2: Only the listed hosts are redirected, to the canonical host with the same path

*For any* canonical host, list of redirect hosts, URI and host header (including no `host` header), the handler
returns a 301 exactly when the lower-cased host is in the list, and then its `location` is
`https://<canonical host><uri>`; with an empty list it never returns a 301, and it never throws.

**Validates: Requirements 7.4, 7.5, 7.10**

### Property 3: The rendered page carries exactly the expected CSP

*For any* API origin and region, the rendered `index.html` contains exactly one `Content-Security-Policy` `<meta>`,
whose `content`, after unescaping, is `contentSecurityPolicy({ apiOrigin, region })`, whose `connect-src` holds
exactly `'self'`, the API origin and `https://cognito-idp.<region>.amazonaws.com`, and the rest of the page equals
the template.

**Validates: Requirements 10.2, 10.3, 10.4, 10.5**

## Error Handling

| Scenario | Condition | Response | Recovery |
|---|---|---|---|
| Unknown path | Extensionless path with no matching route in the SPA | Served `index.html` (200); the SPA shows its own not-found view (S10) | none needed |
| Missing asset or file | Path with an extension that isn't in the bucket | S3 404 through CloudFront, unchanged (no custom error responses) | Deploy the asset; old hashed assets stay because `prune: false` |
| Direct bucket access | Any request not signed by this distribution's OAC | S3 403 | none: intended |
| Plain HTTP | `http://` request | 301 to `https://` (viewer protocol policy) | none |
| Old TLS | Client offering only TLS 1.1 or older | Handshake refused (`TLSv1.2_2021`) | none: intended |
| Certificate not issuing | Validation CNAME not visible | The Edge deploy waits; CloudFormation fails after its timeout and rolls the certificate back | Check the zone ID and the records, redeploy |
| Name already used | Another distribution holds `dev.courtping.net` (`CNAMEAlreadyExists`) | App deploy fails and rolls back | Pre-check (g) found no distribution on 2026-12-29 |
| Subscription refused | Account on the Free Tier plan, 3 Free plans used, an unsupported feature, or the type missing in eu-west-2 | `FreePlan` fails; the App update rolls back, or the create is deleted | Pre-checks (a)–(c) passed on 2026-12-29. If it still happens, stop and ask; the manual CLI step (Q4 (b)) is the fallback |
| Subscription cancelled while the web ACL remains | Plan cancelled by hand | Web ACL billed pay-as-you-go (Cost) | Re-subscribe, or destroy the Edge stack's web ACL with its App stack |
| Deleting the App stack | `cdk destroy TennisDev-App` | `FreePlan` deleted first (Free: cancelled at once), then the distribution (disabled, then deleted); the bucket delete fails while it holds objects (Q6) | Empty the bucket (`aws s3 rm --recursive`, user-run), then destroy again |
| Deleting the Edge stack first | App still uses the certificate and web ACL | ACM and WAF refuse to delete resources in use; the Edge delete fails | Destroy the App stack first (`cdk destroy` orders them) |
| Changing the certificate's names later | `siteWwwRedirect` or `siteDomain` changes | CloudFormation creates a new certificate, the App picks up its ARN, and the old one can't be deleted during the Edge stack's cleanup while CloudFront still uses it | The names were decided at gate 1 (Q1); if it happens, delete the old certificate by hand after the App deploy |
| Deploy-time render error | Template with zero or two placeholders | Synthesis throws, naming the placeholder | Fix the template |

## Testing Strategy

New files use S09 requirement numbers in their names, for example `describe("R7.2 an extensionless path becomes
/index.html", ...)`;
new blocks in existing files are prefixed `S09`. Existing cases change only as "Existing tests that change" lists.
All tests run in the infrastructure workspace (`npm test -w infrastructure`), with no AWS access.

### Unit tests (`webContent.test.ts`)

- `routingFunctionCode`: the source compiles in a `vm` context and defines `handler`; it holds no `import`,
  `require`, `fetch` or `setTimeout`; it is under 10 KB; examples: `/`, `/preferences`, `/a/b/`, `/assets/x.css`,
  `/config.json`, `/.well-known/security.txt`, `/.well-known/x`; host `www.<apex>` and `WWW.<apex>` redirect when
  listed; no `host` header doesn't throw.
- `contentSecurityPolicy`: the exact string for one example; `connect-src` for a token-shaped origin.
- `renderIndexHtml`: the real `infrastructure/site/index.html` holds the placeholder once and renders; zero or two
  placeholders throw with the placeholder's name; `&` and `"` in the policy are escaped.
- `siteConfig`: the exact keys, in order.

### Property-based tests

**Library:** fast-check 5.0.1 (`import * as fc from "fast-check"`), with the transform added to
`infrastructure/jest.config.mjs` (D17). One test per property, `numRuns: 100`, tag
`Feature: 09-web-hosting, Property N: <title>`. Oracles are plain string checks over the generated data. Generators:
URI segments from a URL-safe alphabet with and without `.`, trailing slashes, DNS labels for hosts (mixed case),
origins `https://<label>.execute-api.<region>.amazonaws.com` and CDK-token-shaped strings, regions from
`[a-z]{2}-[a-z]+-[1-9]`. File: `infrastructure/test/webContent.property.test.ts` (Properties 1–3).

### Infrastructure tests

- `SiteEdge.test.ts` (a bare us-east-1 stack per stage config): one certificate with `DomainName` `siteDomain`, the
  `www` SAN exactly when `siteWwwRedirect`, DNS validation with `HostedZoneId` the config's zone ID, and no record
  set; removal policies `Retain`/`Delete` from `retainData`; one web ACL, `Scope` `CLOUDFRONT`, default allow, no
  `Name`, exactly the three managed rule groups with priorities 0–2, `OverrideAction` none, metrics on; `Delete` in
  both stages; no `AWS::Route53::HostedZone`; no cdk-nag finding; logical IDs pinned.
- `WebHosting.test.ts` (a bare eu-west-2 stack with a stub certificate ARN, web ACL ARN, API endpoint, pool and client):
  the bucket settings above, no website configuration, no `Custom::S3AutoDeleteObjects`; the bucket policy holds
  exactly the two TLS denies and the OAC statement (`s3:GetObject`, `s3:ListBucket`; `cloudfront.amazonaws.com`;
  `AWS:SourceArn` this distribution) and no other allow; one OAC (`s3`, `always`, `sigv4`); the distribution's
  `Aliases`, `AcmCertificateArn`, `SslSupportMethod` `sni-only`, `MinimumProtocolVersion` `TLSv1.2_2021`,
  `WebACLId`, `HttpVersion` `http2and3`, `IPV6Enabled`, `DefaultRootObject`, `ViewerProtocolPolicy`, the two managed
  policy IDs, exactly one viewer-request function association, and no `CustomErrorResponses`, `Logging`,
  `PriceClass`, `CacheBehaviors`, `OriginRequestPolicyId` or `ForwardedValues`; the function's runtime and code equal
  `routingFunctionCode(...)` for the config; the records: names exactly `siteDomain` (+ `www`), A and AAAA each, in
  the config's zone, none ending in a `sesIdentity`; both deployments' prune, prefix, cache control and log group, the
  entry's distribution paths and its dependency on the assets deployment; the shared handler's log group is
  `DeployLogs` with 1 month; the `FreePlan` properties; the acknowledgement list is exactly D16's, each with a reason;
  logical IDs pinned.
- `config.test.ts`, `S09` block: the two fields and `siteOrigins` per stage, and the rules under "`StageConfig`",
  each with a failing example.
- `app.test.ts`: seven stacks; the Edge stacks' env (`us-east-1`), tags, termination protection, `RequireRetention`
  and resource lists; App depends on its Stateful and Edge stacks; every App `Fn::GetStackOutput` names its own
  stage's Stateful or Edge stack; the variant stages give each stage its own site names, so a name hard-coded in
  `lib/` fails.
- `nag.test.ts` (unchanged) and `npm run synth` show no finding.

### Requirements traceability

| Requirement | Checked by |
|---|---|
| R1 Stage settings | `config.test.ts` `S09` block (R1.1–R1.6, R1.8); S06's R10.8 scan, unchanged (R1.7) |
| R2 Edge stacks | `app.test.ts` (R2.1, R2.2, R2.6, R2.7); `SiteEdge.test.ts` (R2.3); `NotificationEngine.test.ts` changed R11.5 case and `app.test.ts` (R2.4, R2.5) |
| R3 Certificate, R4 Web ACL | `SiteEdge.test.ts` |
| R5 Bucket and OAC | `WebHosting.test.ts` (R5.1–R5.4); evidence step 8 (R5.5) |
| R6 Distribution | `WebHosting.test.ts` (R6.1–R6.4); evidence step 8 (R6.5–R6.7) |
| R7 Routing | `webContent.test.ts` (R7.1, R7.5); Properties 1 and 2 (R7.2–R7.5, R7.9, R7.10); `WebHosting.test.ts` (R7.6); evidence step 8 (R7.7, R7.8) |
| R8 DNS | `WebHosting.test.ts` and `SiteEdge.test.ts` (R8.1–R8.3); `app.test.ts` (R8.2); evidence step 7 and `git diff` (R8.4) |
| R9 Content and deployments | `WebHosting.test.ts` (R9.1–R9.5); `webContent.test.ts` (R9.5–R9.7); evidence step 8 (R9.8) |
| R10 CSP | `webContent.test.ts` (R10.1, R10.3, R10.4); Property 3 (R10.2–R10.5); evidence step 8 (R10.6) |
| R11 Free plan | `WebHosting.test.ts` (R11.1–R11.3); evidence step 5 (R11.4) |
| R12 CORS | `config.test.ts` (R12.1, R12.3); App snapshot diff and `PreferencesApi.test.ts` unchanged (R12.2); evidence step 9 (R12.4, R12.5) |
| R13 Compliance | `nag.test.ts`, `WebHosting.test.ts` acknowledgement list, `npm run synth` (R13.1–R13.4); the property tests running (R13.5); review (R13.6) |
| R14 Cost | This document's Cost section |
| R15 Must not change | Snapshot diffs, `git diff --stat main`, the existing suites (checkpoint task) |
| R16 Deploy evidence | Confirmed facts (R16.1); evidence steps 2–10 (R16.2–R16.13); the task notes (R16.14–R16.16) |
| R17 Close-out | The close-out task; the final verify (R17.6) |

### Deploy evidence (user-run)

All commands are yours; `cdk` commands run from `infrastructure/`. The agent fills in placeholders, checks each
output, and runs nothing against AWS. Your AWS CLI must know `pricing-plan-manager` and `freetier` (AWS CLI v2 from
September 2026 on; `aws --version` shows yours).

1. **Read-only pre-checks (Q5). Run by you on 2026-12-29; every result was as expected except (d), which makes step
   2 necessary.** Recorded results: (a) `PAID`, `ACTIVE`, 0 USD credits, eligible; (b) `PUBLIC`, `FULLY_MUTABLE`;
   (c) `[]`; (d) "Stack with id CDKToolkit does not exist"; (e) only `NS` and `SOA` on `courtping.net.` plus S06's
   six records under `mail.dev.courtping.net.` (`_dmarc` `TXT`, three `_domainkey` `CNAME`s, `bounce` `MX` and
   `TXT`), nothing on `dev.courtping.net.`; (f) no web ACL; (g) `null`, no distribution. They aren't repeated before
   the deploy; (d) is rerun after step 2, (e) in step 7 and (f) in step 10.
   - (a) Account plan: `aws-vault exec tennis -- aws freetier get-account-plan-state --region us-east-1` → expect
     `accountPlanType` `PAID`. `FREE` makes the account ineligible: stop.
   - (b) Resource type: `aws-vault exec tennis -- aws cloudformation describe-type --type RESOURCE --type-name
     AWS::PricingPlanManager::Subscription --region eu-west-2 --query '[TypeName,Visibility,ProvisioningType]'` →
     expect `PUBLIC` and `FULLY_MUTABLE` (or `IMMUTABLE`). `TypeNotFoundException` means the Q4 fallback.
   - (c) Existing plans: `aws-vault exec tennis -- aws pricing-plan-manager list-subscriptions --region us-east-1
     --query 'subscriptionSummaries[].[planTier,status,resourceArns]'` → expect none (at most 3 Free plans).
   - (d) us-east-1 bootstrap: `aws-vault exec tennis -- aws cloudformation describe-stacks --stack-name CDKToolkit
     --region us-east-1 --query 'Stacks[0].[StackStatus,EnableTerminationProtection]'` → `Stack with id CDKToolkit does
     not exist` means step 2 is needed.
   - (e) Zone records: `aws-vault exec tennis -- aws route53 list-resource-record-sets --hosted-zone-id
     Z06216701Z8B7HOAH2L28 --query 'ResourceRecordSets[].[Name,Type]' --output text` → expect only `NS` and `SOA` on
     `courtping.net.` and S06's six records under `mail.dev.courtping.net.`; stop if `dev.courtping.net.` or
     `courtping.net.` already has an A, AAAA or CNAME record.
   - (f) Web ACLs: `aws-vault exec tennis -- aws wafv2 list-web-acls --scope CLOUDFRONT --region us-east-1` → expect
     none (any existing one is already billed).
   - (g) Names in use: `aws-vault exec tennis -- aws cloudfront list-distributions --query
     'DistributionList.Items[].[Id,Aliases.Items]'` → no distribution lists `courtping.net` or `dev.courtping.net`.
2. **Bootstrap us-east-1 (once, needed: pre-check (d) found no `CDKToolkit` there), before the diff:**
   `aws-vault exec tennis -- npx cdk bootstrap aws://711801599713/us-east-1 --termination-protection` from
   `infrastructure/` (no `--bootstrap-customer-key`). Then (d) again: `CREATE_COMPLETE`, `true`.
3. **Diff:** `aws-vault exec tennis -- npx cdk diff TennisDev-Stateful TennisDev-Edge TennisDev-App`. Expected:
   `TennisDev-Stateful` no differences; `TennisDev-Edge` adds the certificate, the web ACL and two outputs;
   `TennisDev-App` adds the `WebHosting` resources and CDK's deployment handler, and modifies only
   `PreferencesApi76527AEA` (`CorsConfiguration.AllowOrigins` gains `https://dev.courtping.net`). No `S3Key` change, no
   `[-]`, nothing "requires replacement". Anything else is a stop.
4. **Deploy:** the agent runs `npm run build` and `npm run verify` first; then
   `aws-vault exec tennis -- npx cdk deploy TennisDev-Stateful TennisDev-Edge TennisDev-App`. Paste the IAM prompt
   before approving: expect only the deployment handler's role (Lambda trust, `AWSLambdaBasicExecutionRole`, read on
   the CDK assets bucket, CDK's standard `BucketDeployment` read-write grant on the web bucket (read, list, put,
   tagging and delete; the legal-hold and retention puts do nothing because the bucket has no object lock),
   `cloudfront:CreateInvalidation` and `GetInvalidation`)
   and the bucket policy (the OAC statement for `cloudfront.amazonaws.com` with this distribution's `AWS:SourceArn`,
   and the two TLS denies). Then `describe-stacks` for the three stacks: `UPDATE_COMPLETE` (Stateful),
   `CREATE_COMPLETE` (Edge), `UPDATE_COMPLETE` (App). Record from `describe-stack-resources`: the distribution ID, the
   bucket name, the web ACL ARN, the certificate ARN and the subscription ARN.
5. **The plan is active:** `aws-vault exec tennis -- aws pricing-plan-manager get-subscription --arn <subscription>
   --region us-east-1 --query 'subscription.[planFamily,planTier,status,resourceArns]'` → `CloudFront`, `FREE`,
   `ACTIVE`, exactly the distribution and web ACL ARNs. `SYNC_IN_PROGRESS` means wait 5 minutes and repeat.
6. **The distribution:** `aws-vault exec tennis -- aws cloudfront get-distribution --id <id> --query
   'Distribution.[Status,DistributionConfig.Aliases.Items,DistributionConfig.WebACLId,DistributionConfig.ViewerCertificate.MinimumProtocolVersion,DistributionConfig.HttpVersion]'`
   → `Deployed`, `["dev.courtping.net"]`, the web ACL ARN, `TLSv1.2_2021`, `http2and3`.
7. **DNS:** `dig +short A dev.courtping.net` and `dig +short AAAA dev.courtping.net` return CloudFront addresses;
   (e) again lists the same six `mail.dev.courtping.net.` records, the new A and AAAA on `dev.courtping.net.`, and one
   `_….dev.courtping.net.` CNAME, and nothing else new.
8. **The key criteria (curl):**
   - Deep link: `curl -sS -D - -o /tmp/s09-deep.html https://dev.courtping.net/preferences/some/deep/link` → `200`,
     `content-type: text/html`, `cache-control: no-cache`, `strict-transport-security`, `x-frame-options: SAMEORIGIN`,
     `x-content-type-options: nosniff`, `referrer-policy`; then `grep -c 'Content-Security-Policy' /tmp/s09-deep.html`
     → `1`, and its `connect-src` names the dev API origin and `https://cognito-idp.eu-west-2.amazonaws.com`.
   - Root and config: `curl -sS https://dev.courtping.net/config.json` → the four keys with the dev values above.
   - An existing asset: `curl -sS -o /dev/null -D - https://dev.courtping.net/assets/placeholder.css` → `200`,
     `cache-control: public, max-age=31536000, immutable`.
   - Missing asset: `curl -sS -o /dev/null -w '%{http_code}\n' https://dev.courtping.net/assets/missing-0000.css` →
     `404`; the same for `/missing.json` → `404`.
   - Direct bucket: `curl -sS -o /dev/null -w '%{http_code}\n' https://<bucket>.s3.eu-west-2.amazonaws.com/index.html`
     → `403`; the bucket root → `403`.
   - HTTP and TLS: `curl -sS -o /dev/null -w '%{http_code} %{redirect_url}\n' http://dev.courtping.net/` → `301
     https://dev.courtping.net/`; `curl -sS --tls-max 1.1 https://dev.courtping.net/` fails the handshake.
9. **CORS from the site:** `curl -sS -o /dev/null -D - -X OPTIONS -H 'Origin: https://dev.courtping.net' -H
   'Access-Control-Request-Method: GET' -H 'Access-Control-Request-Headers: authorization'
   https://pxdmgzhg42.execute-api.eu-west-2.amazonaws.com/me/preferences` → `access-control-allow-origin:
   https://dev.courtping.net`; the same with `Origin: https://example.org` has no `access-control-allow-origin`.
10. **No stray web ACL:** (f) again lists exactly one web ACL, the Edge stack's.

Steps 1–7 take about 30 minutes, mostly the certificate and the distribution; 8–10 about 10 minutes.

## Existing tests that change

Only these, and each task note names the ones it makes. If a task finds another existing case that has to change, it
stops and asks before editing it, and this table is updated with the answer.

| File | Case or block | Change | Why |
|---|---|---|---|
| `infrastructure/test/app.test.ts` | `StackKind`, `RESOURCE_TYPES`, `expectedStacks`, `pickStack` | `edge` kind with its resource list (certificate, web ACL, metadata); the App list gains the `WebHosting` and deployment-handler types, plus the `www` pair for a stage with `siteWwwRedirect`; each stage gains an Edge entry (`us-east-1`, protection and table mode from `retainData`, no dependencies); the App entry's `dependsOn` gains the Edge stack | D1, D2 |
| `infrastructure/test/app.test.ts` | `synthesises exactly the five expected stacks` | Seven; the name says so | D1 |
| `infrastructure/test/app.test.ts` | `%s is returned in the right slot of BuiltApp, with the right class` | The class map gains `edge: EdgeStack` | D1 |
| `infrastructure/test/app.test.ts` | `VARIANT_STAGES` | Each variant stage gains `siteDomain` in its own zone and `siteWwwRedirect` (prod `false`, dev `true` on the dev variant's zone apex, the opposite of `config.ts`), and `siteOrigins` with its site origin | type change, catches hard-coded names |
| `infrastructure/test/NotificationEngine.test.ts` | `R11.5 %s has no Fn::ImportValue, and its weak references name only its own Stateful stack` | The set of referenced stacks is exactly the stage's own Stateful and Edge stacks; renamed to say so | D2 |
| `infrastructure/test/config.test.ts` | `S07 R2.4 / R4.7 siteOrigins and adminPasswordAuth per stage` (`EXPECTED_S07_STAGES`) | `siteOrigins` becomes prod `["https://courtping.net"]`, dev `["http://localhost:5173", "https://dev.courtping.net"]`; the case name is unchanged | D14 |
| `infrastructure/test/snapshot.test.ts` | `STACKS` | Gains `TennisProd-Edge` and `TennisDev-Edge` | D1 |
| `infrastructure/test/DataTables.test.ts` | the `new AppStack(scratch, "AppProbe", …)` case | Mechanical: passes `edge` from the same `buildApp` result | type change |
| `infrastructure/test/DataTables.test.ts`, `PreferencesApi.test.ts`, `UserAuth.test.ts`, `NotificationEngine.test.ts`, `bundles.test.ts`, `Monitoring.test.ts`, `EmailSending.test.ts`, `SendingDomain.test.ts` | their `StageConfig` literals | Mechanical: the two new fields (a `.test` name in the literal's own zone, `siteWwwRedirect: false`); no case changes | type change |
| `infrastructure/test/__snapshots__/snapshot.test.ts.snap` | all stacks | Regenerated: Stateful and `TennisAccount` entries equal `main`; App entries differ only by the `WebHosting` and handler resources and `PreferencesApi76527AEA`'s `CorsConfiguration`; two new Edge entries | Must not change |

## Existing files that change

| File | Change | Behaviour |
|---|---|---|
| `infrastructure/lib/config.ts` | `siteDomain`, `siteWwwRedirect`; `siteOrigins` values; comments | New settings |
| `infrastructure/lib/app.ts` | Edge stack per stage, `StageStacks.edge`, App → Edge dependency | New stacks |
| `infrastructure/lib/stacks/AppStack.ts` | `edge` prop, creates `WebHosting` | New resources |
| `infrastructure/lib/constructs/PreferencesApi.ts` | `readonly apiEndpoint` | None (no template change from this line) |
| `infrastructure/jest.config.mjs` | fast-check transform and `transformIgnorePatterns`, copied from the root config | Property tests can run |
| Tests in the table above | as listed | |

## Decisions

D1–D7 record the answers to Q1–Q4 (Q1 in D4 and D9, Q2 in D7, Q3 in D1–D5, Q4 in D6); Q6's answer is D10 and Q7's is
D22, and Q5 (the pre-checks) needs no decision. All of them were confirmed at gate 1 on 2026-12-29 (you accepted every
recommendation). The other decisions were made while designing.

| ID | Decision | Why |
|---|---|---|
| D1 | **(Q3, confirmed at gate 1, 2026-12-29)** One `<prefix>-Edge` stack per stage in us-east-1 (`TennisDev-Edge`, `TennisProd-Edge`), construct `SiteEdge`, holding only the certificate and the web ACL. Termination protection from `retainData`; tags and `RequireRetention` as for the other stage stacks. | AWS requires both in us-east-1; one stack per stage keeps dev and prod apart, as S06 did for the mail identities; everything else stays in eu-west-2 (region rule). The Stateful stack can't hold them (eu-west-2). |
| D2 | **(Q3, confirmed at gate 1, 2026-12-29)** Values cross from Edge to App through CDK's weak references (`Fn::GetStackOutput` with `Region: us-east-1`), with no `crossRegionReferences` flag; `buildApp` adds `addStackDependency(edge)` explicitly. | Confirmed facts: no SSM parameters, no custom-resource Lambdas (whose log groups would never expire), same pattern as S02's Stateful → App references. |
| D3 | **(Q3, confirmed at gate 1, 2026-12-29)** You bootstrap us-east-1 once with the default qualifier and `--termination-protection`, no customer KMS key, as a USER-RUN step before the first S09 diff (pre-check (d) found it not bootstrapped). | The Edge templates carry the `CheckBootstrapVersion` rule and need the deploy roles there. An empty bootstrap costs nothing. |
| D4 | **(Q1, Q3, confirmed at gate 1, 2026-12-29)** The certificate names `siteDomain` and, when `siteWwwRedirect`, `www.<siteDomain>`; DNS validation in the imported zone; `RETAIN` in prod, `DESTROY` in dev. | Prod keeps its certificate if the Edge stack is ever deleted; a change of names replaces the certificate and leaves the old one in use until the App deploy (Error Handling), so the names are settled now. |
| D5 | **(Q3, confirmed at gate 1, 2026-12-29)** The web ACL: `CLOUDFRONT` scope, default allow, the console's three default AWS managed rule groups, no name, `DESTROY` in both stages. | The plan needs a web ACL and the API doesn't create one; three rules leave two of the Free tier's five. Retaining an unassociated web ACL would bill $8 a month, and WAF refuses to delete one that's still associated, which already protects it. |
| D6 | **(Q4, confirmed at gate 1, 2026-12-29)** `WebHosting/FreePlan`: `CfnSubscription` `CloudFront`/`FREE` with the distribution ARN and the web ACL ARN, in the App stack. Pre-check (b) found the type in eu-west-2 (`PUBLIC`, `FULLY_MUTABLE`), so the fallback isn't built. The fallback, kept for the record: no `FreePlan` resource and a USER-RUN `create-subscription` step after each first deploy (and `cancel-subscription` before a destroy). | In the stack, the web ACL is on pay-as-you-go for minutes, not until someone remembers; CloudFormation deletes the subscription before the distribution; a test pins `FREE`; a paid tier would only reach `PENDING_APPROVAL`. This changes the plan's "manual step" (S11 then checks `ACTIVE` instead of subscribing). |
| D7 | **(Q2, confirmed at gate 1, 2026-12-29)** Dev uses `dev.courtping.net` from S09's first deploy. No `*.cloudfront.net` origin is added to CORS. | One configuration for both stages, CFR4 complies everywhere, and the evidence runs on the real name. The default domain still serves the page, but the API refuses its origin; nothing links to it. |
| D8 | The distribution's origin has OAC `READ` and `LIST`, so a missing key is S3's 404; the CDK `listBucketSecurityRisk` warning is acknowledged. | The key criterion asks for a real 404, and custom error responses can't produce one without a page. A bucket listing is unreachable: every extensionless path, `/` included, is rewritten to `/index.html`, `defaultRootObject` is set, and `CachingOptimized` forwards no query string. |
| D9 | The routing function's source is built by `routingFunctionCode` in TypeScript and tested by running it in a `vm` context. The `www` redirect keeps the path and drops the query string. | `.gitignore` ignores `*.js`; a string builder keeps the domain out of `lib/` (from config at synth); rebuilding query strings in CloudFront Functions is fiddly, and nothing links to `www` with one. |
| D10 | **(Q6, confirmed at gate 1, 2026-12-29)** No `autoDeleteObjects`. The bucket is `DESTROY`; a `cdk destroy` of an App stack needs `aws s3 rm s3://<bucket> --recursive` first (USER-RUN). | Its CDK Lambda's log group never expires and no project check can see it (Confirmed facts). Destroying an App stack is rare; the contents are rebuilt from git. Changes INFRASTRUCTURE.md §2's removal row. |
| D11 | Two `BucketDeployment`s, both `prune: false`, sharing one `DeployLogs` log group (1 month): assets under `assets/`, immutable for a year; entry (`index.html`, `config.json`), `no-cache`, invalidating only those two paths, created after the assets. | §6.6. The handler is a singleton that ignores a second log group (Confirmed facts). Deep links share `/index.html`'s cache entry, so two paths suffice. Ordering stops a new `index.html` naming assets that aren't uploaded yet. |
| D12 | `index.html` is rendered at synth from `infrastructure/site/index.html` with the CSP, whose `connect-src` names the stage's exact API origin (a deploy-time value) and Cognito in the stage's region. | A static file couldn't name the API, whose ID is random; a `*.execute-api…` wildcard would let injected script reach any API in the region. S10 keeps the placeholder in its own `index.html`. |
| D13 | `config.json` is `siteConfig({ apiUrl, userPoolId, userPoolClientId, region })` from `PreferencesApi.apiEndpoint`, the S07 pool and client, and `config.env.region`. | §6.6; the Stateful outputs already exist (no new output), and the four values are public by design. |
| D14 | `StageConfig` gains `siteDomain` and `siteWwwRedirect`; `siteOrigins` gains `https://<siteDomain>` (prod becomes `["https://courtping.net"]`, which turns CORS on in prod). | The names must be config values (S06 R10.8). The site origin is the only addition the plan allows. |
| D15 | A and AAAA alias records per site name in the App stack, in the imported zone. The ACM validation CNAMEs are written by ACM, not by a template resource. | The alias needs the distribution's domain name; alias queries to CloudFront are free; nothing touches `mail.*`. |
| D16 | Acknowledgements per App stack (14): `AwsSolutions-S1` on the bucket (it holds public assets, and access logs would need a second bucket); `AwsSolutions-CFR1` (users are in the UK; geo blocking adds nothing); `AwsSolutions-CFR3` (access logs aren't in the Free tier, and cost and noise otherwise); `Annotation::@aws-cdk/aws-cloudfront-origins:listBucketSecurityRisk` (D8); and on CDK's deployment handler `IAM4` (AWS-maintained log policy), the eight `IAM5` findings (CDK grants the handler read on the assets bucket, write on the web bucket and invalidation, which has no resource-level permissions) and `L1` (the handler's runtime is set by aws-cdk-lib). Edge stacks need none. | §8's suppression policy: narrowest construct, one per finding, each with a reason. CFR2, CFR4 and CFR7 comply. |
| D17 | `infrastructure/jest.config.mjs` gains the fast-check transform and `transformIgnorePatterns` exception from the root config. | The property tests live next to the infrastructure code they test. |
| D18 | The Free plan step and the S09 deploy commands go into INFRASTRUCTURE.md §10 and README.md's "Bootstrap and deploy (user-run)". | The runbook steering file planned in S00 doesn't exist. |
| D19 | The hosted zone isn't attached to any plan in S09; S11 decides whether to attach it to prod's plan. | Attaching it covers its $0.50 a month, but only one plan can hold it, and dev's plan is the disposable one. |
| D20 | No alarm, budget or `Monitoring` change; the build order is S09, S10, S08, S11. | Your decision of 2026-12-28; the ops topic already exists. |
| D21 | No new Stateful output; the App reads only S07's existing pool and client outputs and its own API. | Keeps the Stateful templates identical to `main`. |
| D22 | **(Q7, confirmed at gate 1, 2026-12-29)** Dev's `config.json` publishes the dev pool ID, client ID and API URL; this is accepted, and the cost flags are restated with that and with S08 now after S10. | The values are public in any SPA; ACM certificates appear in public certificate-transparency logs, so `dev.courtping.net` is discoverable anyway. See Cost. |
| D23 | Close-out edits: INFRASTRUCTURE.md §1 (region and hosting rows), §2 (Edge stacks, `siteDomain`, `siteWwwRedirect`, `siteOrigins`, the name plan's site rows, the web bucket's removal row), §4 (layout), §6.3 (CORS in prod), §6.6 (as built, Free plan facts), §8 (CFR2/CFR4 comply, the 14 acknowledgements), §9 (hosting tests), §10 (us-east-1 bootstrap, three-stack deploy, the Free plan step, S09 deploy notes, App-stack teardown), §11 (S09 costs and flags), §12 item 13 settled, §14 item 1 (us-east-1 exceptions); README.md (deploy commands, the site URL, teardown); SPEC_IMPLEMENTATION_PLAN.md (S09 done, scope changes, hand-offs to S10 and S11). | Plan §2: decisions folded back into `docs/architecture/` in the last task. |

## Cost

Estimates at us-east-1 list prices, for the dev stage at 10 users. The hosted zone's $0.50 a month is already paid
(INFRASTRUCTURE.md §11).

| Item | Normal month | Basis |
|---|---|---|
| CloudFront, WAF (web ACL, 3 rules, requests), CloudFront Function, TLS | $0 | Free plan, no overage charges; blocked requests don't count against the allowance |
| ACM certificates | $0 | Public certificates are free |
| Route 53 | $0 | Alias queries to CloudFront are free; records in an existing zone cost nothing; the validation CNAME's queries are negligible |
| S3 | ~$0 | A few KB stored; GETs only on cache misses; the plan also gives 5 GB of S3 Standard credit |
| Deployment handler (Lambda, logs) | $0 | Runs only during a deploy, a few seconds at 128 MB, inside the free tier |
| Invalidations | $0 | Two paths per deploy, included in the plan (and the first 1,000 paths a month are free) |
| us-east-1 bootstrap | ~$0 | Templates of a few KB in the staging bucket; empty ECR repository; no KMS key |
| **Total** | **about $0 a month** | |

**£5 flag: a web ACL without an active Free plan costs about $8 a month per stage.** On pay-as-you-go a web ACL is
$5 a month plus $1 per rule (3 rules), prorated by the hour, plus $0.60 per million requests. This applies between the
Edge deploy and the subscription becoming `ACTIVE` (minutes with D6, about $0.01), and indefinitely if the subscription
fails, is cancelled, or is never created while the Edge stack stays deployed. Bounds: D6 creates the subscription in
the same deploy; pre-checks (a)–(c) and (f) passed on 2026-12-29; evidence steps 5 and 10; D5 never retains the web
ACL.

**Settled: account eligibility.** An account on the AWS Free Tier plan can't subscribe, and the web ACL would then cost
the above for nothing. Pre-check (a) on 2026-12-29 returned `PAID` and `ACTIVE`, so this doesn't apply. (Had it
returned `FREE`, the design would have needed pay-as-you-go without a web ACL, an acknowledged CFR2 and a custom
response-headers policy, INFRASTRUCTURE.md §6.6's fallback.)

**£5 flag, restated: open sign-up now has a published dev entry point and no budget alert until S08.** S06 and S07
accepted worst cases of about $21 a month (API abuse up to the throttle) and about $45–$65 a month (email in the
sandbox), partly because the dev pool's client ID and API URL weren't published, with S08's $6 budget alert as the
backstop. S09 publishes them at `https://dev.courtping.net/config.json`, and S08 now comes after S10, so until then
nothing alerts on spend. The bounds themselves don't change: the 2/10 stage throttle, Cognito's 50 emails a day, the
sandbox, the 50-row cap. You accepted this as is at gate 1 (Q7 (a), D22).

**No other change** in S09 can exceed £5: the Free plan has no overage charges, and nothing else here bills per
request at any scale this site will see.

## Risks

- **The Free plan's rules may still change.** It launched in November 2025 and gained an API in September 2026.
  The feature table (managed policies only, 5 rules, no access logs) is as read on 2026-12-29; a change that affects
  the distribution would make `CreateSubscription` fail with a `ValidationException` naming it.
- **Two plans on one apex.** Each plan allows one apex domain, and both stages' names are under `courtping.net`. The
  docs don't say whether two plans in one account may use the same apex. Dev's plan is created first (S09); if S11's
  prod subscription is refused for that reason, S11 cancels dev's plan (and either removes dev's web ACL or accepts
  its cost) before subscribing prod. Not settleable from the docs, and still open after the gate 1 pre-checks (Q5);
  S11 handles it.
- **Settled: the resource type is registered in eu-west-2** (pre-check (b), 2026-12-29: `PUBLIC`, `FULLY_MUTABLE`).
  D6 needs no fallback.
- **A failed subscription rolls back the App update.** If `FreePlan` fails, CloudFormation rolls back the whole App
  stack update, including the distribution; the Edge stack stays, so the web ACL bills until the next successful
  deploy or a destroy of the Edge stack.
- **Weak references don't block deletes.** Deleting the Edge stack while the App uses it fails only because ACM and
  WAF refuse to delete resources in use; `cdk destroy` orders the stacks correctly.
- **Leftover validation records.** ACM's validation CNAMEs aren't template resources, so a stack delete may leave
  them in the zone. They're harmless and count toward the 50 records the Free tier allows only if the zone is ever
  attached to a plan.
- **App teardown needs an empty bucket** (D10).
- **HSTS.** The managed policy sends `max-age=31536000` without `includeSubDomains`, so it covers only the site names,
  not `mail.*`.
- **Public certificate logs.** Certificate transparency publishes `dev.courtping.net` (and prod's names in S11) as
  soon as the certificates are issued (D22).

## Requirements issues found while designing

None: requirements.md was derived from this design after gate 1, and every criterion matches a decision or a
confirmed fact here. Conflicts with the plan and INFRASTRUCTURE.md, each covered by a decision and recorded at
close-out (R17.5):

- **The subscription can be a stack resource** (Q4, D6). The plan and §6.6 say it's outside CloudFormation and a
  manual step; aws-cdk-lib 2.279.0 now has `CfnSubscription`.
- **`crossRegionReferences` isn't needed** (D2), unlike §6.6's Domain row.
- **`autoDeleteObjects` dropped** (Q6, D10), unlike §6.6's Bucket row and §2's removal table.
- **"Adding the new CloudFront URL"** in the plan's Must not change becomes adding the site's custom-domain origin
  (D7, D14), as S06's hand-off already says.
- **CFR2 complies** through a CDK-managed web ACL, so §8's "if the web ACL is managed by the plan, suppress" doesn't
  apply; **CFR4 complies** with the custom certificate.

## Gate 1 questions (answered)

Asked before requirements.md was written. You answered all seven on 2026-12-29: "accept all recommendations". Each
answer is recorded under its question, and requirements.md encodes them (its "Gate 1 questions (answered)").

- **Q1. `www.courtping.net`.** (a) **Recommended:** prod only, a second name on the certificate and distribution
  that 301s to `https://courtping.net` (path kept, query dropped), with its own A and AAAA records; dev has no `www`.
  (b) No `www` name at all (`www.courtping.net` doesn't resolve). (c) Serve the site on `www` too, and add
  `https://www.courtping.net` to CORS. Deciding now avoids replacing prod's certificate later (D4).
  **Answered (2026-12-29): (a).** Prod `siteWwwRedirect: true`, dev `false` (D4, D9; R1.1, R7.4).
- **Q2. Dev on the custom domain from S09's first deploy.** (a) **Recommended:** yes, `dev.courtping.net` from the
  start, and no `*.cloudfront.net` origin in CORS. (b) Start on the `*.cloudfront.net` name and add the domain later,
  which needs a CFR4 acknowledgement in dev and a CORS origin known only after the deploy.
  **Answered (2026-12-29): (a)** (D7; R1.1, R12.3).
- **Q3. Where the certificate lives.** (a) **Recommended:** a per-stage `<prefix>-Edge` stack in us-east-1 with the
  certificate and the web ACL, prod's termination-protected with a retained certificate, the web ACL never retained,
  and no `crossRegionReferences` (D1–D5). (b) One shared us-east-1 stack for both stages. (c) Another layout you
  prefer.
  **Answered (2026-12-29): (a)** (D1–D5; R2, R3.4, R4.3).
- **Q4. The Free plan subscription.** (a) **Recommended:** a stack resource (`WebHosting/FreePlan`, `FREE`), if
  pre-check (b) finds the type in eu-west-2; S11 then checks prod's plan is `ACTIVE` rather than subscribing by hand.
  (b) Keep the plan's manual CLI step, after each first deploy and before each destroy.
  **Answered (2026-12-29): (a).** Pre-check (b) found the type in eu-west-2, so the resource is built and the fallback
  isn't (D6; R11).
- **Q5. Read-only checks now.** Pre-checks (a)–(g) settle the open Free plan facts (eligibility, the resource type in
  eu-west-2, existing plans, the us-east-1 bootstrap, the zone's records, stray web ACLs, names in use). (a)
  **Recommended:** run them now and paste the output, so requirements and tasks rest on facts. (b) Run them in the
  deploy task. Not settleable from the docs at all: whether two plans may share the `courtping.net` apex (Risks).
  **Answered (2026-12-29): (a).** You ran (a)–(g) the same day; the results are under "Confirmed facts" and in
  evidence step 1 (R16.1). All were as expected except (d): us-east-1 isn't bootstrapped, so evidence step 2 is a
  USER-RUN step before the first deploy (R16.2). The shared-apex question stays open for S11.
- **Q6. Emptying the bucket on destroy.** (a) **Recommended:** no `autoDeleteObjects`; empty the bucket by hand
  before destroying an App stack. (b) Keep `autoDeleteObjects` and accept a CDK Lambda log group that never expires.
  (c) `retainOnDelete: false` on both deployments, which can empty the bucket if a deployment is ever replaced.
  **Answered (2026-12-29): (a)** (D10; R5.2, R17.3).
- **Q7. Published dev config and no budget alert until S08.** (a) **Recommended:** accept, as restated under Cost.
  (b) Accept, but deploy S08's $6 budget on its own now, ahead of the rest of S08. (c) Add a geo rule (UK only) to the
  dev web ACL, a fourth rule, which hides `config.json` from most scanners but doesn't protect the API itself.
  **Answered (2026-12-29): (a)** (D22; R14.3).
