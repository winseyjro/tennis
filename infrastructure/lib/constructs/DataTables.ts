import { RemovalPolicy, Validations } from "aws-cdk-lib";
import { AttributeType, type ITableV2, ProjectionType, StreamViewType, TableV2 } from "aws-cdk-lib/aws-dynamodb";
import { Construct } from "constructs";
import type { StageConfig } from "../config";

export interface DataTablesProps {
  readonly config: StageConfig;
}

/**
 * The stage's DynamoDB tables (INFRASTRUCTURE.md §6.1, DATA_MODEL.md §3): CourtAvailability from S02, and
 * UserPreferences, CourtSubscription and NotificationHistory from S04 (S04 D10).
 *
 * Construct IDs (`DataTables` in StatefulStack, and each table's ID here) are part of the table's logical ID, which a
 * test locks. Renaming either would make CloudFormation replace the table, giving it a new stream ARN and orphaning
 * any event source mapping on it (INFRASTRUCTURE.md §2 "Logical ID stability", S02 design D21).
 *
 * Every table's key schema, stream and indexes must match its fixture in backend/test/fixtures/tables/, which the
 * integration tests create their DynamoDB Local tables from; DataTables.test.ts compares the two (S02 design D17).
 */
export class DataTables extends Construct {
  readonly courtAvailability: ITableV2;
  readonly userPreferences: ITableV2;
  readonly courtSubscription: ITableV2;
  readonly notificationHistory: ITableV2;

  constructor(scope: Construct, id: string, props: DataTablesProps) {
    super(scope, id);
    const { retainData } = props.config;

    // Prod data must survive a stack deletion or a replacing change; dev stays disposable so `cdk destroy` works
    // (§2 "Removal and deletion protection"). Keyed off retainData, not the stage name.
    const retention = {
      removalPolicy: retainData ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
      deletionProtection: retainData,
    };

    // TableV2 defaults already give on-demand billing, the AWS-owned encryption key (no KMS charge) and the Standard
    // table class, so they aren't repeated. PITR is left at its default (off) in every stage: the table only holds
    // what the next poll rebuilds (INFRASTRUCTURE.md §2, §6.1). No tableName on any table, so stages and
    // replacements never clash on a physical name (§2).
    const courtAvailability = new TableV2(this, "CourtAvailability", {
      partitionKey: { name: "courtDate", type: AttributeType.STRING },
      sortKey: { name: "startTime", type: AttributeType.STRING },
      // The stream view type can't be changed once the stream exists, and the stream handler compares old and new
      // images, so it is NEW_AND_OLD_IMAGES from the start (§6.1).
      dynamoStream: StreamViewType.NEW_AND_OLD_IMAGES,
      // Written by the mapper as UTC midnight of slot date + 7 days (design D12); deletions are free.
      timeToLiveAttribute: "ttl",
      ...retention,
    });

    // cdk-nag 3.1.0's AwsSolutions-DDB3 (PITR) only inspects CfnTable, so it doesn't fire on the CfnGlobalTable that
    // TableV2 emits. The acknowledgements are kept anyway: D23 lists them, acknowledging a rule that doesn't fire adds
    // no finding under --strict, and they stay correct if a later cdk-nag release starts checking global tables.
    Validations.of(courtAvailability).acknowledge({
      id: "AwsSolutions-DDB3",
      reason:
        "CourtAvailability only caches Better availability for the next 7 days; the next scheduled poll rebuilds it, " +
        "so point-in-time recovery would add cost without protecting anything (INFRASTRUCTURE.md §8, design D23).",
    });

    // The only table holding data nobody can rebuild (what users chose), so PITR is on. It is on in dev too: the
    // cost on a table of a few KB is under a cent a month, and one setting keeps dev a faithful test of prod (S04 D10).
    const userPreferences = new TableV2(this, "UserPreferences", {
      partitionKey: { name: "userId", type: AttributeType.STRING },
      // Subscription-sync (S07) reconciles CourtSubscription from the old and new images, and the view type can't
      // change once the stream exists.
      dynamoStream: StreamViewType.NEW_AND_OLD_IMAGES,
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
      ...retention,
    });

    const courtSubscription = new TableV2(this, "CourtSubscription", {
      partitionKey: { name: "courtDayHour", type: AttributeType.STRING },
      sortKey: { name: "userId", type: AttributeType.STRING },
      // AP-12 lists a user's keys for the sync's diff. KEYS_ONLY is enough because the item is only its two keys,
      // and the adapter reads the index name from courtSubscriptionKeys.ts.
      globalSecondaryIndexes: [
        {
          indexName: "SubscriptionsByUser",
          partitionKey: { name: "userId", type: AttributeType.STRING },
          sortKey: { name: "courtDayHour", type: AttributeType.STRING },
          projectionType: ProjectionType.KEYS_ONLY,
        },
      ],
      ...retention,
    });
    Validations.of(courtSubscription).acknowledge({
      id: "AwsSolutions-DDB3",
      reason:
        "CourtSubscription is derived from UserPreferences, which has point-in-time recovery, and subscription-sync " +
        "can rebuild every row from it, so its own recovery would add cost without protecting anything " +
        "(DATA_MODEL.md §3.2, INFRASTRUCTURE.md §8, S04 design D10).",
    });

    const notificationHistory = new TableV2(this, "NotificationHistory", {
      partitionKey: { name: "userId", type: AttributeType.STRING },
      sortKey: { name: "sentAt", type: AttributeType.STRING },
      // Written by the mapper as sentAt + 90 days (S04 D8); expiry deletes are free.
      timeToLiveAttribute: "ttl",
      ...retention,
    });
    Validations.of(notificationHistory).acknowledge({
      id: "AwsSolutions-DDB3",
      reason:
        "NotificationHistory is a short-lived 90-day log of sent emails; losing it at worst sends each user one " +
        "repeat email, so point-in-time recovery isn't worth its cost (DATA_MODEL.md §8 Q3, S04 design D10).",
    });

    this.courtAvailability = courtAvailability;
    this.userPreferences = userPreferences;
    this.courtSubscription = courtSubscription;
    this.notificationHistory = notificationHistory;
  }
}
