import { Stack, type StackProps } from "aws-cdk-lib";
import type { IUserPool, IUserPoolClient } from "aws-cdk-lib/aws-cognito";
import type { ITableV2 } from "aws-cdk-lib/aws-dynamodb";
import type { Construct } from "constructs";
import type { StageConfig } from "../config";
import { DataTables } from "../constructs/DataTables";
import { SendingDomain } from "../constructs/SendingDomain";
import { UserAuth } from "../constructs/UserAuth";

export interface StatefulStackProps extends StackProps {
  readonly config: StageConfig;
}

/**
 * The tables AppStack receives through typed props (S02 design D21). courtAvailability is used by S05's engine;
 * userPreferences, notificationHistory and courtSubscription by S07's API functions and subscription-sync. S06 adds
 * the stream handler's and notifier's uses.
 */
export interface StatefulTables {
  readonly courtAvailability: ITableV2;
  readonly userPreferences: ITableV2;
  readonly courtSubscription: ITableV2;
  readonly notificationHistory: ITableV2;
}

/**
 * The user pool and SPA client AppStack receives (S07 R3.1). Kept apart from `tables` so the tables' prop and its
 * tests stay as they are. AppStack passes both to PreferencesApi, whose authorizer reads the pool ID (issuer) and the
 * client ID (audience) as weak references, so the Stateful stack publishes them as outputs (S07 R3.2).
 */
export interface StatefulAuth {
  readonly userPool: IUserPool;
  readonly spaClient: IUserPoolClient;
}

/**
 * Holds the stage's data (tables, and the user pool from S07) so the App stack can be destroyed and redeployed
 * without touching it (INFRASTRUCTURE.md §2). S02 added the CourtAvailability table, S04 the other three, and S07 the
 * user pool and SPA client.
 */
export class StatefulStack extends Stack {
  readonly tables: StatefulTables;
  readonly auth: StatefulAuth;

  constructor(scope: Construct, id: string, props: StatefulStackProps) {
    const { config, ...stackProps } = props;
    // Protection follows retainData: prod data must survive a mistaken `cdk destroy`, while dev uses DESTROY
    // everywhere, so protection there would only block teardown (D10).
    super(scope, id, { ...stackProps, terminationProtection: config.retainData });

    // Construct ID "DataTables" is part of every table's logical ID; never rename it (D21).
    const dataTables = new DataTables(this, "DataTables", { config });
    this.tables = {
      courtAvailability: dataTables.courtAvailability,
      userPreferences: dataTables.userPreferences,
      courtSubscription: dataTables.courtSubscription,
      notificationHistory: dataTables.notificationHistory,
    };

    // Construct ID "UserAuth" is part of the pool's and client's logical IDs; renaming it replaces the pool and loses
    // every account (S07 R1.17).
    const userAuth = new UserAuth(this, "UserAuth", { config });
    this.auth = { userPool: userAuth.userPool, spaClient: userAuth.spaClient };

    // Construct ID "SendingDomain" is part of the identity's and records' logical IDs; renaming it replaces the
    // identity and its DKIM tokens (S06 D36).
    const sendingDomain = new SendingDomain(this, "SendingDomain", { config });

    // The pool names the identity in its SourceArn only as a string, so CloudFormation wouldn't order them; a fresh
    // stage must create the identity first (S13 D7, R1.5). Only the pool needs it: the SPA client already depends on
    // the pool through its UserPoolId reference.
    userAuth.userPool.node.addDependency(sendingDomain);
  }
}
