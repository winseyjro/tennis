// Tests for the WebHosting construct: S09 Requirements 5.1–5.4, 6.1–6.4, 7.6, 8.1–8.3, 9.1–9.5, 11.1–11.3 and
// 13.1–13.3 (design "`WebHosting` (AppStack, D6–D15)", "Infrastructure values", D8, D10, D11, D15, D16,
// "Infrastructure tests").
//
// WebHosting is built alone in a bare eu-west-2 stack, so every resource in the template belongs to it or to CDK's
// shared deployment handler, which BucketDeployment creates at stack scope. Its inputs are stubs: an imported
// certificate and a web ACL ARN as the Edge stack would export them, a literal API endpoint, and an imported pool and
// client, so the expected index.html and config.json are plain strings. `siteDirectory` is S09's placeholder site,
// moved to infrastructure/test/fixtures/site by S10 (D22). The App-stack wiring (Fn::GetStackOutput for the Edge
// and Stateful values, the API's ApiEndpoint in config.json's marker) is checked by app.test.ts and the App
// snapshot in task 5.
//
// Five configs: the two config.ts stages, each with `retainData` flipped, and prod with `siteWwwRedirect` false
// (allowed on the zone apex by R1.6). In config.ts prod has `retainData`, `siteWwwRedirect` and the zone apex
// together, so the flipped cases make a construct that keys the www names off `retainData` or `stage`, or the
// bucket's removal policy off `retainData`, fail. The variant stages in app.test.ts, whose zones and site names
// differ from config.ts, catch a name hard-coded in lib/ (task 5.1).
//
// No cdk-nag in the main build, so a finding can't hide a setting failure behind ValidationFailed; one separate case
// per config synthesises with cdk-nag registered.
//
// Expected values are written from the requirements and the design, not read from the implementation. The managed
// policy IDs and CloudFront's alias hosted zone ID are AWS's published constants.
//
// The `S10` block at the end (S10 R31.4, R31.5, R26.4, design D38, D42) builds the same five configs from a second
// fixture Site_Dir, test/fixtures/site-s10, shaped like frontend/dist: index.html and app.html (each holding the CSP
// placeholder), assets/ and a route-manifest.json that the routing function reads at synthesis and nothing deploys.
// The robots.txt bodies are R31.5's literals rather than robotsTxt's output, so the block also pins that function.
import { type Dirent, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { type App, CfnResource, Stack, Validations } from "aws-cdk-lib";
import { Template } from "aws-cdk-lib/assertions";
import { Certificate } from "aws-cdk-lib/aws-certificatemanager";
import { UserPool, UserPoolClient } from "aws-cdk-lib/aws-cognito";
import { AwsSolutionsChecks } from "cdk-nag";
import type { IConstruct } from "constructs";
import { stages, type StageConfig, type StageName } from "../lib/config";
import { WebHosting } from "../lib/constructs/WebHosting";
import {
  contentSecurityPolicy,
  renderIndexHtml,
  routingFunctionCode,
  siteConfig,
  type RouteManifest,
} from "../lib/constructs/webContent";
import { type Acknowledgement, acknowledgements, newCliLikeApp, synthViolations } from "./helpers/cdkApp";

const STACK_ID = "WebHostingTest";
const CONSTRUCT_ID = "WebHosting";
const SITE_DIRECTORY: string = path.resolve(__dirname, "fixtures", "site");
/** S10's fixture Site_Dir with two HTML files, like frontend/dist (R31.4, D42). */
const S10_SITE_DIRECTORY: string = path.resolve(__dirname, "fixtures", "site-s10");
/** The Route_Manifest prop every build here passes (S10 task 18.3): the site-s10 fixture's, as AppStack reads it. */
const ROUTE_MANIFEST = JSON.parse(
  readFileSync(path.join(S10_SITE_DIRECTORY, "route-manifest.json"), "utf8"),
) as RouteManifest;

/** R31.5, D38: prod lets every crawler fetch everything; dev keeps every crawler out. No sitemap. */
const ROBOTS_TXT: Readonly<Record<StageName, string>> = {
  prod: "User-agent: *\nAllow: /\n",
  dev: "User-agent: *\nDisallow: /\n",
};

/** CloudFront's managed cache policy CachingOptimized and response headers policy SecurityHeadersPolicy (R6.3). */
const CACHING_OPTIMIZED = "658327ea-f89d-4fab-a63d-7e88639e58f6";
const SECURITY_HEADERS_POLICY = "67f7725c-6f97-4210-82d7-5512b31e9d03";
/** The hosted zone ID every CloudFront alias target uses in the aws partition (Route 53 AliasTarget docs). */
const CLOUDFRONT_ALIAS_ZONE_ID = "Z2FDTNDATAQYW2";
/** Assets are content-hashed, so a year's immutable caching is safe (R9.1, D11). */
const ASSETS_CACHE_CONTROL = "public, max-age=31536000, immutable";
/** CDK's singleton deployment handler at stack scope; its ID depends only on memory, storage and VPC settings. */
const HANDLER = "Custom::CDKBucketDeployment8693BB64968944B69AAFB0CC9EB8756C";

const BUCKET = "AWS::S3::Bucket";
const DISTRIBUTION = "AWS::CloudFront::Distribution";
const OAC = "AWS::CloudFront::OriginAccessControl";
const CF_FUNCTION = "AWS::CloudFront::Function";
const RECORD_SET = "AWS::Route53::RecordSet";
const LOG_GROUP = "AWS::Logs::LogGroup";
const DEPLOYMENT = "Custom::CDKBucketDeployment";
const LAMBDA = "AWS::Lambda::Function";
const SUBSCRIPTION = "AWS::PricingPlanManager::Subscription";

/**
 * Every CloudFormation resource the construct may create, by construct path relative to the stack, with its type
 * (design "Infrastructure values"). The `Www` pair exists only when `siteWwwRedirect` is true.
 */
const RESOURCE_TYPES: Readonly<Record<string, string>> = {
  "WebHosting/Bucket": BUCKET,
  "WebHosting/Bucket/Policy": "AWS::S3::BucketPolicy",
  "WebHosting/Routing": CF_FUNCTION,
  "WebHosting/Distribution": DISTRIBUTION,
  "WebHosting/Distribution/Origin1/S3OriginAccessControl": OAC,
  "WebHosting/SiteA": RECORD_SET,
  "WebHosting/SiteAaaa": RECORD_SET,
  "WebHosting/WwwA": RECORD_SET,
  "WebHosting/WwwAaaa": RECORD_SET,
  "WebHosting/DeployLogs": LOG_GROUP,
  "WebHosting/AssetsDeployment": DEPLOYMENT,
  "WebHosting/EntryDeployment": DEPLOYMENT,
  "WebHosting/FreePlan": SUBSCRIPTION,
  [HANDLER]: LAMBDA,
  [`${HANDLER}/ServiceRole`]: "AWS::IAM::Role",
  [`${HANDLER}/ServiceRole/DefaultPolicy`]: "AWS::IAM::Policy",
};
const WWW_PATHS: readonly string[] = ["WebHosting/WwwA", "WebHosting/WwwAaaa"];

/**
 * The logical IDs of those resources. A renamed `Distribution` creates a second distribution, which fails with
 * CNAMEAlreadyExists while the old one holds the alias; a renamed `Bucket` replaces the bucket, which fails while it
 * holds objects (D10). The stack name isn't part of a logical ID, so the bare stack and both App stacks share them.
 *
 * Captured at the first synthesis in task 4.2 (aws-cdk-lib 2.279.0), identical in all five configs, and recorded in
 * tasks.md. Never update them to make a test pass.
 */
const LOGICAL_IDS: Readonly<Record<string, string>> = {
  "WebHosting/Bucket": "WebHostingBucket99388AAB",
  "WebHosting/Bucket/Policy": "WebHostingBucketPolicy8CD6D0B1",
  "WebHosting/Routing": "WebHostingRouting627475CA",
  "WebHosting/Distribution": "WebHostingDistributionD99A5BE6",
  "WebHosting/Distribution/Origin1/S3OriginAccessControl": "WebHostingDistributionOrigin1S3OriginAccessControlD7163122",
  "WebHosting/SiteA": "WebHostingSiteA8808636E",
  "WebHosting/SiteAaaa": "WebHostingSiteAaaa55BF5143",
  "WebHosting/WwwA": "WebHostingWwwAAE17CCD3",
  "WebHosting/WwwAaaa": "WebHostingWwwAaaa97A68E9D",
  "WebHosting/DeployLogs": "WebHostingDeployLogsA4D14BF3",
  "WebHosting/AssetsDeployment": "WebHostingAssetsDeploymentCustomResource704E928E",
  "WebHosting/EntryDeployment": "WebHostingEntryDeploymentCustomResource12C33E5A",
  "WebHosting/FreePlan": "WebHostingFreePlanBD73FED5",
  [HANDLER]: "CustomCDKBucketDeployment8693BB64968944B69AAFB0CC9EB8756C81C01536",
  [`${HANDLER}/ServiceRole`]: "CustomCDKBucketDeployment8693BB64968944B69AAFB0CC9EB8756CServiceRole89A01265",
  [`${HANDLER}/ServiceRole/DefaultPolicy`]:
    "CustomCDKBucketDeployment8693BB64968944B69AAFB0CC9EB8756CServiceRoleDefaultPolicy88902FDF",
};

type Json = Record<string, unknown>;

interface CfnResourceJson {
  readonly Type: string;
  readonly Properties: Json;
  readonly DeletionPolicy?: string;
  readonly UpdateReplacePolicy?: string;
  readonly DependsOn?: string | readonly string[];
}

interface Statement {
  readonly Effect: string;
  readonly Principal?: unknown;
  readonly Action: string | readonly string[];
  readonly Resource: unknown;
  readonly Condition?: unknown;
}

interface ConfigCase {
  readonly name: string;
  readonly config: StageConfig;
}

const PROD: StageConfig = stages.find((s: StageConfig) => s.stage === "prod") as StageConfig;

const CASES: readonly ConfigCase[] = [
  ...stages.flatMap((s: StageConfig) => [
    { name: `${s.stage} (config.ts)`, config: s },
    { name: `${s.stage} with retainData ${String(!s.retainData)}`, config: { ...s, retainData: !s.retainData } },
  ]),
  { name: "prod with siteWwwRedirect false", config: { ...PROD, siteWwwRedirect: false } },
];

/** The values the Edge stack, PreferencesApi and UserAuth would pass in, as literals in the config's account. */
interface Stubs {
  readonly certificateArn: string;
  readonly webAclArn: string;
  readonly apiEndpoint: string;
  readonly userPoolId: string;
  readonly spaClientId: string;
}

function stubsFor(config: StageConfig): Stubs {
  const { account, region } = config.env;
  return {
    // CloudFront requires the certificate in us-east-1; the L2 distribution checks a literal ARN's region.
    certificateArn: `arn:aws:acm:us-east-1:${account}:certificate/00000000-0000-4000-8000-000000000001`,
    webAclArn: `arn:aws:wafv2:us-east-1:${account}:global/webacl/StubWebAcl/00000000-0000-4000-8000-000000000002`,
    apiEndpoint: `https://stubapi0001.execute-api.${region}.amazonaws.com`,
    userPoolId: `${region}_StubPool01`,
    spaClientId: "stubspaclient000000000000a",
  };
}

interface Build {
  readonly app: App;
  readonly stack: Stack;
  readonly webHosting: WebHosting;
  readonly template: Template;
  readonly resources: Readonly<Record<string, CfnResourceJson>>;
}

/** An app holding one bare eu-west-2 stack with the WebHosting in it, optionally with cdk-nag registered. */
function newWebHostingApp(
  config: StageConfig,
  withNag: boolean,
  siteDirectory: string = SITE_DIRECTORY,
): { app: App; stack: Stack; webHosting: WebHosting } {
  const app: App = newCliLikeApp();
  if (withNag) Validations.of(app).addPlugins(new AwsSolutionsChecks(app, { verbose: true }));
  const stack = new Stack(app, STACK_ID, { env: { account: config.env.account, region: config.env.region } });
  const stubs = stubsFor(config);
  const webHosting = new WebHosting(stack, CONSTRUCT_ID, {
    config,
    certificate: Certificate.fromCertificateArn(stack, "StubCertificate", stubs.certificateArn),
    webAclArn: stubs.webAclArn,
    apiEndpoint: stubs.apiEndpoint,
    userPool: UserPool.fromUserPoolId(stack, "StubUserPool", stubs.userPoolId),
    spaClient: UserPoolClient.fromUserPoolClientId(stack, "StubSpaClient", stubs.spaClientId),
    siteDirectory,
    routeManifest: ROUTE_MANIFEST,
  });
  return { app, stack, webHosting };
}

function build(config: StageConfig, siteDirectory: string = SITE_DIRECTORY): Build {
  const { app, stack, webHosting } = newWebHostingApp(config, false, siteDirectory);
  const template = Template.fromStack(stack);
  const all = template.toJSON() as { Resources?: Record<string, CfnResourceJson> };
  const resources = Object.fromEntries(
    Object.entries(all.Resources ?? {}).filter(([, r]: [string, CfnResourceJson]) => r.Type !== "AWS::CDK::Metadata"),
  );
  return { app, stack, webHosting, template, resources };
}

function ofType(b: Build, type: string): Array<[string, CfnResourceJson]> {
  return Object.entries(b.resources).filter(([, r]: [string, CfnResourceJson]) => r.Type === type);
}

/** The one resource of `type`, with its logical ID; throws if there isn't exactly one. */
function only(b: Build, type: string): [string, CfnResourceJson] {
  const found = ofType(b, type);
  if (found.length !== 1) throw new Error(`expected one ${type}, found ${found.length}`);
  return found[0] as [string, CfnResourceJson];
}

/** Every CloudFormation resource in the stack's tree except the CDK version-reporting metadata. */
function cfnResourcesOf(stack: Stack): CfnResource[] {
  return stack.node
    .findAll()
    .filter((c: IConstruct): c is CfnResource => c instanceof CfnResource)
    .filter((c: CfnResource) => c.cfnResourceType !== "AWS::CDK::Metadata");
}

/**
 * The construct path a CloudFormation resource belongs to, relative to the stack: an L2's `Resource` child counts as
 * the L2, and a BucketDeployment's `CustomResource/Default` counts as the BucketDeployment.
 */
function ownerPath(stack: Stack, resource: CfnResource): string {
  return resource.node.path.slice(stack.node.path.length + 1).replace(/\/(CustomResource\/Default|Resource)$/, "");
}

/** The logical ID of the CloudFormation resource at `constructPath`; throws if there's none. */
function logicalIdAt(b: Build, constructPath: string): string {
  const resource = cfnResourcesOf(b.stack).find((c: CfnResource) => ownerPath(b.stack, c) === constructPath);
  if (resource === undefined) throw new Error(`no CloudFormation resource at ${constructPath}`);
  return b.stack.getLogicalId(resource);
}

function resourceAt(b: Build, constructPath: string): CfnResourceJson {
  const resource = b.resources[logicalIdAt(b, constructPath)];
  if (resource === undefined) throw new Error(`${constructPath} isn't in the template`);
  return resource;
}

/** The stage's Site_Names: the site domain, and www.<site domain> when the stage redirects it. */
function siteNames(config: StageConfig): string[] {
  return config.siteWwwRedirect ? [config.siteDomain, `www.${config.siteDomain}`] : [config.siteDomain];
}

function redirectHosts(config: StageConfig): string[] {
  return config.siteWwwRedirect ? [`www.${config.siteDomain}`] : [];
}

/** The resource paths the design lists for this config. */
function expectedPaths(config: StageConfig): string[] {
  return Object.keys(RESOURCE_TYPES).filter((p: string) => config.siteWwwRedirect || !WWW_PATHS.includes(p));
}

/**
 * A string-valued CloudFormation expression as one string: Fn::Join is joined, `{ Ref: X }` becomes `<Ref X>` and
 * `{ Fn::GetAtt: [X, A] }` becomes `<GetAtt X.A>`. Lets ARNs be compared however CDK splits the join.
 */
function flatten(value: unknown): string {
  if (typeof value === "string") return value;
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    const v = value as Json;
    const join = v["Fn::Join"] as [string, unknown[]] | undefined;
    if (join !== undefined) return join[1].map(flatten).join(join[0]);
    if (typeof v["Ref"] === "string") return `<Ref ${v["Ref"]}>`;
    const att = v["Fn::GetAtt"] as [string, string] | undefined;
    if (att !== undefined) return `<GetAtt ${att[0]}.${att[1]}>`;
  }
  throw new Error(`can't flatten ${JSON.stringify(value)}`);
}

/** `value` with every Fn::Join, Ref and Fn::GetAtt flattened, anywhere in the structure. */
function canon(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canon);
  if (value !== null && typeof value === "object") {
    const v = value as Json;
    if ("Fn::Join" in v || "Ref" in v || "Fn::GetAtt" in v) return flatten(v);
    return Object.fromEntries(Object.entries(v).map(([k, x]: [string, unknown]) => [k, canon(x)]));
  }
  return value;
}

/** A statement with flattened intrinsics and its actions and resources as sorted arrays. */
function normalise(statement: Statement): Statement {
  const s = canon(statement) as Statement;
  const asArray = (x: unknown): string[] => (Array.isArray(x) ? [...(x as string[])] : [x as string]).sort();
  return { ...s, Action: asArray(s.Action), Resource: asArray(s.Resource) };
}

/** The distribution's ARN as CDK writes it, with a literal or pseudo-parameter partition and account. */
function distributionArnPattern(config: StageConfig, distributionId: string): RegExp {
  return new RegExp(
    `^arn:(aws|<Ref AWS::Partition>):cloudfront::(${config.env.account}|<Ref AWS::AccountId>):distribution/` +
    `<Ref ${distributionId}>$`,
  );
}

/** An alias target's HostedZoneId, resolving CDK's partition mapping for the aws partition. */
function aliasZoneId(template: Template, value: unknown): unknown {
  if (value === null || typeof value !== "object" || !("Fn::FindInMap" in (value as Json))) return value;
  const [map, partition, key] = (value as Json)["Fn::FindInMap"] as [string, unknown, string];
  // The stack's partition is aws (eu-west-2), whether CDK writes it literally or as the pseudo parameter.
  const partitionKey = flatten(partition) === "<Ref AWS::Partition>" ? "aws" : flatten(partition);
  type Mappings = Record<string, Record<string, Record<string, unknown>>>;
  const mappings = (template.toJSON() as { Mappings?: Mappings }).Mappings;
  return mappings?.[map]?.[partitionKey]?.[key];
}

/** Every file under `dir`, relative to it, with `/` separators. */
function listFiles(dir: string, prefix = ""): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry: Dirent) => {
    const rel = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    return entry.isDirectory() ? listFiles(path.join(dir, entry.name), rel) : [rel];
  });
}

/**
 * The files a BucketDeployment uploads, by object key relative to its destination prefix, read from the staged
 * assets that its SourceObjectKeys name (`<hash>.zip` is staged as the directory `asset.<hash>`).
 */
function deployedFiles(b: Build, deployment: CfnResourceJson): Record<string, string> {
  const files: Record<string, string> = {};
  for (const key of deployment.Properties["SourceObjectKeys"] as string[]) {
    const dir = path.join(b.app.outdir, `asset.${key.replace(/\.zip$/, "")}`);
    for (const rel of listFiles(dir)) {
      if (rel in files) throw new Error(`${rel} is in two sources`);
      files[rel] = readFileSync(path.join(dir, rel), "utf8");
    }
  }
  return files;
}

/** The names under every stage's sesIdentity, where S06's SendingDomain writes (Mail_Names, R8.3). */
function isMailName(name: string): boolean {
  const mailRoots = stages.flatMap((s: StageConfig) => [s.sesIdentity, `mail.${s.hostedZone.zoneName}`]);
  return mailRoots.some((root: string) => name === root || name.endsWith(`.${root}`));
}

/**
 * D16's 14 acknowledgements, each on the construct cdk-nag or CDK reports it on (or the L2 that owns that
 * CloudFormation resource), by path relative to the stack.
 */
function expectedAcknowledgements(config: StageConfig, bucketId: string): Array<{ path: string; id: string }> {
  const { account, region } = config.env;
  const policy = `${HANDLER}/ServiceRole/DefaultPolicy`;
  return [
    { path: "WebHosting/Bucket", id: "AwsSolutions-S1" },
    { path: "WebHosting/Distribution", id: "AwsSolutions-CFR1" },
    { path: "WebHosting/Distribution", id: "AwsSolutions-CFR3" },
    { path: "WebHosting/Distribution/Origin1", id: "@aws-cdk/aws-cloudfront-origins:listBucketSecurityRisk" },
    {
      path: `${HANDLER}/ServiceRole`,
      id: "AwsSolutions-IAM4[Policy::arn:<AWS::Partition>:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole]",
    },
    ...[
      "Action::s3:GetBucket*",
      "Action::s3:GetObject*",
      "Action::s3:List*",
      "Action::s3:Abort*",
      "Action::s3:DeleteObject*",
      `Resource::arn:aws:s3:::cdk-hnb659fds-assets-${account}-${region}/*`,
      `Resource::<${bucketId}.Arn>/*`,
      "Resource::*",
    ].map((finding: string) => ({ path: policy, id: `AwsSolutions-IAM5[${finding}]` })),
    { path: HANDLER, id: "AwsSolutions-L1" },
  ];
}

const byPathAndId = (a: { path: string; id: string }, b: { path: string; id: string }): number =>
  `${a.path} ${a.id}`.localeCompare(`${b.path} ${b.id}`);

describe.each(CASES.map((c: ConfigCase) => [c.name, c.config] as const))(
  "WebHosting for %s",
  (_name: string, config: StageConfig) => {
    let built: Build;
    let stubs: Stubs;
    let bucketId: string;
    let distributionId: string;
    let distributionConfig: Json;

    beforeAll(() => {
      built = build(config);
      stubs = stubsFor(config);
      [bucketId] = only(built, BUCKET);
      const [id, distribution] = only(built, DISTRIBUTION);
      distributionId = id;
      distributionConfig = distribution.Properties["DistributionConfig"] as Json;
    });

    describe("R5.1 / R5.2 one private, S3-encrypted bucket, deleted with its stack, without autoDeleteObjects", () => {
      it("creates exactly one bucket, at WebHosting/Bucket", () => {
        expect(bucketId).toBe(logicalIdAt(built, "WebHosting/Bucket"));
      });

      it("turns on all four Block Public Access settings", () => {
        expect(built.resources[bucketId]?.Properties["PublicAccessBlockConfiguration"]).toEqual({
          BlockPublicAcls: true,
          BlockPublicPolicy: true,
          IgnorePublicAcls: true,
          RestrictPublicBuckets: true,
        });
      });

      it("uses S3-managed encryption (SSE-S3)", () => {
        expect(built.resources[bucketId]?.Properties["BucketEncryption"]).toEqual({
          ServerSideEncryptionConfiguration: [{ ServerSideEncryptionByDefault: { SSEAlgorithm: "AES256" } }],
        });
      });

      it("has versioning off, no website configuration and no physical name", () => {
        const props = (built.resources[bucketId] as CfnResourceJson).Properties;
        expect(props["VersioningConfiguration"]).toBeUndefined();
        expect(props["WebsiteConfiguration"]).toBeUndefined();
        expect(props["BucketName"]).toBeUndefined();
      });

      it("has DeletionPolicy and UpdateReplacePolicy Delete, whatever retainData is", () => {
        const bucket = built.resources[bucketId] as CfnResourceJson;
        expect([bucket.DeletionPolicy, bucket.UpdateReplacePolicy]).toEqual(["Delete", "Delete"]);
      });

      it("R5.2 holds no Custom::S3AutoDeleteObjects and no auto-delete tag on the bucket", () => {
        expect(ofType(built, "Custom::S3AutoDeleteObjects")).toEqual([]);
        const tags = ((built.resources[bucketId] as CfnResourceJson).Properties["Tags"] ?? []) as Json[];
        expect(tags.map((t: Json) => t["Key"])).not.toContain("aws-cdk:auto-delete-objects");
      });
    });

    describe("R5.3 the bucket policy holds exactly the two TLS denies and the OAC read-and-list allow", () => {
      let statements: Statement[];

      beforeAll(() => {
        const [, policy] = only(built, "AWS::S3::BucketPolicy");
        expect(policy.Properties["Bucket"]).toEqual({ Ref: bucketId });
        const document = policy.Properties["PolicyDocument"] as { Statement: Statement[] };
        statements = document.Statement.map(normalise);
      });

      it("has exactly three statements", () => {
        expect(statements).toHaveLength(3);
      });

      it("denies every request without TLS, and every request below TLS 1.2, on the bucket and its objects", () => {
        const bucketArn = `<GetAtt ${bucketId}.Arn>`;
        const deny = {
          Effect: "Deny",
          Principal: { AWS: "*" },
          Action: ["s3:*"],
          Resource: [bucketArn, `${bucketArn}/*`],
        };
        expect(statements).toEqual(
          expect.arrayContaining([
            { ...deny, Condition: { Bool: { "aws:SecureTransport": "false" } } },
            { ...deny, Condition: { NumericLessThan: { "s3:TlsVersion": 1.2 } } },
          ]),
        );
      });

      it("allows only s3:GetObject and s3:ListBucket, to CloudFront, from this distribution", () => {
        const bucketArn = `<GetAtt ${bucketId}.Arn>`;
        expect(statements).toContainEqual({
          Effect: "Allow",
          Principal: { Service: "cloudfront.amazonaws.com" },
          Action: ["s3:GetObject", "s3:ListBucket"],
          Resource: [bucketArn, `${bucketArn}/*`],
          Condition: {
            StringEquals: { "AWS:SourceArn": expect.stringMatching(distributionArnPattern(config, distributionId)) },
          },
        });
      });

      it("has no other allow", () => {
        expect(statements.filter((s: Statement) => s.Effect === "Allow")).toHaveLength(1);
      });
    });

    describe("R5.4 one OAC, the distribution's only origin", () => {
      it("creates exactly one OAC with origin type s3, signing always and SigV4", () => {
        const [, oac] = only(built, OAC);
        expect(oac.Properties["OriginAccessControlConfig"]).toEqual(
          expect.objectContaining({
            OriginAccessControlOriginType: "s3",
            SigningBehavior: "always",
            SigningProtocol: "sigv4",
          }),
        );
      });

      it("the distribution has exactly one origin: the bucket's regional endpoint, signed through that OAC", () => {
        const [oacId] = only(built, OAC);
        const origins = distributionConfig["Origins"] as Json[];
        expect(origins).toHaveLength(1);
        const origin = origins[0] as Json;
        expect(origin["DomainName"]).toEqual({ "Fn::GetAtt": [bucketId, "RegionalDomainName"] });
        expect(origin["OriginAccessControlId"]).toEqual({ "Fn::GetAtt": [oacId, "Id"] });
        expect(origin["CustomOriginConfig"]).toBeUndefined();
        expect((distributionConfig["DefaultCacheBehavior"] as Json)["TargetOriginId"]).toBe(origin["Id"]);
      });
    });

    describe("R6.1 / R6.2 one distribution on the site names, with the certificate, TLS 1.2 and the web ACL", () => {
      it("creates exactly one distribution, at WebHosting/Distribution", () => {
        expect(distributionId).toBe(logicalIdAt(built, "WebHosting/Distribution"));
      });

      it(`has aliases exactly ${JSON.stringify(siteNames(config))}`, () => {
        expect([...(distributionConfig["Aliases"] as string[])].sort()).toEqual(siteNames(config).sort());
      });

      it("uses the Edge stack's certificate with SNI and minimum protocol TLSv1.2_2021", () => {
        expect(distributionConfig["ViewerCertificate"]).toEqual({
          AcmCertificateArn: stubs.certificateArn,
          SslSupportMethod: "sni-only",
          MinimumProtocolVersion: "TLSv1.2_2021",
        });
      });

      it("uses the Edge stack's web ACL", () => {
        expect(distributionConfig["WebACLId"]).toBe(stubs.webAclArn);
      });

      it("serves HTTP/2 and HTTP/3 over IPv4 and IPv6, with index.html as the default root object", () => {
        expect(distributionConfig["HttpVersion"]).toBe("http2and3");
        expect(distributionConfig["IPV6Enabled"]).toBe(true);
        expect(distributionConfig["DefaultRootObject"]).toBe("index.html");
      });
    });

    describe("R6.3 the default behaviour", () => {
      let behaviour: Json;

      beforeAll(() => {
        behaviour = distributionConfig["DefaultCacheBehavior"] as Json;
      });

      it("redirects HTTP to HTTPS", () => {
        expect(behaviour["ViewerProtocolPolicy"]).toBe("redirect-to-https");
      });

      it("uses the managed CachingOptimized cache policy and SecurityHeadersPolicy", () => {
        expect(behaviour["CachePolicyId"]).toBe(CACHING_OPTIMIZED);
        expect(behaviour["ResponseHeadersPolicyId"]).toBe(SECURITY_HEADERS_POLICY);
      });

      it("has exactly one function association: the routing function on viewer request", () => {
        const [routingId] = only(built, CF_FUNCTION);
        expect(behaviour["FunctionAssociations"]).toEqual([
          { EventType: "viewer-request", FunctionARN: { "Fn::GetAtt": [routingId, "FunctionARN"] } },
        ]);
        expect(behaviour["LambdaFunctionAssociations"]).toBeUndefined();
      });
    });

    describe("R6.4 nothing outside the Free plan's defaults", () => {
      it.each(["CustomErrorResponses", "Logging", "PriceClass", "CacheBehaviors"])("has no %s", (key: string) => {
        expect(distributionConfig[key]).toBeUndefined();
      });

      it.each(["OriginRequestPolicyId", "ForwardedValues"])("the default behaviour has no %s", (key: string) => {
        expect((distributionConfig["DefaultCacheBehavior"] as Json)[key]).toBeUndefined();
      });
    });

    describe("R7.6 the routing function", () => {
      it("creates exactly one CloudFront Function, at WebHosting/Routing, on runtime cloudfront-js-2.0", () => {
        const [routingId, routing] = only(built, CF_FUNCTION);
        expect(routingId).toBe(logicalIdAt(built, "WebHosting/Routing"));
        expect((routing.Properties["FunctionConfig"] as Json)["Runtime"]).toBe("cloudfront-js-2.0");
      });

      const hosts = JSON.stringify(redirectHosts(config));
      it(`runs routingFunctionCode for ${config.siteDomain} with redirect hosts ${hosts}`, () => {
        const [, routing] = only(built, CF_FUNCTION);
        expect(routing.Properties["FunctionCode"]).toBe(
          routingFunctionCode({
            canonicalHost: config.siteDomain,
            redirectHosts: redirectHosts(config),
            routeManifest: ROUTE_MANIFEST,
          }),
        );
      });

      it("is published, so the distribution runs the code it was deployed with", () => {
        const [, routing] = only(built, CF_FUNCTION);
        expect(routing.Properties["AutoPublish"]).toBe(true);
      });
    });

    describe("R8.1–R8.3 an A and an AAAA alias per site name, in the stage's zone, and nothing else", () => {
      let records: Json[];

      beforeAll(() => {
        records = ofType(built, RECORD_SET).map(([, r]: [string, CfnResourceJson]) => r.Properties);
      });

      it(`has exactly the records ${siteNames(config).map((n: string) => `${n} A/AAAA`).join(", ")}`, () => {
        const actual = records.map((r: Json) => `${String(r["Name"])} ${String(r["Type"])}`).sort();
        const expected = siteNames(config).flatMap((n: string) => [`${n}. A`, `${n}. AAAA`]);
        expect(actual).toEqual(expected.sort());
      });

      it("puts each in the stage config's hosted zone, by ID", () => {
        for (const r of records) expect(r["HostedZoneId"]).toBe(config.hostedZone.hostedZoneId);
      });

      it("aliases each to the distribution's domain name, with CloudFront's alias hosted zone ID", () => {
        for (const r of records) {
          const target = r["AliasTarget"] as Json;
          expect(target["DNSName"]).toEqual({ "Fn::GetAtt": [distributionId, "DomainName"] });
          expect(aliasZoneId(built.template, target["HostedZoneId"])).toBe(CLOUDFRONT_ALIAS_ZONE_ID);
          expect(r["ResourceRecords"]).toBeUndefined();
        }
      });

      it("R8.3 names no Mail_Name", () => {
        const names = records.map((r: Json) => String(r["Name"]).replace(/\.$/, ""));
        expect(names.filter(isMailName)).toEqual([]);
      });

      it("R8.2 creates no hosted zone and needs no context lookup", () => {
        built.template.resourceCountIs("AWS::Route53::HostedZone", 0);
        // App.synth caches its assembly, so this is the one Template.fromStack built.
        expect(built.app.synth().manifest.missing ?? []).toEqual([]);
      });
    });

    describe("R9.1–R9.5 the two deployments, sharing one handler and the DeployLogs group", () => {
      let assets: CfnResourceJson;
      let entry: CfnResourceJson;

      beforeAll(() => {
        assets = resourceAt(built, "WebHosting/AssetsDeployment");
        entry = resourceAt(built, "WebHosting/EntryDeployment");
      });

      it("creates exactly the two deployments, both into the site bucket", () => {
        expect(ofType(built, DEPLOYMENT)).toHaveLength(2);
        expect(assets.Type).toBe(DEPLOYMENT);
        expect(entry.Type).toBe(DEPLOYMENT);
        expect(assets.Properties["DestinationBucketName"]).toEqual({ Ref: bucketId });
        expect(entry.Properties["DestinationBucketName"]).toEqual({ Ref: bucketId });
      });

      it("R9.1 AssetsDeployment: under assets/, immutable for a year, no prune, no invalidation", () => {
        expect(assets.Properties["DestinationBucketKeyPrefix"]).toBe("assets/");
        expect(assets.Properties["Prune"]).toBe(false);
        expect(assets.Properties["SystemMetadata"]).toEqual({ "cache-control": ASSETS_CACHE_CONTROL });
        expect(assets.Properties["DistributionId"]).toBeUndefined();
        expect(assets.Properties["DistributionPaths"]).toBeUndefined();
      });

      it("R9.1 AssetsDeployment uploads exactly the files of the site directory's assets/", () => {
        const assetsDir = path.join(SITE_DIRECTORY, "assets");
        const expected = Object.fromEntries(
          listFiles(assetsDir).map((rel: string) => [rel, readFileSync(path.join(assetsDir, rel), "utf8")]),
        );
        expect(Object.keys(expected)).not.toEqual([]);
        expect(deployedFiles(built, assets)).toEqual(expected);
      });

      // Both R9.2 cases gained robots.txt for S10 R31.4 (your decision in S10 task 18.4; design "Existing tests that
      // change").
      it("R9.2 EntryDeployment: no-cache, no prune, at the root, invalidating /index.html, /config.json and /robots.txt", () => {
        expect(entry.Properties["DestinationBucketKeyPrefix"] ?? "").toBe("");
        expect(entry.Properties["Prune"]).toBe(false);
        expect(entry.Properties["SystemMetadata"]).toEqual({ "cache-control": "no-cache" });
        expect(entry.Properties["DistributionId"]).toEqual({ Ref: distributionId });
        const paths = [...(entry.Properties["DistributionPaths"] as string[])];
        expect(paths.sort()).toEqual(["/config.json", "/index.html", "/robots.txt"]);
      });

      it("R9.2 EntryDeployment uploads exactly index.html, config.json and robots.txt", () => {
        expect(Object.keys(deployedFiles(built, entry)).sort()).toEqual(["config.json", "index.html", "robots.txt"]);
      });

      it("R9.2 index.html is renderIndexHtml of the site template and the stage's CSP", () => {
        const template = readFileSync(path.join(SITE_DIRECTORY, "index.html"), "utf8");
        const policy = contentSecurityPolicy({ apiOrigin: stubs.apiEndpoint, region: config.env.region });
        expect(deployedFiles(built, entry)["index.html"]).toBe(renderIndexHtml(template, policy));
      });

      it("R9.5 config.json is siteConfig of the API endpoint, pool, client and region, keys in order", () => {
        const body = JSON.parse(deployedFiles(built, entry)["config.json"] ?? "null") as Json;
        const expected = siteConfig({
          apiUrl: stubs.apiEndpoint,
          userPoolId: stubs.userPoolId,
          userPoolClientId: stubs.spaClientId,
          region: config.env.region,
        });
        expect(body).toEqual({ ...expected });
        expect(Object.keys(body)).toEqual(["apiUrl", "userPoolId", "userPoolClientId", "region"]);
      });

      it("R9.3 EntryDeployment depends on AssetsDeployment", () => {
        const dependsOn = entry.DependsOn === undefined ? [] : [entry.DependsOn].flat();
        expect(dependsOn).toContain(logicalIdAt(built, "WebHosting/AssetsDeployment"));
      });

      it("R9.4 DeployLogs is the only log group: 1 month, deleted with its stack", () => {
        const [logsId, logs] = only(built, LOG_GROUP);
        expect(logsId).toBe(logicalIdAt(built, "WebHosting/DeployLogs"));
        expect(logs.Properties["RetentionInDays"]).toBe(30);
        expect([logs.DeletionPolicy, logs.UpdateReplacePolicy]).toEqual(["Delete", "Delete"]);
      });

      it("R9.4 both deployments use the one shared handler, which logs to DeployLogs", () => {
        const [handlerId, handler] = only(built, LAMBDA);
        expect(handlerId).toBe(logicalIdAt(built, HANDLER));
        const serviceToken = { "Fn::GetAtt": [handlerId, "Arn"] };
        expect(assets.Properties["ServiceToken"]).toEqual(serviceToken);
        expect(entry.Properties["ServiceToken"]).toEqual(serviceToken);
        const deployLogs = { Ref: logicalIdAt(built, "WebHosting/DeployLogs") };
        expect(handler.Properties["LoggingConfig"]).toEqual({ LogGroup: deployLogs });
      });
    });

    describe("R11.1–R11.3 the Free plan subscription", () => {
      let subscription: CfnResourceJson;

      beforeAll(() => {
        [, subscription] = only(built, SUBSCRIPTION);
      });

      it("creates exactly one, at WebHosting/FreePlan: CloudFront, FREE, no UsageLevel", () => {
        expect(only(built, SUBSCRIPTION)[0]).toBe(logicalIdAt(built, "WebHosting/FreePlan"));
        expect(Object.keys(subscription.Properties).sort()).toEqual(["PlanFamily", "PlanTier", "ResourceArns"]);
        expect(subscription.Properties["PlanFamily"]).toBe("CloudFront");
        expect(subscription.Properties["PlanTier"]).toBe("FREE");
      });

      it("R11.1 / R11.3 covers exactly this distribution's ARN, by reference, and the Edge stack's web ACL", () => {
        const arns = (subscription.Properties["ResourceArns"] as unknown[]).map(flatten);
        expect(arns).toHaveLength(2);
        const distributionArn = expect.stringMatching(distributionArnPattern(config, distributionId));
        expect(arns).toEqual(expect.arrayContaining([distributionArn, stubs.webAclArn]));
      });

      it("R11.2 names no hosted zone", () => {
        const arns = (subscription.Properties["ResourceArns"] as unknown[]).map(flatten);
        for (const arn of arns) expect(arn).not.toMatch(/route53|hostedzone/i);
      });
    });

    describe("exposes the distribution's domain name and adds no output (S07 D24)", () => {
      it("distributionDomainName is the distribution's DomainName attribute", () => {
        expect(built.stack.resolve(built.webHosting.distributionDomainName)).toEqual({
          "Fn::GetAtt": [distributionId, "DomainName"],
        });
      });

      it("adds no output", () => {
        expect(Object.keys(built.template.findOutputs("*"))).toEqual([]);
      });
    });

    describe("R13.1–R13.3 cdk-nag", () => {
      it("synthesises with cdk-nag registered and reports no violation or annotation of any severity", () => {
        const { threw, violations } = synthViolations(newWebHostingApp(config, true).app);
        expect(violations).toEqual([]);
        expect(threw).toBe(false);
      });

      it("R13.2 acknowledges exactly D16's 14 findings, each on the construct it's reported on", () => {
        const actual = acknowledgements(built.stack).map((a: Acknowledgement) => ({
          path: a.path.slice(built.stack.node.path.length + 1).replace(/\/Resource$/, ""),
          id: a.id,
        }));
        const expected = expectedAcknowledgements(config, bucketId);
        expect(expected).toHaveLength(14);
        expect(actual.sort(byPathAndId)).toEqual(expected.sort(byPathAndId));
      });

      it("R13.2 gives each acknowledgement a written reason", () => {
        for (const a of acknowledgements(built.stack)) expect(a.reason.trim().length).toBeGreaterThan(0);
      });

      it("R13.3 acknowledges no CFR2, CFR4 or CFR7 finding: the distribution complies", () => {
        const ids = acknowledgements(built.stack).map((a: Acknowledgement) => a.id);
        for (const rule of ["AwsSolutions-CFR2", "AwsSolutions-CFR4", "AwsSolutions-CFR7"]) {
          expect(ids.filter((id: string) => id.startsWith(rule))).toEqual([]);
        }
      });
    });

    describe("construct paths and logical IDs (design \"Infrastructure values\")", () => {
      const count = String(expectedPaths(config).length);
      it(`holds a CloudFormation resource at exactly the design's ${count} paths`, () => {
        const paths = cfnResourcesOf(built.stack).map((c: CfnResource) => ownerPath(built.stack, c));
        expect(paths.sort()).toEqual(expectedPaths(config).sort());
      });

      it.each(expectedPaths(config))("%s has the design's resource type", (constructPath: string) => {
        expect(resourceAt(built, constructPath).Type).toBe(RESOURCE_TYPES[constructPath]);
      });

      it.each(expectedPaths(config).map((p: string) => [p, LOGICAL_IDS[p] as string] as const))(
        "%s has the pinned logical ID",
        (constructPath: string, logicalId: string) => {
          expect(logicalIdAt(built, constructPath)).toBe(logicalId);
        },
      );
    });
  },
);

/** The `.html` files at the top of S10's fixture Site_Dir, read from disk so a fixture change can't drift. */
const S10_HTML_FILES: readonly string[] = readdirSync(S10_SITE_DIRECTORY)
  .filter((name: string) => name.endsWith(".html"))
  .sort();

describe.each(CASES.map((c: ConfigCase) => [c.name, c.config] as const))(
  "S10 WebHosting for %s with a built Site_Dir (index.html and app.html)",
  (_name: string, config: StageConfig) => {
    let built: Build;
    let stubs: Stubs;
    let distributionId: string;
    let assets: CfnResourceJson;
    let entry: CfnResourceJson;
    let entryFiles: Record<string, string>;

    beforeAll(() => {
      built = build(config, S10_SITE_DIRECTORY);
      stubs = stubsFor(config);
      [distributionId] = only(built, DISTRIBUTION);
      assets = resourceAt(built, "WebHosting/AssetsDeployment");
      entry = resourceAt(built, "WebHosting/EntryDeployment");
      entryFiles = deployedFiles(built, entry);
    });

    it("the fixture Site_Dir holds index.html, app.html, assets/ and route-manifest.json", () => {
      expect(S10_HTML_FILES).toEqual(["app.html", "index.html"]);
      expect(readdirSync(S10_SITE_DIRECTORY).sort()).toEqual(["app.html", "assets", "index.html", "route-manifest.json"]);
    });

    describe("S10 R31.4 the entry deployment", () => {
      it("uploads exactly every .html file of the Site_Dir, config.json and robots.txt", () => {
        expect(Object.keys(entryFiles).sort()).toEqual([...S10_HTML_FILES, "config.json", "robots.txt"].sort());
      });

      it("doesn't upload route-manifest.json, which only the routing function reads", () => {
        expect(Object.keys(entryFiles)).not.toContain("route-manifest.json");
        expect(Object.keys(deployedFiles(built, assets))).not.toContain("route-manifest.json");
      });

      it.each(S10_HTML_FILES)("%s is renderIndexHtml of the Site_Dir's file and the stage's CSP", (file: string) => {
        const template = readFileSync(path.join(S10_SITE_DIRECTORY, file), "utf8");
        const policy = contentSecurityPolicy({ apiOrigin: stubs.apiEndpoint, region: config.env.region });
        expect(entryFiles[file]).toBe(renderIndexHtml(template, policy));
        expect(entryFiles[file]).not.toContain("{{CONTENT_SECURITY_POLICY}}");
      });

      it("serves every entry file with no-cache: one EntryDeployment at the root, no prune", () => {
        expect(ofType(built, DEPLOYMENT)).toHaveLength(2);
        expect(entry.Properties["DestinationBucketName"]).toEqual({ Ref: logicalIdAt(built, "WebHosting/Bucket") });
        expect(entry.Properties["DestinationBucketKeyPrefix"] ?? "").toBe("");
        expect(entry.Properties["Prune"]).toBe(false);
        expect(entry.Properties["SystemMetadata"]).toEqual({ "cache-control": "no-cache" });
      });

      it("invalidates exactly the deployed entry files, on this distribution", () => {
        expect(entry.Properties["DistributionId"]).toEqual({ Ref: distributionId });
        const paths = [...(entry.Properties["DistributionPaths"] as string[])].sort();
        expect(paths).toEqual(["/app.html", "/config.json", "/index.html", "/robots.txt"]);
        expect(paths).toEqual(Object.keys(entryFiles).map((key: string) => `/${key}`).sort());
      });
    });

    describe("S10 R26.4 config.json is unchanged", () => {
      it("is siteConfig of the API endpoint, pool, client and region, keys in order", () => {
        const body = JSON.parse(entryFiles["config.json"] ?? "null") as Json;
        const expected = siteConfig({
          apiUrl: stubs.apiEndpoint,
          userPoolId: stubs.userPoolId,
          userPoolClientId: stubs.spaClientId,
          region: config.env.region,
        });
        expect(body).toEqual({ ...expected });
        expect(Object.keys(body)).toEqual(["apiUrl", "userPoolId", "userPoolClientId", "region"]);
      });
    });

    describe(`S10 R31.5 robots.txt is the ${config.stage} file`, () => {
      it(
        config.stage === "prod" ? "allows every user agent everything" : "is User-agent: * and Disallow: /",
        () => {
          expect(entryFiles["robots.txt"]).toBe(ROBOTS_TXT[config.stage]);
        },
      );

      it("names no sitemap (D38)", () => {
        expect(entryFiles["robots.txt"] ?? "").not.toMatch(/sitemap/i);
      });
    });

    describe("S10 R26.4 the assets/ deployment is unchanged", () => {
      it("is under assets/, immutable for a year, no prune, no invalidation", () => {
        expect(assets.Properties["DestinationBucketKeyPrefix"]).toBe("assets/");
        expect(assets.Properties["Prune"]).toBe(false);
        expect(assets.Properties["SystemMetadata"]).toEqual({ "cache-control": ASSETS_CACHE_CONTROL });
        expect(assets.Properties["DistributionId"]).toBeUndefined();
        expect(assets.Properties["DistributionPaths"]).toBeUndefined();
      });

      it("uploads exactly the files of the Site_Dir's assets/", () => {
        const assetsDir = path.join(S10_SITE_DIRECTORY, "assets");
        const expected = Object.fromEntries(
          listFiles(assetsDir).map((rel: string) => [rel, readFileSync(path.join(assetsDir, rel), "utf8")]),
        );
        expect(Object.keys(expected)).not.toEqual([]);
        expect(deployedFiles(built, assets)).toEqual(expected);
      });

      it("EntryDeployment still depends on it, and both keep their pinned logical IDs", () => {
        const dependsOn = entry.DependsOn === undefined ? [] : [entry.DependsOn].flat();
        expect(dependsOn).toContain(logicalIdAt(built, "WebHosting/AssetsDeployment"));
        expect(logicalIdAt(built, "WebHosting/AssetsDeployment")).toBe(LOGICAL_IDS["WebHosting/AssetsDeployment"]);
        expect(logicalIdAt(built, "WebHosting/EntryDeployment")).toBe(LOGICAL_IDS["WebHosting/EntryDeployment"]);
      });
    });
  },
);
