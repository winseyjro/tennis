import { type App, AspectPriority, Aspects, type Stack, Validations } from "aws-cdk-lib";
import { AwsSolutionsChecks } from "cdk-nag";
import { RequireRetention } from "./aspects/RequireRetention";
import type { StageConfig, StageName } from "./config";
import { AccountStack } from "./stacks/AccountStack";
import { AppStack } from "./stacks/AppStack";
import { EdgeStack } from "./stacks/EdgeStack";
import { StatefulStack } from "./stacks/StatefulStack";

export interface StageStacks {
  readonly stateful: StatefulStack;
  /** The stage's us-east-1 certificate and web ACL (S09 D1). */
  readonly edge: EdgeStack;
  readonly app: AppStack;
}

export interface BuiltApp {
  readonly stages: Readonly<Record<StageName, StageStacks>>;
  readonly account: AccountStack;
}
/** Account-wide settings, passed apart from the stage list because they belong to no stage (S13 R3.6). */
export interface AccountOptions {
  /** Where TennisAccount's budget notifications are emailed. */
  readonly budgetAlertEmail: string;
  /** The address the app shows users and SES receives for (S16 R8.1). */
  readonly supportAddress: string;
  /** From address of every forwarded support message (S16 D3). */
  readonly forwardingAddress: string;
  /** Where forwarded support messages are sent (S16 Q2). */
  readonly supportForwardTo: string;
}

const PREFIXES: Readonly<Record<StageName, string>> = { prod: "TennisProd", dev: "TennisDev" };

/** "prod" → "TennisProd", "dev" → "TennisDev". Construct IDs inside stacks never include the stage. */
export function stackPrefix(stage: StageName): string {
  return PREFIXES[stage];
}

function tagsFor(stage: string): Record<string, string> {
  // Set through the `tags` prop because @aws-cdk/core:explicitStackTags ignores Tags.of(stack) for stack-level
  // tags; CloudFormation then propagates them to every resource that supports tags (D13).
  return { Project: "tennis-notifier", Stage: stage, ManagedBy: "cdk" };
}

function requireRetention(stack: Stack, requireRetainedTables: boolean): void {
  // READONLY priority runs after every mutating aspect, so the check sees the final tree (D14).
  Aspects.of(stack).add(new RequireRetention({ requireRetainedTables }), { priority: AspectPriority.READONLY });
}

/**
 * Builds every stack, applies tags, RequireRetention and cdk-nag. bin/app.ts and the tests both call this, so the
 * tests check the same app that `cdk synth` produces (D12).
 */
export function buildApp(app: App, stages: readonly StageConfig[], accountOptions: AccountOptions): BuiltApp {
  // Registered once on the app: any unacknowledged finding in any stack fails synthesis (D15).
  Validations.of(app).addPlugins(new AwsSolutionsChecks(app, { verbose: true }));

  const built: Partial<Record<StageName, StageStacks>> = {};
  for (const config of stages) {
    if (built[config.stage] !== undefined) throw new Error(`Duplicate stage "${config.stage}"`);
    const prefix = stackPrefix(config.stage);
    const common = { env: config.env, tags: tagsFor(config.stage), config };
    const stateful = new StatefulStack(app, `${prefix}-Stateful`, common);
    // EdgeStack moves itself to us-east-1, where CloudFront reads certificates and web ACLs (S09 D1).
    const edgeStack = new EdgeStack(app, `${prefix}-Edge`, common);
    const appStack = new AppStack(app, `${prefix}-App`, {
      ...common,
      tables: stateful.tables,
      auth: stateful.auth,
      edge: edgeStack.edge,
    });
    // Explicit so `cdk deploy <prefix>-App` deploys the tables first even if a later change removes every reference
    // the NotificationEngine makes to them. References only ever go Stateful → App (INFRASTRUCTURE.md §2, D21).
    appStack.addStackDependency(stateful);
    // Explicit for the same reason: the distribution needs the stage's certificate and web ACL, which the App stack
    // reads from us-east-1 through Fn::GetStackOutput (S09 D2, R2.6). The Edge stack itself depends on nothing.
    appStack.addStackDependency(edgeStack);
    requireRetention(stateful, config.retainData);
    requireRetention(edgeStack, config.retainData);
    requireRetention(appStack, config.retainData);
    built[config.stage] = { stateful, edge: edgeStack, app: appStack };
  }

  const prodStacks = built.prod;
  const devStacks = built.dev;
  const prod = stages.find((s: StageConfig) => s.stage === "prod");
  if (prodStacks === undefined || devStacks === undefined || prod === undefined) {
    throw new Error("Stage list must contain both prod and dev");
  }

  // The budget is account-wide and belongs with prod; tables in it (none expected) must always be retained. It stays
  // in prod's region: the Budgets API is global, so the stack's region doesn't change what the budget covers (S13
  // task 1).
  const account = new AccountStack(app, "TennisAccount", {
    env: prod.env,
    tags: tagsFor("account"),
    budgetAlertEmail: accountOptions.budgetAlertEmail,
    hostedZone: prod.hostedZone,
    supportAddress: accountOptions.supportAddress,
    forwardingAddress: accountOptions.forwardingAddress,
    supportForwardTo: accountOptions.supportForwardTo,
  });
  requireRetention(account, true);

  return { stages: { prod: prodStacks, dev: devStacks }, account };
}
