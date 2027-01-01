import path from "node:path";
import {
  Duration,
  RemovalPolicies,
  RemovalPolicy,
  Stack,
  Validations,
} from "aws-cdk-lib";
import {
  Effect,
  ManagedPolicy,
  PolicyStatement,
  Role,
  ServicePrincipal,
} from "aws-cdk-lib/aws-iam";
import { CfnFunction, Runtime } from "aws-cdk-lib/aws-lambda";
import { LogGroup, RetentionDays } from "aws-cdk-lib/aws-logs";
import { MxRecord, PublicHostedZone, TxtRecord } from "aws-cdk-lib/aws-route53";
import {
  BlockPublicAccess,
  Bucket,
  BucketEncryption,
  CfnBucket,
  type IBucket,
} from "aws-cdk-lib/aws-s3";
import {
  CfnReceiptRule,
  CfnReceiptRuleSet,
  DkimIdentity,
  EasyDkimSigningKeyLength,
  EmailIdentity,
  type IEmailIdentity,
  Identity,
} from "aws-cdk-lib/aws-ses";
import {
  AwsCustomResource,
  AwsCustomResourcePolicy,
  PhysicalResourceId,
} from "aws-cdk-lib/custom-resources";
import { Construct } from "constructs";
import { REPO_ROOT, TennisFunction } from "./TennisFunction";

export interface SupportInboxProps {
  /** The public zone whose own name is the apex identity. Passed in so `lib/` never hard-codes the domain (R8.1). */
  readonly hostedZone: {
    readonly hostedZoneId: string;
    readonly zoneName: string;
  };
  /**
   * The receipt rule set's fixed name. The bucket policy names the rule ARN from it, so it must be known at synthesis
   * time: a generated name would make the policy depend on the rule set, which depends on the bucket (D8).
   */
  readonly ruleSetName: string;
  /** The one address the rule receives for (S16 R2.1). */
  readonly supportAddress: string;
  /** The From of every forwarded copy; the Forwarder may send only as this address (R6.3, D3). */
  readonly forwardingAddress: string;
  /** Where forwarded copies go (Q2). */
  readonly forwardTo: string;
}

/** Raw messages older than this are deleted. They hold senders' personal data (Q4, R3.4). */
const INBOUND_RETENTION_DAYS = 30;

/**
 * The support inbox (S16): the apex domain's identity and DNS, the bucket SES writes inbound mail to, the receipt
 * rule set and its one rule, the Forwarder, and the custom resource that makes the rule set active (R1–R3, R6).
 *
 * Everything that holds state or identity is retained: the identity carries its DKIM tokens and reputation, and the
 * bucket holds mail that has arrived but not been forwarded.
 */
export class SupportInbox extends Construct {
  readonly bucket: IBucket;
  readonly identity: IEmailIdentity;

  constructor(scope: Construct, id: string, props: SupportInboxProps) {
    super(scope, id);
    const { hostedZone, ruleSetName } = props;
    const { account, region } = Stack.of(this);
    const zone = PublicHostedZone.fromPublicHostedZoneAttributes(this, "Zone", {
      hostedZoneId: hostedZone.hostedZoneId,
      zoneName: hostedZone.zoneName,
    });
    const apex = hostedZone.zoneName;

    // A separate identity from the stages' `mail.` and `mail.dev.` ones, so their reputation and DMARC policy don't
    // depend on the apex (D2). The apex is the zone's own name, which is what `Identity.publicHostedZone` names; it
    // makes EmailIdentity write the DKIM CNAMEs and the MAIL FROM MX and SPF records (S06 D37).
    // MAIL FROM is `bounce.<apex>` with its own SPF, so SPF aligns without a TXT on the apex itself. S11 and Google
    // Search Console will share that record (D5, R1.5).
    this.identity = new EmailIdentity(this, "Identity", {
      identity: Identity.publicHostedZone(zone),
      dkimIdentity: DkimIdentity.easyDkim(
        EasyDkimSigningKeyLength.RSA_2048_BIT,
      ),
      mailFromDomain: `bounce.${apex}`,
    });

    // Without this record a sender's server finds nowhere to deliver and the sender gets a bounce. One value, so
    // SES's inbound endpoint is the only mail exchanger (R1.3).
    const inboundMx = new MxRecord(this, "InboundMx", {
      zone,
      values: [
        {
          priority: 10,
          hostName: `inbound-smtp.${Stack.of(this).region}.amazonaws.com`,
        },
      ],
    });

    // p=none can't drop mail: DKIM and the MAIL FROM domain both align, so the record passes. S11 can tighten it (Q7).
    const dmarc = new TxtRecord(this, "Dmarc", {
      zone,
      recordName: `_dmarc.${apex}`,
      values: ["v=DMARC1; p=none"],
    });

    // SSE-S3, not KMS: SES writes to it with no key policy, and a customer key costs $1 a month, a fifth of the
    // budget (D4). Retained because it may hold mail not yet forwarded. Access logs are left off: only SES writes.
    this.bucket = new Bucket(this, "InboundBucket", {
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      encryption: BucketEncryption.S3_MANAGED,
      lifecycleRules: [{ expiration: Duration.days(INBOUND_RETENTION_DAYS) }],
      removalPolicy: RemovalPolicy.RETAIN,
    });

    // Hand-written so only this account's rule can write, and only under `inbound/`: a rule in another account, or
    // another rule in this one, can't fill the bucket (D8, Q10). The rule below is L1 so that no weaker statement
    // is added beside this one.
    this.bucket.addToResourcePolicy(
      new PolicyStatement({
        effect: Effect.ALLOW,
        principals: [new ServicePrincipal("ses.amazonaws.com")],
        actions: ["s3:PutObject"],
        resources: [this.bucket.arnForObjects("inbound/*")],
        conditions: {
          StringEquals: { "aws:SourceAccount": account },
          ArnLike: {
            "aws:SourceArn": `arn:aws:ses:${region}:${account}:receipt-rule-set/${ruleSetName}:receipt-rule/*`,
          },
        },
      }),
    );

    // Retained one by one, not over the whole scope: the Forwarder's log group and the activation's are set apart
    // below. EmailIdentity's own records are its children, so applying to the identity covers them (R1.6).
    for (const retained of [this.identity, inboundMx, dmarc, this.bucket]) {
      RemovalPolicies.of(retained).apply(RemovalPolicy.RETAIN);
    }

    // --- Receiving (R2, R6) ---
    const forwardingAddress = props.forwardingAddress;
    const forwarder = new TennisFunction(this, "Forwarder", {
      entry: path.join(
        REPO_ROOT,
        "backend",
        "src",
        "entrypoints",
        "mail",
        "forward-support-email.ts",
      ),
      memorySize: 512,
      // SES and S3 calls on a message of up to 40 MB (design Error Handling).
      timeout: Duration.seconds(30),
      environment: {
        INBOUND_BUCKET: this.bucket.bucketName,
        FORWARD_TO: props.forwardTo,
        FORWARDING_ADDRESS: forwardingAddress,
      },
    });
    forwarder.fn.addToRolePolicy(
      new PolicyStatement({
        effect: Effect.ALLOW,
        actions: ["s3:GetObject"],
        resources: [this.bucket.arnForObjects("inbound/*")],
      }),
    );
    // SESv2 `SendEmail` with `Content.Raw` is authorised as `ses:SendRawEmail`, not `ses:SendEmail` (found at gate 5:
    // the first deploy got AccessDenied). The Forwarder sends only raw content, so that is the one action it needs.
    // `ses:FromAddress` is evaluated for it, so the condition pins the From address and the function can't send as
    // `help@` or anyone else on the identity (D3, S13 D22).
    forwarder.fn.addToRolePolicy(
      new PolicyStatement({
        effect: Effect.ALLOW,
        actions: ["ses:SendRawEmail"],
        // Named from the literal apex rather than the identity's Ref, so the grant reads as the domain it covers.
        resources: [
          Stack.of(this).formatArn({
            service: "ses",
            resource: "identity",
            resourceName: apex,
          }),
        ],
        conditions: { StringEquals: { "ses:FromAddress": forwardingAddress } },
      }),
    );
    // No `sourceArn`: the rule set's ARN is built from a fixed name, but a permission naming the rule would make the
    // function depend on the rule and the rule on the function. The account condition is what R6.4 requires.
    forwarder.fn.addPermission("AllowSesInvoke", {
      principal: new ServicePrincipal("ses.amazonaws.com"),
      sourceAccount: account,
    });

    // L1 rule set and rule, because the CDK `S3` action writes its own `aws:SourceAccount`-only bucket statement,
    // which would sit beside the tighter one above (D8). Written by hand, the action adds nothing to the policy.
    // Fixed name: the policy above needs it at synthesis time.
    const ruleSet = new CfnReceiptRuleSet(this, "RuleSet", { ruleSetName });
    const rule = new CfnReceiptRule(this, "SupportRule", {
      ruleSetName,
      rule: {
        enabled: true,
        recipients: [props.supportAddress],
        scanEnabled: true,
        tlsPolicy: "Require",
        // Order matters: the raw message is stored before the function is invoked to read it.
        actions: [
          {
            s3Action: {
              bucketName: this.bucket.bucketName,
              objectKeyPrefix: "inbound/",
            },
          },
          {
            lambdaAction: {
              functionArn: forwarder.fn.functionArn,
              invocationType: "Event",
            },
          },
        ],
      },
    });
    rule.addResourceDependency(ruleSet);
    // SES checks both at the time the rule is created.
    rule.node.addDependency(this.bucket.policy ?? this.bucket);
    rule.node.addDependency(
      forwarder.fn.permissionsNode.findChild("AllowSesInvoke"),
    );

    // CloudFormation can create a rule set but not activate one, so a custom resource does. On delete it sets no
    // name, which deactivates; it depends on the rule, so it's deleted (deactivating) before the rule and set go
    // (Q6, R2.5).
    const activationLogs = new LogGroup(this, "ActivationLogs", {
      retention: RetentionDays.ONE_MONTH,
      removalPolicy: RemovalPolicy.RETAIN,
    });
    // Its own role, so the role and its nag findings sit in this construct rather than on CDK's stack-level
    // singleton. Only basic logging here; the custom resource adds the one SES statement below.
    const activationRole = new Role(this, "ActivationRole", {
      assumedBy: new ServicePrincipal("lambda.amazonaws.com"),
      managedPolicies: [
        ManagedPolicy.fromAwsManagedPolicyName(
          "service-role/AWSLambdaBasicExecutionRole",
        ),
      ],
    });
    const activation = new AwsCustomResource(this, "ActivateRuleSet", {
      onCreate: {
        service: "SES",
        action: "setActiveReceiptRuleSet",
        parameters: { RuleSetName: ruleSet.ref },
        physicalResourceId: PhysicalResourceId.of(`${ruleSetName}-active`),
      },
      onUpdate: {
        service: "SES",
        action: "setActiveReceiptRuleSet",
        parameters: { RuleSetName: ruleSet.ref },
        physicalResourceId: PhysicalResourceId.of(`${ruleSetName}-active`),
      },
      onDelete: { service: "SES", action: "setActiveReceiptRuleSet" },
      // Hand-written (S13 D22), so the one action the role gets is stated here rather than derived from the calls.
      policy: AwsCustomResourcePolicy.fromStatements([
        new PolicyStatement({
          effect: Effect.ALLOW,
          actions: ["ses:SetActiveReceiptRuleSet"],
          resources: ["*"],
        }),
      ]),
      // The runtime's bundled SDK already has this call; fetching the latest at run time needs extra permissions.
      installLatestAwsSdk: false,
      logGroup: activationLogs,
      role: activationRole,
    });
    activation.node.addDependency(rule);
    this.pinProviderRuntime();

    this.acknowledgeNagFindings(activation, activationRole, forwarder);
  }

  /**
   * CDK's provider is one function per stack, created at stack scope with the region's "latest" Node runtime
   * (nodejs24.x in eu-west-2), which cdk-nag's AwsSolutions-L1 reports. Pinning it to the runtime every TennisFunction
   * uses clears the finding instead of acknowledging an old runtime outside this construct. Its handler runs on the
   * runtime's own SDK v3 (installLatestAwsSdk is false), which Node 26 includes.
   */
  private pinProviderRuntime(): void {
    const id = `AWS${AwsCustomResource.PROVIDER_FUNCTION_UUID.replace(/-/g, "")}`;
    const provider = Stack.of(this).node.tryFindChild(id)?.node.defaultChild;
    if (!(provider instanceof CfnFunction))
      throw new Error(`AwsCustomResource provider ${id} not found`);
    provider.runtime = Runtime.NODEJS_26_X.name;
  }

  private acknowledgeNagFindings(
    activation: AwsCustomResource,
    activationRole: Role,
    forwarder: TennisFunction,
  ): void {
    Validations.of(this.bucket).acknowledge({
      id: "AwsSolutions-S1",
      reason:
        "Only SES writes to this bucket and only the Forwarder reads it. Server access logs would need a second " +
        "bucket and record nothing that CloudTrail and the Forwarder's log don't (design D16, as in WebHosting).",
    });
    Validations.of(activation).acknowledge({
      id: "AwsSolutions-IAM5[Resource::*]",
      reason:
        "ses:SetActiveReceiptRuleSet has no resource-level permissions, so the statement needs Resource '*'. It " +
        "allows this one action and nothing else (S16 Q6).",
    });
    Validations.of(activationRole).acknowledge({
      id: "AwsSolutions-IAM4[Policy::arn:<AWS::Partition>:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole]",
      reason:
        "AWSLambdaBasicExecutionRole only grants CreateLogGroup/CreateLogStream/PutLogEvents. It is AWS-maintained " +
        "and narrow, as on every TennisFunction (design D16).",
    });
    const forwarderPolicy =
      forwarder.fn.role?.node.tryFindChild("DefaultPolicy");
    if (forwarderPolicy === undefined)
      throw new Error("Forwarder role has no DefaultPolicy");
    Validations.of(forwarderPolicy).acknowledge({
      id: `AwsSolutions-IAM5[Resource::<${Stack.of(this).getLogicalId(this.bucket.node.defaultChild as CfnBucket)}.Arn>/inbound/*]`,
      reason:
        "The Forwarder reads inbound/<messageId>, and the message ID is only known at run time, so the grant is " +
        "every object under inbound/ and nothing else in the bucket (S16 R6.3).",
    });
  }
}
