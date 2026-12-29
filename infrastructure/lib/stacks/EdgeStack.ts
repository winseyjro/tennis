import { Stack, type StackProps } from "aws-cdk-lib";
import type { ICertificate } from "aws-cdk-lib/aws-certificatemanager";
import type { Construct } from "constructs";
import type { StageConfig } from "../config";
import { SiteEdge } from "../constructs/SiteEdge";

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

/**
 * Holds only what AWS requires in us-east-1 for the stage's site: the certificate and the web ACL (S09 D1). One
 * stack per stage keeps dev and prod apart; everything else stays in the stage's own region.
 */
export class EdgeStack extends Stack {
  readonly edge: SiteEdgeOutputs;

  constructor(scope: Construct, id: string, props: EdgeStackProps) {
    const { config, ...stackProps } = props;
    // The region is overridden whatever env the caller passes, so buildApp can hand every stage stack the same props.
    // Protection follows retainData, as for the Stateful stack: prod's certificate must survive a mistaken destroy.
    super(scope, id, {
      ...stackProps,
      env: { account: config.env.account, region: CLOUDFRONT_REGION },
      terminationProtection: config.retainData,
    });
    // Construct ID "SiteEdge" is part of the certificate's and web ACL's logical IDs; renaming it replaces both.
    const siteEdge = new SiteEdge(this, "SiteEdge", { config });
    this.edge = { certificate: siteEdge.certificate, webAclArn: siteEdge.webAclArn };
  }
}
