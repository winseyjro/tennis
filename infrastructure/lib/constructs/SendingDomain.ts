import { RemovalPolicies, RemovalPolicy } from "aws-cdk-lib";
import { type IPublicHostedZone, PublicHostedZone, TxtRecord } from "aws-cdk-lib/aws-route53";
import { DkimIdentity, EasyDkimSigningKeyLength, EmailIdentity, Identity } from "aws-cdk-lib/aws-ses";
import { Construct } from "constructs";
import type { StageConfig } from "../config";

/**
 * An SES identity named `value` whose records CDK writes into `hostedZone`, a parent zone (S06 D37).
 * `Identity.publicHostedZone` would make the zone's own name (the apex) the identity, so it can't name a subdomain.
 */
class SubdomainIdentity extends Identity {
  constructor(
    readonly value: string,
    readonly hostedZone: IPublicHostedZone,
  ) {
    super();
  }
}

export interface SendingDomainProps {
  readonly config: StageConfig;
}

/**
 * The stage's SES domain identity and its DNS records (S06 R10.1, R10.11–R10.13, D36–D39). It lives in the Stateful
 * stack because the identity carries its DKIM tokens, its verification and its sending reputation, which an App
 * redeploy or destroy must not reset.
 *
 * The construct IDs `Identity` and `Dmarc` (with CDK's own `DkimDnsToken1`–`3`, `MailFromMxRecord` and
 * `MailFromTxtRecord` under `Identity`) are part of the logical IDs that SendingDomain.test.ts pins; renaming one
 * replaces the identity or the record.
 */
export class SendingDomain extends Construct {
  constructor(scope: Construct, id: string, props: SendingDomainProps) {
    super(scope, id);
    const { hostedZone, sesIdentity, retainData } = props.config;

    // The zone comes through the stage config (every stage sets HOSTED_ZONE), not a value import of config.ts, which
    // S01 R7.3 keeps to bin/app.ts (D40). An import by ID makes no AWS lookup at synthesis and leaves the zone, which
    // the domain registration created, outside CloudFormation (D38).
    const zone = PublicHostedZone.fromPublicHostedZoneAttributes(this, "Zone", {
      hostedZoneId: hostedZone.hostedZoneId,
      zoneName: hostedZone.zoneName,
    });

    // With a hosted zone on the identity, EmailIdentity writes the three DKIM CNAMEs and the MAIL FROM MX and SPF
    // TXT itself, as L1 records, which avoids the zone name being appended to token record names (R10.12).
    // No configuration set or feedback forwarding: the sender names the set on every send (R10.7).
    new EmailIdentity(this, "Identity", {
      identity: new SubdomainIdentity(sesIdentity, zone),
      dkimIdentity: DkimIdentity.easyDkim(EasyDkimSigningKeyLength.RSA_2048_BIT),
      mailFromDomain: `bounce.${sesIdentity}`,
    });

    // p=none can't drop mail while dev settles, and DKIM and MAIL FROM both align with the From domain, so the
    // record passes. No reporting address: one on another domain would need that domain's authorisation (D39).
    new TxtRecord(this, "Dmarc", { zone, recordName: `_dmarc.${sesIdentity}`, values: ["v=DMARC1; p=none"] });

    // Prod keeps the identity and its records through a stack deletion or replacement; dev stays disposable (R10.13).
    // Applied to the whole scope so the records EmailIdentity creates as L1 children get the same policy.
    RemovalPolicies.of(this).apply(retainData ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY);
  }
}
