import path from "node:path";
import { Stack, type StackProps } from "aws-cdk-lib";
import type { Construct } from "constructs";
import type { StageConfig } from "../config";
import { EmailSending } from "../constructs/EmailSending";
import { Monitoring } from "../constructs/Monitoring";
import { NotificationEngine } from "../constructs/NotificationEngine";
import { PreferencesApi } from "../constructs/PreferencesApi";
import { WebHosting } from "../constructs/WebHosting";
import type { SiteEdgeOutputs } from "./EdgeStack";
import type { StatefulAuth, StatefulTables } from "./StatefulStack";

export interface AppStackProps extends StackProps {
  readonly config: StageConfig;
  /** The same stage's StatefulStack tables, passed as typed props so references stay weak (design D21). */
  readonly tables: StatefulTables;
  /** The same stage's user pool and SPA client, passed the same way (S07 R3.1, R3.2). */
  readonly auth: StatefulAuth;
  /** The same stage's us-east-1 certificate and web ACL, read through weak cross-region references (S09 D2). */
  readonly edge: SiteEdgeOutputs;
}

/**
 * Holds the stage's stateless resources (functions, API, queues), which are safe to replace (INFRASTRUCTURE.md §2).
 */
export class AppStack extends Stack {
  constructor(scope: Construct, id: string, props: AppStackProps) {
    super(scope, id, props);

    // Created before the engine, which takes its sending settings (S06 D23). Logical IDs come from construct paths,
    // so the order moves nothing; both construct IDs are fixed for that reason.
    const monitoring = new Monitoring(this, "Monitoring", { config: props.config });
    const email = new EmailSending(this, "EmailSending", { config: props.config, opsTopic: monitoring.opsTopic });

    // Construct ID fixed: it is part of every engine resource's logical ID (design D22).
    new NotificationEngine(this, "NotificationEngine", {
      config: props.config,
      courtAvailability: props.tables.courtAvailability,
      userPreferences: props.tables.userPreferences,
      courtSubscription: props.tables.courtSubscription,
      notificationHistory: props.tables.notificationHistory,
      email,
    });

    // Construct ID fixed for the same reason (S07 design "PreferencesApi").
    const api = new PreferencesApi(this, "PreferencesApi", {
      config: props.config,
      userPool: props.auth.userPool,
      spaClient: props.auth.spaClient,
      userPreferences: props.tables.userPreferences,
      notificationHistory: props.tables.notificationHistory,
    });

    // Construct ID fixed: it is part of the distribution's logical ID, and a second distribution would fail on the
    // alias the first one holds (S09 design "WebHosting"). Created after the API, whose endpoint the CSP and
    // config.json name.
    new WebHosting(this, "WebHosting", {
      config: props.config,
      certificate: props.edge.certificate,
      webAclArn: props.edge.webAclArn,
      apiEndpoint: api.apiEndpoint,
      userPool: props.auth.userPool,
      spaClient: props.auth.spaClient,
      // lib/stacks → infrastructure/site; S10 later points this at its build output.
      siteDirectory: path.join(__dirname, "..", "..", "site"),
    });
  }
}
