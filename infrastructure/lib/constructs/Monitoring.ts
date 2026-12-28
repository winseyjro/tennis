import { type ITopic, Topic } from "aws-cdk-lib/aws-sns";
import { EmailSubscription } from "aws-cdk-lib/aws-sns-subscriptions";
import { Construct } from "constructs";
import type { StageConfig } from "../config";

export interface MonitoringProps {
  readonly config: StageConfig;
}

/**
 * The stage's ops topic (S06 R10.6, D5). The construct ID `Monitoring` and the topic's `OpsTopic` are part of its
 * logical ID; S08 adds its alarms here without renaming either.
 */
export class Monitoring extends Construct {
  /** S06 creates the topic for SES events; S08 adds its alarms here (Q5). */
  readonly opsTopic: ITopic;

  constructor(scope: Construct, id: string, props: MonitoringProps) {
    super(scope, id);
    // Unencrypted: CloudWatch alarms (S08) can't publish to an aws/sns-encrypted topic, and a customer-managed key
    // costs about $1 a month (INFRASTRUCTURE.md §6.7). enforceSSL adds the TLS-only deny and satisfies
    // AwsSolutions-SNS3.
    const topic = new Topic(this, "OpsTopic", { enforceSSL: true });
    // null means nobody has supplied an address yet, so no placeholder mailbox is ever subscribed (D5).
    if (props.config.opsEmail !== null) topic.addSubscription(new EmailSubscription(props.config.opsEmail));
    this.opsTopic = topic;
  }
}
