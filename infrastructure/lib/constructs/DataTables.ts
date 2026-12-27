import { RemovalPolicy, Validations } from "aws-cdk-lib";
import { AttributeType, type ITableV2, StreamViewType, TableV2 } from "aws-cdk-lib/aws-dynamodb";
import { Construct } from "constructs";
import type { StageConfig } from "../config";

export interface DataTablesProps {
  readonly config: StageConfig;
}

/**
 * The stage's DynamoDB tables (INFRASTRUCTURE.md §6.1, DATA_MODEL.md §3). S02 creates CourtAvailability only; S04 adds
 * the other three here.
 *
 * Construct IDs (`DataTables` in StatefulStack, `CourtAvailability` here) are part of the table's logical ID, which a
 * test locks. Renaming either would make CloudFormation replace the table, giving it a new stream ARN and orphaning
 * the stream-handler's event source mapping (INFRASTRUCTURE.md §2 "Logical ID stability", design D21).
 */
export class DataTables extends Construct {
  readonly courtAvailability: ITableV2;

  constructor(scope: Construct, id: string, props: DataTablesProps) {
    super(scope, id);
    const { retainData } = props.config;

    // TableV2 defaults already give on-demand billing, the AWS-owned encryption key (no KMS charge) and the Standard
    // table class, so they aren't repeated. PITR is left at its default (off) in every stage: the table only holds
    // what the next poll rebuilds (INFRASTRUCTURE.md §2, §6.1). No tableName, so stages and replacements never clash
    // on a physical name (§2).
    const table = new TableV2(this, "CourtAvailability", {
      // Must match backend/test/fixtures/tables/court-availability.json, which the integration tests create their
      // DynamoDB Local tables from; DataTables.test.ts compares the two (design D17).
      partitionKey: { name: "courtDate", type: AttributeType.STRING },
      sortKey: { name: "startTime", type: AttributeType.STRING },
      // The stream view type can't be changed once the stream exists, and the stream handler compares old and new
      // images, so it is NEW_AND_OLD_IMAGES from the start (§6.1).
      dynamoStream: StreamViewType.NEW_AND_OLD_IMAGES,
      // Written by the mapper as UTC midnight of slot date + 7 days (design D12); deletions are free.
      timeToLiveAttribute: "ttl",
      // Prod data must survive a stack deletion or a replacing change; dev stays disposable so `cdk destroy` works
      // (§2 "Removal and deletion protection"). Keyed off retainData, not the stage name.
      removalPolicy: retainData ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
      deletionProtection: retainData,
    });

    // cdk-nag 3.1.0's AwsSolutions-DDB3 (PITR) only inspects CfnTable, so it doesn't fire on the CfnGlobalTable that
    // TableV2 emits. The acknowledgement is kept anyway: D23 lists it, acknowledging a rule that doesn't fire adds no
    // finding under --strict, and it stays correct if a later cdk-nag release starts checking global tables.
    Validations.of(table).acknowledge({
      id: "AwsSolutions-DDB3",
      reason:
        "CourtAvailability only caches Better availability for the next 7 days; the next scheduled poll rebuilds it, " +
        "so point-in-time recovery would add cost without protecting anything (INFRASTRUCTURE.md §8, design D23).",
    });

    this.courtAvailability = table;
  }
}
