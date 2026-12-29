# Requirements Document

## Introduction

S09 (`09-web-hosting`) puts a static site in front of the API. Each stage gets a private S3 bucket served by a
CloudFront distribution on its own name in the project domain `courtping.net`: `dev.courtping.net` for dev, and
`courtping.net` with a `www.courtping.net` redirect for prod. The page is a placeholder `index.html` carrying a
Content-Security-Policy `<meta>` tag, which S10's React app replaces. A CloudFront Function serves `index.html` for
every path with no file extension, a missing asset is a real 404, and the bucket refuses every request that doesn't
come through the distribution. `config.json` (API URL, user pool ID, SPA client ID, region) is written at deploy time.

AWS requires the distribution's ACM certificate and its CloudFront web ACL in us-east-1, so each stage gains a third
stack, `<prefix>-Edge`, in us-east-1 with only those two resources. Its App stack reads them through CDK's weak
cross-stack references (`Fn::GetStackOutput` with a `Region`). The App stack also subscribes its distribution and web
ACL to the CloudFront Free flat-rate plan through an `AWS::PricingPlanManager::Subscription` resource, so the web ACL
isn't billed on pay-as-you-go. The hosted zone `courtping.net` is imported, never created; the site names are
`StageConfig` values; S06's mail records under `mail.courtping.net` and `mail.dev.courtping.net` are untouched. The
API's CORS allow-list gains each stage's site origin, which turns CORS on in prod for the first time.

The scope comes from `docs/development/SPEC_IMPLEMENTATION_PLAN.md` (§1's build order S09, S10, S08, S11, decided
2026-12-28, and the S09 entry) and the hand-offs recorded there from S06 (the imported zone, the reserved site names,
the `siteOrigins` entries, ACM in us-east-1) and S07 (`siteOrigins` drives CORS, D21; no `CfnOutput`s for IDs, D24).
The designs it builds on are INFRASTRUCTURE.md §2, §3, §4, §6.3, §6.6, §8, §9, §10, §11 and §12 item 13, and this
spec's `design.md`, whose decision IDs (D1–D23) and questions (Q1–Q7) the criteria cite.

Criterion IDs are written `R<n>.<m>` elsewhere (R7.2 is Requirement 7, criterion 2). The gate 1 questions Q1 to Q7 at
the end were answered on 2026-12-29: you accepted every recommendation, so design decisions D1 to D7 are confirmed and
the criteria encode them. The read-only pre-checks that Q5 asked for were run by you the same day; their results are
recorded in R16.1 and the design's Confirmed facts. One fact stays open by decision: whether two Free plans in one
account may use the same apex domain (`courtping.net`) isn't stated in the AWS documentation and can only be found by
subscribing prod's distribution, which S11 does (design Risks).

## Glossary

- **Repository**: the git repository at the workspace root, on branch `spec/09-web-hosting`.
- **User**: the project owner, who runs every command that uses the `tennis` aws-vault profile.
- **Agent**: the Kiro task agent that implements this spec.
- **CDK_App**: the CDK app built by `buildApp()` in `infrastructure/lib/app.ts`.
- **Stage_Config**: the `StageConfig` of one stage in `infrastructure/lib/config.ts`.
- **Project_Domain**: `courtping.net`, registered by the User in Route 53 (S06 Q11).
- **Hosted_Zone**: the existing public Route 53 hosted zone of the Project_Domain, ID `Z06216701Z8B7HOAH2L28`, held
  in `HOSTED_ZONE` and passed to every construct through the Stage_Config field `hostedZone` (S06 D40). S09 imports
  it and never creates, changes or deletes it.
- **Site_Domain**: the Stage_Config field `siteDomain`: `courtping.net` (the zone apex) in prod and
  `dev.courtping.net` in dev.
- **Www_Name**: `www.` followed by the Site_Domain. Only prod has one (Stage_Config field `siteWwwRedirect` `true`,
  Q1).
- **Site_Names**: the Site_Domain, plus the Www_Name when the stage's `siteWwwRedirect` is `true`.
- **Redirect_Hosts**: the list `["www.<siteDomain>"]` when the stage's `siteWwwRedirect` is `true`, and `[]` when it is
  `false`.
- **Site_Origin**: `https://` followed by the Site_Domain.
- **Site_Origins**: the Stage_Config field `siteOrigins`, the API's CORS allow-list (S07 D21).
- **Mail_Names**: each stage's `sesIdentity` (`mail.courtping.net`, `mail.dev.courtping.net`) and every name under
  one, where S06's `SendingDomain` writes its DKIM, MAIL FROM and DMARC records.
- **Stateful_Stack**: `TennisProd-Stateful` or `TennisDev-Stateful`, in eu-west-2.
- **App_Stack**: `TennisProd-App` or `TennisDev-App`, in eu-west-2.
- **Edge_Stack**: `TennisProd-Edge` or `TennisDev-Edge`, the per-stage us-east-1 stack built by
  `infrastructure/lib/stacks/EdgeStack.ts` (D1).
- **Site_Edge**: the `SiteEdge` construct in `infrastructure/lib/constructs/SiteEdge.ts`, in each Edge_Stack.
- **Certificate**: the ACM certificate `SiteEdge/Certificate` of a stage.
- **Web_Acl**: the WAF web ACL `SiteEdge/WebAcl` of a stage, with `CLOUDFRONT` scope.
- **Web_Hosting**: the `WebHosting` construct in `infrastructure/lib/constructs/WebHosting.ts`, in each App_Stack.
- **Site_Bucket**: the S3 bucket `WebHosting/Bucket`.
- **Distribution**: the CloudFront distribution `WebHosting/Distribution`.
- **Oac**: the CloudFront origin access control that the Distribution's S3 origin signs requests with.
- **Routing_Function**: the CloudFront Function `WebHosting/Routing`, attached on viewer request.
- **Routing_Code**: the JavaScript source returned by `routingFunctionCode` in
  `infrastructure/lib/constructs/webContent.ts`, which the Routing_Function runs.
- **Extensionless_Path**: a request URI whose last segment, the text after its last `/`, contains no `.`.
- **Site_Records**: the Route 53 `A` and `AAAA` alias records that the Web_Hosting creates for the Site_Names.
- **Assets_Deployment**: the `BucketDeployment` `WebHosting/AssetsDeployment` that uploads the site's `assets/`.
- **Entry_Deployment**: the `BucketDeployment` `WebHosting/EntryDeployment` that uploads `index.html` and
  `config.json`.
- **Deployment_Handler**: CDK's shared `Custom::CDKBucketDeployment…` Lambda function at App_Stack scope, with its role
  and policy, which both deployments use.
- **Deploy_Logs**: the log group `WebHosting/DeployLogs` that the Deployment_Handler writes to.
- **Site_Template**: `infrastructure/site/index.html`, holding the placeholder `{{CONTENT_SECURITY_POLICY}}`.
- **Rendered_Index**: the `index.html` that `renderIndexHtml` builds from the Site_Template and the Csp.
- **Csp**: the Content-Security-Policy value returned by `contentSecurityPolicy` (D12).
- **Site_Config**: the `config.json` body built by `siteConfig` (D13).
- **Free_Plan_Subscription**: the `AWS::PricingPlanManager::Subscription` resource `WebHosting/FreePlan` (Q4, D6).
- **Preferences_Api**: the `PreferencesApi` construct of S07, whose HTTP API has the logical ID
  `PreferencesApi76527AEA`.
- **Security_Headers_Policy**: CloudFront's managed response headers policy `SecurityHeadersPolicy`
  (`67f7725c-6f97-4210-82d7-5512b31e9d03`).
- **Caching_Optimized**: CloudFront's managed cache policy `CachingOptimized`
  (`658327ea-f89d-4fab-a63d-7e88639e58f6`).
- **Stateful_Snapshots**, **Edge_Snapshots** and **App_Snapshots**: the entries for those stacks in
  `infrastructure/test/__snapshots__/snapshot.test.ts.snap`; **Account_Snapshot** is `TennisAccount`'s entry.
- **Verify_Command**: `npm run verify`, with its eight steps.
- **Legacy_Stack**: `TennisNotifierStack`, deployed from `legacy/infrastructure/`.

## Requirements

### Requirement 1: Stage settings for the sites

**User Story:** As the owner, I want each stage's site names and CORS origins in the stage config, so that the domain
lives in one file and each stage serves and allows only its own site.

#### Acceptance Criteria

1. THE Stage_Config SHALL hold `siteDomain` `courtping.net`, `siteWwwRedirect` `true` and `siteOrigins` `["https://courtping.net"]` for prod, and `siteDomain` `dev.courtping.net`, `siteWwwRedirect` `false` and `siteOrigins` `["http://localhost:5173", "https://dev.courtping.net"]` for dev (Q1, Q2, D14).
2. IF a Stage_Config's `siteDomain` is neither its `hostedZone` zone name nor a subdomain of it, THEN THE infrastructure tests SHALL fail.
3. IF a Stage_Config's `siteDomain` equals any stage's `sesIdentity`, equals `mail.` followed by the zone name, or is a name under any stage's `sesIdentity`, THEN THE infrastructure tests SHALL fail.
4. IF the two stages' `siteDomain` values are equal, THEN THE infrastructure tests SHALL fail.
5. IF a Stage_Config's `siteOrigins` doesn't contain its Site_Origin exactly once, or holds an entry that isn't an origin (a scheme, a host and an optional port, with no path or trailing slash), THEN THE infrastructure tests SHALL fail.
6. IF a Stage_Config's `siteWwwRedirect` is `true` while its `siteDomain` isn't its `hostedZone` zone name, THEN THE infrastructure tests SHALL fail.
7. THE Project_Domain SHALL appear under `infrastructure/lib/` only in `infrastructure/lib/config.ts`, as the `HOSTED_ZONE` zone name and the `senderAddress`, `sesIdentity`, `siteDomain` and `siteOrigins` values, and S06's R10.8 source scan in `config.test.ts` SHALL cover every file that S09 adds under `infrastructure/lib/` without any change to the scan.
8. THE Stage_Config SHALL keep `hostedZone` set to `HOSTED_ZONE` in both stages, and every other existing field unchanged.

### Requirement 2: Edge stacks in us-east-1

**User Story:** As the owner, I want each stage's certificate and web ACL in their own us-east-1 stack, so that the two
resources AWS requires there stay apart per stage and everything else stays in eu-west-2.

#### Acceptance Criteria

1. THE CDK_App SHALL create one Edge_Stack per stage, named `TennisProd-Edge` and `TennisDev-Edge`, in the stage's account and the region `us-east-1`, holding one Site_Edge with the construct ID `SiteEdge` (Q3, D1).
2. THE Edge_Stack SHALL have termination protection exactly when the stage's `retainData` is `true`, the stage's tags, and the RequireRetention aspect with the stage's `retainData`, as the stage's other stacks have.
3. THE Edge_Stack SHALL hold exactly two resources besides `AWS::CDK::Metadata`, the Certificate and the Web_Acl, and exactly two outputs, the ones CDK creates for the App_Stack's references to them.
4. THE App_Stack SHALL read the Certificate ARN and the Web_Acl ARN through `Fn::GetStackOutput` with `Region` `us-east-1` and its own stage's Edge_Stack name, and every `Fn::GetStackOutput` in an App_Stack's template SHALL name its own stage's Stateful_Stack or Edge_Stack (D2).
5. THE templates of the CDK_App SHALL hold no `Custom::CrossRegionExportWriter`, no `Custom::CrossRegionExportReader`, no `AWS::SSM::Parameter` and no `Fn::ImportValue` (D2).
6. THE App_Stack SHALL depend on its own stage's Stateful_Stack and Edge_Stack, and THE Edge_Stack SHALL depend on no stack.
7. THE CDK_App SHALL synthesise exactly seven stacks: `TennisProd-Stateful`, `TennisProd-Edge`, `TennisProd-App`, `TennisDev-Stateful`, `TennisDev-Edge`, `TennisDev-App` and `TennisAccount`, and `buildApp()` SHALL return each stage's Edge_Stack in a new `edge` slot of its stage's stacks.

### Requirement 3: Site certificate

**User Story:** As the owner, I want each stage's certificate to name exactly its site names and to validate itself in
the existing zone, so that HTTPS works on the real names with no record I have to add by hand.

#### Acceptance Criteria

1. THE Site_Edge SHALL create exactly one Certificate, whose domain name is the stage's Site_Domain, with DNS validation whose validation zone is the Hosted_Zone's ID (D4).
2. THE Certificate SHALL have the Www_Name as its only subject alternative name for a stage whose `siteWwwRedirect` is `true`, and no subject alternative name for a stage whose `siteWwwRedirect` is `false` (Q1).
3. THE Edge_Stack SHALL create no Route 53 record set, because ACM writes the Certificate's validation records into the Hosted_Zone.
4. THE Certificate SHALL be retained on deletion and replacement in a stage whose `retainData` is `true`, and deleted with its stack in a stage whose `retainData` is `false` (Q3, D4).
5. THE Certificate SHALL have no `certificateName`, the default key algorithm and certificate transparency logging on.

### Requirement 4: Web ACL

**User Story:** As the owner, I want each distribution protected by a web ACL that fits the Free plan, so that common
attacks are blocked at the edge at no extra cost.

#### Acceptance Criteria

1. THE Site_Edge SHALL create exactly one Web_Acl with scope `CLOUDFRONT`, default action allow, no physical name, and CloudWatch metrics and sampled requests on (D5).
2. THE Web_Acl SHALL hold exactly three rules, each with override action none and its own metrics and sampled requests on: the AWS managed rule groups `AWSManagedRulesCommonRuleSet` at priority 0, `AWSManagedRulesAmazonIpReputationList` at priority 1 and `AWSManagedRulesKnownBadInputsRuleSet` at priority 2, each from vendor `AWS`.
3. THE Web_Acl SHALL be deleted with its stack in both stages (D5).

### Requirement 5: Site bucket and origin access

**User Story:** As the owner, I want the site's files in a private bucket that only the distribution can read, so that
nobody reaches the files except through CloudFront.

#### Acceptance Criteria

1. THE Web_Hosting SHALL create exactly one Site_Bucket with all four Block Public Access settings on, S3-managed encryption, versioning off, no website configuration, no physical name and removal policy `DESTROY`.
2. THE Site_Bucket SHALL be created without `autoDeleteObjects`, and THE App_Stack SHALL hold no `Custom::S3AutoDeleteObjects` resource (Q6, D10).
3. THE Site_Bucket's policy SHALL hold exactly three statements: a deny of every request without TLS, a deny of every request with a TLS version below 1.2, and one allow of `s3:GetObject` and `s3:ListBucket` on the Site_Bucket and its objects for the principal `cloudfront.amazonaws.com` with the condition `StringEquals` `AWS:SourceArn` equal to the Distribution's ARN (D8).
4. THE Web_Hosting SHALL create exactly one Oac, with origin type `s3`, signing behaviour `always` and signing protocol `sigv4`, and THE Distribution's only origin SHALL be the Site_Bucket through that Oac.
5. WHEN a request reaches the Site_Bucket's S3 endpoint directly, without the Distribution's Oac signature, THE Site_Bucket SHALL refuse it with status 403 (plan key criterion).

### Requirement 6: Distribution

**User Story:** As the owner, I want one distribution per stage on the site names with modern TLS, the web ACL and the
managed security headers, so that the site is served securely within the Free plan's features.

#### Acceptance Criteria

1. THE Web_Hosting SHALL create exactly one Distribution whose aliases are exactly the stage's Site_Names (Q1, Q2).
2. THE Distribution SHALL use the Certificate with SSL support method `sni-only` and minimum protocol version `TLSv1.2_2021`, HTTP version `http2and3`, IPv6 on, the Web_Acl's ARN as its web ACL, and the default root object `index.html`.
3. THE Distribution's default behaviour SHALL use viewer protocol policy `redirect-to-https`, the Caching_Optimized cache policy and the Security_Headers_Policy, and SHALL hold exactly one function association, the Routing_Function on viewer request.
4. THE Distribution SHALL have no custom error responses, no access logging, no price class, no cache behaviour besides the default, no origin request policy and no forwarded values.
5. WHEN a request uses `http://` on a Site_Name, THE Distribution SHALL answer with status 301 and the same URL on `https://`.
6. IF a client offers only TLS 1.1 or an older protocol, THEN THE Distribution SHALL refuse the TLS handshake.
7. WHEN the Distribution answers a request for a Site_Domain, THE response SHALL carry the Security_Headers_Policy headers `Strict-Transport-Security: max-age=31536000`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy: strict-origin-when-cross-origin` and `X-XSS-Protection: 1; mode=block`.

### Requirement 7: Routing function and the plan's key criteria

**User Story:** As a user, I want any deep link into the app to load the app and a missing file to be reported as
missing, so that bookmarks work and broken asset links are visible.

#### Acceptance Criteria

1. THE Routing_Code SHALL be built by `routingFunctionCode` from the stage's Site_Domain and Redirect_Hosts, SHALL define a global `handler` for the `cloudfront-js-2.0` runtime, SHALL use no `import`, `require`, `fetch`, `setTimeout` or `setInterval`, and SHALL be shorter than 10 KB (D9).
2. WHEN a viewer request's host isn't a Redirect_Host and its URI is an Extensionless_Path, THE Routing_Function SHALL return the request with its URI set to `/index.html` and its method, query string, headers and cookies unchanged.
3. WHEN a viewer request's host isn't a Redirect_Host and its URI isn't an Extensionless_Path, THE Routing_Function SHALL return the request unchanged.
4. WHEN a viewer request's `host` header, lower-cased, is a Redirect_Host, THE Routing_Function SHALL return a response with status 301, status description `Moved Permanently`, a `location` header `https://<siteDomain><uri>` without the query string, and no body (Q1, D9).
5. IF a viewer request has no `host` header, THEN THE Routing_Function SHALL handle it as a request from a host that isn't a Redirect_Host, without throwing.
6. THE Routing_Function SHALL have runtime `cloudfront-js-2.0` and code equal to `routingFunctionCode` for the stage's Site_Domain and Redirect_Hosts.
7. WHEN an Extensionless_Path is requested on a Site_Domain, THE Distribution SHALL return status 200 with the Rendered_Index (plan key criterion).
8. WHEN a path that isn't an Extensionless_Path names no object in the Site_Bucket, THE Distribution SHALL return status 404 (plan key criterion, D8).
9. FOR ALL request URIs starting with `/` and all hosts that aren't Redirect_Hosts, THE Routing_Function SHALL set the URI to `/index.html` exactly when the URI is an Extensionless_Path and leave every other request field unchanged (Property 1).
10. FOR ALL canonical hosts, Redirect_Hosts lists, URIs and host headers, THE Routing_Function SHALL return a 301 exactly when the lower-cased host is in the list, with `location` `https://<canonical host><uri>`, and SHALL return no 301 for an empty list (Property 2).

### Requirement 8: DNS records in the imported zone

**User Story:** As the owner, I want the site names pointed at the distribution in the existing zone without touching
the zone or the mail records, so that the site resolves and email keeps working.

#### Acceptance Criteria

1. THE Web_Hosting SHALL create, in the Hosted_Zone, exactly one `A` and one `AAAA` alias record for each Site_Name, each targeting the Distribution's domain name with CloudFront's alias hosted zone ID, and no other record (D15).
2. THE Site_Edge and the Web_Hosting SHALL import the Hosted_Zone from the Stage_Config field `hostedZone` with no AWS lookup at synthesis, and THE templates of the CDK_App SHALL hold no `AWS::Route53::HostedZone`.
3. THE record sets that S09 adds SHALL each have a name that is a Site_Name, and none SHALL be a Mail_Name.
4. THE S09 deploy SHALL leave every record under the Mail_Names unchanged, and `infrastructure/lib/constructs/SendingDomain.ts` SHALL be unchanged.

### Requirement 9: Site content and deployments

**User Story:** As the owner, I want the site's files uploaded with the right cache settings and its configuration
written at deploy time, so that a deploy shows the new page at once and assets are cached for a year.

#### Acceptance Criteria

1. THE Web_Hosting SHALL create an Assets_Deployment that uploads the site directory's `assets/` under the key prefix `assets/`, with `Cache-Control` `public, max-age=31536000, immutable`, `prune` `false` and no distribution invalidation (D11).
2. THE Web_Hosting SHALL create an Entry_Deployment that uploads the Rendered_Index as `index.html` and the Site_Config as `config.json`, with `Cache-Control` `no-cache` and `prune` `false`, and that invalidates exactly the paths `/index.html` and `/config.json` on the Distribution (D11).
3. THE Entry_Deployment SHALL depend on the Assets_Deployment, so that a new `index.html` is uploaded only after the assets it names.
4. THE Assets_Deployment and the Entry_Deployment SHALL both name Deploy_Logs, a log group kept for 1 month and deleted with its stack, and THE Deployment_Handler SHALL log to Deploy_Logs.
5. THE Site_Config SHALL hold exactly the keys `apiUrl`, `userPoolId`, `userPoolClientId` and `region`, in that order, with the Preferences_Api's endpoint, the stage's S07 user pool ID, its SPA client ID and the stage's region, resolved at deploy time (D13, D21).
6. THE Repository SHALL hold the Site_Template, with the placeholder `{{CONTENT_SECURITY_POLICY}}` once, as the `content` attribute of a `<meta http-equiv="Content-Security-Policy">` element that directly follows `<meta charset="utf-8" />`, and `infrastructure/site/assets/placeholder.css`.
7. IF the Site_Template holds the placeholder zero times or more than once, THEN `renderIndexHtml` SHALL throw an error naming the placeholder, so that synthesis fails.
8. WHEN `/assets/placeholder.css` is requested on the dev Site_Domain after the dev deploy, THE Distribution SHALL return status 200 with `Cache-Control` `public, max-age=31536000, immutable`, and `/index.html` and `/config.json` SHALL be served with `Cache-Control` `no-cache`.

### Requirement 10: Content-Security-Policy

**User Story:** As a user, I want the page to allow scripts and connections only from the site, the stage's API and
Cognito, so that injected content can't load code or send my data elsewhere.

#### Acceptance Criteria

1. THE `contentSecurityPolicy` function SHALL return exactly the ten directives `default-src 'self'`, `script-src 'self'`, `style-src 'self'`, `img-src 'self' data:`, `font-src 'self'`, `connect-src …`, `base-uri 'self'`, `form-action 'self'`, `object-src 'none'` and `upgrade-insecure-requests`, in that order, joined by `; ` (D12).
2. THE Csp's `connect-src` directive SHALL name exactly `'self'`, the stage's API origin and `https://cognito-idp.<region>.amazonaws.com` for the stage's region.
3. THE `renderIndexHtml` function SHALL return the Site_Template with only the placeholder replaced by the Csp, with `&` written as `&amp;` and `"` as `&quot;`.
4. WHEN the API origin is a CDK token string, THE `renderIndexHtml` function SHALL pass the token through unchanged, so that CDK resolves the stage's API origin at deploy time.
5. FOR ALL API origins and regions, THE Rendered_Index SHALL contain exactly one Content-Security-Policy `<meta>` element whose `content`, unescaped, equals the Csp for that origin and region, and the rest of the Rendered_Index SHALL equal the Site_Template (Property 3).
6. WHEN the deep link of R7.7 is served on the dev Site_Domain, THE Rendered_Index SHALL hold one Content-Security-Policy `<meta>` element whose `connect-src` names the dev API origin and `https://cognito-idp.eu-west-2.amazonaws.com`.

### Requirement 11: CloudFront Free plan

**User Story:** As the owner, I want each distribution and its web ACL on the CloudFront Free plan from the same
deploy that creates them, so that the web ACL never runs up pay-as-you-go charges.

#### Acceptance Criteria

1. THE Web_Hosting SHALL create exactly one Free_Plan_Subscription with `PlanFamily` `CloudFront`, `PlanTier` `FREE`, `ResourceArns` exactly the Distribution's ARN and the Web_Acl's ARN, and no `UsageLevel` (Q4, D6).
2. THE Free_Plan_Subscription SHALL name no hosted zone in its `ResourceArns` (D19).
3. THE Free_Plan_Subscription SHALL reference the Distribution's ARN, so that CloudFormation creates it after the Distribution and deletes it before the Distribution.
4. WHEN the dev App_Stack deploy has finished, THE dev Free_Plan_Subscription SHALL report plan family `CloudFront`, tier `FREE`, status `ACTIVE` and exactly the dev Distribution's and dev Web_Acl's ARNs, within 10 minutes of the deploy.

### Requirement 12: API CORS for the site

**User Story:** As a user, I want the site to be allowed to call the API from its own origin and other sites refused,
so that the frontend works and no other page can call the API from a browser.

#### Acceptance Criteria

1. THE Preferences_Api SHALL allow exactly the stage's Site_Origins as CORS origins, so that prod gains a CORS configuration allowing `https://courtping.net` and dev's allows `http://localhost:5173` and `https://dev.courtping.net` (D14).
2. THE Preferences_Api SHALL keep every other setting and resource unchanged, and SHALL gain only a public read-only `apiEndpoint` property.
3. THE Site_Origins of both stages SHALL hold no `*.cloudfront.net` origin (Q2, D7).
4. WHEN a CORS preflight request with `Origin: https://dev.courtping.net` reaches the dev API's `/me/preferences`, THE dev API SHALL answer with `access-control-allow-origin: https://dev.courtping.net`.
5. IF a CORS preflight request to the dev API names an origin that isn't in dev's Site_Origins, THEN THE dev API SHALL answer without an `access-control-allow-origin` header.

### Requirement 13: Compliance and tooling

**User Story:** As the owner, I want the new stacks to pass the project's compliance checks with every exception
written down, so that synthesis stays strict and clean.

#### Acceptance Criteria

1. THE CDK_App SHALL synthesise all seven stacks under `cdk synth --strict` with cdk-nag and RequireRetention reporting no error, warning or info message.
2. THE App_Stack SHALL acknowledge exactly the 14 findings that design D16 lists, each on the narrowest construct and each with a written reason, and THE Edge_Stack SHALL acknowledge none.
3. THE Distribution SHALL comply with `AwsSolutions-CFR2`, `AwsSolutions-CFR4` and `AwsSolutions-CFR7` without an acknowledgement.
4. WHEN `npm run synth` runs without AWS credentials, THE CDK_App SHALL synthesise all seven stacks with no context lookup.
5. THE infrastructure Jest config `infrastructure/jest.config.mjs` SHALL transform fast-check as the root Jest config does, so that the S09 property tests run in the infrastructure workspace (D17).
6. THE S09 tests SHALL make no request to AWS or any other network service.

### Requirement 14: Cost

**User Story:** As the owner, I want S09's cost estimated and any risk above £5 a month flagged before I deploy, so
that hosting the site can't run up the bill unnoticed.

#### Acceptance Criteria

1. THE design SHALL estimate the monthly cost of S09's additions for dev at 10 users: CloudFront, WAF, CloudFront Functions and TLS under the Free plan, ACM, Route 53, S3, the Deployment_Handler, invalidations and the us-east-1 bootstrap.
2. THE design SHALL flag that a Web_Acl without an active Free_Plan_Subscription costs about $8 a month per stage, and SHALL name the bounds that limit that time (D6, D5, R16.6, R16.13).
3. THE design SHALL restate the open sign-up flag of S06 and S07 with the dev Site_Config published at `https://dev.courtping.net/config.json` and no budget alert until S08, and the User's gate 1 acceptance of it (Q7, D22).
4. IF any S09 estimate exceeds £5 a month, THEN THE design SHALL name the bound that limits it and record the User's decision on it.

### Requirement 15: What must not change

**User Story:** As the owner, I want S09 to add the site without disturbing the stored data, the backend, email or the
old system, so that dev keeps polling and emailing and nothing stateful is replaced.

#### Acceptance Criteria

1. THE files under `backend/`, `packages/` and `scripts/` SHALL be unchanged.
2. THE Stateful_Snapshots and the Account_Snapshot SHALL equal those on `main`.
3. THE App_Snapshots SHALL differ from `main` only by the added Web_Hosting resources, the Deployment_Handler with its role and policy, their cdk-nag metadata, the references to the Edge_Stack outputs, and the `CorsConfiguration` of `PreferencesApi76527AEA`; every existing logical ID and resource type SHALL be kept and no `S3Key` SHALL change.
4. THE construct files `Monitoring.ts`, `EmailSending.ts`, `NotificationEngine.ts`, `SendingDomain.ts`, `DataTables.ts`, `UserAuth.ts` and `TennisFunction.ts`, the aspects under `infrastructure/lib/aspects/`, `infrastructure/lib/stacks/StatefulStack.ts`, `infrastructure/lib/stacks/AccountStack.ts`, `infrastructure/bin/` and `infrastructure/cdk.json` SHALL be unchanged.
5. THE files under `legacy/`, `har/`, `docs/reference/` and `.kiro/specs/10-frontend-app/`, root `SPEC.md` and root `ARCHITECTURE.md` SHALL be unchanged, and THE Legacy_Stack SHALL keep running unchanged.
6. THE S01 to S07 tests SHALL pass with unchanged case names and expected outcomes, apart from the cases that the design's "Existing tests that change" table lists; outside those cases, test code may change only mechanically (imports, setup helpers, construct props and `StageConfig` literals).
7. IF an existing test case outside the design's "Existing tests that change" table has to change, THEN THE Agent SHALL stop and ask the User before editing it, and the table SHALL record the answer.
8. THE Repository SHALL add no dependency to any `package.json` and no entry to `package-lock.json`.

### Requirement 16: Dev deploy and evidence (user-run)

**User Story:** As the owner, I want S09 deployed to dev with recorded evidence of the plan's key criteria, so that S10
builds on a site proven in AWS and S11 deploys prod with known results.

#### Acceptance Criteria

1. THE design SHALL record the read-only pre-checks that the User ran on 2026-12-29 (design evidence step 1): (a) `freetier get-account-plan-state` returned `accountPlanType` `PAID`, `accountPlanStatus` `ACTIVE` and 0 USD of remaining credits, so the account is eligible for the Free plan; (b) `cloudformation describe-type` for `AWS::PricingPlanManager::Subscription` in eu-west-2 returned `PUBLIC` and `FULLY_MUTABLE`, so D6 holds with no fallback; (c) `pricing-plan-manager list-subscriptions` in us-east-1 returned `[]`; (d) `describe-stacks CDKToolkit` in us-east-1 returned "Stack with id CDKToolkit does not exist"; (e) the Hosted_Zone held only `NS` and `SOA` on `courtping.net.`, `_dmarc.mail.dev.courtping.net.` `TXT`, three `_domainkey.mail.dev.courtping.net.` `CNAME`s, and `bounce.mail.dev.courtping.net.` `MX` and `TXT`; (f) `wafv2 list-web-acls --scope CLOUDFRONT` in us-east-1 returned no web ACL; (g) `cloudfront list-distributions` returned `null`.
2. WHEN the User runs `aws-vault exec tennis -- npx cdk bootstrap aws://711801599713/us-east-1 --termination-protection` before the first S09 deploy, THE `CDKToolkit` stack in us-east-1 SHALL report `CREATE_COMPLETE` with termination protection `true` (D3, pre-check d).
3. WHEN the User runs `aws-vault exec tennis -- npx cdk diff TennisDev-Stateful TennisDev-Edge TennisDev-App` from `infrastructure/`, THE diff SHALL show no difference for `TennisDev-Stateful`, only the Certificate, the Web_Acl and two outputs added for `TennisDev-Edge`, and for `TennisDev-App` only added Web_Hosting and Deployment_Handler resources and a change to `PreferencesApi76527AEA`'s `CorsConfiguration` that adds `https://dev.courtping.net`, with no `S3Key` change, no removed resource and no replacement.
4. WHEN the User runs `aws-vault exec tennis -- npx cdk deploy TennisDev-Stateful TennisDev-Edge TennisDev-App` from `infrastructure/`, immediately after the Agent's `npm run build` and Verify_Command have passed, THE stacks SHALL reach `UPDATE_COMPLETE` (`TennisDev-Stateful`), `CREATE_COMPLETE` (`TennisDev-Edge`) and `UPDATE_COMPLETE` (`TennisDev-App`).
5. WHEN the R16.4 deploy shows its IAM approval prompt, THE prompt, checked against the design's evidence step 4 before approval, SHALL list only the Deployment_Handler's role (Lambda trust, `AWSLambdaBasicExecutionRole`, read on the CDK assets bucket, write and delete on the Site_Bucket, `cloudfront:CreateInvalidation` and `cloudfront:GetInvalidation`) and the Site_Bucket policy of R5.3.
6. WHEN the User runs `aws-vault exec tennis -- aws pricing-plan-manager get-subscription` for the dev Free_Plan_Subscription in us-east-1 after the deploy, THE output SHALL show R11.4's values.
7. WHEN the User runs `aws-vault exec tennis -- aws cloudfront get-distribution` for the dev Distribution, THE output SHALL show status `Deployed`, aliases `["dev.courtping.net"]`, the dev Web_Acl's ARN, `TLSv1.2_2021` and `http2and3`.
8. WHEN the User lists the Hosted_Zone's records after the deploy, THE list SHALL show R16.1(e)'s records unchanged, an `A` and an `AAAA` record on `dev.courtping.net.`, and one new validation `CNAME` under `dev.courtping.net.`, and no other new record, and `dig` SHALL resolve `dev.courtping.net` to CloudFront addresses for `A` and `AAAA`.
9. WHEN the User requests `https://dev.courtping.net/preferences/some/deep/link` with curl, THE response SHALL meet R7.7, R6.7 and R10.6, with `content-type: text/html` and `cache-control: no-cache`.
10. WHEN the User requests `https://dev.courtping.net/config.json` and `/assets/placeholder.css` with curl, THE responses SHALL meet R9.5 with the dev values and R9.8.
11. WHEN the User requests `https://dev.courtping.net/assets/missing-0000.css` and `https://dev.courtping.net/missing.json` with curl, THE responses SHALL both have status 404 (R7.8).
12. WHEN the User requests `index.html` and the root of the dev Site_Bucket's S3 endpoint directly with curl, THE responses SHALL both have status 403 (R5.5), and the `http://` and TLS 1.1 requests of the design's evidence step 8 SHALL meet R6.5 and R6.6.
13. WHEN the User sends the design's evidence step 9 preflight requests and lists the CLOUDFRONT-scope web ACLs in us-east-1 again, THE responses SHALL meet R12.4 and R12.5, and the list SHALL hold exactly one web ACL, the dev Web_Acl.
14. THE deploy and diff commands in this spec SHALL name only `TennisDev-Stateful`, `TennisDev-Edge` and `TennisDev-App`, and the bootstrap command only `aws://711801599713/us-east-1`.
15. THE Agent SHALL prepare every USER-RUN command with `aws-vault exec tennis --` and its region, SHALL check each pasted output against the design, and SHALL run no AWS command, deploy nothing, and stage or commit nothing.
16. IF a USER-RUN output differs from what the design's evidence step expects, THEN THE Agent SHALL stop and ask the User before the next step.

### Requirement 17: Documentation close-out

**User Story:** As a developer, I want the docs to match what S09 built, so that S10, S08 and S11 start from accurate
hosting, deploy and cost facts.

#### Acceptance Criteria

1. THE INFRASTRUCTURE.md SHALL describe as built the items design D23 lists for §1, §2, §4, §6.3, §6.6, §8, §9, §10, §11 and §14 item 1: the Edge_Stacks and the us-east-1 exceptions, `siteDomain`, `siteWwwRedirect` and the new `siteOrigins`, the site rows of the Project_Domain's name plan, the Site_Bucket's removal row without `autoDeleteObjects`, CORS in prod, Web_Hosting and the Free plan facts, CFR2 and CFR4 compliance and the 14 acknowledgements, the hosting tests, and S09's costs and flags.
2. THE INFRASTRUCTURE.md §12 item 13 SHALL be marked settled with R16.1's eligibility result, the managed-policy and price-class findings, the Web_Acl created by CDK in the Edge_Stack, and the Free_Plan_Subscription as a CloudFormation resource.
3. THE INFRASTRUCTURE.md §10 and README.md's "Bootstrap and deploy (user-run)" SHALL describe the us-east-1 bootstrap, the three-stack dev deploy, the Free plan `ACTIVE` check, and an App_Stack teardown that empties the Site_Bucket first, each command with `aws-vault exec tennis --` (D10, D18).
4. THE README.md SHALL name the dev site URL `https://dev.courtping.net`.
5. THE SPEC_IMPLEMENTATION_PLAN.md SHALL mark S09 as done, record its scope changes (the Free_Plan_Subscription as a stack resource instead of a manual step, the per-stage Edge_Stacks, no `crossRegionReferences`, no `autoDeleteObjects`, the CORS origin being the Site_Origin rather than a CloudFront URL, the Certificate as a second us-east-1 exception in its Region note), keep the build order S09, S10, S08, S11 of §1 unchanged, and record the hand-offs to S10 (replace `infrastructure/site/` with the build output and keep the CSP placeholder) and S11 (deploy `TennisProd-Edge` and `TennisProd-App`, check prod's Free_Plan_Subscription is `ACTIVE`, the unsettled shared-apex question, whether to attach the Hosted_Zone to prod's plan, and the apex mail hardening that S06 handed on).
6. WHEN the close-out edits are finished, THE Verify_Command SHALL pass, and its summary SHALL be recorded in the final task.

## Gate 1 questions (answered)

You answered all seven on 2026-12-29: "accept all recommendations". So every answer below is the recommendation,
decisions D1 to D7 are confirmed, and the design uses them. For Q5 you also ran the pre-checks the same day; their
results are R16.1.

- **Q1. `www.courtping.net`. (R1.1, R1.6, R3.2, R6.1, R7.4, R8.1.)** (a) Prod only: a second name on prod's
  certificate and distribution that 301s to `https://courtping.net` with the path kept and the query string dropped,
  with its own `A` and `AAAA` records; dev has no `www`. (b) No `www` name at all. (c) Serve the site on `www` too and
  add `https://www.courtping.net` to CORS. Deciding now avoids replacing prod's certificate later (D4).
  **Answer (2026-12-29): (a), the recommendation.** Prod's `siteWwwRedirect` is `true` and dev's `false` (D4, D9).
- **Q2. Dev on the custom domain from S09's first deploy. (R1.1, R12.3.)** (a) Yes, `dev.courtping.net` from the
  start, with no `*.cloudfront.net` origin in CORS. (b) Start on the `*.cloudfront.net` name and add the domain later,
  which needs a CFR4 acknowledgement in dev and a CORS origin known only after the deploy.
  **Answer (2026-12-29): (a), the recommendation** (D7).
- **Q3. Where the certificate lives. (R2, R3.4, R4.3.)** (a) A per-stage `<prefix>-Edge` stack in us-east-1 with the
  certificate and the web ACL, prod's termination-protected with a retained certificate, the web ACL never retained,
  and no `crossRegionReferences`. (b) One shared us-east-1 stack for both stages. (c) Another layout.
  **Answer (2026-12-29): (a), the recommendation** (D1–D5).
- **Q4. The Free plan subscription. (R11.)** (a) A stack resource, `WebHosting/FreePlan` with tier `FREE`, if
  pre-check (b) finds the type in eu-west-2; S11 then checks prod's plan is `ACTIVE` instead of subscribing by hand.
  (b) Keep the plan's manual CLI step after each first deploy and before each destroy.
  **Answer (2026-12-29): (a), the recommendation** (D6). Pre-check (b) found the type `PUBLIC` and `FULLY_MUTABLE` in
  eu-west-2, so the fallback isn't built.
- **Q5. Read-only checks now. (R16.1, R16.2.)** (a) Run pre-checks (a)–(g) now and paste the output, so the
  requirements and tasks rest on facts. (b) Run them in the deploy task.
  **Answer (2026-12-29): (a), the recommendation.** You ran them the same day (R16.1). They settle eligibility
  (`PAID`, `ACTIVE`), the resource type in eu-west-2, no existing plans, web ACLs or distributions, and a zone with
  only `NS`, `SOA` and S06's six `mail.dev` records. Pre-check (d) found no `CDKToolkit` stack in us-east-1, so the
  us-east-1 bootstrap (design evidence step 2) is a USER-RUN step before the first deploy (R16.2). Still not
  settleable from the docs: whether two Free plans may share the `courtping.net` apex (design Risks); S11 finds out
  when it subscribes prod.
- **Q6. Emptying the bucket on destroy. (R5.2, R17.3.)** (a) No `autoDeleteObjects`; you empty the bucket by hand
  before destroying an App stack. (b) Keep `autoDeleteObjects` and accept a CDK Lambda log group that never expires.
  (c) `retainOnDelete: false` on both deployments.
  **Answer (2026-12-29): (a), the recommendation** (D10).
- **Q7. Published dev config and no budget alert until S08. (R14.3.)** (a) Accept, as the design's Cost section
  restates it. (b) Deploy S08's $6 budget on its own now. (c) Add a UK-only geo rule to the dev web ACL.
  **Answer (2026-12-29): (a), the recommendation** (D22). Dev's `config.json` is published with no budget alert until
  S08, inside the bounds S06 and S07 accepted.
