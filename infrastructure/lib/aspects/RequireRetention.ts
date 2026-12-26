import { Annotations, CfnDeletionPolicy, type IAspect } from "aws-cdk-lib";
import { CfnGlobalTable, CfnTable } from "aws-cdk-lib/aws-dynamodb";
import { CfnLogGroup } from "aws-cdk-lib/aws-logs";
import type { IConstruct } from "constructs";

export interface RequireRetentionProps {
  /** true for prod stacks: every CfnTable / CfnGlobalTable must have DeletionPolicy and UpdateReplacePolicy Retain. */
  readonly requireRetainedTables: boolean;
}

/**
 * Fails synthesis (through error annotations) when data or logs could be kept forever or lost by accident
 * (INFRASTRUCTURE.md §8, design D14). It only reports: it never fixes the tree, so the fix is always a visible
 * change in the construct that broke the rule. Register it with AspectPriority.READONLY so it sees the tree after
 * every mutating aspect has run.
 */
export class RequireRetention implements IAspect {
  private readonly requireRetainedTables: boolean;

  constructor(props: RequireRetentionProps) {
    this.requireRetainedTables = props.requireRetainedTables;
  }

  visit(node: IConstruct): void {
    // The static type guards are used instead of instanceof so the check still works if two copies of aws-cdk-lib
    // ever end up in the tree.
    if (CfnLogGroup.isCfnLogGroup(node)) {
      if (node.retentionInDays === undefined) {
        // No retention means CloudWatch keeps the logs forever, and storage cost grows without bound.
        Annotations.of(node).addError(
          "Log group has no retention (logs are kept forever). Set retentionInDays, or set retention on the " +
            "LogGroup L2 to a finite RetentionDays value.",
        );
      }
      return;
    }

    if (this.requireRetainedTables && (CfnTable.isCfnTable(node) || CfnGlobalTable.isCfnGlobalTable(node))) {
      const { deletionPolicy, updateReplacePolicy } = node.cfnOptions;
      // Both policies matter: DeletionPolicy covers stack deletion and resource removal, UpdateReplacePolicy covers a
      // replacement caused by an immutable property change. Either one left at Delete can drop prod data.
      if (deletionPolicy !== CfnDeletionPolicy.RETAIN || updateReplacePolicy !== CfnDeletionPolicy.RETAIN) {
        Annotations.of(node).addError(
          `DynamoDB table in a data-retaining stage must be retained (DeletionPolicy: ${deletionPolicy ?? "unset"}, ` +
            `UpdateReplacePolicy: ${updateReplacePolicy ?? "unset"}). Set removalPolicy: RemovalPolicy.RETAIN on ` +
            "the table, or set both cfnOptions.deletionPolicy and cfnOptions.updateReplacePolicy to RETAIN.",
        );
      }
    }
  }
}
