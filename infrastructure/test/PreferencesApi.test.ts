// Tests for the PreferencesApi construct: S07 Requirements 4.1–4.6, 4.8, 4.9, 13.1–13.3, 13.6 and 14.1 (design
// "PreferencesApi (AppStack)", "Access-log format (D23)", "Infrastructure values", D3, D21, D22; INFRASTRUCTURE.md
// §6.3, §7). The Stateful → App wiring (R3.2) and the App resource list are in app.test.ts. S10 Requirement 3 adds
// the GET /courts route and its ListCourts function (S10 design "Courts route"), in the `S10` block.
//
// The construct is built in a bare stack next to a real StatefulStack, as NotificationEngine.test.ts builds the
// engine: every resource in the bare template belongs to the API, and the pool, client and tables are the real ones,
// so the checks name their locked logical IDs. Values that cross the stack boundary appear as Fn::GetStackOutput
// (weak references, cdk.json) and are resolved through the Stateful template's outputs. No cdk-nag here, so a
// finding can't hide a setting failure; nag.test.ts and the buildApp tests cover synthesis with cdk-nag.
//
// Two configs: one with the dev site origin and one with none. Their stage names are swapped relative to config.ts,
// so a construct that keys CORS off `stage` instead of `siteOrigins` fails.
//
// Expected values are written from the requirements and the design, not read from the implementation. The route
// paths come from packages/api-contracts/src/routes.ts and the environment variable names from
// backend/src/config/env.ts, both read with the TypeScript parser, so the construct can't drift from the handlers.
import { readFileSync } from "node:fs";
import path from "node:path";
import * as ts from "typescript";
import { type App, CfnElement, Stack } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { HttpApi, HttpStage } from "aws-cdk-lib/aws-apigatewayv2";
import { LogGroup } from "aws-cdk-lib/aws-logs";
import type { IConstruct } from "constructs";
import type { StageConfig } from "../lib/config";
import { PreferencesApi } from "../lib/constructs/PreferencesApi";
import { REPO_ROOT, TennisFunction } from "../lib/constructs/TennisFunction";
import { StatefulStack } from "../lib/stacks/StatefulStack";
import { newCliLikeApp } from "./helpers/cdkApp";

const MISSING_DOCKER = "/nonexistent/docker-for-preferences-api-tests";
const ENV = { account: "111111111111", region: "eu-west-2" } as const;
const STATEFUL_ID = "ApiTest-Stateful";
const API_STACK_ID = "ApiTest-App";
const DEV_ORIGIN = "http://localhost:5173";

/** Locked in UserAuth.test.ts and app.test.ts (S07 R1.17). */
const USER_POOL_LOGICAL_ID = "UserAuthUserPool8E40F092";
const SPA_CLIENT_LOGICAL_ID = "UserAuthSpaClient6594F4F7";
/** Locked in DataTables.test.ts and app.test.ts (S04 R18.4). */
const USER_PREFERENCES_TABLE_ID = "DataTablesUserPreferencesE5A02176";
const NOTIFICATION_HISTORY_TABLE_ID = "DataTablesNotificationHistory5A18C1D8";

const ROUTES_MODULE: string = path.join(REPO_ROOT, "packages", "api-contracts", "src", "routes.ts");
const ENV_MODULE: string = path.join(REPO_ROOT, "backend", "src", "config", "env.ts");

const XRAY_STATEMENT: Statement = {
  Action: ["xray:PutTelemetryRecords", "xray:PutTraceSegments"],
  Effect: "Allow",
  Resource: "*",
};

/** The access-log format of the design's Data Models (D23): these keys and values, nothing else. */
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

type Json = Record<string, unknown>;

interface CfnResource {
  readonly Type: string;
  readonly Properties: Json;
  readonly DeletionPolicy?: string;
  readonly UpdateReplacePolicy?: string;
}

interface Statement {
  readonly Action: string | readonly string[];
  readonly Effect: string;
  readonly Resource: unknown;
  readonly Condition?: unknown;
  readonly Principal?: unknown;
}

interface PolicyDocument {
  readonly Statement: readonly Statement[];
  readonly Version?: string;
}

type FunctionId = "GetPreferences" | "PutPreferences" | "ListNotifications" | "ListCourts";

/** One route and the function behind it. S10 split this out of FunctionCase for ListCourts, which reads no table. */
interface RouteCase {
  readonly id: FunctionId;
  /** Entry file under backend/src/entrypoints/, without `.ts`. */
  readonly entryName: string;
  readonly method: "GET" | "PUT";
  readonly routeName: "preferences" | "notifications" | "courts";
}

interface FunctionCase extends RouteCase {
  readonly routeName: "preferences" | "notifications";
  /** Backend env schema the function's composition builder parses (backend/src/config/env.ts). */
  readonly envSchema: "PreferencesApiEnv" | "NotificationsApiEnv";
  /** The one table the function reads or writes, by its locked logical ID. */
  readonly tableId: string;
  /** The one DynamoDB action its access pattern needs (R13.1–R13.3). */
  readonly action: string;
}

const FUNCTIONS: readonly FunctionCase[] = [
  {
    id: "GetPreferences",
    entryName: "api/get-preferences",
    method: "GET",
    routeName: "preferences",
    envSchema: "PreferencesApiEnv",
    tableId: USER_PREFERENCES_TABLE_ID,
    action: "dynamodb:GetItem",
  },
  {
    id: "PutPreferences",
    entryName: "api/put-preferences",
    method: "PUT",
    routeName: "preferences",
    envSchema: "PreferencesApiEnv",
    tableId: USER_PREFERENCES_TABLE_ID,
    action: "dynamodb:UpdateItem",
  },
  {
    id: "ListNotifications",
    entryName: "api/list-notifications",
    method: "GET",
    routeName: "notifications",
    envSchema: "NotificationsApiEnv",
    tableId: NOTIFICATION_HISTORY_TABLE_ID,
    action: "dynamodb:Query",
  },
];

/** S10 R3.1–R3.4: the courts route's function has no environment schema, no table and no grant. */
const LIST_COURTS: RouteCase = { id: "ListCourts", entryName: "api/list-courts", method: "GET", routeName: "courts" };

/** Every route of the API: the three S07 functions and S10's ListCourts. */
const ROUTE_CASES: readonly RouteCase[] = [...FUNCTIONS, LIST_COURTS];

/** The managed policy every TennisFunction's role gets from NodejsFunction: logs only (TennisFunction.ts). */
const BASIC_EXECUTION_ROLE_ARN: Json = {
  "Fn::Join": ["", ["arn:", { Ref: "AWS::Partition" }, ":iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"]],
};

/**
 * The `ROUTES` object literal of packages/api-contracts/src/routes.ts, read with the TypeScript parser. Importing the
 * package would pull zod and its compiler settings into this workspace; parsing keeps the check that the construct's
 * paths equal the ones the handlers' Routers and the SPA use.
 */
function contractRoutes(): Readonly<Record<string, string>> {
  const source = ts.createSourceFile(ROUTES_MODULE, readFileSync(ROUTES_MODULE, "utf8"), ts.ScriptTarget.ES2022, true);
  let routes: Record<string, string> | undefined;
  const visit = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === "ROUTES") {
      let init: ts.Expression | undefined = node.initializer;
      while (init !== undefined && (ts.isAsExpression(init) || ts.isSatisfiesExpression(init))) init = init.expression;
      if (init !== undefined && ts.isObjectLiteralExpression(init)) {
        routes = {};
        for (const p of init.properties) {
          if (!ts.isPropertyAssignment(p) || !ts.isIdentifier(p.name) || !ts.isStringLiteral(p.initializer)) {
            throw new Error(`ROUTES in ${ROUTES_MODULE} must hold only string literals`);
          }
          routes[p.name.text] = p.initializer.text;
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  if (routes === undefined) throw new Error(`no ROUTES object literal in ${ROUTES_MODULE}`);
  return routes;
}

/** Keys of a `z.object({ … })` schema in backend/src/config/env.ts, as NotificationEngine.test.ts reads them. */
function envSchemaKeys(schemaName: string): string[] {
  const source = ts.createSourceFile(ENV_MODULE, readFileSync(ENV_MODULE, "utf8"), ts.ScriptTarget.ES2022, true);
  let keys: string[] | undefined;
  const visit = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === schemaName) {
      const init = node.initializer;
      const [arg] = init !== undefined && ts.isCallExpression(init) ? init.arguments : [];
      if (arg !== undefined && ts.isObjectLiteralExpression(arg)) {
        keys = arg.properties.map((p: ts.ObjectLiteralElementLike) => (p.name as ts.Identifier).text).sort();
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  if (keys === undefined || keys.length === 0) throw new Error(`${schemaName} not found in ${ENV_MODULE}`);
  return keys;
}

interface ConfigCase {
  readonly name: string;
  readonly config: StageConfig;
}

// S06 added hostedZone, sesIdentity, senderAddress and opsEmail; PreferencesApi reads none (mechanical, S06 R15.10,
// D40). The real StatefulStack in each build uses them for its SendingDomain.
const S06 = {
  hostedZone: { hostedZoneId: "Z0APITEST", zoneName: "api-test.test" },
  sesIdentity: "mail.api-test.test",
  senderAddress: "notify@mail.api-test.test",
  opsEmail: null,
  sandboxRecipients: [],
  // S09 added siteDomain and siteWwwRedirect; PreferencesApi reads neither (CORS comes from siteOrigins alone, so
  // siteOrigins is left as each case sets it; mechanical, S09 R15.6).
  siteDomain: "site.api-test.test",
  siteWwwRedirect: false,
  // S13 StageConfig fields (mechanical): no sender for the pool, no allow-list.
  authSenderAddress: null,
  allowedRecipients: null,
} as const;
const CONFIGS: readonly ConfigCase[] = [
  {
    name: "the dev site origin",
    config: {
      stage: "prod",
      env: ENV,
      alarms: false,
      retainData: false,
      siteOrigins: [DEV_ORIGIN],
      adminPasswordAuth: true,
      ...S06,
    },
  },
  {
    name: "no site origin",
    config: {
      stage: "dev",
      env: ENV,
      alarms: false,
      retainData: false,
      siteOrigins: [],
      adminPasswordAuth: false,
      ...S06,
    },
  },
];

interface ApiBuild {
  readonly app: App;
  readonly stack: Stack;
  readonly api: PreferencesApi;
  readonly template: Template;
  readonly resources: Readonly<Record<string, CfnResource>>;
  readonly statefulOutputs: Readonly<Record<string, { readonly Value: unknown }>>;
}

function buildApi(config: StageConfig): ApiBuild {
  const app: App = newCliLikeApp();
  const stateful = new StatefulStack(app, STATEFUL_ID, { env: ENV, config });
  const stack = new Stack(app, API_STACK_ID, { env: ENV });
  const api = new PreferencesApi(stack, "PreferencesApi", {
    config,
    userPool: stateful.auth.userPool,
    spaClient: stateful.auth.spaClient,
    userPreferences: stateful.tables.userPreferences,
    notificationHistory: stateful.tables.notificationHistory,
  });
  const template = Template.fromStack(stack);
  const statefulJson = Template.fromStack(stateful).toJSON() as { Outputs?: Record<string, { Value: unknown }> };
  return {
    app,
    stack,
    api,
    template,
    resources: (template.toJSON() as { Resources: Record<string, CfnResource> }).Resources,
    statefulOutputs: statefulJson.Outputs ?? {},
  };
}

function logicalId(construct: IConstruct): string {
  const element = CfnElement.isCfnElement(construct) ? construct : (construct.node.defaultChild as CfnElement | undefined);
  if (element === undefined) throw new Error(`${construct.node.path} has no default child`);
  return Stack.of(construct).getLogicalId(element);
}

function child<T>(scope: IConstruct, id: string, type: abstract new (...args: never[]) => T): T {
  const found = scope.node.tryFindChild(id);
  expect(found).toBeInstanceOf(type);
  return found as T;
}

function fnLogicalId(build: ApiBuild, id: FunctionId): string {
  return logicalId(child(build.api, id, TennisFunction).fn);
}

function ofType(build: ApiBuild, type: string): Array<[string, CfnResource]> {
  return Object.entries(build.resources).filter(([, r]: [string, CfnResource]) => r.Type === type);
}

function only(build: ApiBuild, type: string): [string, CfnResource] {
  const found = ofType(build, type);
  if (found.length !== 1) throw new Error(`expected one ${type}, found ${found.length}`);
  return found[0] as [string, CfnResource];
}

/** Replaces each Fn::GetStackOutput (a weak reference) with the Stateful output's value, checking the stack name. */
function resolveWeakRefs(value: unknown, outputs: ApiBuild["statefulOutputs"]): unknown {
  if (Array.isArray(value)) return value.map((v: unknown) => resolveWeakRefs(v, outputs));
  if (value === null || typeof value !== "object") return value;
  const ref = (value as Json)["Fn::GetStackOutput"] as { StackName?: unknown; OutputName?: unknown } | undefined;
  if (ref !== undefined) {
    expect(ref.StackName).toBe(STATEFUL_ID);
    const output = outputs[String(ref.OutputName)];
    if (output === undefined) throw new Error(`no Stateful output ${String(ref.OutputName)}`);
    return output.Value;
  }
  return Object.fromEntries(
    Object.entries(value as Json).map(([k, v]: [string, unknown]) => [k, resolveWeakRefs(v, outputs)]),
  );
}

/**
 * A string-valued CloudFormation expression as one string: Fn::Join is joined, `{ Ref: X }` becomes `<Ref X>` and
 * `{ Fn::GetAtt: [X, A] }` becomes `<GetAtt X.A>`. Lets ARNs and URLs be compared however CDK splits the join.
 */
function flatten(value: unknown): string {
  if (typeof value === "string") return value;
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    const v = value as Json;
    const join = v["Fn::Join"] as [string, unknown[]] | undefined;
    if (join !== undefined) return join[1].map(flatten).join(join[0]);
    if (typeof v["Ref"] === "string") return `<Ref ${v["Ref"]}>`;
    const att = v["Fn::GetAtt"] as [string, string] | undefined;
    if (att !== undefined) return `<GetAtt ${att[0]}.${att[1]}>`;
  }
  throw new Error(`can't flatten ${JSON.stringify(value)}`);
}

function getAtt(id: string, attribute: string): Json {
  return { "Fn::GetAtt": [id, attribute] };
}

/** Actions as sorted arrays and statements in a fixed order, so the comparison doesn't depend on grant order. */
function normalise(statements: readonly Statement[]): Statement[] {
  return statements
    .map((s: Statement) => ({ ...s, Action: (typeof s.Action === "string" ? [s.Action] : [...s.Action]).sort() }))
    .sort((a: Statement, b: Statement) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
}

function functionRoleId(build: ApiBuild, fnId: string): string {
  const role = (build.resources[fnId] as CfnResource).Properties["Role"] as { "Fn::GetAtt": [string, string] };
  return role["Fn::GetAtt"][0];
}

/** The one AWS::IAM::Policy attached to a role (CDK's DefaultPolicy), with its weak references resolved. */
function rolePolicyDocument(build: ApiBuild, roleId: string): PolicyDocument {
  const attached = ofType(build, "AWS::IAM::Policy").filter(([, p]: [string, CfnResource]) =>
    JSON.stringify(p.Properties["Roles"]).includes(JSON.stringify({ Ref: roleId })),
  );
  expect(attached).toHaveLength(1);
  const document = (attached[0] as [string, CfnResource])[1].Properties["PolicyDocument"] as PolicyDocument;
  return resolveWeakRefs(document, build.statefulOutputs) as PolicyDocument;
}

/** Fails with CDK's rendered mismatch unless `actual` equals `pattern` exactly (Match.objectEquals). */
function expectObjectEquals(actual: unknown, pattern: Json): void {
  const result = Match.objectEquals(pattern).test(actual);
  expect(result.hasFailed() ? result.renderMismatch() : "").toBe("");
}

const savedCdkDocker: string | undefined = process.env.CDK_DOCKER;
beforeAll(() => {
  // Bundling must use local esbuild (INFRASTRUCTURE.md §12 item 2); a fallback to Docker fails instead of hanging.
  process.env.CDK_DOCKER = MISSING_DOCKER;
});
afterAll(() => {
  if (savedCdkDocker === undefined) delete process.env.CDK_DOCKER;
  else process.env.CDK_DOCKER = savedCdkDocker;
});

describe("ROUTES in api-contracts (read with the TypeScript parser)", () => {
  // S10 R3.5 adds courts (design "Existing tests that change").
  it("holds exactly the preferences, notifications and courts paths", () => {
    expect(Object.keys(contractRoutes()).sort()).toEqual(["courts", "notifications", "preferences"]);
  });
});

describe.each(CONFIGS)("PreferencesApi with $name", ({ config }: ConfigCase) => {
  let build: ApiBuild;
  let apiId: string;
  let apiProps: Json;
  let routes: ReadonlyArray<[string, CfnResource]>;

  beforeAll(() => {
    build = buildApi(config);
    [apiId] = only(build, "AWS::ApiGatewayV2::Api");
    apiProps = (build.resources[apiId] as CfnResource).Properties;
    routes = ofType(build, "AWS::ApiGatewayV2::Route");
  });

  /** The expected route key of a function, from ROUTES. */
  function routeKey(f: RouteCase): string {
    const routePath = contractRoutes()[f.routeName];
    if (routePath === undefined) throw new Error(`ROUTES has no ${f.routeName}`);
    return `${f.method} ${routePath}`;
  }

  function routeFor(f: RouteCase): Json {
    const found = routes.filter(([, r]: [string, CfnResource]) => r.Properties["RouteKey"] === routeKey(f));
    expect(found).toHaveLength(1);
    return (found[0] as [string, CfnResource])[1].Properties;
  }

  // S10 R3.2 adds GET /courts, so the route, integration, permission and function counts go from 3 to 4 (design
  // "Existing tests that change").
  describe("R4.1 one HTTP API with exactly four routes", () => {
    it("creates exactly one HTTP API, the construct's Api child, named <stack name>-Preferences (D22)", () => {
      expect(apiId).toBe(logicalId(child(build.api, "Api", HttpApi)));
      expect(apiProps["ProtocolType"]).toBe("HTTP");
      expect(apiProps["Name"]).toBe(`${API_STACK_ID}-Preferences`);
    });

    it("has no default stage: the only stage is the construct's own Default stage", () => {
      expect(child(build.api, "Api", HttpApi).defaultStage).toBeUndefined();
      const [stageId] = only(build, "AWS::ApiGatewayV2::Stage");
      expect(stageId).toBe(logicalId(child(build.api, "Default", HttpStage)));
    });

    it("has exactly the four route keys GET and PUT of ROUTES.preferences, GET of ROUTES.notifications and GET of ROUTES.courts", () => {
      const keys = routes.map(([, r]: [string, CfnResource]) => r.Properties["RouteKey"]);
      // Every ROUTES value has a case, so a path added to the contract without a route fails here.
      expect([...new Set(ROUTE_CASES.map((f: RouteCase) => f.routeName))].sort()).toEqual(
        Object.keys(contractRoutes()).sort(),
      );
      expect([...keys].sort()).toEqual(ROUTE_CASES.map(routeKey).sort());
    });

    it("has no $default route", () => {
      for (const [, r] of routes) expect(r.Properties["RouteKey"]).not.toBe("$default");
    });

    it("has exactly four integrations", () => {
      expect(ofType(build, "AWS::ApiGatewayV2::Integration")).toHaveLength(4);
    });

    it.each(FUNCTIONS)("$method $routeName goes to $id through an AWS_PROXY integration, payload format 2.0", (f) => {
      const route = routeFor(f);
      expect(route["ApiId"]).toEqual({ Ref: apiId });
      const target = /^integrations\/<Ref ([A-Za-z0-9]+)>$/.exec(flatten(route["Target"]));
      if (target === null) throw new Error(`route ${routeKey(f)} has no integration target`);
      const integration = build.resources[target[1] as string] as CfnResource;
      expect(integration.Type).toBe("AWS::ApiGatewayV2::Integration");
      expect(integration.Properties).toMatchObject({
        ApiId: { Ref: apiId },
        IntegrationType: "AWS_PROXY",
        IntegrationUri: getAtt(fnLogicalId(build, f.id), "Arn"),
        PayloadFormatVersion: "2.0",
      });
    });
  });

  describe("R4.2 the $default stage", () => {
    let stage: Json;

    beforeAll(() => {
      stage = only(build, "AWS::ApiGatewayV2::Stage")[1].Properties;
    });

    it("is named $default, belongs to the API and deploys automatically", () => {
      expect(stage["StageName"]).toBe("$default");
      expect(stage["ApiId"]).toEqual({ Ref: apiId });
      expect(stage["AutoDeploy"]).toBe(true);
    });

    it("throttles to 2 requests a second with a burst of 10 (Q3, D3)", () => {
      expect(stage["DefaultRouteSettings"]).toEqual({ ThrottlingRateLimit: 2, ThrottlingBurstLimit: 10 });
    });
  });

  describe("R4.3 access logs", () => {
    let settings: { DestinationArn?: unknown; Format?: unknown };

    beforeAll(() => {
      settings = (only(build, "AWS::ApiGatewayV2::Stage")[1].Properties["AccessLogSettings"] ?? {}) as typeof settings;
    });

    it("writes to the construct's own AccessLogs group, which no function uses", () => {
      const groupId = logicalId(child(build.api, "AccessLogs", LogGroup));
      expect(settings.DestinationArn).toEqual(getAtt(groupId, "Arn"));
      for (const f of FUNCTIONS) {
        expect(logicalId(child(build.api, f.id, TennisFunction).logGroup)).not.toBe(groupId);
      }
    });

    it("the group keeps logs for 30 days and is deleted with the stack", () => {
      const group = build.resources[logicalId(child(build.api, "AccessLogs", LogGroup))] as CfnResource;
      expect(group.Type).toBe("AWS::Logs::LogGroup");
      expect(group.Properties["RetentionInDays"]).toBe(30);
      expect(group.DeletionPolicy).toBe("Delete");
    });

    it("the format is one line of JSON with exactly the design's keys and values (D23)", () => {
      expect(typeof settings.Format).toBe("string");
      const format = settings.Format as string;
      expect(format).not.toContain("\n");
      expect(JSON.parse(format)).toEqual(ACCESS_LOG_FIELDS);
    });

    it("no field reads a token, a header, the request body or an email address", () => {
      const values = Object.values(JSON.parse(String(settings.Format)) as Record<string, string>);
      for (const v of values) expect(v).not.toMatch(/token|header|authorization|body|email/i);
    });
  });

  describe("R4.4 the JWT authorizer", () => {
    let authorizerId: string;
    let authorizer: Json;

    beforeAll(() => {
      const [id, resource] = only(build, "AWS::ApiGatewayV2::Authorizer");
      authorizerId = id;
      authorizer = resolveWeakRefs(resource.Properties, build.statefulOutputs) as Json;
    });

    it("is a JWT authorizer on this API that reads the Authorization header", () => {
      expect(authorizer["ApiId"]).toEqual({ Ref: apiId });
      expect(authorizer["AuthorizerType"]).toBe("JWT");
      expect(authorizer["IdentitySource"]).toEqual(["$request.header.Authorization"]);
    });

    it("has the user pool, in the stack's region, as issuer", () => {
      const jwt = authorizer["JwtConfiguration"] as { Issuer?: unknown };
      expect(flatten(jwt.Issuer)).toBe(`https://cognito-idp.${ENV.region}.amazonaws.com/<Ref ${USER_POOL_LOGICAL_ID}>`);
    });

    it("has the SPA client as its only audience", () => {
      const jwt = authorizer["JwtConfiguration"] as { Audience?: unknown };
      expect(jwt.Audience).toEqual([{ Ref: SPA_CLIENT_LOGICAL_ID }]);
    });

    it.each(FUNCTIONS)("$method $routeName uses it, as JWT, with no authorization scopes", (f: FunctionCase) => {
      const route = routeFor(f);
      expect(route["AuthorizationType"]).toBe("JWT");
      expect(route["AuthorizerId"]).toEqual({ Ref: authorizerId });
      expect(route["AuthorizationScopes"] ?? []).toEqual([]);
    });
  });

  describe("R4.5 / R4.6 CORS follows siteOrigins", () => {
    if (config.siteOrigins.length > 0) {
      it("R4.5 allows exactly the stage's origins, GET, PUT and OPTIONS, authorization and content-type, for 1 hour", () => {
        const cors = apiProps["CorsConfiguration"] as Json | undefined;
        expect(cors).toBeDefined();
        const sortedList = (key: string): string[] => [...((cors as Json)[key] as string[])].sort();
        expect(Object.keys(cors as Json).sort()).toEqual(["AllowHeaders", "AllowMethods", "AllowOrigins", "MaxAge"]);
        expect(sortedList("AllowOrigins")).toEqual([...config.siteOrigins].sort());
        expect(sortedList("AllowMethods")).toEqual(["GET", "OPTIONS", "PUT"]);
        expect(sortedList("AllowHeaders")).toEqual(["authorization", "content-type"]);
        expect((cors as Json)["MaxAge"]).toBe(3600);
      });
    } else {
      it("R4.6 has no CORS configuration", () => {
        expect(apiProps["CorsConfiguration"]).toBeUndefined();
      });
    }
  });

  describe("R4.8 invoke permissions", () => {
    it("creates exactly four Lambda permissions, one for each function", () => {
      const permissions = ofType(build, "AWS::Lambda::Permission");
      expect(permissions).toHaveLength(4);
      const targets = permissions.map(([, p]: [string, CfnResource]) => JSON.stringify(p.Properties["FunctionName"]));
      expect(targets.sort()).toEqual(
        ROUTE_CASES.map((f: RouteCase) => JSON.stringify(getAtt(fnLogicalId(build, f.id), "Arn"))).sort(),
      );
    });

    it.each(FUNCTIONS)("$id may be invoked by API Gateway only from $method $routeName", (f: FunctionCase) => {
      const fnArn = JSON.stringify(getAtt(fnLogicalId(build, f.id), "Arn"));
      const [permission] = ofType(build, "AWS::Lambda::Permission").filter(
        ([, p]: [string, CfnResource]) => JSON.stringify(p.Properties["FunctionName"]) === fnArn,
      );
      if (permission === undefined) throw new Error(`no permission for ${f.id}`);
      const props = permission[1].Properties;
      expect(props["Action"]).toBe("lambda:InvokeFunction");
      expect(props["Principal"]).toBe("apigateway.amazonaws.com");
      // Any stage (the API has only $default), but this route's own method and path: execute-api ARNs are
      // <api id>/<stage>/<method><path>.
      const [method, routePath] = routeKey(f).split(" ") as [string, string];
      const sourceArn = flatten(props["SourceArn"]);
      const prefix = `arn:<Ref AWS::Partition>:execute-api:${ENV.region}:${ENV.account}:<Ref ${apiId}>/`;
      expect(sourceArn.startsWith(prefix)).toBe(true);
      const afterApi = sourceArn.slice(prefix.length);
      const stage = afterApi.slice(0, afterApi.indexOf("/"));
      expect(stage).toMatch(/^[^/]+$/);
      expect(afterApi.slice(stage.length + 1)).toBe(`${method}${routePath}`);
    });
  });

  describe("R4.9 nothing else", () => {
    it.each([
      "AWS::ApiGateway::ApiKey",
      "AWS::ApiGateway::UsagePlan",
      "AWS::ApiGateway::UsagePlanKey",
      "AWS::ApiGateway::DomainName",
      "AWS::ApiGateway::VpcLink",
      "AWS::ApiGatewayV2::DomainName",
      "AWS::ApiGatewayV2::ApiMapping",
      "AWS::ApiGatewayV2::VpcLink",
    ])("creates no %s", (type: string) => {
      expect(build.template.findResources(type)).toEqual({});
    });
  });

  describe("R14.1 the three functions", () => {
    it("creates exactly four functions: these three and S10's ListCourts", () => {
      expect(ofType(build, "AWS::Lambda::Function")).toHaveLength(4);
    });

    it.each(FUNCTIONS)("$id is a TennisFunction with a 10 s timeout", (f: FunctionCase) => {
      const props = (build.resources[fnLogicalId(build, f.id)] as CfnResource).Properties;
      expect(props["Timeout"]).toBe(10);
    });

    it.each(FUNCTIONS)("$id sets exactly the variables $envSchema reads, next to the defaults", (f: FunctionCase) => {
      const props = (build.resources[fnLogicalId(build, f.id)] as CfnResource).Properties;
      const variables = (props["Environment"] as { Variables: Json }).Variables;
      const own = Object.keys(variables)
        .filter((k: string) => k !== "POWERTOOLS_SERVICE_NAME" && k !== "NODE_OPTIONS")
        .sort();
      expect(own).toEqual(envSchemaKeys(f.envSchema));
      expect(variables["POWERTOOLS_SERVICE_NAME"]).toBe(f.id);
      expect(variables["NODE_OPTIONS"]).toBe("--enable-source-maps");
    });

    it.each(FUNCTIONS)("$id's table variable names its own table", (f: FunctionCase) => {
      const props = (build.resources[fnLogicalId(build, f.id)] as CfnResource).Properties;
      const variables = resolveWeakRefs((props["Environment"] as { Variables: Json }).Variables, build.statefulOutputs);
      const [name] = envSchemaKeys(f.envSchema);
      expect((variables as Json)[name as string]).toEqual({ Ref: f.tableId });
    });

    it.each(FUNCTIONS)("$id bundles backend/src/entrypoints/$entryName.ts and no other API entry", (f) => {
      // The source map is the bundle's record of what esbuild read, as in NotificationEngine.test.ts.
      const code = (build.resources[fnLogicalId(build, f.id)] as CfnResource).Properties["Code"] as { S3Key: string };
      const mapFile = path.join(build.app.outdir, `asset.${code.S3Key.replace(/\.zip$/, "")}`, "index.mjs.map");
      const sources = (JSON.parse(readFileSync(mapFile, "utf8")) as { sources: string[] }).sources;
      const entries = FUNCTIONS.map((g: FunctionCase) => `backend/src/entrypoints/${g.entryName}.ts`);
      expect(entries.filter((e: string) => sources.some((s: string) => s.endsWith(e)))).toEqual([
        `backend/src/entrypoints/${f.entryName}.ts`,
      ]);
    });
  });

  describe("R13.1–R13.3 / R13.6 least privilege", () => {
    it.each(FUNCTIONS)("$id's policy holds exactly X-Ray and $action on its table ARN", (f: FunctionCase) => {
      const document = rolePolicyDocument(build, functionRoleId(build, fnLogicalId(build, f.id)));
      expectObjectEquals(
        { ...document, Statement: normalise(document.Statement) },
        {
          Statement: normalise([
            XRAY_STATEMENT,
            { Action: f.action, Effect: "Allow", Resource: getAtt(f.tableId, "Arn") },
          ]),
          Version: "2012-10-17",
        },
      );
    });

    it.each(FUNCTIONS)("$id's policy names no index/ resource", (f: FunctionCase) => {
      const document = rolePolicyDocument(build, functionRoleId(build, fnLogicalId(build, f.id)));
      expect(JSON.stringify(document)).not.toContain("index/");
    });

    it("no statement in the stack allows a wildcard action, and only the X-Ray statements use Resource *", () => {
      const statements = ofType(build, "AWS::IAM::Policy").flatMap(
        ([, p]: [string, CfnResource]) => (p.Properties["PolicyDocument"] as PolicyDocument).Statement,
      );
      expect(statements.length).toBeGreaterThan(0);
      for (const s of normalise(statements)) {
        expect((s.Action as string[]).filter((a: string) => a.includes("*"))).toEqual([]);
        if (s.Resource === "*") expect(s).toEqual(normalise([XRAY_STATEMENT])[0]);
      }
    });
  });

  describe("S10 R3 GET /courts and the ListCourts function", () => {
    function listCourtsProps(): Json {
      return (build.resources[fnLogicalId(build, LIST_COURTS.id)] as CfnResource).Properties;
    }

    it("S10 R3.2 GET ROUTES.courts goes to ListCourts through an AWS_PROXY integration, payload format 2.0", () => {
      const route = routeFor(LIST_COURTS);
      expect(route["ApiId"]).toEqual({ Ref: apiId });
      const target = /^integrations\/<Ref ([A-Za-z0-9]+)>$/.exec(flatten(route["Target"]));
      if (target === null) throw new Error(`route ${routeKey(LIST_COURTS)} has no integration target`);
      const integration = build.resources[target[1] as string] as CfnResource;
      expect(integration.Type).toBe("AWS::ApiGatewayV2::Integration");
      expect(integration.Properties).toMatchObject({
        ApiId: { Ref: apiId },
        IntegrationType: "AWS_PROXY",
        IntegrationUri: getAtt(fnLogicalId(build, LIST_COURTS.id), "Arn"),
        PayloadFormatVersion: "2.0",
      });
    });

    it("S10 R3.2 GET ROUTES.courts uses the API's one default JWT authorizer, with no authorization scopes", () => {
      const [authorizerId] = only(build, "AWS::ApiGatewayV2::Authorizer");
      const route = routeFor(LIST_COURTS);
      expect(route["AuthorizationType"]).toBe("JWT");
      expect(route["AuthorizerId"]).toEqual({ Ref: authorizerId });
      expect(route["AuthorizationScopes"] ?? []).toEqual([]);
    });

    it("S10 R3.3 ListCourts has exactly one invoke permission, for API Gateway, with source ARN <api>/*/GET/courts", () => {
      const fnArn = JSON.stringify(getAtt(fnLogicalId(build, LIST_COURTS.id), "Arn"));
      const permissions = ofType(build, "AWS::Lambda::Permission").filter(
        ([, p]: [string, CfnResource]) => JSON.stringify(p.Properties["FunctionName"]) === fnArn,
      );
      expect(permissions).toHaveLength(1);
      const props = (permissions[0] as [string, CfnResource])[1].Properties;
      expect(props["Action"]).toBe("lambda:InvokeFunction");
      expect(props["Principal"]).toBe("apigateway.amazonaws.com");
      expect(flatten(props["SourceArn"])).toBe(
        `arn:<Ref AWS::Partition>:execute-api:${ENV.region}:${ENV.account}:<Ref ${apiId}>/*/GET/courts`,
      );
    });

    it("S10 R3.1 ListCourts is a TennisFunction with a 10 s timeout", () => {
      expect(listCourtsProps()["Timeout"]).toBe(10);
    });

    it("S10 R3.1 ListCourts sets no environment variable beyond the TennisFunction defaults", () => {
      const variables = (listCourtsProps()["Environment"] as { Variables: Json }).Variables;
      expect(variables).toEqual({ POWERTOOLS_SERVICE_NAME: "ListCourts", NODE_OPTIONS: "--enable-source-maps" });
    });

    it("S10 R3.1 ListCourts bundles backend/src/entrypoints/api/list-courts.ts and no other API entry", () => {
      const code = listCourtsProps()["Code"] as { S3Key: string };
      const mapFile = path.join(build.app.outdir, `asset.${code.S3Key.replace(/\.zip$/, "")}`, "index.mjs.map");
      const sources = (JSON.parse(readFileSync(mapFile, "utf8")) as { sources: string[] }).sources;
      const entries = ROUTE_CASES.map((g: RouteCase) => `backend/src/entrypoints/${g.entryName}.ts`);
      expect(entries.filter((e: string) => sources.some((s: string) => s.endsWith(e)))).toEqual([
        "backend/src/entrypoints/api/list-courts.ts",
      ]);
    });

    it("S10 R3.4 ListCourts's role trusts Lambda and has only AWSLambdaBasicExecutionRole managed", () => {
      const role = build.resources[functionRoleId(build, fnLogicalId(build, LIST_COURTS.id))] as CfnResource;
      expect(role.Properties).toEqual({
        AssumeRolePolicyDocument: {
          Statement: [{ Action: "sts:AssumeRole", Effect: "Allow", Principal: { Service: "lambda.amazonaws.com" } }],
          Version: "2012-10-17",
        },
        ManagedPolicyArns: [BASIC_EXECUTION_ROLE_ARN],
      });
    });

    it("S10 R3.4 ListCourts's policy holds exactly the X-Ray statement, with no DynamoDB, SQS or SES action", () => {
      const document = rolePolicyDocument(build, functionRoleId(build, fnLogicalId(build, LIST_COURTS.id)));
      expectObjectEquals(
        { ...document, Statement: normalise(document.Statement) },
        { Statement: normalise([XRAY_STATEMENT]), Version: "2012-10-17" },
      );
      expect(JSON.stringify(document)).not.toMatch(/dynamodb:|sqs:|ses:/);
    });
  });
});
