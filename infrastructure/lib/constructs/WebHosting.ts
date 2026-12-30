import { readdirSync, readFileSync, type Dirent } from "node:fs";
import path from "node:path";
import { CfnElement, DefaultStackSynthesizer, RemovalPolicy, Stack, Validations } from "aws-cdk-lib";
import type { ICertificate } from "aws-cdk-lib/aws-certificatemanager";
import {
  AccessLevel,
  Distribution,
  Function as CloudFrontFunction,
  FunctionCode,
  FunctionEventType,
  FunctionRuntime,
  HttpVersion,
  ResponseHeadersPolicy,
  SecurityPolicyProtocol,
  ViewerProtocolPolicy,
} from "aws-cdk-lib/aws-cloudfront";
import { S3BucketOrigin } from "aws-cdk-lib/aws-cloudfront-origins";
import type { IUserPool, IUserPoolClient } from "aws-cdk-lib/aws-cognito";
import { LogGroup, RetentionDays } from "aws-cdk-lib/aws-logs";
import { CfnSubscription } from "aws-cdk-lib/aws-pricingplanmanager";
import { AaaaRecord, ARecord, PublicHostedZone, RecordTarget } from "aws-cdk-lib/aws-route53";
import { CloudFrontTarget } from "aws-cdk-lib/aws-route53-targets";
import { BlockPublicAccess, Bucket, BucketEncryption } from "aws-cdk-lib/aws-s3";
import { BucketDeployment, CacheControl, Source } from "aws-cdk-lib/aws-s3-deployment";
import { Construct, type IConstruct } from "constructs";
import type { StageConfig } from "../config";
import {
  contentSecurityPolicy,
  renderIndexHtml,
  robotsTxt,
  routingFunctionCode,
  siteConfig,
  type RouteManifest,
} from "./webContent";

export interface WebHostingProps {
  readonly config: StageConfig;
  /** From the stage's Edge stack (us-east-1). */
  readonly certificate: ICertificate;
  readonly webAclArn: string;
  /** PreferencesApi.apiEndpoint: https://<api id>.execute-api.<region>.amazonaws.com */
  readonly apiEndpoint: string;
  readonly userPool: IUserPool;
  readonly spaClient: IUserPoolClient;
  /** Directory with the HTML templates (index.html, app.html) and assets/: `frontend/dist`, or a test fixture. */
  readonly siteDirectory: string;
  /** The build's Route_Manifest, read at synthesis; the routing function is generated from it (S10 R31.1). */
  readonly routeManifest: RouteManifest;
}

/** Assets are content-hashed by S10's build, so a changed file always has a new name (D11). */
const ASSETS_CACHE_CONTROL = "public, max-age=31536000, immutable";

/**
 * The stage's website (S09 R5–R11, design "`WebHosting` (AppStack, D6–D15)"): a private bucket read by CloudFront
 * through OAC, a distribution on the stage's site names behind the Edge stack's certificate and web ACL, the alias
 * records, two deployments that upload the site, and the Free plan subscription that covers the distribution and
 * web ACL.
 *
 * Every construct ID here is part of a logical ID that WebHosting.test.ts pins. Renaming `Distribution` creates a
 * second distribution, which fails with CNAMEAlreadyExists while the old one holds the alias; renaming `Bucket`
 * replaces a bucket that holds objects, which CloudFormation can't delete (D10).
 */
export class WebHosting extends Construct {
  /** For the evidence steps only; no output is created (S07 D24). */
  readonly distributionDomainName: string;

  constructor(scope: Construct, id: string, props: WebHostingProps) {
    super(scope, id);
    const { config } = props;
    const { siteDomain, siteWwwRedirect, hostedZone } = config;
    const redirectHosts: string[] = siteWwwRedirect ? [`www.${siteDomain}`] : [];

    // Imported by ID, as in SiteEdge: no lookup at synthesis, and the zone stays outside CloudFormation (R8.2).
    const zone = PublicHostedZone.fromPublicHostedZoneAttributes(this, "Zone", {
      hostedZoneId: hostedZone.hostedZoneId,
      zoneName: hostedZone.zoneName,
    });

    // --- Bucket (R5.1, R5.2). DESTROY without autoDeleteObjects: CDK's auto-delete Lambda would leave a log group
    // that never expires and that no project check can see, so a teardown empties the bucket by hand first (D10).
    // The contents are rebuilt from git on every deploy, so nothing in it needs keeping.
    const bucket = new Bucket(this, "Bucket", {
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      minimumTLSVersion: 1.2,
      encryption: BucketEncryption.S3_MANAGED,
      versioned: false,
      removalPolicy: RemovalPolicy.DESTROY,
    });
    Validations.of(bucket).acknowledge({
      id: "AwsSolutions-S1",
      reason:
        "The bucket holds only the public site files, readable through CloudFront by anyone. Server access logs " +
        "would need a second bucket and record nothing that isn't public (design D16).",
    });

    // --- Routing (R7, S10 R31.1). The source is built from config and the build's Route_Manifest, so no domain
    // name sits in lib/ (D9, S06 R10.8) and a new route needs no change here.
    const routing = new CloudFrontFunction(this, "Routing", {
      runtime: FunctionRuntime.JS_2_0,
      code: FunctionCode.fromInline(
        routingFunctionCode({ canonicalHost: siteDomain, redirectHosts, routeManifest: props.routeManifest }),
      ),
    });

    // --- Distribution (R5.4, R6). LIST access makes a missing key S3's 404 rather than a 403 (D8). Every setting
    // left at its default (cache policy CachingOptimized, no price class, no error responses, no logging) is one the
    // Free plan allows (R6.4).
    const distribution = new Distribution(this, "Distribution", {
      defaultBehavior: {
        origin: S3BucketOrigin.withOriginAccessControl(bucket, {
          originAccessLevels: [AccessLevel.READ, AccessLevel.LIST],
        }),
        viewerProtocolPolicy: ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        responseHeadersPolicy: ResponseHeadersPolicy.SECURITY_HEADERS,
        functionAssociations: [{ function: routing, eventType: FunctionEventType.VIEWER_REQUEST }],
      },
      defaultRootObject: "index.html",
      domainNames: [siteDomain, ...redirectHosts],
      certificate: props.certificate,
      minimumProtocolVersion: SecurityPolicyProtocol.TLS_V1_2_2021,
      httpVersion: HttpVersion.HTTP2_AND_3,
      webAclId: props.webAclArn,
    });
    Validations.of(distribution).acknowledge(
      {
        id: "AwsSolutions-CFR1",
        reason:
          "The site is for users in the UK and serves only public files; geo restriction would block travellers " +
          "and add nothing to the web ACL's protection (design D16).",
      },
      {
        id: "AwsSolutions-CFR3",
        reason:
          "Standard access logs aren't part of the CloudFront Free plan, and at this scale the web ACL's metrics " +
          "and sampled requests are enough (design D16).",
      },
    );
    // CDK binds the origin while constructing the distribution, so its scope exists by now.
    Validations.of(distribution.node.findChild("Origin1")).acknowledge({
      id: "@aws-cdk/aws-cloudfront-origins:listBucketSecurityRisk",
      reason:
        "LIST is granted so a missing file is a real 404 (D8). A bucket listing can't be reached: defaultRootObject " +
        "is index.html, the routing function rewrites / to /index.html and answers every other extensionless path " +
        "with an HTML file, a redirect or its own 404, and " +
        "CachingOptimized forwards no query string.",
    });

    // --- Records (R8.1, D15). Alias queries to CloudFront are free; nothing here touches the mail names.
    const target = RecordTarget.fromAlias(new CloudFrontTarget(distribution));
    new ARecord(this, "SiteA", { zone, recordName: siteDomain, target });
    new AaaaRecord(this, "SiteAaaa", { zone, recordName: siteDomain, target });
    for (const host of redirectHosts) {
      new ARecord(this, "WwwA", { zone, recordName: host, target });
      new AaaaRecord(this, "WwwAaaa", { zone, recordName: host, target });
    }

    // --- Deployments (R9, D11). Both get the same log group: the handler is a singleton, and a second deployment's
    // logGroup would be ignored and left unused.
    const deployLogs = new LogGroup(this, "DeployLogs", {
      retention: RetentionDays.ONE_MONTH,
      removalPolicy: RemovalPolicy.DESTROY,
    });
    // No prune, so a deploy never deletes the assets a cached index.html still names; no invalidation, as the
    // asset names change with their content.
    const assetsDeployment = new BucketDeployment(this, "AssetsDeployment", {
      sources: [Source.asset(path.join(props.siteDirectory, "assets"))],
      destinationBucket: bucket,
      destinationKeyPrefix: "assets/",
      prune: false,
      cacheControl: [CacheControl.fromString(ASSETS_CACHE_CONTROL)],
      logGroup: deployLogs,
    });

    // Every top-level page the build writes (index.html, app.html and any later prerendered page) holds the CSP
    // placeholder, so each is rendered here (S10 R31.4, D42). Sorted, so the asset keys and invalidation paths don't
    // follow the file system's listing order. Other root files (route-manifest.json) are read at synthesis only.
    const htmlFiles = readdirSync(props.siteDirectory, { withFileTypes: true })
      .filter((entry: Dirent) => entry.isFile() && entry.name.endsWith(".html"))
      .map((entry: Dirent) => entry.name)
      .sort();
    const policy = contentSecurityPolicy({ apiOrigin: props.apiEndpoint, region: config.env.region });
    const pages = htmlFiles.map((file: string) =>
      Source.data(file, renderIndexHtml(readFileSync(path.join(props.siteDirectory, file), "utf8"), policy)),
    );
    const entryKeys = [...htmlFiles, "config.json", "robots.txt"].sort();
    const entryDeployment = new BucketDeployment(this, "EntryDeployment", {
      sources: [
        ...pages,
        Source.jsonData(
          "config.json",
          siteConfig({
            apiUrl: props.apiEndpoint,
            userPoolId: props.userPool.userPoolId,
            userPoolClientId: props.spaClient.userPoolClientId,
            region: config.env.region,
          }),
        ),
        Source.data("robots.txt", robotsTxt(config.stage)),
      ],
      destinationBucket: bucket,
      // Without prune: false this deployment would delete assets/ from the bucket root it shares (R9.2).
      prune: false,
      cacheControl: [CacheControl.noCache()],
      // The routing function rewrites every page to one of these files' cache entries, so invalidating exactly the
      // deployed keys covers every page (D11, S10 R31.4).
      distribution,
      distributionPaths: entryKeys.map((key: string) => `/${key}`),
      logGroup: deployLogs,
    });
    // A new index.html must never name assets that aren't uploaded yet (R9.3).
    entryDeployment.node.addDependency(assetsDeployment);
    this.acknowledgeDeploymentHandler(assetsDeployment, bucket.node.defaultChild as CfnElement);

    // --- Free plan (R11, D6). In the stack, so the web ACL is billed pay-as-you-go only while the deploy runs, and
    // CloudFormation cancels the plan before it deletes the distribution. No hosted zone (D19), no usage level.
    new CfnSubscription(this, "FreePlan", {
      planFamily: "CloudFront",
      planTier: "FREE",
      resourceArns: [distribution.distributionArn, props.webAclArn],
    });

    this.distributionDomainName = distribution.distributionDomainName;
  }

  /**
   * D16: the findings on CDK's shared deployment handler, which BucketDeployment creates at stack scope. Found
   * through the handler's role rather than by its UUID-based ID, so the acknowledgements follow the handler.
   */
  private acknowledgeDeploymentHandler(deployment: BucketDeployment, bucket: CfnElement): void {
    const stack = Stack.of(this);
    const role: IConstruct = deployment.handlerRole;
    const handler: IConstruct | undefined = role.node.scope;
    const defaultPolicy: IConstruct | undefined = role.node.tryFindChild("DefaultPolicy");
    if (handler === undefined || defaultPolicy === undefined) {
      throw new Error("BucketDeployment's handler role has no scope or no DefaultPolicy");
    }
    Validations.of(role).acknowledge({
      id: "AwsSolutions-IAM4[Policy::arn:<AWS::Partition>:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole]",
      reason:
        "AWSLambdaBasicExecutionRole only grants CreateLogGroup/CreateLogStream/PutLogEvents. It is AWS-maintained " +
        "and narrow, and CDK attaches it to its own deployment handler (design D16).",
    });
    // The CDK assets bucket of the default bootstrap, in this stack's account and region, as cdk-nag reports it.
    const assetsBucket = DefaultStackSynthesizer.DEFAULT_FILE_ASSETS_BUCKET_NAME.replace(
      "${Qualifier}",
      DefaultStackSynthesizer.DEFAULT_QUALIFIER,
    )
      .replace("${AWS::AccountId}", stack.account)
      .replace("${AWS::Region}", stack.region);
    const bucketId = stack.getLogicalId(bucket);
    const findings: ReadonlyArray<readonly [string, string]> = [
      ["Action::s3:GetBucket*", "CDK grants the handler read on the CDK assets bucket to fetch the site's zips."],
      ["Action::s3:GetObject*", "CDK grants the handler read on the CDK assets bucket to fetch the site's zips."],
      ["Action::s3:List*", "CDK grants the handler list on the CDK assets bucket and the site bucket to copy files."],
      ["Action::s3:Abort*", "CDK grants the handler write on the site bucket, which includes aborting uploads."],
      ["Action::s3:DeleteObject*", "CDK grants the handler write on the site bucket, which includes deletes."],
      [`Resource::arn:aws:s3:::${assetsBucket}/*`, "The handler reads only the objects of the CDK assets bucket."],
      [`Resource::<${bucketId}.Arn>/*`, "The handler writes only the objects of this stage's site bucket."],
      [
        "Resource::*",
        "cloudfront:CreateInvalidation and cloudfront:GetInvalidation have no resource-level permissions here.",
      ],
    ];
    Validations.of(defaultPolicy).acknowledge(
      ...findings.map(([finding, why]: readonly [string, string]) => ({
        id: `AwsSolutions-IAM5[${finding}]`,
        reason: `${why} The grant is aws-cdk-lib's BucketDeployment's own, scoped to these buckets (design D16).`,
      })),
    );
    Validations.of(handler).acknowledge({
      id: "AwsSolutions-L1",
      reason:
        "The deployment handler's runtime is set by aws-cdk-lib, not by this project, and moves with its upgrades " +
        "(design D16).",
    });
  }
}
