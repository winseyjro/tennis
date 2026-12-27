import { Stack, type StackProps } from "aws-cdk-lib";
import type { ITableV2 } from "aws-cdk-lib/aws-dynamodb";
import type { Construct } from "constructs";
import type { StageConfig } from "../config";
import { DataTables } from "../constructs/DataTables";

export interface StatefulStackProps extends StackProps {
  readonly config: StageConfig;
}

/** The tables AppStack receives through typed props (design D21). S04 adds the other three tables. */
export interface StatefulTables {
  readonly courtAvailability: ITableV2;
}

/**
 * Holds the stage's data (tables, user pool) so the App stack can be destroyed and redeployed without touching it
 * (INFRASTRUCTURE.md §2). S02 adds the CourtAvailability table; S04 adds the other tables and the user pool.
 */
export class StatefulStack extends Stack {
  readonly tables: StatefulTables;

  constructor(scope: Construct, id: string, props: StatefulStackProps) {
    const { config, ...stackProps } = props;
    // Protection follows retainData: prod data must survive a mistaken `cdk destroy`, while dev uses DESTROY
    // everywhere, so protection there would only block teardown (D10).
    super(scope, id, { ...stackProps, terminationProtection: config.retainData });

    // Construct ID "DataTables" is part of every table's logical ID; never rename it (D21).
    const dataTables = new DataTables(this, "DataTables", { config });
    this.tables = { courtAvailability: dataTables.courtAvailability };
  }
}
