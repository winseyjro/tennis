import path from "node:path";
import { type Duration, RemovalPolicy, Validations } from "aws-cdk-lib";
import type { IConstruct } from "constructs";
import { Construct } from "constructs";
import { ApplicationLogLevel, Architecture, LoggingFormat, Runtime, SystemLogLevel, Tracing } from "aws-cdk-lib/aws-lambda";
import { NodejsFunction, OutputFormat } from "aws-cdk-lib/aws-lambda-nodejs";
import { LogGroup, RetentionDays } from "aws-cdk-lib/aws-logs";

/**
 * Repository root (this file is infrastructure/lib/constructs/). Bundling runs from here so that esbuild resolves
 * hoisted workspace dependencies and NodejsFunction uses the one committed root lockfile.
 */
export const REPO_ROOT: string = path.resolve(__dirname, "..", "..", "..");

export interface TennisFunctionProps {
  /** Absolute path to the handler file. */
  readonly entry: string;
  /** Required so the 3 s Lambda default is never used by accident. */
  readonly timeout: Duration;
  /** Defaults to 256 MB: the functions mostly wait on network calls. */
  readonly memorySize?: number;
  /** Only what this function uses; added after POWERTOOLS_SERVICE_NAME and NODE_OPTIONS. */
  readonly environment?: Readonly<Record<string, string>>;
}

/**
 * The one Lambda wrapper every function uses, so the shared defaults (INFRASTRUCTURE.md §5) live in one place.
 */
export class TennisFunction extends Construct {
  // The design makes these concrete types binding: callers wire the function into stacks in the same app, and
  // need members such as addEnvironment that the IFunction / ILogGroup interfaces don't have. Nothing is published
  // through jsii, which is what the rule protects.
  // eslint-disable-next-line awscdk/no-construct-in-public-property-of-construct
  readonly fn: NodejsFunction;
  // eslint-disable-next-line awscdk/no-construct-in-public-property-of-construct
  readonly logGroup: LogGroup;

  constructor(scope: Construct, id: string, props: TennisFunctionProps) {
    super(scope, id);

    // A dedicated group, because Lambda's implicit one keeps logs forever and `logRetention` is deprecated.
    this.logGroup = new LogGroup(this, "Logs", {
      retention: RetentionDays.ONE_MONTH,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    this.fn = new NodejsFunction(this, "Function", {
      entry: props.entry,
      // Pinned rather than NODEJS_LATEST, which can change under a deployed function.
      runtime: Runtime.NODEJS_26_X,
      architecture: Architecture.ARM_64,
      memorySize: props.memorySize ?? 256,
      timeout: props.timeout,
      tracing: Tracing.ACTIVE,
      loggingFormat: LoggingFormat.JSON,
      // DEBUG logging is the main risk to the free log tier.
      applicationLogLevelV2: ApplicationLogLevel.INFO,
      systemLogLevelV2: SystemLogLevel.WARN,
      logGroup: this.logGroup,
      projectRoot: REPO_ROOT,
      depsLockFilePath: path.join(REPO_ROOT, "package-lock.json"),
      bundling: {
        format: OutputFormat.ESM,
        minify: true,
        sourceMap: true,
        mainFields: ["module", "main"],
        // Ship the SDK version the code was tested with instead of the one in the runtime.
        bundleAwsSDK: true,
        // No createRequire banner: S02 checked its bundles, and the only CommonJS-only packages (mnemonist and
        // obliterator, via the DynamoDB client) require just their own files, which esbuild inlines. A CommonJS
        // require of a Node built-in would fail at load with "Dynamic require of ... is not supported";
        // bundles.test.ts imports every bundle in Node and catches that, and the fix is the banner in
        // INFRASTRUCTURE.md §5.
      },
      environment: {
        POWERTOOLS_SERVICE_NAME: id,
        // sourceMap: true doesn't set this, and without it stack traces point into the minified bundle.
        NODE_OPTIONS: "--enable-source-maps",
        ...props.environment,
      },
    });

    this.acknowledgeNagFindings();
  }

  /** D16: the only two findings a bare TennisFunction produces, acknowledged on the constructs that produce them. */
  private acknowledgeNagFindings(): void {
    const role = this.fn.role;
    if (role === undefined) return;
    Validations.of(role).acknowledge({
      id: "AwsSolutions-IAM4[Policy::arn:<AWS::Partition>:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole]",
      reason:
        "AWSLambdaBasicExecutionRole only grants CreateLogGroup/CreateLogStream/PutLogEvents. It is AWS-maintained " +
        "and narrow, so an inline copy would add maintenance without reducing access (design D16).",
    });

    // Tracing.ACTIVE adds the X-Ray statement to the role's default policy during construction.
    const defaultPolicy: IConstruct | undefined = role.node.tryFindChild("DefaultPolicy");
    if (defaultPolicy === undefined) return;
    Validations.of(defaultPolicy).acknowledge({
      id: "AwsSolutions-IAM5[Resource::*]",
      reason:
        "xray:PutTraceSegments and xray:PutTelemetryRecords don't support resource-level permissions, so active " +
        "tracing needs Resource '*' (design D16).",
    });
  }
}
