import { Stack, type StackProps } from "aws-cdk-lib";
import type { Construct } from "constructs";
import type { StageConfig } from "../config";

export interface StatefulStackProps extends StackProps {
  readonly config: StageConfig;
}

/**
 * Holds the stage's data (tables, user pool) so the App stack can be destroyed and redeployed without touching it
 * (INFRASTRUCTURE.md §2). Empty until S04.
 */
export class StatefulStack extends Stack {
  constructor(scope: Construct, id: string, props: StatefulStackProps) {
    const { config, ...stackProps } = props;
    // Protection follows retainData: prod data must survive a mistaken `cdk destroy`, while dev uses DESTROY
    // everywhere, so protection there would only block teardown (D10).
    super(scope, id, { ...stackProps, terminationProtection: config.retainData });
  }
}
