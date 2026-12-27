import { Stack, type StackProps } from "aws-cdk-lib";
import type { Construct } from "constructs";
import type { StageConfig } from "../config";
import { NotificationEngine } from "../constructs/NotificationEngine";
import type { StatefulTables } from "./StatefulStack";

export interface AppStackProps extends StackProps {
  readonly config: StageConfig;
  /** The same stage's StatefulStack tables, passed as typed props so references stay weak (design D21). */
  readonly tables: StatefulTables;
}

/**
 * Holds the stage's stateless resources (functions, API, queues), which are safe to replace (INFRASTRUCTURE.md §2).
 */
export class AppStack extends Stack {
  constructor(scope: Construct, id: string, props: AppStackProps) {
    super(scope, id, props);

    // Construct ID fixed: it is part of every engine resource's logical ID (design D22).
    new NotificationEngine(this, "NotificationEngine", {
      config: props.config,
      courtAvailability: props.tables.courtAvailability,
    });
  }
}
