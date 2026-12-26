import { Stack, type StackProps } from "aws-cdk-lib";
import type { Construct } from "constructs";
import type { StageConfig } from "../config";

export interface AppStackProps extends StackProps {
  readonly config: StageConfig;
}

/**
 * Holds the stage's stateless resources (functions, API, queues), which are safe to replace (INFRASTRUCTURE.md §2).
 * Empty until S02 onwards; `config` is kept so later specs read alarms and other stage settings from props.
 */
export class AppStack extends Stack {
  constructor(scope: Construct, id: string, props: AppStackProps) {
    // Stack ignores props it doesn't know, so `config` can pass through until a later spec reads it.
    super(scope, id, props);
  }
}
