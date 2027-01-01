import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { Stack, type StackProps } from "aws-cdk-lib";
import type { Construct } from "constructs";
import type { StageConfig } from "../config";
import { EmailSending } from "../constructs/EmailSending";
import { Monitoring } from "../constructs/Monitoring";
import { NotificationEngine } from "../constructs/NotificationEngine";
import { PreferencesApi } from "../constructs/PreferencesApi";
import { WebHosting } from "../constructs/WebHosting";
import { parseRouteManifest, type RouteManifest } from "../constructs/webContent";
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

/** The built app (S10 R26.1, D22): lib/stacks → infrastructure → repo root → frontend/dist. */
const FRONTEND_DIST: string = path.join(__dirname, "..", "..", "..", "frontend", "dist");

/**
 * Returns `directory` once it holds index.html, and otherwise throws S10 R5.5's message (R26.5). Without this a
 * missing build fails as an ENOENT inside WebHosting, which doesn't say what to run.
 */
export function builtSiteDirectory(directory: string): string {
  const indexHtml = path.join(directory, "index.html");
  if (!existsSync(indexHtml)) throw new Error(`${indexHtml} is missing. Run npm run build -w frontend first.`);
  return directory;
}

/**
 * Reads and checks `<directory>/route-manifest.json`, which the frontend build writes and the routing function is
 * generated from (S10 R31.1). A missing or malformed file fails synthesis with what to run, as builtSiteDirectory
 * does, instead of deploying a function that routes from a stale or partial list.
 */
export function builtRouteManifest(directory: string): RouteManifest {
  const file = path.join(directory, "route-manifest.json");
  if (!existsSync(file)) throw new Error(`${file} is missing. Run npm run build -w frontend first.`);
  try {
    return parseRouteManifest(JSON.parse(readFileSync(file, "utf8")));
  } catch (error: unknown) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`${file} is not a valid Route_Manifest (${reason}). Run npm run build -w frontend again.`, {
      cause: error,
    });
  }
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
    const engine = new NotificationEngine(this, "NotificationEngine", {
      config: props.config,
      courtAvailability: props.tables.courtAvailability,
      userPreferences: props.tables.userPreferences,
      courtSubscription: props.tables.courtSubscription,
      notificationHistory: props.tables.notificationHistory,
      email,
      allowedRecipients: props.config.allowedRecipients,
      // The site WebHosting serves for this stage, so the alerts link opens the same stage's app (S13 D15).
      siteUrl: `https://${props.config.siteDomain}`,
    });

    // Monitoring is built before the engine, so it can't take the queues in its constructor; the alarm is added here
    // instead (S08 D2). It does nothing unless config.alarms is set.
    monitoring.addFailureQueueAlarm(engine.failureQueues);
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
    const siteDirectory = builtSiteDirectory(FRONTEND_DIST);
    new WebHosting(this, "WebHosting", {
      config: props.config,
      certificate: props.edge.certificate,
      webAclArn: props.edge.webAclArn,
      apiEndpoint: api.apiEndpoint,
      userPool: props.auth.userPool,
      spaClient: props.auth.spaClient,
      siteDirectory,
      routeManifest: builtRouteManifest(siteDirectory),
    });
  }
}
