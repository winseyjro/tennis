import { Stack } from "aws-cdk-lib";
import { Grant, type IGrantable } from "aws-cdk-lib/aws-iam";
import { ConfigurationSet, EmailIdentity, EmailSendingEvent, EventDestination } from "aws-cdk-lib/aws-ses";
import type { ITopic } from "aws-cdk-lib/aws-sns";
import { Construct } from "constructs";
import type { StageConfig } from "../config";

/** What NotificationEngine needs from EmailSending; an interface, so the engine's props hold no construct class. */
export interface SesSending {
  readonly senderAddress: string;
  readonly configurationSetName: string;
  /**
   * ses:SendEmail on the identity, the configuration set and each sandbox recipient's identity, for the sender
   * address only (R10.4).
   */
  grantSend(grantee: IGrantable): Grant;
}

export interface EmailSendingProps {
  readonly config: StageConfig;
  readonly opsTopic: ITopic;
}

/**
 * The App stack's half of email sending (S06 R10.1–R10.4, R10.6, D22): the configuration set that reports bounces
 * and complaints to the ops topic, and the send grant. The identity itself belongs to the Stateful stack's
 * SendingDomain (D36); this construct imports it by the stage's config name, so there is no cross-stack reference.
 * The path `EmailSending/ConfigurationSet` is part of the set's logical ID.
 */
export class EmailSending extends Construct implements SesSending {
  readonly senderAddress: string;
  readonly configurationSetName: string;
  private readonly identityArn: string;
  private readonly configurationSetArn: string;
  private readonly sandboxRecipientArns: readonly string[];

  constructor(scope: Construct, id: string, props: EmailSendingProps) {
    super(scope, id);
    const identity = EmailIdentity.fromEmailIdentityName(this, "Sender", props.config.sesIdentity);
    // No physical name, so a replacement never clashes on a name (R10.2).
    const configurationSet = new ConfigurationSet(this, "ConfigurationSet");
    // snsTopic adds the topic-policy statement that lets SES publish this set's events (R10.6).
    configurationSet.addEventDestination("Reputation", {
      destination: EventDestination.snsTopic(props.opsTopic),
      events: [EmailSendingEvent.BOUNCE, EmailSendingEvent.COMPLAINT],
    });

    this.senderAddress = props.config.senderAddress;
    this.configurationSetName = configurationSet.configurationSetName;
    this.identityArn = identity.emailIdentityArn;
    // ConfigurationSet has no ARN attribute in aws-cdk-lib 2.279.0.
    this.configurationSetArn = Stack.of(this).formatArn({
      service: "ses",
      resource: "configuration-set",
      resourceName: configurationSet.configurationSetName,
    });
    // In the sandbox SES also authorises the send against each recipient's identity, so a verified recipient needs
    // its own ARN in the grant. Named one by one rather than identity/*, which would cover every identity in the
    // account and need an IAM5 acknowledgement (D41, Q12).
    this.sandboxRecipientArns = props.config.sandboxRecipients.map((address: string) =>
      Stack.of(this).formatArn({ service: "ses", resource: "identity", resourceName: address }),
    );
  }

  /**
   * Hand-written rather than `grantSendEmail`, which would add ses:SendRawEmail and leave out the configuration set
   * and the FromAddress condition (D22).
   */
  grantSend(grantee: IGrantable): Grant {
    return Grant.addToPrincipal({
      grantee,
      actions: ["ses:SendEmail"],
      resourceArns: [this.identityArn, this.configurationSetArn, ...this.sandboxRecipientArns],
      conditions: { StringEquals: { "ses:FromAddress": this.senderAddress } },
    });
  }
}
