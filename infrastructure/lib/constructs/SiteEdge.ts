import { RemovalPolicy } from "aws-cdk-lib";
import { Certificate, CertificateValidation, type ICertificate } from "aws-cdk-lib/aws-certificatemanager";
import { PublicHostedZone } from "aws-cdk-lib/aws-route53";
import { CfnWebACL } from "aws-cdk-lib/aws-wafv2";
import { Construct } from "constructs";
import type { StageConfig } from "../config";

/**
 * The console's one-click protection rule groups (S09 D5), in priority order. Three of the Free tier's five rules,
 * leaving two for later.
 */
const MANAGED_RULE_GROUPS: readonly string[] = [
  "AWSManagedRulesCommonRuleSet",
  "AWSManagedRulesAmazonIpReputationList",
  "AWSManagedRulesKnownBadInputsRuleSet",
];

export interface SiteEdgeProps {
  readonly config: StageConfig;
}

/**
 * The stage's certificate and CloudFront web ACL (S09 R3, R4, D4, D5). CloudFront reads both only from us-east-1,
 * so this construct belongs in the stage's Edge stack; the App stack reads them through weak references (D2).
 *
 * The construct IDs `Certificate` and `WebAcl` are part of the logical IDs SiteEdge.test.ts pins. Renaming
 * `Certificate` requests a new certificate (another DNS validation wait, with the old one still in use by
 * CloudFront); renaming `WebAcl` replaces the web ACL the Free plan covers.
 */
export class SiteEdge extends Construct {
  readonly certificate: ICertificate;
  readonly webAclArn: string;

  constructor(scope: Construct, id: string, props: SiteEdgeProps) {
    super(scope, id);
    const { hostedZone, siteDomain, siteWwwRedirect, retainData } = props.config;

    // Imported by ID from the stage config, so synthesis makes no lookup and the zone, which the domain registration
    // created, stays outside CloudFormation (S06 D38, R3.3).
    const zone = PublicHostedZone.fromPublicHostedZoneAttributes(this, "Zone", {
      hostedZoneId: hostedZone.hostedZoneId,
      zoneName: hostedZone.zoneName,
    });

    // fromDns(zone) makes ACM and CloudFormation write the validation CNAMEs, so the template holds no record set,
    // and the deploy waits until the certificate is issued. No certificateName: a name change would replace it.
    const certificate = new Certificate(this, "Certificate", {
      domainName: siteDomain,
      subjectAlternativeNames: siteWwwRedirect ? [`www.${siteDomain}`] : undefined,
      validation: CertificateValidation.fromDns(zone),
    });
    // Prod keeps its certificate if the Edge stack is ever deleted; dev stays disposable (D4).
    certificate.applyRemovalPolicy(retainData ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY);

    // No name, so CloudFormation generates one and a replacement can't collide with the old ACL.
    const webAcl = new CfnWebACL(this, "WebAcl", {
      scope: "CLOUDFRONT",
      defaultAction: { allow: {} },
      visibilityConfig: { cloudWatchMetricsEnabled: true, sampledRequestsEnabled: true, metricName: "SiteWebAcl" },
      rules: MANAGED_RULE_GROUPS.map((group: string, priority: number) => ({
        name: `AWS-${group}`,
        priority,
        // none keeps each group's own block actions; count would only log.
        overrideAction: { none: {} },
        statement: { managedRuleGroupStatement: { vendorName: "AWS", name: group } },
        visibilityConfig: {
          cloudWatchMetricsEnabled: true,
          sampledRequestsEnabled: true,
          metricName: `AWS-${group}`,
        },
      })),
    });
    // DESTROY in both stages: a retained, unassociated web ACL would bill $8 a month, and WAF already refuses to
    // delete one that a distribution still uses (D5).
    webAcl.applyRemovalPolicy(RemovalPolicy.DESTROY);

    this.certificate = certificate;
    this.webAclArn = webAcl.attrArn;
  }
}
