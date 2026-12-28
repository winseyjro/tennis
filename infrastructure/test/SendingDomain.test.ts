// Tests for the SendingDomain construct: S06 Requirements 10.1, 10.7, 10.11, 10.12 and 10.13 (design "`SendingDomain`
// (StatefulStack…)", "Infrastructure values", D36–D40).
//
// The construct is built alone in a bare stack, once per config.ts stage: prod has retainData true and dev false, so
// R10.13 is checked both ways, and every expected value is read from the stage's own config. The variant stages in
// app.test.ts, whose zones and identities differ from config.ts, catch a zone or identity hard-coded in lib/.
//
// Expected values are written from the requirements and the design, not read from the implementation. The DKIM
// records' names and values are attributes of the identity, so they are compared as Fn::GetAtt of the one
// AWS::SES::EmailIdentity in the template. Record names that CDK writes from a string end in a dot (Route 53's
// fully qualified form).
import { type App, CfnResource, Stack } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import type { IConstruct } from "constructs";
import { stages, type StageConfig } from "../lib/config";
import { SendingDomain } from "../lib/constructs/SendingDomain";
import { newCliLikeApp } from "./helpers/cdkApp";

const STACK_ID = "SendingDomainTest";
const CONSTRUCT_ID = "SendingDomain";
const EMAIL_IDENTITY = "AWS::SES::EmailIdentity";
const RECORD_SET = "AWS::Route53::RecordSet";

/**
 * The seven resources' construct paths (relative to the stack) and logical IDs. The paths are fixed by the design;
 * a renamed path is a new logical ID, so CloudFormation would replace the identity (new DKIM tokens, another
 * verification wait, a reset sending reputation) or its records. The stack name isn't part of a logical ID, so the
 * bare stack and both Stateful stacks share them.
 *
 * Captured at the first synthesis in task 11.2 (aws-cdk-lib 2.279.0), and recorded in tasks.md; never update them to
 * make the test pass.
 */
const LOGICAL_IDS: Readonly<Record<string, string>> = {
  "SendingDomain/Identity": "SendingDomainIdentity93CB5B91",
  "SendingDomain/Identity/DkimDnsToken1": "SendingDomainIdentityDkimDnsToken14BCC0232",
  "SendingDomain/Identity/DkimDnsToken2": "SendingDomainIdentityDkimDnsToken2CA317E9E",
  "SendingDomain/Identity/DkimDnsToken3": "SendingDomainIdentityDkimDnsToken3D2131C9F",
  "SendingDomain/Identity/MailFromMxRecord": "SendingDomainIdentityMailFromMxRecord934E15A3",
  "SendingDomain/Identity/MailFromTxtRecord": "SendingDomainIdentityMailFromTxtRecord234B7E7B",
  "SendingDomain/Dmarc": "SendingDomainDmarc44EBED00",
};

type Json = Record<string, unknown>;

interface CfnResourceJson {
  readonly Type: string;
  readonly Properties: Json;
  readonly DeletionPolicy?: string;
  readonly UpdateReplacePolicy?: string;
}

interface Build {
  readonly stack: Stack;
  readonly sendingDomain: SendingDomain;
  readonly template: Template;
}

function build(config: StageConfig): Build {
  const app: App = newCliLikeApp();
  const stack = new Stack(app, STACK_ID, { env: config.env });
  const sendingDomain = new SendingDomain(stack, CONSTRUCT_ID, { config });
  return { stack, sendingDomain, template: Template.fromStack(stack) };
}

/** Every resource except the CDK version-reporting metadata, by logical ID. */
function resourcesOf(template: Template): Record<string, CfnResourceJson> {
  const all = template.toJSON() as { Resources?: Record<string, CfnResourceJson> };
  return Object.fromEntries(Object.entries(all.Resources ?? {}).filter(([, r]) => r.Type !== "AWS::CDK::Metadata"));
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

describe.each(stages.map((s: StageConfig) => [s.stage, s] as const))(
  "SendingDomain for %s",
  (_stage: string, config: StageConfig) => {
    let built: Build;
    let resources: Record<string, CfnResourceJson>;
    let identityId: string;

    beforeAll(() => {
      built = build(config);
      resources = resourcesOf(built.template);
      const identities = Object.entries(resources).filter(([, r]) => r.Type === EMAIL_IDENTITY);
      identityId = identities[0]?.[0] ?? "";
    });

    describe("R10.1 / R10.7 one domain identity with Easy DKIM and the MAIL FROM domain", () => {
      it("creates exactly one SES email identity", () => {
        built.template.resourceCountIs(EMAIL_IDENTITY, 1);
      });

      it("names the stage's sesIdentity, signs with 2,048-bit Easy DKIM and uses bounce.<sesIdentity>", () => {
        built.template.hasResourceProperties(EMAIL_IDENTITY, {
          EmailIdentity: config.sesIdentity,
          DkimSigningAttributes: Match.objectEquals({ NextSigningKeyLength: "RSA_2048_BIT" }),
          MailFromAttributes: Match.objectEquals({ MailFromDomain: `bounce.${config.sesIdentity}` }),
        });
      });

      it("has no default configuration set and leaves feedback forwarding at its default", () => {
        built.template.hasResourceProperties(EMAIL_IDENTITY, {
          ConfigurationSetAttributes: Match.absent(),
          FeedbackAttributes: Match.absent(),
        });
      });
    });

    describe("R10.11 the hosted zone is imported, not created", () => {
      it("creates no hosted zone", () => {
        built.template.resourceCountIs("AWS::Route53::HostedZone", 0);
      });

      it("writes every record into the stage config's hosted zone by ID", () => {
        const records = Object.values(resources).filter((r) => r.Type === RECORD_SET);
        expect(records.length).toBeGreaterThan(0);
        for (const r of records) expect(r.Properties["HostedZoneId"]).toBe(config.hostedZone.hostedZoneId);
      });
    });

    describe("R10.12 exactly the identity's DKIM, MAIL FROM and DMARC records", () => {
      it("creates exactly six record sets", () => {
        built.template.resourceCountIs(RECORD_SET, 6);
      });

      it("creates the three DKIM CNAMEs, the MX and SPF TXT on bounce.<sesIdentity> and the DMARC TXT", () => {
        const mailFrom = `bounce.${config.sesIdentity}.`;
        const getAtt = (attribute: string): Json => ({ "Fn::GetAtt": [identityId, attribute] });
        const expected: Json[] = [
          // CloudFormation spells these attributes DkimDNSTokenName1–3 and DkimDNSTokenValue1–3.
          ...[1, 2, 3].map((n: number) => ({
            Type: "CNAME",
            Name: getAtt(`DkimDNSTokenName${n}`),
            ResourceRecords: [getAtt(`DkimDNSTokenValue${n}`)],
          })),
          { Type: "MX", Name: mailFrom, ResourceRecords: [`10 feedback-smtp.${config.env.region}.amazonses.com`] },
          { Type: "TXT", Name: mailFrom, ResourceRecords: ['"v=spf1 include:amazonses.com ~all"'] },
          { Type: "TXT", Name: `_dmarc.${config.sesIdentity}.`, ResourceRecords: ['"v=DMARC1; p=none"'] },
        ];
        const actual: Json[] = Object.values(resources)
          .filter((r) => r.Type === RECORD_SET)
          .map((r) => ({
            Type: r.Properties["Type"],
            Name: r.Properties["Name"],
            ResourceRecords: r.Properties["ResourceRecords"],
          }));
        const byJson = (a: Json, b: Json): number => JSON.stringify(a).localeCompare(JSON.stringify(b));
        expect(identityId).not.toBe("");
        expect([...actual].sort(byJson)).toEqual([...expected].sort(byJson));
      });

      it("creates no record on the zone apex or on dev.<zone>", () => {
        const zone = config.hostedZone.zoneName;
        const forbidden = new Set([zone, `${zone}.`, `dev.${zone}`, `dev.${zone}.`]);
        const names = Object.values(resources)
          .filter((r) => r.Type === RECORD_SET)
          .map((r) => r.Properties["Name"]);
        expect(names.filter((n) => typeof n === "string" && forbidden.has(n))).toEqual([]);
      });
    });

    describe("R10.13 the identity and its records follow retainData", () => {
      const policy = config.retainData ? "Retain" : "Delete";

      it(`holds exactly seven resources, each with DeletionPolicy and UpdateReplacePolicy ${policy}`, () => {
        const policies = Object.values(resources).map((r) => [r.Type, r.DeletionPolicy, r.UpdateReplacePolicy]);
        expect(policies).toHaveLength(7);
        expect(policies).toEqual(policies.map(([type]) => [type, policy, policy]));
      });
    });

    describe("construct paths and logical IDs (D36, D37)", () => {
      it("holds a CloudFormation resource at exactly the seven design paths", () => {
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
