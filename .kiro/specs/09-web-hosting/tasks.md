# Implementation Plan: 09-web-hosting

## Overview

S09 is built in TypeScript (strict), all of it in the infrastructure workspace. It goes from the inside out: the stage
settings and the API's new CORS origins (task 1), the pure site-content functions with the placeholder site and their
property tests (task 2), the us-east-1 `SiteEdge` construct and `EdgeStack` (task 3), the `WebHosting` construct
(task 4), then wiring the Edge stacks and `WebHosting` into `buildApp` and `AppStack` (task 5) and a checkpoint that
nothing outside scope changed (task 6). Then the dev deploy and its evidence (task 7, USER-RUN): the us-east-1
bootstrap that pre-check (d) showed is missing, the three-stack diff and deploy, and evidence steps 5 to 10. The
documentation close-out (task 8, design D23) ends the spec.

Gate 1 was answered on 2026-12-29 (every recommendation accepted, D1–D7 confirmed) and the read-only pre-checks
(a)–(g) were run by you the same day; their results are in the design's Confirmed facts and R16.1, so no task repeats
them.

Conventions:

- **Test first.** Each implementation sub-task is preceded by a sub-task that writes or updates the failing tests for
  it. An implementation sub-task edits no test, except where its own text says so (for example to fill in a logical
  ID captured at the first synthesis).
- **Test names.** New files use S09 requirement numbers, for example `describe("R7.2 an extensionless path becomes
  /index.html", ...)`. New blocks in existing files are prefixed `S09`. Existing cases change only as the design's
  "Existing tests that change" table lists, and each sub-task that makes such a change names the row.
- **Unlisted test changes stop the task.** If any existing case outside that table has to change, stop and ask before
  editing it; the table and R15.6 are then updated with the answer (R15.7). Mechanical changes R15.6 allows (imports,
  setup helpers, construct props, `StageConfig` literals) need no question, but are listed in the sub-task's notes.
- **Running one test file.** `npm test -w infrastructure -- --runTestsByPath test/<File>.test.ts`. Never run Jest in
  watch mode.
- **Type-check the infrastructure.** ts-jest in `infrastructure/` doesn't type-check, so every sub-task also runs
  `npx tsc -p infrastructure` (and `npm run build`), and a type error counts as a failure.
- **No prettier.** It isn't a dependency and `npx prettier` hangs. Formatting is checked by `npm run lint`.
- **Property tests** use fast-check 5.0.1 (`import * as fc from "fast-check"`), `numRuns: 100`, one test per property,
  and a comment tag `Feature: 09-web-hosting, Property N: <title>`, in
  `infrastructure/test/webContent.property.test.ts`. Oracles are plain string checks over the generated data.
  `fc.record` builds null-prototype objects, so expected values are plain literals. Every property sub-task is
  required, as in S04 to S07.
- **IAM and nag as synthesised.** After each synthesis that adds a resource, compare the Deployment_Handler's role and
  the bucket policy with design evidence step 4 and R5.3, and the cdk-nag findings with D16's 14. Anything extra is a
  stop.
- **Lint rules for constructs.** `awscdk/no-construct-in-public-property-of-construct` and
  `awscdk/no-construct-in-interface` reject concrete construct types in public properties and props, so use
  `ICertificate`, `IUserPool`, `IUserPoolClient` and strings, as the design's sketches do.
- **Snapshots.** A sub-task that changes a template regenerates the snapshots with `npm test -w infrastructure -- -u`,
  reads the diff with `git diff --patience main -- infrastructure/test/__snapshots__/` (git's default algorithm
  misaligns the Dev and Prod blocks), and records what changed. `TennisAccount` and both Stateful entries must stay
  identical to `main` throughout (R15.2); any change there is a stop. Sub-tasks that write the snapshot file sit in
  different dependency waves.
- **Domains.** `dev.courtping.net` is the dev site; `courtping.net` with a `www.courtping.net` 301 redirect is prod's,
  built and tested here and deployed in S11. The zone `courtping.net` (`Z06216701Z8B7HOAH2L28`) is imported through
  the `hostedZone` field and never created. S06's records under `mail.courtping.net` and `mail.dev.courtping.net` are
  never touched. The site names are `StageConfig` values in `config.ts` only, and S06's R10.8 scan, unchanged, must
  pass with every new file under `infrastructure/lib/` (R1.7). Each stage's `siteOrigins` gains only its site origin.
- **USER-RUN** steps need the `tennis` aws-vault profile. You run them and paste the output; the agent prepares each
  command with `aws-vault exec tennis --`, the region (`--region us-east-1` for ACM, WAF, PricingPlanManager and the
  us-east-1 `CDKToolkit`; `--region eu-west-2` for the rest) and its placeholders filled in, and checks the output
  against the design. The agent never runs `aws-vault` or any AWS command, never deploys anything, and runs
  `npm run build` and `npm run verify` immediately before you deploy. No `TennisProd-*`, `TennisAccount` or legacy
  stack is diffed or deployed in S09 (R16.14).
- **No live calls by the agent.** S09 adds no dependency (R15.8), so no `npm install` is needed.
- **Never stage or commit.** Leave changes uncommitted. Never stage or edit any `tasks.meta.json`,
  `.kiro/specs/00-dev-workflow/` or `.kiro/specs/10-frontend-app/` (your separate work).

## Tasks

- [x] 1. Add the site settings to the stage config
  - [x] 1.1 Write failing tests for the stage settings
    - `infrastructure/test/config.test.ts`, new `S09` block per the design's "`StageConfig`": prod `siteDomain` `courtping.net`, `siteWwwRedirect` `true`; dev `dev.courtping.net`, `false` (R1.1); each rule with a failing example: `siteDomain` the zone or a subdomain of it (R1.2), not a `sesIdentity`, `mail.<zone>` or a name under a `sesIdentity` (R1.3), the two stages differ (R1.4), `siteOrigins` holds `https://<siteDomain>` exactly once and every entry is an origin, rejecting `https://a.test/` and `https://a.test/x` (R1.5), `siteWwwRedirect` only on the zone apex (R1.6), `hostedZone` is `HOSTED_ZONE` in both stages (R1.8), no `*.cloudfront.net` entry (R12.3)
    - Design table row `config.test.ts`: `EXPECTED_S07_STAGES`' `siteOrigins` becomes prod `["https://courtping.net"]` and dev `["http://localhost:5173", "https://dev.courtping.net"]`; the case name is unchanged (R12.1)
    - Design table row `app.test.ts` `VARIANT_STAGES`: each variant gains `siteDomain` in its own zone, `siteWwwRedirect` (prod variant `false`, dev variant `true` on its zone apex) and `siteOrigins` with its site origin
    - Mechanical (R15.6): the two new fields (a `.test` name in the literal's own zone, `siteWwwRedirect: false`) in the `StageConfig` literals of `DataTables.test.ts`, `PreferencesApi.test.ts`, `UserAuth.test.ts`, `NotificationEngine.test.ts`, `bundles.test.ts`, `Monitoring.test.ts`, `EmailSending.test.ts` and `SendingDomain.test.ts`; list each file in the notes
    - Run `config.test.ts` and `npx tsc -p infrastructure`: only the new and changed cases fail (type errors from the missing fields count as failing until 1.2)
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.8, 12.1, 12.3, 15.6, 15.7_
  - [x] 1.2 Add `siteDomain`, `siteWwwRedirect` and the site origins to `config.ts`
    - Per the design's "`StageConfig`" (D14): the two fields with doc comments, the new `siteOrigins` values, and the comments that still say "S09 adds the CloudFront URL" corrected to the site origin. No other file under `infrastructure/lib/` changes in this sub-task
    - Run S06's R10.8 scan (`config.test.ts`) unchanged: it must pass (R1.7)
    - Regenerate the snapshots: only `PreferencesApi76527AEA` changes in each App entry (prod gains a `CorsConfiguration` allowing `https://courtping.net`; dev's `AllowOrigins` gains `https://dev.courtping.net`); Stateful and `TennisAccount` entries unchanged; record the diff summary
    - No test edited. Run `npm run build`, `npx tsc -p infrastructure`, `npm run lint`, `npm test -w infrastructure`
    - _Requirements: 1.1, 1.7, 1.8, 12.1, 12.3, 15.2, 15.3_

- [x] 2. Build the site content functions and the placeholder site
  - [x] 2.1 Write failing unit tests for `webContent.ts` and let the infrastructure Jest run fast-check
    - `infrastructure/jest.config.mjs`: add the fast-check transform and the `transformIgnorePatterns` exception, copied from the root `jest.config.mjs` with its comment (D17, R13.5)
    - New `infrastructure/test/webContent.test.ts` per the design's unit tests: `routingFunctionCode` compiles in a `node:vm` context and defines `handler`, holds no `import`, `require`, `fetch`, `setTimeout` or `setInterval`, and is under 10 KB (R7.1); examples `/`, `/preferences`, `/a/b/`, `/assets/x.css`, `/config.json`, `/.well-known/security.txt`, `/.well-known/x` (R7.2, R7.3); `www.<apex>` and `WWW.<apex>` redirect when listed, with status description `Moved Permanently`, no body and the query string dropped (R7.4); no `host` header doesn't throw (R7.5); `contentSecurityPolicy`'s exact string for one example (R10.1, R10.2) and a token-shaped origin passed through (R10.4); `renderIndexHtml` on the real `infrastructure/site/index.html` (placeholder once, `<meta http-equiv>` directly after `<meta charset>`, R9.6), zero or two placeholders throw naming the placeholder (R9.7), `&` and `"` escaped (R10.3); `siteConfig`'s exact keys in order (R9.5)
    - Use example names in a `.test` zone, never the project domain, so the R10.8 scan stays meaningful
    - Run the file: it fails to load (`Cannot find module '../lib/constructs/webContent'`) and the template case fails (no `infrastructure/site/`)
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 9.5, 9.6, 9.7, 10.1, 10.2, 10.3, 10.4, 13.5, 13.6_
  - [x] 2.2 Implement `webContent.ts` and the placeholder site
    - New `infrastructure/lib/constructs/webContent.ts` per the design's "`webContent.ts` (pure functions)" and "Key Functions" (D9, D12, D13): `routingFunctionCode`, `contentSecurityPolicy`, `renderIndexHtml`, `siteConfig`, with "why" comments
    - New `infrastructure/site/index.html` (the design's template) and `infrastructure/site/assets/placeholder.css` (a few lines of plain CSS; `.gitignore` ignores `*.js`, D9)
    - The R10.8 scan must still pass with the new file (R1.7)
    - No test edited. Run `npm run build`, `npx tsc -p infrastructure`, `npm run lint`, the file
    - _Requirements: 1.7, 7.1, 7.2, 7.3, 7.4, 7.5, 9.5, 9.6, 9.7, 10.1, 10.2, 10.3, 10.4_
  - [x] 2.3 Write the property test for the deep-link rewrite
    - **Property 1: Paths with no file extension serve `index.html`; every other path passes through**, in new `infrastructure/test/webContent.property.test.ts`: generated URIs from a URL-safe alphabet with and without `.` in each segment and with trailing slashes, non-redirect hosts in mixed case, query strings, headers and cookies; the handler runs in a `vm` context
    - This tests 2.2's code; if it fails, stop and report the counterexample rather than changing `lib/`
    - **Validates: Requirements 7.2, 7.3, 7.9**
  - [x] 2.4 Write the property test for the `www` redirect
    - **Property 2: Only the listed hosts are redirected, to the canonical host with the same path**, in `webContent.property.test.ts`: generated canonical hosts from DNS labels, redirect lists of 0 to 2 hosts, host headers that are listed hosts in mixed case, other hosts, or missing, and URIs as in 2.3
    - **Validates: Requirements 7.4, 7.5, 7.10**
  - [x] 2.5 Write the property test for the rendered CSP
    - **Property 3: The rendered page carries exactly the expected CSP**, in `webContent.property.test.ts`: API origins `https://<label>.execute-api.<region>.amazonaws.com`, CDK-token-shaped strings and origins holding `&` or `"`; regions from `[a-z]{2}-[a-z]+-[1-9]`; the template is the real `infrastructure/site/index.html`
    - **Validates: Requirements 10.2, 10.3, 10.4, 10.5**

- [x] 3. Build the us-east-1 certificate and web ACL
  - [x] 3.1 Write failing tests for `SiteEdge` and `EdgeStack`
    - New `infrastructure/test/SiteEdge.test.ts` per the design's infrastructure tests, for a bare us-east-1 stack per stage config: one `AWS::CertificateManager::Certificate` with `DomainName` the `siteDomain`, `SubjectAlternativeNames` exactly `["www.<siteDomain>"]` when `siteWwwRedirect` and absent otherwise, `ValidationMethod` `DNS`, `DomainValidationOptions` with the config's `HostedZoneId`, no `CertificateName` (R3.1, R3.2, R3.5); `Retain`/`Retain` when `retainData`, `Delete`/`Delete` otherwise (R3.4); one `AWS::WAFv2::WebACL` with `Scope` `CLOUDFRONT`, default allow, no `Name`, metrics and sampled requests on, exactly the three managed rule groups at priorities 0–2 with vendor `AWS` and `OverrideAction` none, `Delete` in both stages (R4.1–R4.3); no `AWS::Route53::RecordSet` or `AWS::Route53::HostedZone` (R3.3, R8.2); exactly these two resources besides metadata (R2.3); no cdk-nag finding (R13.2); logical IDs pinned, with clearly marked `CAPTURED_IN_3_2` placeholders for 3.2 to fill in
    - An `EdgeStack` case in the same file: `CLOUDFRONT_REGION` is `us-east-1`, the stack's region is `us-east-1`, its account is the config's, termination protection follows `retainData`, and `edge.certificate` and `edge.webAclArn` are set (R2.1, R2.2)
    - Run the file and `npx tsc -p infrastructure`: it fails to load (no `SiteEdge` or `EdgeStack` module)
    - _Requirements: 2.1, 2.2, 2.3, 3.1, 3.2, 3.3, 3.4, 3.5, 4.1, 4.2, 4.3, 8.2, 13.2_
  - [x] 3.2 Implement `SiteEdge.ts` and `EdgeStack.ts`
    - New `infrastructure/lib/constructs/SiteEdge.ts` and `infrastructure/lib/stacks/EdgeStack.ts` per the design's "`EdgeStack` and `SiteEdge`" (D1, D3–D5). Not yet created by `buildApp` (5.2 does), so no snapshot changes
    - Fill the captured logical IDs into `SiteEdge.test.ts` and record them here
      - Captured (aws-cdk-lib 2.279.0): `SiteEdge/Certificate` → `SiteEdgeCertificateFEB409CE`, `SiteEdge/WebAcl` → `SiteEdgeWebAclE9EB0AFE`; cdk-nag reported no finding on the bare stack in any of the four configs
    - If synthesis reports a cdk-nag finding on the Edge stack, stop and ask (the design expects none)
    - No test edited apart from the logical IDs. Run `npm run build`, `npx tsc -p infrastructure`, `npm run lint`, the file, `npm test -w infrastructure`
    - _Requirements: 1.7, 2.1, 2.2, 2.3, 3.1, 3.2, 3.3, 3.4, 3.5, 4.1, 4.2, 4.3, 8.2, 13.2_

- [x] 4. Build the `WebHosting` construct
  - [x] 4.1 Write failing tests for `WebHosting`
    - New `infrastructure/test/WebHosting.test.ts` per the design's infrastructure tests, for a bare eu-west-2 stack per stage config with a stub certificate ARN, web ACL ARN, API endpoint, pool and client, and `siteDirectory` the real `infrastructure/site`:
      - Bucket settings, no website configuration, no `Custom::S3AutoDeleteObjects` (R5.1, R5.2); the bucket policy's exact three statements (R5.3); one OAC `s3`/`always`/`sigv4`, the only origin (R5.4)
      - The distribution: `Aliases` exactly the Site_Names, `AcmCertificateArn`, `SslSupportMethod` `sni-only`, `MinimumProtocolVersion` `TLSv1.2_2021`, `WebACLId`, `HttpVersion` `http2and3`, `IPV6Enabled`, `DefaultRootObject` `index.html`, `ViewerProtocolPolicy` `redirect-to-https`, the two managed policy IDs, exactly one viewer-request function association; no `CustomErrorResponses`, `Logging`, `PriceClass`, `CacheBehaviors`, `OriginRequestPolicyId` or `ForwardedValues` (R6.1–R6.4)
      - The function's runtime `cloudfront-js-2.0` and code equal to `routingFunctionCode` for the config (R7.6)
      - The records: an A and an AAAA alias per Site_Name in the config's zone, targeting the distribution, and no other record; none is a Mail_Name; no `AWS::Route53::HostedZone` (R8.1–R8.3)
      - Both deployments' prune, key prefix, cache control and log group; the entry's sources (`index.html` equal to `renderIndexHtml` of the template and the CSP, `config.json` from `siteConfig`), its distribution paths and its dependency on the assets deployment; `DeployLogs` 1 month, `Delete`; the shared handler logs to it (R9.1–R9.5)
      - `FreePlan`: `PlanFamily` `CloudFront`, `PlanTier` `FREE`, `ResourceArns` exactly the distribution's ARN and the web ACL ARN, no `UsageLevel`, no hosted zone (R11.1–R11.3)
      - The acknowledgement list is exactly D16's 14, each with a reason; no other cdk-nag finding (R13.1–R13.3)
      - Logical IDs pinned, with `CAPTURED_IN_4_2` placeholders for 4.2 to fill in
    - `infrastructure/test/PreferencesApi.test.ts` gets no new case: its existing cases passing unchanged show `apiEndpoint` adds no resource, and 5.2's App snapshot shows the entry deployment's `config.json` marker reading the API's `ApiEndpoint` (R12.2)
    - Run the file and `npx tsc -p infrastructure`: it fails to load (no `WebHosting` module)
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 6.1, 6.2, 6.3, 6.4, 7.6, 8.1, 8.2, 8.3, 9.1, 9.2, 9.3, 9.4, 9.5, 11.1, 11.2, 11.3, 13.1, 13.2, 13.3_
  - [x] 4.2 Implement `WebHosting.ts` and expose `PreferencesApi.apiEndpoint`
    - New `infrastructure/lib/constructs/WebHosting.ts` per the design's "`WebHosting` (AppStack, D6–D15)" table, with the construct IDs fixed; one `DeployLogs` object passed to both deployments (D11); acknowledgements per D16 on the narrowest construct; `PreferencesApi.ts` gains only `readonly apiEndpoint` (R12.2). Not yet created by `AppStack` (5.2 does)
    - Check the synthesised Deployment_Handler role and the bucket policy against design evidence step 4 and R5.3; anything extra is a stop. If cdk-nag reports a finding D16 doesn't list, stop and ask
    - Fill the captured logical IDs into `WebHosting.test.ts` and record them here, with the resource counts per stage (design: 14 in dev, 16 in prod)
      - Captured (aws-cdk-lib 2.279.0, identical in all five test configs): `WebHosting/Bucket` → `WebHostingBucket99388AAB`, `Bucket/Policy` → `WebHostingBucketPolicy8CD6D0B1`, `Routing` → `WebHostingRouting627475CA`, `Distribution` → `WebHostingDistributionD99A5BE6`, `Distribution/Origin1/S3OriginAccessControl` → `WebHostingDistributionOrigin1S3OriginAccessControlD7163122`, `SiteA` → `WebHostingSiteA8808636E`, `SiteAaaa` → `WebHostingSiteAaaa55BF5143`, `WwwA` → `WebHostingWwwAAE17CCD3`, `WwwAaaa` → `WebHostingWwwAaaa97A68E9D`, `DeployLogs` → `WebHostingDeployLogsA4D14BF3`, `AssetsDeployment` → `WebHostingAssetsDeploymentCustomResource704E928E`, `EntryDeployment` → `WebHostingEntryDeploymentCustomResource12C33E5A`, `FreePlan` → `WebHostingFreePlanBD73FED5`; the handler `Custom::CDKBucketDeployment8693BB64968944B69AAFB0CC9EB8756C` → `CustomCDKBucketDeployment8693BB64968944B69AAFB0CC9EB8756C81C01536`, its `ServiceRole` → `CustomCDKBucketDeployment8693BB64968944B69AAFB0CC9EB8756CServiceRole89A01265`, its `ServiceRole/DefaultPolicy` → `CustomCDKBucketDeployment8693BB64968944B69AAFB0CC9EB8756CServiceRoleDefaultPolicy88902FDF`
      - Resource counts, excluding `AWS::CDK::Metadata`: 14 in dev, 16 in prod (the `www` pair), as designed
      - IAM as synthesised: the handler role trusts `lambda.amazonaws.com` only and has `AWSLambdaBasicExecutionRole`. Its default policy holds three statements: `s3:GetBucket*`, `s3:GetObject*` and `s3:List*` on the CDK assets bucket and its objects; CDK's `grantReadWrite` on the site bucket and its objects (`s3:Abort*`, `s3:DeleteObject*`, `s3:GetBucket*`, `s3:GetObject*`, `s3:List*`, `s3:PutObject`, `s3:PutObjectLegalHold`, `s3:PutObjectRetention`, `s3:PutObjectTagging`, `s3:PutObjectVersionTagging`); and `cloudfront:CreateInvalidation` and `cloudfront:GetInvalidation` on `*`. The bucket policy holds exactly R5.3's three statements. cdk-nag reported nothing beyond D16's 14 in any config
    - No test edited apart from the logical IDs. Run `npm run build`, `npx tsc -p infrastructure`, `npm run lint`, the file, `npm test -w infrastructure` (the App snapshots don't change: `apiEndpoint` adds no resource)
    - _Requirements: 1.7, 5.1, 5.2, 5.3, 5.4, 6.1, 6.2, 6.3, 6.4, 7.6, 8.1, 8.2, 8.3, 9.1, 9.2, 9.3, 9.4, 9.5, 10.4, 11.1, 11.2, 11.3, 12.2, 13.1, 13.2, 13.3_

- [x] 5. Wire the Edge stacks and `WebHosting` into the app
  - [x] 5.1 Write failing tests for the seven-stack app
    - `infrastructure/test/app.test.ts` (design table rows): `StackKind`, `RESOURCE_TYPES` and `expectedStacks` gain the `edge` kind (certificate, web ACL, metadata; `us-east-1`; protection from `retainData`; no dependencies), the App list gains the `WebHosting` and deployment-handler types (plus the `www` pair for a stage with `siteWwwRedirect`), the App entry's `dependsOn` gains the Edge stack; `synthesises exactly the five expected stacks` → seven, named so; the `BuiltApp` class map gains `edge: EdgeStack` (R2.1, R2.2, R2.6, R2.7)
    - New `S09` cases in `app.test.ts`: every App `Fn::GetStackOutput` names its own stage's Stateful or Edge stack, and each Edge reference has `Region` `us-east-1` (R2.4); no template holds `Custom::CrossRegionExport*`, `AWS::SSM::Parameter`, `Fn::ImportValue` or `AWS::Route53::HostedZone` (R2.5, R8.2); the Edge stacks' tags and `RequireRetention` (R2.2); over `VARIANT_STAGES`, each stage's certificate, aliases and records use its own site names, so a name hard-coded in `lib/` fails (R1.7, R8.1)
    - `NotificationEngine.test.ts` (design table row): `R11.5 … names only its own Stateful stack` → the referenced stacks are exactly the stage's own Stateful and Edge stacks; renamed to say so
    - `snapshot.test.ts` (design table row): `STACKS` gains `TennisProd-Edge` and `TennisDev-Edge`
    - `DataTables.test.ts` (design table row, mechanical): the `new AppStack(scratch, "AppProbe", …)` case passes `edge` from the same `buildApp` result
    - Run the four files and `npx tsc -p infrastructure`: only the new and changed cases fail (the two new snapshot entries are written in 5.2)
    - _Requirements: 1.7, 2.1, 2.2, 2.4, 2.5, 2.6, 2.7, 8.1, 8.2, 15.6, 15.7_
  - [x] 5.2 Create the Edge stacks in `buildApp` and `WebHosting` in `AppStack`
    - `infrastructure/lib/app.ts` and `infrastructure/lib/stacks/AppStack.ts` per the design's "`AppStack`, `buildApp` and `PreferencesApi`" (D1, D2): `<prefix>-Edge` per stage after the Stateful stack, `StageStacks.edge`, `appStack.addStackDependency(edgeStack)`, the `edge` prop, `WebHosting` (construct ID `WebHosting`) after `PreferencesApi` with `siteDirectory` `path.join(__dirname, "..", "..", "site")`
    - Regenerate the snapshots and read the diff with `--patience`: two new Edge entries (2 resources and 2 outputs each); each App entry adds only the `WebHosting` resources, the Deployment_Handler with its role and policy, their nag metadata and the Edge references, with 1.2's `CorsConfiguration` the only change to an existing resource and no `S3Key` change; Stateful and `TennisAccount` entries identical to `main` (R15.2, R15.3). Record the summary, the App resource counts and the new logical IDs
      - Snapshot diff vs `main` (aws-cdk-lib 2.279.0, `--patience`): 1620 lines added, none removed. `TennisAccount`, `TennisProd-Stateful` and `TennisDev-Stateful` byte-identical to `main`. New `TennisDev-Edge` and `TennisProd-Edge` entries: `SiteEdgeCertificateFEB409CE` (dev `Delete`/`Delete`, prod `Retain`/`Retain`) and `SiteEdgeWebAclE9EB0AFE` (`Delete`/`Delete`) plus `CDKMetadata`, and two outputs, `PublishOutputRefSiteEdgeCertificateFEB409CE2F87817D` and `PublishOutputFnGetAttSiteEdgeWebAclE9EB0AFEArn4FD5357A`
      - Each App entry: no resource removed and no existing logical ID or type changed; the only changed existing resource is `PreferencesApi76527AEA` (`Properties.CorsConfiguration`, 1.2's change); the 8 existing `S3Key`s are unchanged and the one new `S3Key` is the Deployment_Handler's. Added: the 4.2 IDs (14 in dev, 16 in prod with `WebHostingWwwAAE17CCD3` and `WebHostingWwwAaaa97A68E9D`) and a new top-level `Mappings` section `AWSCloudFrontPartitionHostedZoneIdMap`, which CDK's `CloudFrontTarget` creates for the alias records' `HostedZoneId` (`Fn::FindInMap`) and nothing else uses. `Parameters`, `Rules` and outputs unchanged. Three `Fn::GetStackOutput`s on the own stage's Edge stack, each with `Region` `us-east-1`: the distribution's `AcmCertificateArn` and `WebACLId`, and `FreePlan`'s second `ResourceArns` entry
      - App resource counts, excluding `AWS::CDK::Metadata`: `TennisDev-App` 73 → 87, `TennisProd-App` 72 → 88. Edge stacks: 2 each
      - IAM and nag as synthesised: the Deployment_Handler role and policy and the bucket policy are exactly 4.2's record. Each App stack has 34 acknowledgements: `main`'s 20 plus exactly D16's 14 (on `WebHosting/Bucket`, `WebHosting/Distribution`, `WebHosting/Distribution/Origin1` and the handler, its role and its default policy), each with a reason. Each Edge stack has none, and synthesis reports no violation
      - Synth with no AWS credentials: seven stacks, `TennisProd-App` and `TennisDev-App` each depend on their own Stateful and Edge stacks, the Edge stacks are in `us-east-1` and depend on nothing, no `missing` context, and no cdk-nag, RequireRetention or lookup message
    - No test edited. Run `npm run build`, `npx tsc -p infrastructure`, `npm run lint`, `npm test -w infrastructure`, `npm run synth -- --quiet` with no AWS credentials (seven stacks, no cdk-nag, RequireRetention or lookup message; R13.1, R13.4)
    - _Requirements: 2.1, 2.2, 2.4, 2.5, 2.6, 2.7, 8.1, 9.5, 12.2, 13.1, 13.4, 15.2, 15.3_

- [x] 6. Checkpoint: verify passes and nothing outside scope changed
  - Run `npm run verify` and `npm run synth -- --quiet` with no AWS credentials; record that all seven stacks synthesise with no cdk-nag or RequireRetention message, that each App stack has `main`'s acknowledgements plus exactly D16's 14 and each Edge stack none (R13.1, R13.2, R13.4)
  - Check `git diff --stat main -- backend packages scripts` is empty (R15.1); `git diff --stat main` on `infrastructure/lib/constructs/{Monitoring,EmailSending,NotificationEngine,SendingDomain,DataTables,UserAuth,TennisFunction}.ts`, `infrastructure/lib/aspects`, `infrastructure/lib/stacks/StatefulStack.ts`, `infrastructure/lib/stacks/AccountStack.ts`, `infrastructure/bin` and `infrastructure/cdk.json` is empty (R15.4, R8.4); `legacy/`, `har/`, `docs/reference/`, `.kiro/specs/10-frontend-app/`, `SPEC.md` and `ARCHITECTURE.md` unchanged (R15.5); no `package.json` or `package-lock.json` change (R15.8)
  - Check `git diff --patience main -- infrastructure/test/__snapshots__/` against R15.2 and R15.3, resource by resource
  - List every changed S01–S07 test file with its change, and confirm each is in the design table or mechanical (R15.6)
  - Ensure all tests pass, ask the user if questions arise.
  - _Requirements: 8.4, 13.1, 13.2, 13.4, 15.1, 15.2, 15.3, 15.4, 15.5, 15.6, 15.8_

- [x] 7. Dev deploy and evidence (USER-RUN)
  - [x] 7.1 Bootstrap us-east-1
    - Pre-check (d) on 2026-12-29 found no `CDKToolkit` stack in us-east-1, so this is needed before any diff that names `TennisDev-Edge` (D3, R16.1, R16.2)
    - **USER-RUN** from `infrastructure/`: `aws-vault exec tennis -- npx cdk bootstrap aws://711801599713/us-east-1 --termination-protection` (no `--bootstrap-customer-key`). It creates the default-qualifier staging bucket, ECR repository and deploy roles in us-east-1; cost about $0 a month
    - **USER-RUN**: `aws-vault exec tennis -- aws cloudformation describe-stacks --stack-name CDKToolkit --region us-east-1 --query 'Stacks[0].[StackStatus,EnableTerminationProtection]'` → `CREATE_COMPLETE`, `true`. The agent records the output and the bootstrap version; anything else is a stop
      - Bootstrap (user-run from `infrastructure/` on branch `spec/09-web-hosting`): `cdk bootstrap` printed "Using default execution policy of 'arn:aws:iam::aws:policy/AdministratorAccess'", "CDKToolkit: termination protection enabled" and "✅ Environment aws://711801599713/us-east-1 bootstrapped."; trusted accounts for deployment and lookup: none
      - `describe-stacks --stack-name CDKToolkit --region us-east-1` → `["CREATE_COMPLETE", true]`, as expected. Bootstrap version (`CDKToolkit` output `BootstrapVersion`): `34`
      - Result: passes (R16.1, R16.2)
    - _Requirements: 16.1, 16.2, 16.14, 16.15, 16.16_
  - [x] 7.2 Review the dev diff
    - **USER-RUN** from `infrastructure/`: `aws-vault exec tennis -- npx cdk diff TennisDev-Stateful TennisDev-Edge TennisDev-App`
    - The agent checks it against design evidence step 3 (R16.3): `TennisDev-Stateful` no differences; `TennisDev-Edge` adds the certificate, the web ACL and two outputs; `TennisDev-App` adds only the `WebHosting` and Deployment_Handler resources and modifies only `PreferencesApi76527AEA` (`CorsConfiguration.AllowOrigins` gains `https://dev.courtping.net`), with no `S3Key` change, no `[-]` and nothing that "requires replacement". Record the result; anything else is a stop
      - Diff (user-run from `infrastructure/`; it used change sets, so replacement information is accurate): `TennisDev-Stateful` "There were no differences"
      - `TennisDev-Edge` (aws://711801599713/us-east-1), a new stack: `[+]` `AWS::CertificateManager::Certificate` `SiteEdgeCertificateFEB409CE` and `AWS::WAFv2::WebACL` `SiteEdgeWebAclE9EB0AFE`; `[+]` outputs `PublishOutputRefSiteEdgeCertificateFEB409CE2F87817D` and `PublishOutputFnGetAttSiteEdgeWebAclE9EB0AFEArn4FD5357A`; plus CDK's standard `BootstrapVersion` parameter, which every new CDK stack carries (not a resource)
      - `TennisDev-App` (eu-west-2): 14 `[+]` resources, exactly 4.2's dev set: `WebHostingBucket99388AAB`, `WebHostingBucketPolicy8CD6D0B1`, `WebHostingRouting627475CA`, `WebHostingDistributionOrigin1S3OriginAccessControlD7163122`, `WebHostingDistributionD99A5BE6`, `WebHostingSiteA8808636E`, `WebHostingSiteAaaa55BF5143`, `WebHostingDeployLogsA4D14BF3`, `WebHostingAssetsDeploymentCustomResource704E928E`, `WebHostingEntryDeploymentCustomResource12C33E5A`, `WebHostingFreePlanBD73FED5`, and the Deployment_Handler's role, policy and function (`CustomCDKBucketDeployment8693BB64968944B69AAFB0CC9EB8756C…`); `[+]` Mapping `AWSCloudFrontPartitionHostedZoneIdMap` (the finding from task 6); one `[~]`: `PreferencesApi76527AEA` `CorsConfiguration.AllowOrigins` gains `https://dev.courtping.net`. No `S3Key` change, no `[-]` resource, nothing "requires replacement"
      - IAM statement changes: the handler role trusting `lambda.amazonaws.com` with `AWSLambdaBasicExecutionRole`; read (`s3:GetBucket*`, `s3:GetObject*`, `s3:List*`) on `cdk-hnb659fds-assets-711801599713-eu-west-2` and `/*`; CDK's standard `BucketDeployment` read-write grant on the web bucket (read, list, put, tagging and delete, as approved in design evidence step 4); `cloudfront:CreateInvalidation` and `GetInvalidation` on `*`; the bucket policy's two TLS denies and the OAC allow (`s3:GetObject`, `s3:ListBucket` to `cloudfront.amazonaws.com` with `AWS:SourceArn` the distribution). Matches 4.2's record and R5.3
      - "Number of stacks with differences: 2". Result: passes (R15.3, R16.3)
    - _Requirements: 15.3, 16.3, 16.14, 16.15, 16.16_
  - [x] 7.3 Deploy the three dev stacks
    - The agent runs `npm run build` and `npm run verify` and records the summary; both must pass
      - Run from the repo root on branch `spec/09-web-hosting`, `verify` with no AWS credentials in the environment: `npm run build` exits 0 (all four `tsc --noEmit` projects)
      - `npm run verify`, "All 8 steps passed.": typecheck PASS 6.8 s; lint PASS 8.6 s; layer-rules PASS 0.8 s ("no dependency violations found (116 modules, 416 dependencies cruised)"); unit PASS 6.5 s (139 suites, 2,250 tests, coverage 100 % statements, functions and lines, 99.55 % branches); integration PASS 8.5 s (9 suites, 126 tests); infrastructure-tests PASS 37.3 s (19 suites, 2,099 tests, 7 snapshots passed, none written); synth PASS 7.8 s (`cdk synth --strict --quiet`, "Successfully synthesized", the seven stacks `TennisProd-Stateful`, `TennisProd-Edge`, `TennisProd-App`, `TennisDev-Stateful`, `TennisDev-Edge`, `TennisDev-App`, `TennisAccount`, no cdk-nag, RequireRetention or lookup message); audit PASS 1.4 s (`--audit-level=high`: the same 18 moderate advisories in the jest/babel-plugin-istanbul and minimatch chains, none high or critical)
      - The `console.error` traces in the infrastructure log come from `RequireRetention.test.ts`'s deliberate violation cases, as in earlier specs. Result: passes; ready for the user-run deploy
    - **USER-RUN** from `infrastructure/`: `aws-vault exec tennis -- npx cdk deploy TennisDev-Stateful TennisDev-Edge TennisDev-App`. Paste the IAM prompt before approving; the agent checks it against design evidence step 4 (R16.5) and says whether to approve
      - Deploy (user-run from `infrastructure/` on branch `spec/09-web-hosting`): `aws-vault exec tennis -- npx cdk deploy TennisDev-Stateful TennisDev-Edge TennisDev-App` completed; total time 443.21 s
      - IAM prompt: the user approved it without pasting it first, so the agent did not see the prompt itself. The R16.5 check was made on the IAM statement and managed-policy tables from 7.2's `cdk diff`, which come from the same synthesised templates (no code change between the diff and the deploy). Those tables match design evidence step 4 and R5.3
    - **USER-RUN**: `aws-vault exec tennis -- aws cloudformation describe-stacks --stack-name <stack> --region <region> --query 'Stacks[0].StackStatus'` for `TennisDev-Stateful` (eu-west-2), `TennisDev-Edge` (us-east-1) and `TennisDev-App` (eu-west-2) → `UPDATE_COMPLETE`, `CREATE_COMPLETE`, `UPDATE_COMPLETE` (R16.4); then `describe-stack-resources` on the Edge and App stacks. The agent records the distribution ID, the bucket name, the web ACL ARN, the certificate ARN and the subscription ARN for 7.4–7.7
      - `describe-stacks`: `TennisDev-Stateful` (eu-west-2) `UPDATE_COMPLETE`; `TennisDev-Edge` (us-east-1) `CREATE_COMPLETE`; `TennisDev-App` (eu-west-2) `UPDATE_COMPLETE`, as expected (R16.4)
      - Identifiers for 7.4–7.7, from `describe-stack-resources`: distribution ID `E1D2KXDXVWCHKQ` (ARN `arn:aws:cloudfront::711801599713:distribution/E1D2KXDXVWCHKQ`); bucket `tennisdev-app-webhostingbucket99388aab-k1oczfn6kity`; web ACL physical ID `SiteEdgeWebAclE9EB0AFE-5lNPNmxFqUrF|c9e7348f-392e-48dd-b447-cfe8b51b672b|CLOUDFRONT`, ARN `arn:aws:wafv2:us-east-1:711801599713:global/webacl/SiteEdgeWebAclE9EB0AFE-5lNPNmxFqUrF/c9e7348f-392e-48dd-b447-cfe8b51b672b`; certificate ARN `arn:aws:acm:us-east-1:711801599713:certificate/36ae7237-eda2-4389-b83c-565384f47968`; subscription ARN `arn:aws:pricingplanmanager::711801599713:subscription:sub_3O91pWZxWDGcy69On0gkWQ58JH0`
      - Also: OAC `E15BN1XPNO5BD8`; routing function `arn:aws:cloudfront::711801599713:function/eu-west-2TennisDevAppWebHostingRouting0DD6ED8F`; deploy log group `TennisDev-App-WebHostingDeployLogsA4D14BF3-g3OKprMnA1As`; records `WebHostingSiteA8808636E` and `WebHostingSiteAaaa55BF5143` on `dev.courtping.net`
      - Result: passes
    - _Requirements: 16.4, 16.5, 16.14, 16.15, 16.16_
  - [x] 7.4 Check the Free plan is active (evidence step 5)
    - **USER-RUN**: `aws-vault exec tennis -- aws pricing-plan-manager get-subscription --arn <subscription ARN> --region us-east-1 --query 'subscription.[planFamily,planTier,status,resourceArns]'` → `CloudFront`, `FREE`, `ACTIVE`, exactly the distribution and web ACL ARNs (R11.4, R16.6). `SYNC_IN_PROGRESS`: wait 5 minutes and repeat; not `ACTIVE` 10 minutes after the deploy is a stop (the web ACL bills pay-as-you-go meanwhile, design Cost)
      - `get-subscription --arn arn:aws:pricingplanmanager::711801599713:subscription:sub_3O91pWZxWDGcy69On0gkWQ58JH0 --region us-east-1` (user-run on 2026-12-29, about 5 minutes after the 7.3 deploy finished) → `["CloudFront", "FREE", "ACTIVE", ["arn:aws:cloudfront::711801599713:distribution/E1D2KXDXVWCHKQ", "arn:aws:wafv2:us-east-1:711801599713:global/webacl/SiteEdgeWebAclE9EB0AFE-5lNPNmxFqUrF/c9e7348f-392e-48dd-b447-cfe8b51b672b"]]`
      - `ACTIVE` on the first check, so no wait was needed. The resource ARNs are exactly the distribution and web ACL recorded in 7.3
      - Result: passes (R11.4, R16.6)
    - _Requirements: 11.4, 16.6, 16.15, 16.16_
  - [x] 7.5 Check the distribution and DNS (evidence steps 6 and 7)
    - **USER-RUN**: `aws-vault exec tennis -- aws cloudfront get-distribution --id <distribution ID> --query 'Distribution.[Status,DistributionConfig.Aliases.Items,DistributionConfig.WebACLId,DistributionConfig.ViewerCertificate.MinimumProtocolVersion,DistributionConfig.HttpVersion]'` → `Deployed`, `["dev.courtping.net"]`, the web ACL ARN, `TLSv1.2_2021`, `http2and3` (R16.7)
      - `get-distribution --id E1D2KXDXVWCHKQ` → `["Deployed", ["dev.courtping.net"], "arn:aws:wafv2:us-east-1:711801599713:global/webacl/SiteEdgeWebAclE9EB0AFE-5lNPNmxFqUrF/c9e7348f-392e-48dd-b447-cfe8b51b672b", "TLSv1.2_2021", "http2and3"]`, as expected; the web ACL ARN is the one recorded in 7.3 (R16.7)
    - **USER-RUN**: `dig +short A dev.courtping.net`, `dig +short AAAA dev.courtping.net` → CloudFront addresses; `aws-vault exec tennis -- aws route53 list-resource-record-sets --hosted-zone-id Z06216701Z8B7HOAH2L28 --query 'ResourceRecordSets[].[Name,Type]' --output text` → pre-check (e)'s records unchanged (S06's six `mail.dev.courtping.net.` records, `NS` and `SOA`), plus `A` and `AAAA` on `dev.courtping.net.` and one validation `CNAME` under `dev.courtping.net.`, and nothing else (R8.4, R16.8)
      - `dig +short A dev.courtping.net` → four CloudFront addresses: `99.86.91.92`, `99.86.91.31`, `99.86.91.28`, `99.86.91.75`. `dig +short AAAA dev.courtping.net` → eight CloudFront addresses in `2600:9000:2117::/48`: `2600:9000:2117:9a00:11:afa6:4e40:93a1` and the same with `b000`, `7800`, `fe00`, `be00`, `8400`, `c400` and `c600` in the fourth group, all ending `:11:afa6:4e40:93a1`
      - `list-resource-record-sets --hosted-zone-id Z06216701Z8B7HOAH2L28` → 11 records: `courtping.net.` `NS` and `SOA`; `dev.courtping.net.` `A` and `AAAA`; `_b8a12c7b299a0fdc486dd7b2e7bc577d.dev.courtping.net.` `CNAME` (the certificate validation record); and S06's six: `_dmarc.mail.dev.courtping.net.` `TXT`, three `._domainkey.mail.dev.courtping.net.` `CNAME`s (`ayo6pwwljvebahvvuwvxgv4x5ykvbwx5`, `m6idyt6mjwpyd6bjukwbkrsxs5ms5icz`, `miykk4hwj75m2qn5hzot3efibwssbk7w`), `bounce.mail.dev.courtping.net.` `MX` and `TXT`
      - Against pre-check (e) (design, Confirmed facts): its eight records (`NS` and `SOA` on `courtping.net.`, `_dmarc` `TXT`, three `_domainkey` `CNAME`s, `bounce` `MX` and `TXT` under `mail.dev.courtping.net.`) are all still present with the same names and types. Pre-check (e) didn't record the three DKIM selectors, so the match on those is by name pattern and type. The three new records are exactly the `A` and `AAAA` on `dev.courtping.net.` and one validation `CNAME` under `dev.courtping.net.`; nothing else is new, and `courtping.net.` still has only `NS` and `SOA` (R8.4, R16.8)
      - Result: passes (R8.4, R16.7, R16.8)
    - _Requirements: 8.4, 16.7, 16.8, 16.15, 16.16_
  - [x] 7.6 Check the key criteria with curl (evidence step 8)
    - **USER-RUN**, each command from design evidence step 8, no AWS credentials needed:
      - Deep link `https://dev.courtping.net/preferences/some/deep/link` → `200`, `content-type: text/html`, `cache-control: no-cache`, the five security headers; `grep -c 'Content-Security-Policy'` → `1`, `connect-src` naming the dev API origin and `https://cognito-idp.eu-west-2.amazonaws.com` (R7.7, R6.7, R10.6, R16.9)
        - User-run on 2026-12-29 at about 10:49 GMT, with no AWS credentials. `curl -sS -D - -o /tmp/s09-deep.html https://dev.courtping.net/preferences/some/deep/link` → `HTTP/2 200`, `content-type: text/html`, `content-length: 688`, `cache-control: no-cache`, `server: AmazonS3`, `x-cache: Miss from cloudfront`, `x-amz-cf-pop: LHR86-P2`, `alt-svc: h3=":443"; ma=86400`
        - The five security headers: `x-xss-protection: 1; mode=block`, `x-frame-options: SAMEORIGIN`, `referrer-policy: strict-origin-when-cross-origin`, `x-content-type-options: nosniff`, `strict-transport-security: max-age=31536000`
        - `grep -c 'Content-Security-Policy'` → `1`; `grep -o 'connect-src[^;]*'` → `connect-src 'self' https://pxdmgzhg42.execute-api.eu-west-2.amazonaws.com https://cognito-idp.eu-west-2.amazonaws.com`, which is the design's D12 `connect-src` with the dev API origin and `eu-west-2` (R7.7, R6.7, R10.6, R16.9)
      - `https://dev.courtping.net/config.json` → the four keys with the dev values in the design's Data Models; `/assets/placeholder.css` → `200`, `cache-control: public, max-age=31536000, immutable` (R9.5, R9.8, R16.10)
        - `curl -sS https://dev.courtping.net/config.json` → `{"apiUrl":"https://pxdmgzhg42.execute-api.eu-west-2.amazonaws.com","userPoolId":"eu-west-2_hHAKjxxDr","userPoolClientId":"1leqn50rieaqguluotski84j2a","region":"eu-west-2"}`: the four keys in `siteConfig`'s order, and each value equals the design's Data Models dev value (R9.5)
        - `/assets/placeholder.css` → `HTTP/2 200`, `content-type: text/css`, `cache-control: public, max-age=31536000, immutable`, and the same five security headers (R9.8, R16.10)
      - `/assets/missing-0000.css` and `/missing.json` → `404` (R7.8, R16.11)
        - `/assets/missing-0000.css` → `404`; `/missing.json` → `404` (R7.8, R16.11)
      - `https://<bucket>.s3.eu-west-2.amazonaws.com/index.html` and the bucket root → `403` (R5.5); `http://dev.courtping.net/` → `301 https://dev.courtping.net/` (R6.5); `curl --tls-max 1.1` fails the handshake (R6.6) (R16.12)
        - Direct bucket `https://tennisdev-app-webhostingbucket99388aab-k1oczfn6kity.s3.eu-west-2.amazonaws.com/index.html` (the bucket recorded in 7.3) → `403`; the bucket root → `403` (R5.5)
        - `http://dev.courtping.net/` → `301 https://dev.courtping.net/` (R6.5)
        - `curl -sS --tls-max 1.1 https://dev.courtping.net/` → `curl: (35) LibreSSL/3.3.6: error:1404B42E:SSL routines:ST_CONNECT:tlsv1 alert protocol version`, so the handshake fails (R6.6, R16.12)
        - Result: passes (R5.5, R6.5, R6.6, R6.7, R7.7, R7.8, R9.5, R9.8, R10.6, R16.9–R16.12)
    - The agent records each status line and header set; any other result is a stop
    - _Requirements: 5.5, 6.5, 6.6, 6.7, 7.7, 7.8, 9.5, 9.8, 10.6, 16.9, 16.10, 16.11, 16.12, 16.15, 16.16_
  - [x] 7.7 Check CORS from the site and the web ACL count (evidence steps 9 and 10)
    - **USER-RUN**: the two preflight requests of design evidence step 9 to `https://pxdmgzhg42.execute-api.eu-west-2.amazonaws.com/me/preferences`, with `Origin: https://dev.courtping.net` → `access-control-allow-origin: https://dev.courtping.net` (R12.4), and with `Origin: https://example.org` → no `access-control-allow-origin` (R12.5)
      - User-run on 2026-12-29 at about 10:49 GMT. `OPTIONS https://pxdmgzhg42.execute-api.eu-west-2.amazonaws.com/me/preferences` with `Origin: https://dev.courtping.net`, `Access-Control-Request-Method: GET`, `Access-Control-Request-Headers: authorization` → `HTTP/2 204`, `access-control-allow-origin: https://dev.courtping.net`, `access-control-allow-methods: GET,OPTIONS,PUT`, `access-control-allow-headers: authorization,content-type`, `vary: origin`, `access-control-max-age: 3600` (R12.4)
      - The same request with `Origin: https://example.org` → `HTTP/2 204` with only `date` and `apigw-requestid`: no `access-control-allow-origin` (R12.5)
    - **USER-RUN**: `aws-vault exec tennis -- aws wafv2 list-web-acls --scope CLOUDFRONT --region us-east-1` → exactly one web ACL, the Edge stack's (R16.13)
      - `aws wafv2 list-web-acls --scope CLOUDFRONT --region us-east-1` → exactly one web ACL: `SiteEdgeWebAclE9EB0AFE-5lNPNmxFqUrF`, ID `c9e7348f-392e-48dd-b447-cfe8b51b672b`, ARN the Edge stack's recorded in 7.3 (R16.13)
      - The response also carries `"NextMarker": "SiteEdgeWebAclE9EB0AFE-5lNPNmxFqUrF"`. One result is well under WAFv2's default `Limit` of 100, and WAFv2 returns a marker equal to the last name even when no more results exist, so the marker doesn't mean a second page
      - Result: passes (R12.4, R12.5, R16.13)
    - The agent records both results; anything else is a stop
    - _Requirements: 12.4, 12.5, 16.13, 16.15, 16.16_

- [x] 8. Update the docs and close out (D23)
  - [x] 8.1 Update INFRASTRUCTURE.md
    - Per D23: §1 (region and hosting rows: the certificate and web ACL as the us-east-1 exceptions), §2 (the Edge stacks, `siteDomain`, `siteWwwRedirect`, `siteOrigins`, the name plan's site rows, the web bucket's removal row without `autoDeleteObjects`), §4 (layout: `EdgeStack`, `SiteEdge`, `WebHosting`, `webContent`, `infrastructure/site/`), §6.3 (CORS on in prod), §6.6 (as built, the Free plan facts, no `crossRegionReferences`), §8 (CFR2, CFR4 and CFR7 comply; the 14 acknowledgements), §9 (the hosting tests), §11 (S09's costs and flags, with Q7's acceptance), §14 item 1 (the us-east-1 exceptions) (R17.1)
    - §12 item 13 marked settled: eligible (pre-check (a) on 2026-12-29: `PAID`, `ACTIVE`), managed policies only and no price class on the plan, the web ACL created by CDK in the Edge stack, and the subscription as `AWS::PricingPlanManager::Subscription` in the App stack; the shared-apex question handed to S11 (R17.2)
    - §10: the us-east-1 bootstrap (7.1's result), the three-stack dev deploy, the Free plan `ACTIVE` check, the S09 deploy notes from 7.2–7.7, and the App-stack teardown with `aws-vault exec tennis -- aws s3 rm s3://<bucket> --recursive --region eu-west-2` first (D10, R17.3)
    - §11 carries the design's Cost section as built: the S09 estimate, the web ACL flag with its bounds, and the restated open sign-up flag with your gate 1 acceptance (R14.1–R14.4)
    - _Requirements: 14.1, 14.2, 14.3, 14.4, 17.1, 17.2, 17.3_
  - [x] 8.2 Update README.md
    - "Bootstrap and deploy (user-run)": the us-east-1 bootstrap, `cdk deploy TennisDev-Stateful TennisDev-Edge TennisDev-App`, the Free plan check and the App teardown, each with `aws-vault exec tennis --` and no secret value; the dev site URL `https://dev.courtping.net` (D18, R17.3, R17.4)
    - _Requirements: 17.3, 17.4_
  - [x] 8.3 Mark S09 done in SPEC_IMPLEMENTATION_PLAN.md
    - The §1 build order (S09, S10, S08, S11) and the S08, S09 and S10 "Order" rows are already in place from when this spec was created; leave them as they are
    - S09's entry: status and evidence (tasks 6 and 7); scope changes (the Free plan subscription as a stack resource instead of a manual step, the per-stage Edge stacks, no `crossRegionReferences`, no `autoDeleteObjects`, the CORS origin being the site's custom domain rather than a CloudFront URL in its "Must not change" row, the "Existing tests that change" list); the Region paragraph naming the ACM certificate as a second us-east-1 exception and the us-east-1 bootstrap; S11's "Scope" row adding `TennisProd-Edge` and replacing "the CloudFront Free plan subscription" with checking prod's plan is `ACTIVE`
    - Hand-offs to S10 (replace `infrastructure/site/` with the build output, keep the `{{CONTENT_SECURITY_POLICY}}` placeholder, widen `style-src` or `img-src` only if a library needs it) and S11 (deploy `TennisProd-Edge` and `TennisProd-App`, check prod's plan is `ACTIVE`, the unsettled shared-apex question, whether to attach the hosted zone to prod's plan (D19), the apex mail hardening that S06 handed on, which S09's apex A and AAAA records don't conflict with) (R17.5)
    - _Requirements: 17.5_
  - [x] 8.4 Run the final verify
    - Run `npm run verify` and record the summary here, with the snapshot diff read with `--patience` and `git status --short` (nothing staged)
      - Run from the repo root on branch `spec/09-web-hosting` (HEAD `54ad189`, the same commit as `main`), after 8.1–8.3, with no AWS credentials in the environment (`env -u AWS_PROFILE -u AWS_ACCESS_KEY_ID -u AWS_SECRET_ACCESS_KEY -u AWS_SESSION_TOKEN npm run verify`); exit 0
      - `npm run verify`, "All 8 steps passed.": typecheck PASS 6.9 s; lint PASS 9.3 s; layer-rules PASS 0.9 s ("no dependency violations found (116 modules, 416 dependencies cruised)"); unit PASS 7.4 s (139 suites, 2,250 tests, coverage 100 % statements, functions and lines, 99.55 % branches); integration PASS 9.2 s (9 suites, 126 tests); infrastructure-tests PASS 48.3 s (19 suites, 2,099 tests, 7 snapshots passed, none written); synth PASS 10.9 s (`cdk synth --strict --quiet`, "Successfully synthesized", the seven stacks `TennisProd-Stateful`, `TennisProd-Edge`, `TennisProd-App`, `TennisDev-Stateful`, `TennisDev-Edge`, `TennisDev-App`, `TennisAccount`, no cdk-nag, RequireRetention or lookup message); audit PASS 2.8 s (`--audit-level=high`: the same 18 moderate advisories as 7.3, in the jest chain through babel-plugin-istanbul, test-exclude, glob and minimatch, none high or critical)
      - The 78 `console.error` traces in the infrastructure log all come from `RequireRetention.test.ts`'s deliberate violation cases, as in 7.3 and earlier specs
      - Snapshot diff (`git diff --patience main --stat -- infrastructure/test/__snapshots__/`): `snapshot.test.ts.snap`, 1620 insertions, no deletions, the same as 5.2's record. `TennisAccount`, `TennisProd-Stateful` and `TennisDev-Stateful` byte-identical to `main`. New `TennisDev-Edge` and `TennisProd-Edge` entries, each `SiteEdgeCertificateFEB409CE` (dev `Delete`/`Delete`, prod `Retain`/`Retain`) and `SiteEdgeWebAclE9EB0AFE` (`Delete`/`Delete`) with the two `PublishOutput…` outputs. Each App entry: no resource removed; added only 4.2's `WebHosting` and Deployment_Handler resources (`TennisDev-App` 14, 73 → 87; `TennisProd-App` 16, 72 → 88 with `WebHostingWwwAAE17CCD3` and `WebHostingWwwAaaa97A68E9D`) and the `Mappings` section `AWSCloudFrontPartitionHostedZoneIdMap`; the only changed existing resource is `PreferencesApi76527AEA` (`CorsConfiguration`: prod gains it with `https://courtping.net`, dev's `AllowOrigins` gains `https://dev.courtping.net`); `main`'s 8 `S3Key`s unchanged plus the handler's one new key; three `Fn::GetStackOutput`s on the own stage's Edge stack, each with `Region` `us-east-1`
      - `git diff --cached --name-only`: empty, so nothing is staged. `git status --short`, S09's files: modified `README.md`, `docs/architecture/INFRASTRUCTURE.md`, `docs/development/SPEC_IMPLEMENTATION_PLAN.md` (8.3's S09 edits), `infrastructure/jest.config.mjs`, `infrastructure/lib/app.ts`, `infrastructure/lib/config.ts`, `infrastructure/lib/constructs/PreferencesApi.ts`, `infrastructure/lib/stacks/AppStack.ts`, `infrastructure/test/{DataTables,EmailSending,Monitoring,NotificationEngine,PreferencesApi,UserAuth,app,bundles,config,snapshot}.test.ts`, `infrastructure/test/__snapshots__/snapshot.test.ts.snap`; untracked `.kiro/specs/09-web-hosting/` (`.config.kiro`, `requirements.md`, `design.md`, `tasks.md`), `infrastructure/lib/constructs/{SiteEdge,WebHosting,webContent}.ts`, `infrastructure/lib/stacks/EdgeStack.ts`, `infrastructure/site/` (`index.html`, `assets/placeholder.css`), `infrastructure/test/{SiteEdge,WebHosting,webContent,webContent.property}.test.ts`
      - The user's separate work, untouched by S09: modified `.kiro/specs/06-matching-and-notification/tasks.md` and the user's own edits in `docs/development/SPEC_IMPLEMENTATION_PLAN.md`; untracked `.kiro/specs/00-dev-workflow/`, the `tasks.meta.json` files of `01-foundation` to `07-auth-and-preferences-api` and `09-web-hosting`, `.kiro/specs/10-frontend-app/`, `.kiro/specs/12-clubspark-provider/` (`.config.kiro`, `requirements.md`, `design.md`, `tasks.md`), `backend/test/fixtures/clubspark/` (nine JSON fixtures) and `docs/reference/CLUBSPARK_PROVIDER_INVESTIGATION.md`
      - Result: passes; nothing staged (R17.6)
    - _Requirements: 17.6_

## Notes

- No sub-task is optional. The property tests 2.3, 2.4 and 2.5 (design Properties 1–3) are required, as in S04 to
  S07; every other test sub-task is the test-first step for the sub-task after it or keeps an existing test passing.
- No test calls AWS or any network service (R13.6). `config.json`'s dev values are deploy-time values, never
  committed.
- Task 7 runs in one sitting of about 40 minutes: 7.1–7.3 take about 30 (mostly the certificate and the
  distribution), 7.4–7.7 about 10. Each evidence sub-task records its own result.
- Prod (`TennisProd-Edge`, `TennisProd-App`, prod's Free plan) is synthesised and tested here and deployed in S11.
- Keep each sub-task's diff reviewable in a few minutes; split anything above about 300 changed lines, not counting
  snapshots.
- Cost (design Cost section): about $0 a month for dev on the Free plan. **Flag:** a web ACL without an active Free
  plan costs about $8 a month per stage; 7.4 checks the plan is `ACTIVE` right after the deploy and 7.7 that no other
  web ACL exists. Dev's `config.json` is public with no budget alert until S08, which you accepted at gate 1 (Q7).

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2"] },
    { "id": 2, "tasks": ["2.1"] },
    { "id": 3, "tasks": ["2.2"] },
    { "id": 4, "tasks": ["2.3", "3.1"] },
    { "id": 5, "tasks": ["2.4", "3.2"] },
    { "id": 6, "tasks": ["2.5", "4.1"] },
    { "id": 7, "tasks": ["4.2"] },
    { "id": 8, "tasks": ["5.1"] },
    { "id": 9, "tasks": ["5.2"] },
    { "id": 10, "tasks": ["6"] },
    { "id": 11, "tasks": ["7.1"] },
    { "id": 12, "tasks": ["7.2"] },
    { "id": 13, "tasks": ["7.3"] },
    { "id": 14, "tasks": ["7.4"] },
    { "id": 15, "tasks": ["7.5"] },
    { "id": 16, "tasks": ["7.6"] },
    { "id": 17, "tasks": ["7.7"] },
    { "id": 18, "tasks": ["8.1", "8.2", "8.3"] },
    { "id": 19, "tasks": ["8.4"] }
  ]
}
```
