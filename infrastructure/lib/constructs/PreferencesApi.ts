import { Duration, RemovalPolicy, Stack } from "aws-cdk-lib";
import { AccessLogFormat } from "aws-cdk-lib/aws-apigateway";
import {
  CorsHttpMethod,
  HttpApi,
  type HttpRouteIntegrationBindOptions,
  HttpMethod,
  HttpStage,
  LogGroupLogDestination,
} from "aws-cdk-lib/aws-apigatewayv2";
import { HttpUserPoolAuthorizer } from "aws-cdk-lib/aws-apigatewayv2-authorizers";
import { HttpLambdaIntegration } from "aws-cdk-lib/aws-apigatewayv2-integrations";
import type { IUserPool, IUserPoolClient } from "aws-cdk-lib/aws-cognito";
import type { ITableV2 } from "aws-cdk-lib/aws-dynamodb";
import { ServicePrincipal } from "aws-cdk-lib/aws-iam";
import type { IFunction } from "aws-cdk-lib/aws-lambda";
import { LogGroup, RetentionDays } from "aws-cdk-lib/aws-logs";
import { Construct } from "constructs";
import type { StageConfig } from "../config";
import { entry } from "./NotificationEngine";
import { TennisFunction } from "./TennisFunction";

export interface PreferencesApiProps {
  readonly config: StageConfig;
  /** From the same stage's StatefulStack, so every reference to these is weak (S07 R3.2). */
  readonly userPool: IUserPool;
  readonly spaClient: IUserPoolClient;
  readonly userPreferences: ITableV2;
  readonly notificationHistory: ITableV2;
}

/**
 * One access-log line per request (S07 D23): enough to trace a request and find an abusive caller (`sub`,
 * `sourceIp`), and nothing that holds a token, a body or an email address. API Gateway requires `requestId`.
 */
const ACCESS_LOG_FIELDS: Readonly<Record<string, string>> = {
  requestId: "$context.requestId",
  requestTimeEpoch: "$context.requestTimeEpoch",
  routeKey: "$context.routeKey",
  status: "$context.status",
  responseLength: "$context.responseLength",
  responseLatency: "$context.responseLatency",
  integrationLatency: "$context.integrationLatency",
  integrationStatus: "$context.integrationStatus",
  integrationError: "$context.integrationErrorMessage",
  authorizerError: "$context.authorizer.error",
  sub: "$context.authorizer.claims.sub",
  sourceIp: "$context.identity.sourceIp",
};

// HttpLambdaIntegration whose invoke permission names the route's method as well as its path (S07 R4.8).
//
// In aws-cdk-lib 2.279.0 the default permission's SourceArn is `<api>/*/*<path>`, so any method on the path may
// invoke the function: the GET and PUT preferences functions could each be reached through the other's route.
// `scopePermissionToRoute: false` doesn't help, because it swaps that for an API-wide `<api>/*/*/*` permission.
// Overriding completeBind keeps the integration itself (AWS_PROXY, payload 2.0) and gives exactly one permission per
// function, on the route's own ARN `<api>/*/<METHOD><path>`.
class RouteScopedLambdaIntegration extends HttpLambdaIntegration {
  private readonly routeHandler: IFunction;
  private readonly permissionId: string;

  constructor(id: string, handler: IFunction) {
    super(id, handler);
    this.routeHandler = handler;
    // The ID HttpLambdaIntegration gives its own permission, so the logical ID matches what CDK would have made.
    this.permissionId = `${id}-Permission`;
  }

  protected override completeBind(options: HttpRouteIntegrationBindOptions): void {
    this.routeHandler.addPermission(this.permissionId, {
      scope: options.scope,
      principal: new ServicePrincipal("apigateway.amazonaws.com"),
      sourceArn: options.route.routeArn,
    });
  }
}

/**
 * The HTTP API (INFRASTRUCTURE.md §6.3, S07 design "PreferencesApi"): a throttled, logged `$default` stage, a Cognito
 * JWT authorizer pinned to the SPA client, and one function per route, each holding only its own table action (S10's
 * ListCourts holds none).
 *
 * Construct IDs (this one, `Api`, `Default`, `AccessLogs`, `Cognito` and the four functions) are part of the logical
 * IDs and are never renamed.
 */
export class PreferencesApi extends Construct {
  /** https://<api id>.execute-api.<region>.amazonaws.com, for the site's CSP and config.json (S09 R12.2, D12, D13). */
  readonly apiEndpoint: string;

  constructor(scope: Construct, id: string, props: PreferencesApiProps) {
    super(scope, id);

    // --- Functions (R14.1). Environment holds exactly what each function's backend env schema reads.
    const getPreferences = new TennisFunction(this, "GetPreferences", {
      entry: entry("api/get-preferences"),
      timeout: Duration.seconds(10),
      environment: { USER_PREFERENCES_TABLE: props.userPreferences.tableName },
    });
    const putPreferences = new TennisFunction(this, "PutPreferences", {
      entry: entry("api/put-preferences"),
      timeout: Duration.seconds(10),
      environment: { USER_PREFERENCES_TABLE: props.userPreferences.tableName },
    });
    const listNotifications = new TennisFunction(this, "ListNotifications", {
      entry: entry("api/list-notifications"),
      timeout: Duration.seconds(10),
      environment: { NOTIFICATION_HISTORY_TABLE: props.notificationHistory.tableName },
    });
    // S10 R3.1, R3.4: the catalogue and caps are compiled into the bundle, so this function reads no table and gets
    // no environment and no grant.
    const listCourts = new TennisFunction(this, "ListCourts", {
      entry: entry("api/list-courts"),
      timeout: Duration.seconds(10),
    });

    // --- Grants (R13.1–R13.3): one action each (AP-09, AP-10, AP-11). Neither table has an index, so table.grant
    // adds no index/* resource here (unlike CourtSubscription, D18).
    props.userPreferences.grant(getPreferences.fn, "dynamodb:GetItem");
    props.userPreferences.grant(putPreferences.fn, "dynamodb:UpdateItem");
    props.notificationHistory.grant(listNotifications.fn, "dynamodb:Query");

    // --- API (R4.1, R4.4–R4.6). The authorizer checks signature, issuer (the pool), audience (the client) and expiry;
    // the handlers then accept only ID tokens (auth.ts).
    const authorizer = new HttpUserPoolAuthorizer("Cognito", props.userPool, { userPoolClients: [props.spaClient] });
    const api = new HttpApi(this, "Api", {
      // A display name only, so the two stages' APIs can be told apart in the console (D22).
      apiName: `${Stack.of(this).stackName}-Preferences`,
      // The stage is created below, so its throttle and access logs are set on the stage itself.
      createDefaultStage: false,
      defaultAuthorizer: authorizer,
      // No CORS at all without an origin: an empty allow-list in CloudFormation isn't useful (D21).
      ...(props.config.siteOrigins.length > 0 && {
        corsPreflight: {
          allowOrigins: [...props.config.siteOrigins],
          allowMethods: [CorsHttpMethod.GET, CorsHttpMethod.PUT, CorsHttpMethod.OPTIONS],
          allowHeaders: ["authorization", "content-type"],
          maxAge: Duration.hours(1),
        },
      }),
    });

    // --- Stage (R4.2, R4.3).
    const accessLogs = new LogGroup(this, "AccessLogs", {
      retention: RetentionDays.ONE_MONTH,
      removalPolicy: RemovalPolicy.DESTROY,
    });
    new HttpStage(this, "Default", {
      httpApi: api,
      stageName: "$default",
      autoDeploy: true,
      // Caps the abuse cost of open sign-up at about $21 a month; a page load is 2 requests (Q3, D3).
      throttle: { rateLimit: 2, burstLimit: 10 },
      accessLogSettings: {
        destination: new LogGroupLogDestination(accessLogs),
        format: AccessLogFormat.custom(JSON.stringify(ACCESS_LOG_FIELDS)),
      },
    });

    // --- Routes (R4.1, R4.8). The paths equal ROUTES in packages/api-contracts, which PreferencesApi.test.ts checks.
    api.addRoutes({
      path: "/me/preferences",
      methods: [HttpMethod.GET],
      integration: new RouteScopedLambdaIntegration("GetPreferences", getPreferences.fn),
    });
    api.addRoutes({
      path: "/me/preferences",
      methods: [HttpMethod.PUT],
      integration: new RouteScopedLambdaIntegration("PutPreferences", putPreferences.fn),
    });
    api.addRoutes({
      path: "/me/notifications",
      methods: [HttpMethod.GET],
      integration: new RouteScopedLambdaIntegration("ListNotifications", listNotifications.fn),
    });
    // S10 R3.2, R3.3: behind the default authorizer like the others (APIG4), and invocable only from GET /courts.
    api.addRoutes({
      path: "/courts",
      methods: [HttpMethod.GET],
      integration: new RouteScopedLambdaIntegration("ListCourts", listCourts.fn),
    });

    this.apiEndpoint = api.apiEndpoint;
  }
}
