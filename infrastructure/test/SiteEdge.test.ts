// Tests for the SiteEdge construct and EdgeStack: S09 Requirements 2.1–2.3, 3.1–3.5, 4.1–4.3, 8.2 and 13.2
// (design "`EdgeStack` and `SiteEdge` (us-east-1, D1, D3–D5)", "Infrastructure values", "Infrastructure tests").
//
// SiteEdge is built alone in a bare us-east-1 stack, so every resource in the template belongs to it. Four configs
// are used: the two config.ts stages, and each of them with `retainData` flipped. In config.ts, prod has both
// `retainData` and `siteWwwRedirect` true and dev both false, so the flipped cases make a construct that keys the
// certificate's removal policy off the www flag (or the reverse) fail. `siteWwwRedirect` isn't flipped: config.ts's
// R1.6 rule allows it only on the zone apex. The variant stages in app.test.ts, whose zones and site names differ
// from config.ts, catch a name hard-coded in lib/ (task 5.1).
//
// No cdk-nag in the main build, so a finding can't hide a setting failure behind ValidationFailed; one separate case
// per config synthesises with cdk-nag registered. The two outputs R2.3 counts exist only when an App stack reads the
// values, so app.test.ts checks them; here the construct must add none of its own.
//
// Expected values are written from the requirements and the design, not read from the implementation. Where
// CloudFormation has a default that means the same as the required value (an absent `KeyAlgorithm` is RSA_2048, an
// absent transparency preference is ENABLED), either spelling passes.
import { type App, CfnResource, Stack, Validations } from "aws-cdk-lib";
import { Template } from "aws-cdk-lib/assertions";
import { AwsSolutionsChecks } from "cdk-nag";
import type { IConstruct } from "constructs";
import { stages, type StageConfig } from "../lib/config";
import { SiteEdge } from "../lib/constructs/SiteEdge";
import { CLOUDFRONT_REGION, EdgeStack } from "../lib/stacks/EdgeStack";
import { acknowledgements, newCliLikeApp, synthViolations } from "./helpers/cdkApp";

const STACK_ID = "SiteEdgeTest";
const CONSTRUCT_ID = "SiteEdge";
/** CloudFront reads certificates and CLOUDFRONT-scope web ACLs only from here (R2.1). */
const US_EAST_1 = "us-east-1";
const CERTIFICATE = "AWS::CertificateManager::Certificate";
const WEB_ACL = "AWS::WAFv2::WebACL";

/** The console's one-click protection rule groups, in priority order (R4.2, D5). */
const MANAGED_RULE_GROUPS: readonly string[] = [
  "AWSManagedRulesCommonRuleSet",
  "AWSManagedRulesAmazonIpReputationList",
  "AWSManagedRulesKnownBadInputsRuleSet",
];

/** WAF's MetricName rule: 1–255 letters, digits, hyphens and underscores. A bad name fails only at deploy. */
const METRIC_NAME: RegExp = /^[A-Za-z0-9_-]{1,255}$/;

/**
 * The two resources' construct paths (relative to the stack) and logical IDs. The paths are fixed by the design
 * ("Infrastructure values"); a renamed path is a new logical ID, so CloudFormation would request a new certificate
 * (another DNS validation wait, and the old one stuck while CloudFront uses it) or replace the web ACL. The stack name
 * isn't part of a logical ID, so the bare stack and both Edge stacks share them.
 *
 * Captured by task 3.2 at the first synthesis (aws-cdk-lib 2.279.0) and recorded in tasks.md. Never update them to
 * make a test pass.
 */
const LOGICAL_IDS: Readonly<Record<string, string>> = {
  "SiteEdge/Certificate": "SiteEdgeCertificateFEB409CE",
  "SiteEdge/WebAcl": "SiteEdgeWebAclE9EB0AFE",
};

type Json = Record<string, unknown>;

interface CfnResourceJson {
  readonly Type: string;
  readonly Properties: Json;
  readonly DeletionPolicy?: string;
  readonly UpdateReplacePolicy?: string;
}

interface ConfigCase {
  readonly name: string;
  readonly config: StageConfig;
}

const CASES: readonly ConfigCase[] = stages.flatMap((s: StageConfig) => [
  { name: `${s.stage} (config.ts)`, config: s },
  { name: `${s.stage} with retainData ${String(!s.retainData)}`, config: { ...s, retainData: !s.retainData } },
]);

interface Build {
  readonly app: App;
  readonly stack: Stack;
  readonly siteEdge: SiteEdge;
  readonly template: Template;
}

/** An app holding one bare us-east-1 stack with the SiteEdge in it, optionally with cdk-nag registered. */
function newSiteEdgeApp(config: StageConfig, withNag: boolean): { app: App; stack: Stack; siteEdge: SiteEdge } {
  const app: App = newCliLikeApp();
  if (withNag) Validations.of(app).addPlugins(new AwsSolutionsChecks(app, { verbose: true }));
  const stack = new Stack(app, STACK_ID, { env: { account: config.env.account, region: US_EAST_1 } });
  const siteEdge = new SiteEdge(stack, CONSTRUCT_ID, { config });
  return { app, stack, siteEdge };
}

function build(config: StageConfig): Build {
  const { app, stack, siteEdge } = newSiteEdgeApp(config, false);
  return { app, stack, siteEdge, template: Template.fromStack(stack) };
}

/** Every resource except the CDK version-reporting metadata, by logical ID. */
function resourcesOf(template: Template): Record<string, CfnResourceJson> {
  const all = template.toJSON() as { Resources?: Record<string, CfnResourceJson> };
  return Object.fromEntries(Object.entries(all.Resources ?? {}).filter(([, r]) => r.Type !== "AWS::CDK::Metadata"));
}

/** The one resource of `type`, with its logical ID; throws if there isn't exactly one. */
function onlyResource(template: Template, type: string): [string, CfnResourceJson] {
  const found = Object.entries(resourcesOf(template)).filter(([, r]) => r.Type === type);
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

/** The construct path a CloudFormation resource belongs to: an L2's `Resource` child counts as the L2 itself. */
function ownerPath(stack: Stack, resource: CfnResource): string {
  const node: IConstruct = resource.node.id === "Resource" && resource.node.scope ? resource.node.scope : resource;
  return node.node.path.slice(stack.node.path.length + 1);
}

/** The stage's Site_Names: the site domain, and www.<site domain> when the stage redirects it (R3.2). */
function siteNames(config: StageConfig): string[] {
  return config.siteWwwRedirect ? [config.siteDomain, `www.${config.siteDomain}`] : [config.siteDomain];
}

describe.each(CASES.map((c: ConfigCase) => [c.name, c.config] as const))(
  "SiteEdge for %s",
  (_name: string, config: StageConfig) => {
    let built: Build;
    let resources: Record<string, CfnResourceJson>;

    beforeAll(() => {
      built = build(config);
      resources = resourcesOf(built.template);
    });

    describe("R3.1 / R3.2 one DNS-validated certificate for exactly the stage's site names", () => {
      it("creates exactly one ACM certificate", () => {
        built.template.resourceCountIs(CERTIFICATE, 1);
      });

      it("names the site domain, with DNS validation", () => {
        const [, certificate] = onlyResource(built.template, CERTIFICATE);
        expect(certificate.Properties["DomainName"]).toBe(config.siteDomain);
        expect(certificate.Properties["ValidationMethod"]).toBe("DNS");
      });

      const sans = config.siteWwwRedirect ? `exactly ["www.${config.siteDomain}"]` : "none";
      it(`has subject alternative names ${sans}`, () => {
        const [, certificate] = onlyResource(built.template, CERTIFICATE);
        if (config.siteWwwRedirect) {
          expect(certificate.Properties["SubjectAlternativeNames"]).toEqual([`www.${config.siteDomain}`]);
        } else {
          expect(certificate.Properties["SubjectAlternativeNames"]).toBeUndefined();
        }
      });

      it("validates every site name in the stage config's hosted zone, by ID", () => {
        const [, certificate] = onlyResource(built.template, CERTIFICATE);
        const options = certificate.Properties["DomainValidationOptions"] as Json[] | undefined;
        const byName = (a: Json, b: Json): number => String(a["DomainName"]).localeCompare(String(b["DomainName"]));
        expect([...(options ?? [])].sort(byName)).toEqual(
          siteNames(config)
            .map((name: string) => ({ DomainName: name, HostedZoneId: config.hostedZone.hostedZoneId }))
            .sort(byName),
        );
      });
    });

    describe("R3.5 no certificate name, the default key algorithm, transparency logging on", () => {
      it("sets no CertificateName, and its Name tag is CDK's default (the construct path)", () => {
        const [, certificate] = onlyResource(built.template, CERTIFICATE);
        expect(certificate.Properties["CertificateName"]).toBeUndefined();
        // acm.Certificate tags Name with certificateName, or with the construct path when it isn't set.
        const nameTag = { Key: "Name", Value: `${STACK_ID}/SiteEdge/Certificate` };
        expect(certificate.Properties["Tags"]).toContainEqual(nameTag);
      });

      it("uses RSA 2048 and keeps certificate transparency logging enabled", () => {
        const [, certificate] = onlyResource(built.template, CERTIFICATE);
        expect([undefined, "RSA_2048"]).toContain(certificate.Properties["KeyAlgorithm"]);
        expect([undefined, "ENABLED"]).toContain(certificate.Properties["CertificateTransparencyLoggingPreference"]);
      });
    });

    describe("R3.4 the certificate follows retainData", () => {
      const policy = config.retainData ? "Retain" : "Delete";
      it(`has DeletionPolicy and UpdateReplacePolicy ${policy}`, () => {
        const [, certificate] = onlyResource(built.template, CERTIFICATE);
        expect([certificate.DeletionPolicy, certificate.UpdateReplacePolicy]).toEqual([policy, policy]);
      });
    });

    describe("R4.1 one CLOUDFRONT-scope web ACL, default allow, no name, metrics and samples on", () => {
      it("creates exactly one web ACL", () => {
        built.template.resourceCountIs(WEB_ACL, 1);
      });

      it("has scope CLOUDFRONT, default action allow and no physical name", () => {
        const [, webAcl] = onlyResource(built.template, WEB_ACL);
        expect(webAcl.Properties["Scope"]).toBe("CLOUDFRONT");
        expect(webAcl.Properties["DefaultAction"]).toEqual({ Allow: {} });
        expect(webAcl.Properties["Name"]).toBeUndefined();
      });

      it("turns on CloudWatch metrics and sampled requests for the web ACL", () => {
        const [, webAcl] = onlyResource(built.template, WEB_ACL);
        expect(webAcl.Properties["VisibilityConfig"]).toEqual({
          CloudWatchMetricsEnabled: true,
          SampledRequestsEnabled: true,
          MetricName: expect.stringMatching(METRIC_NAME),
        });
      });
    });

    describe("R4.2 exactly the three AWS managed rule groups, priorities 0–2, override action none", () => {
      it("holds exactly these three rules, each with its own metrics and sampled requests on", () => {
        const [, webAcl] = onlyResource(built.template, WEB_ACL);
        const rules = [...((webAcl.Properties["Rules"] as Json[] | undefined) ?? [])].sort(
          (a: Json, b: Json) => Number(a["Priority"]) - Number(b["Priority"]),
        );
        expect(rules).toEqual(
          MANAGED_RULE_GROUPS.map((group: string, priority: number) => ({
            Name: `AWS-${group}`,
            Priority: priority,
            OverrideAction: { None: {} },
            Statement: { ManagedRuleGroupStatement: { VendorName: "AWS", Name: group } },
            VisibilityConfig: {
              CloudWatchMetricsEnabled: true,
              SampledRequestsEnabled: true,
              MetricName: expect.stringMatching(METRIC_NAME),
            },
          })),
        );
      });
    });

    describe("R4.3 the web ACL is deleted with its stack in both stages", () => {
      it("has DeletionPolicy and UpdateReplacePolicy Delete", () => {
        const [, webAcl] = onlyResource(built.template, WEB_ACL);
        expect([webAcl.DeletionPolicy, webAcl.UpdateReplacePolicy]).toEqual(["Delete", "Delete"]);
      });
    });

    describe("R3.3 / R8.2 the zone is imported with no lookup, and no record is written", () => {
      it("creates no Route 53 record set and no hosted zone", () => {
        built.template.resourceCountIs("AWS::Route53::RecordSet", 0);
        built.template.resourceCountIs("AWS::Route53::HostedZone", 0);
      });

      it("needs no context lookup at synthesis", () => {
        // App.synth caches its assembly, so this is the one Template.fromStack built.
        expect(built.app.synth().manifest.missing ?? []).toEqual([]);
      });
    });

    describe("R2.3 exactly the certificate and the web ACL", () => {
      it("holds exactly two resources besides AWS::CDK::Metadata", () => {
        expect(Object.values(resources).map((r: CfnResourceJson) => r.Type).sort()).toEqual([CERTIFICATE, WEB_ACL]);
      });

      it("adds no output of its own (CDK adds the two that the App stack's references need)", () => {
        expect(Object.keys(built.template.findOutputs("*"))).toEqual([]);
      });
    });

    describe("R13.2 cdk-nag", () => {
      it("synthesises with cdk-nag registered and reports no violation of any severity", () => {
        const { threw, violations } = synthViolations(newSiteEdgeApp(config, true).app);
        expect(violations).toEqual([]);
        expect(threw).toBe(false);
      });

      it("acknowledges no finding", () => {
        expect(acknowledgements(built.stack)).toEqual([]);
      });
    });

    describe("exposes the certificate and the web ACL ARN for the App stack (D1, D2)", () => {
      it("certificate is the synthesised certificate", () => {
        const [certificateId] = onlyResource(built.template, CERTIFICATE);
        expect(built.stack.resolve(built.siteEdge.certificate.certificateArn)).toEqual({ Ref: certificateId });
      });

      it("webAclArn is the synthesised web ACL's Arn attribute", () => {
        const [webAclId] = onlyResource(built.template, WEB_ACL);
        expect(built.stack.resolve(built.siteEdge.webAclArn)).toEqual({ "Fn::GetAtt": [webAclId, "Arn"] });
      });
    });

    describe("construct paths and logical IDs (design \"Infrastructure values\")", () => {
      it("holds a CloudFormation resource at exactly the two design paths", () => {
        const paths = cfnResourcesOf(built.stack).map((c: CfnResource) => ownerPath(built.stack, c));
        expect(paths.sort()).toEqual(Object.keys(LOGICAL_IDS).sort());
      });

      it.each(Object.entries(LOGICAL_IDS))("%s has the pinned logical ID", (constructPath: string, logicalId: string) => {
        const resource = cfnResourcesOf(built.stack).find((c: CfnResource) => ownerPath(built.stack, c) === constructPath);
        if (resource === undefined) throw new Error(`no CloudFormation resource at ${constructPath}`);
        expect(built.stack.getLogicalId(resource)).toBe(logicalId);
      });
    });
  },
);

describe("R2.1 / R2.2 EdgeStack", () => {
  it("CLOUDFRONT_REGION is us-east-1", () => {
    expect(CLOUDFRONT_REGION).toBe(US_EAST_1);
  });

  const stageCases = stages.map((s: StageConfig) => [s.stage, s] as const);
  describe.each(stageCases)("for %s", (_stage: string, config: StageConfig) => {
    let stack: EdgeStack;

    beforeAll(() => {
      stack = new EdgeStack(newCliLikeApp(), `${STACK_ID}-Edge`, { config });
    });

    it("is in the stage's account and us-east-1, whatever the stage's own region", () => {
      expect(stack.account).toBe(config.env.account);
      expect(stack.region).toBe(US_EAST_1);
    });

    it(`has termination protection ${String(config.retainData)}, from retainData`, () => {
      expect(stack.terminationProtection).toBe(config.retainData);
    });

    it("holds one SiteEdge with the construct ID SiteEdge", () => {
      expect(stack.node.tryFindChild(CONSTRUCT_ID)).toBeInstanceOf(SiteEdge);
    });

    it("edge.certificate and edge.webAclArn are the SiteEdge's certificate and web ACL ARN", () => {
      const template = Template.fromStack(stack);
      const [certificateId] = onlyResource(template, CERTIFICATE);
      const [webAclId] = onlyResource(template, WEB_ACL);
      expect(stack.edge.certificate).toBeDefined();
      expect(stack.resolve(stack.edge.certificate.certificateArn)).toEqual({ Ref: certificateId });
      expect(stack.resolve(stack.edge.webAclArn)).toEqual({ "Fn::GetAtt": [webAclId, "Arn"] });
    });
  });
});
