// Dev trigger checks for Requirement 19 (S02 design D34, "Dev trigger", Properties 10–12).
//
// `triggerDev` runs against `FakeAws`, a recording CommandRunner that answers each `aws` command from a script, plus
// fake clock, sleep, print and response-file deps. No test here spawns the real AWS CLI or reaches AWS (R19.20): the
// two child-process cases put only a fake `aws` shell script, or nothing, on PATH.
//
// Commands are compared by their parsed options (`parseCommand`), not by token order, so the tests pin what each
// command asks AWS for and not how trigger-dev.ts orders its argument list.
//
// The drift guards read infrastructure/lib/config.ts (by import) and the TennisDev-App template snapshot (by parsing
// the .snap file), so a construct rename or a config change fails a test here instead of the script (R19.21).
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import * as fc from "fast-check";
import { ACCOUNT_ID, REGION } from "../../infrastructure/lib/config";
import {
  DEFAULT_WAIT_SECONDS,
  DEV_TARGET,
  LOG_SKEW_ALLOWANCE_MS,
  MAX_WAIT_SECONDS,
  TriggerError,
  invokePayload,
  parseArgs,
  resolveResources,
  summarise,
  triggerDev,
  type CommandResult,
  type CommandRunner,
  type DevResources,
  type RunObservations,
  type StackResource,
  type TriggerDeps,
} from "../trigger-dev";

const REPO_ROOT: string = path.resolve(__dirname, "..", "..");
const SCRIPT: string = path.join(REPO_ROOT, "scripts", "trigger-dev.ts");
const SNAPSHOT: string = path.join(REPO_ROOT, "infrastructure", "test", "__snapshots__", "snapshot.test.ts.snap");

// The invoke instant has non-zero milliseconds, so a payload that isn't truncated, or a --start-time taken from the
// truncated payload time instead of the invoke time, shows up.
const NOW_ISO = "2026-12-27T09:12:05.789Z";
const NOW_MS: number = Date.parse(NOW_ISO);
const PAYLOAD_TIME = "2026-12-27T09:12:05Z";
const START_TIME: string = String(NOW_MS - 5_000);

// ---------------------------------------------------------------------------------------------------------------
// The design's dev trigger resource table, with physical IDs in the shape describe-stack-resources returns
// ---------------------------------------------------------------------------------------------------------------

interface ResourceRow {
  readonly logicalId: string;
  readonly type: string;
  readonly physicalId: string;
}

const QUEUE_URL_PREFIX = `https://sqs.eu-west-2.amazonaws.com/${ACCOUNT_ID}/`;

const ROWS = {
  orchestratorFunction: {
    logicalId: "NotificationEngineOrchestratorFunction83206A75",
    type: "AWS::Lambda::Function",
    physicalId: "TennisDev-App-NotificationEngineOrchestratorFuncti-S7WxWPoq55kV",
  },
  orchestratorLogs: {
    logicalId: "NotificationEngineOrchestratorLogs5A80596A",
    type: "AWS::Logs::LogGroup",
    physicalId: "TennisDev-App-NotificationEngineOrchestratorLogs5A80596A-QbDf8kyiGXSa",
  },
  workerLogs: {
    logicalId: "NotificationEngineWorkerLogs6E10BD93",
    type: "AWS::Logs::LogGroup",
    physicalId: "TennisDev-App-NotificationEngineWorkerLogs6E10BD93-2TXXxyHFBeo6",
  },
  streamHandlerLogs: {
    logicalId: "NotificationEngineStreamHandlerLogs406CD058",
    type: "AWS::Logs::LogGroup",
    physicalId: "TennisDev-App-NotificationEngineStreamHandlerLogs406CD058-dw8YmjdbxYGw",
  },
  notifierLogs: {
    logicalId: "NotificationEngineNotifierLogsFEC42BA7",
    type: "AWS::Logs::LogGroup",
    physicalId: "TennisDev-App-NotificationEngineNotifierLogsFEC42BA7-Wd3fR6tY9uKp",
  },
  courtCheckDlq: {
    logicalId: "NotificationEngineCourtCheckDlqC4171974",
    type: "AWS::SQS::Queue",
    physicalId: `${QUEUE_URL_PREFIX}TennisDev-App-NotificationEngineCourtCheckDlqC4171974-Xk3vQ9pLm2Ab`,
  },
  scheduleDlq: {
    logicalId: "NotificationEngineScheduleDlqA011E84D",
    type: "AWS::SQS::Queue",
    physicalId: `${QUEUE_URL_PREFIX}TennisDev-App-NotificationEngineScheduleDlqA011E84D-Pq7rT2wYz8Cd`,
  },
  streamHandlerFailures: {
    logicalId: "NotificationEngineStreamHandlerFailures9A0F4E99",
    type: "AWS::SQS::Queue",
    physicalId: `${QUEUE_URL_PREFIX}TennisDev-App-NotificationEngineStreamHandlerFailures9A0F4E99-Hj5kL1nB4Ef`,
  },
  userNotificationDlq: {
    logicalId: "NotificationEngineUserNotificationDlqB120EB76",
    type: "AWS::SQS::Queue",
    physicalId: `${QUEUE_URL_PREFIX}TennisDev-App-NotificationEngineUserNotificationDlqB120EB76-Ns4gH7jK0lQz`,
  },
} as const satisfies Readonly<Record<string, ResourceRow>>;

type RowName = keyof typeof ROWS;
const ROW_NAMES: readonly RowName[] = Object.keys(ROWS) as RowName[];

// Other TennisDev-App resources, including a queue and two functions, so resolution must match by exact logical ID
// and not just by type.
const OTHER_RESOURCES: readonly ResourceRow[] = [
  { logicalId: "CDKMetadata", type: "AWS::CDK::Metadata", physicalId: "a1b2c3d4-0000-4000-8000-000000000001" },
  {
    logicalId: "NotificationEngineCourtCheckQueue2DD4A8C0",
    type: "AWS::SQS::Queue",
    physicalId: `${QUEUE_URL_PREFIX}TennisDev-App-NotificationEngineCourtCheckQueue2DD4A8C0-Rt6yU3iO0Gh`,
  },
  {
    logicalId: "NotificationEngineWorkerFunction868CD230",
    type: "AWS::Lambda::Function",
    physicalId: "TennisDev-App-NotificationEngineWorkerFunction868C-Vb2nM4qW6Ij",
  },
  {
    logicalId: "NotificationEngineStreamHandlerFunctionBC2EBAD3",
    type: "AWS::Lambda::Function",
    physicalId: "TennisDev-App-NotificationEngineStreamHandlerFunct-Kl8zX0cV2Mn",
  },
  {
    logicalId: "NotificationEngineOrchestratorFunctionServiceRole3B9D000E",
    type: "AWS::IAM::Role",
    physicalId: "TennisDev-App-NotificationEngineOrchestratorFuncti-Op9aS1dF3Gh",
  },
];

const ALL_RESOURCES: readonly ResourceRow[] = [...Object.values(ROWS), ...OTHER_RESOURCES];

const EXPECTED_DEV_RESOURCES: DevResources = {
  orchestratorFunction: ROWS.orchestratorFunction.physicalId,
  logGroups: {
    orchestrator: ROWS.orchestratorLogs.physicalId,
    worker: ROWS.workerLogs.physicalId,
    streamHandler: ROWS.streamHandlerLogs.physicalId,
    notifier: ROWS.notifierLogs.physicalId,
  },
  failureQueues: {
    CourtCheckDlq: ROWS.courtCheckDlq.physicalId,
    ScheduleDlq: ROWS.scheduleDlq.physicalId,
    StreamHandlerFailures: ROWS.streamHandlerFailures.physicalId,
    UserNotificationDlq: ROWS.userNotificationDlq.physicalId,
  },
};

const QUEUE_NAMES = ["CourtCheckDlq", "ScheduleDlq", "StreamHandlerFailures", "UserNotificationDlq"] as const;
type QueueName = (typeof QUEUE_NAMES)[number];

const ORCHESTRATOR_PATTERN = `{ $.message = "court checks queued" && $.scheduledTime = "${PAYLOAD_TIME}" }`;
const WORKER_PATTERN =
  '{ $.message = "court checked" || $.message = "court check failed" || $.message = "court check skipped" }';
const STREAM_PATTERN = '{ $.message = "slot opened" || $.message = "subscribers queued" }';
const NOTIFIER_PATTERN =
  '{ $.message = "user notified" || $.message = "notification skipped" || $.message = "notification failed" }';

function stackResource(row: ResourceRow): StackResource {
  return { LogicalResourceId: row.logicalId, PhysicalResourceId: row.physicalId, ResourceType: row.type };
}

// The fuller shape the CLI prints, so the script has to pick its three fields out of real output.
function cliStackResource(row: ResourceRow): Record<string, unknown> {
  return {
    StackName: "TennisDev-App",
    StackId: `arn:aws:cloudformation:eu-west-2:${ACCOUNT_ID}:stack/TennisDev-App/0f0e0d0c-0000-4000-8000-000000000000`,
    LogicalResourceId: row.logicalId,
    PhysicalResourceId: row.physicalId,
    ResourceType: row.type,
    Timestamp: "2026-12-26T22:05:31.123000+00:00",
    ResourceStatus: "UPDATE_COMPLETE",
    DriftInformation: { StackResourceDriftStatus: "NOT_CHECKED" },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Powertools log lines, as the deployed handlers write them (D9) and Lambda's JSON log format stores them
// ---------------------------------------------------------------------------------------------------------------

type LogLine = Readonly<Record<string, unknown>>;

function at(offsetMs: number): string {
  return new Date(NOW_MS + offsetMs).toISOString();
}

function checksQueued(scheduledTime: string, courtsQueued: number, timestamp: string): LogLine {
  return {
    level: "INFO",
    message: "court checks queued",
    timestamp,
    service: "Orchestrator",
    cold_start: true,
    scheduledTime,
    courtsQueued,
  };
}

function courtChecked(
  courtId: string,
  slotsFetched: number,
  slotsWritten: number,
  slotsClosed: number,
  timestamp: string,
): LogLine {
  return {
    level: "INFO",
    message: "court checked",
    timestamp,
    service: "Worker",
    cold_start: true,
    courtId,
    dates: ["2026-12-27", "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"],
    slotsFetched,
    slotsWritten,
    slotsClosed,
  };
}

// The S05 stale-message line (S05 design "Log lines"): sentTimestamp is the SQS attribute string, and
// messageAgeSeconds is the whole seconds between it and the worker's clock.
function courtCheckSkipped(messageId: string, sentTimestamp: string, messageAgeSeconds: number, timestamp: string): LogLine {
  return {
    level: "WARN",
    message: "court check skipped",
    timestamp,
    service: "Worker",
    cold_start: false,
    messageId,
    sentTimestamp,
    messageAgeSeconds,
  };
}

function courtCheckFailed(messageId: string, name: string, message: string, timestamp: string): LogLine {
  return {
    level: "ERROR",
    message: "court check failed",
    timestamp,
    service: "Worker",
    cold_start: true,
    messageId,
    error: { name, location: "file:///var/task/index.mjs:1:2345", message, stack: `${name}: ${message}\n    at x` },
  };
}

function slotOpened(startTime: string, timestamp: string): LogLine {
  return {
    level: "INFO",
    message: "slot opened",
    timestamp,
    service: "StreamHandler",
    courtId: "tennis-court-outdoor",
    date: "2026-12-27",
    startTime,
    spaces: 1,
    costPence: 1485,
    eventName: "INSERT",
  };
}

// The S06 lines (S06 design "Log lines"); every error attribute is a plain { name, message } (D17).
function subscribersQueued(slotsOpened: number, keysQueried: number, usersQueued: number, timestamp: string): LogLine {
  return { level: "INFO", message: "subscribers queued", timestamp, service: "StreamHandler", slotsOpened, keysQueried, usersQueued };
}

function userNotified(userId: string, slotCount: number, sesMessageId: string, timestamp: string): LogLine {
  return { level: "INFO", message: "user notified", timestamp, service: "Notifier", userId, slotCount, sesMessageId };
}

function notificationSkipped(userId: string, reason: string, slotCount: number, timestamp: string): LogLine {
  return { level: "INFO", message: "notification skipped", timestamp, service: "Notifier", userId, reason, slotCount };
}

function notificationFailed(messageId: string, userId: string, name: string, message: string, timestamp: string): LogLine {
  return {
    level: "ERROR",
    message: "notification failed",
    timestamp,
    service: "Notifier",
    messageId,
    userId,
    error: { name, message },
  };
}

function logEvents(lines: readonly LogLine[]): Record<string, unknown> {
  return {
    events: lines.map((line, index) => ({
      logStreamName: "2026/12/27/[$LATEST]0123456789abcdef0123456789abcdef",
      timestamp: Date.parse(String(line["timestamp"])),
      message: JSON.stringify(line),
      ingestionTime: Date.parse(String(line["timestamp"])) + 200,
      eventId: `3797${index}000000000000000000000000000000000000000000000`,
    })),
    searchedLogStreams: [],
  };
}

// ---------------------------------------------------------------------------------------------------------------
// FakeAws: the recording CommandRunner and the other fake deps
// ---------------------------------------------------------------------------------------------------------------

function ok(body: unknown): CommandResult {
  // The CLI pretty-prints JSON with 4 spaces; the script must not depend on a compact form.
  return { exitCode: 0, stdout: `${JSON.stringify(body, null, 4)}\n`, stderr: "" };
}

function fail(exitCode: number, stderr: string): CommandResult {
  return { exitCode, stdout: "", stderr };
}

function queueDepth(depth: number): CommandResult {
  return ok({ Attributes: { ApproximateNumberOfMessages: String(depth) } });
}

interface ParsedCommand {
  readonly command: string;
  readonly args: readonly string[];
  readonly service: string;
  readonly operation: string;
  /** Every value given for each `--option`, so a repeated option is visible. */
  readonly options: Readonly<Record<string, readonly string[]>>;
  readonly positionals: readonly string[];
}

// Every option the script passes takes a value, so `--x value` and `--x=value` are both read as one pair; anything
// else after the service and operation is a positional (the invoke response file).
function parseCommand(command: string, args: readonly string[]): ParsedCommand {
  const options: Record<string, string[]> = {};
  const positionals: string[] = [];
  for (let i = 2; i < args.length; i++) {
    const token = args[i] ?? "";
    if (!token.startsWith("--")) {
      positionals.push(token);
      continue;
    }
    const eq = token.indexOf("=");
    const [name, value] = eq > 0 ? [token.slice(0, eq), token.slice(eq + 1)] : [token, args[++i] ?? ""];
    (options[name] ??= []).push(value);
  }
  return { command, args, service: args[0] ?? "", operation: args[1] ?? "", options, positionals };
}

function single(cmd: ParsedCommand, option: string): string {
  const values = cmd.options[option] ?? [];
  if (values.length !== 1) throw new Error(`${option} given ${values.length} times in: ${cmd.args.join(" ")}`);
  return values[0] ?? "";
}

/** The options as a plain record of single values, for exact comparison. */
function optionsOf(cmd: ParsedCommand): Record<string, readonly string[]> {
  return { ...cmd.options };
}

function withCommon(options: Readonly<Record<string, string>>): Record<string, readonly string[]> {
  const all: Record<string, readonly string[]> = { "--region": ["eu-west-2"], "--output": ["json"] };
  for (const [name, value] of Object.entries(options)) all[name] = [value];
  return all;
}

type JournalEntry =
  | { readonly kind: "aws"; readonly command: ParsedCommand }
  | { readonly kind: "sleep"; readonly ms: number }
  | { readonly kind: "print"; readonly line: string }
  | { readonly kind: "create" | "read" | "remove"; readonly path: string };

// Answers a log read the way CloudWatch would: only the lines whose message the command's --filter-pattern names.
function asFiltered(lines: readonly LogLine[]): (cmd: ParsedCommand) => CommandResult {
  return (cmd) => {
    const pattern = (cmd.options["--filter-pattern"] ?? [])[0] ?? "";
    return ok(logEvents(lines.filter((line) => pattern.includes(`$.message = "${String(line["message"])}"`))));
  };
}

const USER_A = "26b2f2d4-3061-7064-fe0d-4070e68b3de3";
const USER_B = "8c1f2e9a-3b4d-4a6e-9f10-2d7c5b8e1a23";
const USER_C = "d4e5f6a7-1b2c-4d3e-8f90-a1b2c3d4e5f6";

interface InvokeReply {
  readonly result: CommandResult;
  /** What the CLI writes to the response file; undefined writes nothing (as when the CLI fails). */
  readonly payload?: string;
}

class FakeAws {
  readonly journal: JournalEntry[] = [];
  private readonly files = new Map<string, string>();
  private createdCount = 0;

  sts: () => CommandResult = () =>
    ok({ UserId: "AROAEXAMPLEID:james", Account: ACCOUNT_ID, Arn: `arn:aws:sts::${ACCOUNT_ID}:assumed-role/x/james` });
  describe: () => CommandResult = () => ok({ StackResources: ALL_RESOURCES.map(cliStackResource) });
  invoke: () => InvokeReply = () => ({
    result: ok({ StatusCode: 200, ExecutedVersion: "$LATEST" }),
    payload: '{"courtsQueued":2}',
  });
  logs: Record<string, (cmd: ParsedCommand) => CommandResult> = {
    [ROWS.orchestratorLogs.physicalId]: () => ok(logEvents([checksQueued(PAYLOAD_TIME, 2, at(621))])),
    [ROWS.workerLogs.physicalId]: () =>
      ok(
        logEvents([
          courtChecked("highbury-tennis", 0, 0, 0, at(2_603)),
          courtChecked("tennis-court-outdoor", 13, 1, 2, at(3_081)),
        ]),
      ),
    [ROWS.streamHandlerLogs.physicalId]: asFiltered([slotOpened("11:00", at(3_300)), subscribersQueued(1, 1, 1, at(3_340))]),
    [ROWS.notifierLogs.physicalId]: asFiltered([userNotified(USER_A, 1, "0102019a-example-ses-id-000000", at(4_100))]),
  };
  queues: Record<string, () => CommandResult> = {
    [ROWS.courtCheckDlq.physicalId]: () => queueDepth(0),
    [ROWS.scheduleDlq.physicalId]: () => queueDepth(0),
    [ROWS.streamHandlerFailures.physicalId]: () => queueDepth(0),
    [ROWS.userNotificationDlq.physicalId]: () => queueDepth(0),
  };

  readonly run: CommandRunner = async (command: "aws", args: readonly string[]): Promise<CommandResult> => {
    const cmd = parseCommand(command, args);
    this.journal.push({ kind: "aws", command: cmd });
    return this.answer(cmd);
  };

  private answer(cmd: ParsedCommand): CommandResult {
    const op = `${cmd.service} ${cmd.operation}`;
    if (op === "sts get-caller-identity") return this.sts();
    if (op === "cloudformation describe-stack-resources") return this.describe();
    if (op === "lambda invoke") {
      const outfile = cmd.positionals[0];
      if (outfile === undefined) return fail(252, "aws: error: the following arguments are required: outfile");
      const reply = this.invoke();
      if (reply.payload !== undefined) this.files.set(outfile, reply.payload);
      return reply.result;
    }
    if (op === "logs filter-log-events") {
      const handler = this.logs[(cmd.options["--log-group-name"] ?? [])[0] ?? ""];
      return handler === undefined ? fail(254, "An error occurred (ResourceNotFoundException)") : handler(cmd);
    }
    if (op === "sqs get-queue-attributes") {
      const handler = this.queues[(cmd.options["--queue-url"] ?? [])[0] ?? ""];
      return handler === undefined ? fail(254, "An error occurred (AWS.SimpleQueueService.NonExistentQueue)") : handler();
    }
    return fail(252, `fake aws: unscripted command: ${cmd.args.join(" ")}`);
  }

  deps(): TriggerDeps {
    return {
      run: this.run,
      now: () => new Date(NOW_MS),
      sleep: async (ms: number) => {
        this.journal.push({ kind: "sleep", ms });
      },
      print: (line: string) => {
        this.journal.push({ kind: "print", line });
      },
      responseFile: {
        create: () => {
          this.createdCount += 1;
          const file = `/fake-tmp/trigger-dev-${this.createdCount}/response.json`;
          this.journal.push({ kind: "create", path: file });
          return file;
        },
        read: (file: string) => {
          this.journal.push({ kind: "read", path: file });
          const content = this.files.get(file);
          if (content === undefined) throw new Error(`ENOENT: no such file or directory, open '${file}'`);
          return content;
        },
        remove: (file: string) => {
          this.journal.push({ kind: "remove", path: file });
          this.files.delete(file);
        },
      },
    };
  }

  commands(): ParsedCommand[] {
    return this.journal.flatMap((e) => (e.kind === "aws" ? [e.command] : []));
  }

  operations(): string[] {
    return this.commands().map((c) => `${c.service} ${c.operation}`);
  }

  commandsFor(operation: string): ParsedCommand[] {
    return this.commands().filter((c) => `${c.service} ${c.operation}` === operation);
  }

  sleeps(): number[] {
    return this.journal.flatMap((e) => (e.kind === "sleep" ? [e.ms] : []));
  }

  /** Printed output split into lines, whether the script prints one line or several per call. */
  lines(): string[] {
    return this.journal.flatMap((e) => (e.kind === "print" ? e.line.split("\n") : []));
  }

  output(): string {
    return this.lines().join("\n");
  }

  fileEvents(kind: "create" | "read" | "remove"): string[] {
    return this.journal.flatMap((e) => (e.kind === kind ? [e.path] : []));
  }
}

function digitsToken(value: number): RegExp {
  return new RegExp(`(?<!\\d)${value}(?!\\d)`);
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// "next to" in R19.13: the value follows its label, allowing a separator such as ":" or "=".
function labelled(label: string, value: number): RegExp {
  return new RegExp(`${escapeRegExp(label)}\\W{0,3}${value}(?!\\d)`);
}

const LOG_AND_QUEUE_OPERATIONS: readonly string[] = [
  "logs filter-log-events",
  "logs filter-log-events",
  "logs filter-log-events",
  "logs filter-log-events",
  "sqs get-queue-attributes",
  "sqs get-queue-attributes",
  "sqs get-queue-attributes",
  "sqs get-queue-attributes",
];

// ---------------------------------------------------------------------------------------------------------------
// Constants and drift guards
// ---------------------------------------------------------------------------------------------------------------

/** Each resource's types in the TennisDev-App snapshot, keyed by logical ID. */
function snapshotResourceTypes(stackName: string): Map<string, string[]> {
  const text = readFileSync(SNAPSHOT, "utf8");
  const header = `exports[\`R8.4 stack template snapshots ${stackName} 1\`] = \``;
  const start = text.indexOf(header);
  if (start < 0) throw new Error(`no ${stackName} snapshot in ${SNAPSHOT}`);
  const end = text.indexOf("\n`;", start);
  // pretty-format indents two spaces per level: "Resources" at 2, each logical ID at 4 and its "Type" at 6. The
  // snapshot isn't JSON (trailing commas, unescaped quotes inside strings), so it is read line by line.
  const lines = text.slice(start + header.length, end).split("\n");
  const types = new Map<string, string[]>();
  let inResources = false;
  let current: string | undefined;
  for (const line of lines) {
    if (line === '  "Resources": {') {
      inResources = true;
      continue;
    }
    if (!inResources) continue;
    if (line === "  },") break;
    const key = /^ {4}"([^"]+)": \{$/.exec(line);
    if (key !== null) {
      current = key[1];
      continue;
    }
    const type = /^ {6}"Type": "([^"]+)",$/.exec(line);
    if (type !== null && current !== undefined) {
      types.set(current, [...(types.get(current) ?? []), type[1] ?? ""]);
    }
  }
  return types;
}

describe("R19.21 dev target and resource drift guards", () => {
  it("targets TennisDev-App in the account and region of infrastructure/lib/config.ts", () => {
    expect(DEV_TARGET.stackName).toBe("TennisDev-App");
    expect(DEV_TARGET.accountId).toBe(ACCOUNT_ID);
    expect(DEV_TARGET.region).toBe(REGION);
  });

  const snapshotTypes = snapshotResourceTypes("TennisDev-App");

  it("reads the TennisDev-App snapshot's resources", () => {
    // Guards the parser: an empty map would make every row below fail for the wrong reason.
    expect(snapshotTypes.get("CDKMetadata")).toEqual(["AWS::CDK::Metadata"]);
    expect(snapshotTypes.size).toBeGreaterThan(ROW_NAMES.length);
  });

  it.each(ROW_NAMES.map((name) => [name, ROWS[name].logicalId, ROWS[name].type] as const))(
    "%s: %s is in the TennisDev-App snapshot once, as %s",
    (_name: string, logicalId: string, type: string) => {
      expect(snapshotTypes.get(logicalId)).toEqual([type]);
    },
  );
});

describe("D34 constants", () => {
  it("waits 30 s by default, at most 600 s, and allows 5 s of clock skew", () => {
    expect(DEFAULT_WAIT_SECONDS).toBe(30);
    expect(MAX_WAIT_SECONDS).toBe(600);
    expect(LOG_SKEW_ALLOWANCE_MS).toBe(5_000);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Arguments (R19.4, R19.5, R19.12)
// ---------------------------------------------------------------------------------------------------------------

describe("R19.4 / R19.5 parseArgs", () => {
  it.each([
    [[], 30],
    [["--wait", "0"], 0],
    [["--wait", "45"], 45],
    [["--wait", "600"], 600],
  ] as const)("%j waits %d s", (argv: readonly string[], waitSeconds: number) => {
    expect(parseArgs(argv)).toEqual({ waitSeconds });
  });

  it.each([
    [["--wait", "601"]],
    [["--wait", "-1"]],
    [["--wait", "1.5"]],
    [["--wait", "30s"]],
    [["--wait", ""]],
    [["--wait", "1e2"]],
    [["--wait"]],
    [["--wait", "10", "--wait", "20"]],
    [["--wait=30"]],
    [["--stack", "TennisProd-App"]],
    [["--region", "us-east-1"]],
    [["--profile", "tennis"]],
    [["TennisDev-App"]],
    [["--wait", "30", "extra"]],
  ] as const)("%j is a usage error", (argv: readonly string[]) => {
    const parsed = parseArgs(argv);
    expect("usageError" in parsed && parsed.usageError.length > 0).toBe(true);
  });
});

describe("R19.4 / R19.5 / R19.12 arguments in a run", () => {
  it("waits 30,000 ms when no argument is given", async () => {
    const aws = new FakeAws();
    await triggerDev([], aws.deps());
    expect(aws.sleeps()).toEqual([30_000]);
  });

  it("accepts --wait 600 and waits 600,000 ms", async () => {
    const aws = new FakeAws();
    expect(await triggerDev(["--wait", "600"], aws.deps())).toBe(0);
    expect(aws.sleeps()).toEqual([600_000]);
  });

  it("accepts --wait 0 and never sleeps for longer than 0 ms", async () => {
    const aws = new FakeAws();
    expect(await triggerDev(["--wait", "0"], aws.deps())).toBe(0);
    // Sleeping 0 ms or skipping the sleep are both fine.
    expect(aws.sleeps().filter((ms) => ms !== 0)).toEqual([]);
    expect(aws.commandsFor("lambda invoke")).toHaveLength(1);
  });

  it.each([
    [["--wait", "601"], "601"],
    [["--wait", "-1"], "-1"],
    [["--wait", "1.5"], "1.5"],
    [["--wait", "30s"], "30s"],
  ] as const)("%j exits 2, names the value and runs no AWS command", async (argv: readonly string[], value: string) => {
    const aws = new FakeAws();
    expect(await triggerDev(argv, aws.deps())).toBe(2);
    expect(aws.commands()).toEqual([]);
    expect(aws.sleeps()).toEqual([]);
    expect(aws.output()).toContain(value);
  });

  it.each([
    [["--wait"]],
    [["--wait", "10", "--wait", "20"]],
    [["--stack", "TennisProd-App"]],
    [["--region", "us-east-1"]],
    [["--profile", "tennis"]],
    [["TennisProd-App"]],
  ] as const)("%j exits 2 with usage and runs no AWS command", async (argv: readonly string[]) => {
    const aws = new FakeAws();
    expect(await triggerDev(argv, aws.deps())).toBe(2);
    expect(aws.commands()).toEqual([]);
    expect(aws.sleeps()).toEqual([]);
    expect(aws.lines().some((line) => /usage/i.test(line))).toBe(true);
  });

  it("returns the exit code instead of calling process.exit", async () => {
    const exit = jest.spyOn(process, "exit").mockImplementation((code?: string | number | null) => {
      throw new Error(`process.exit(${String(code)}) called`);
    });
    try {
      expect(await triggerDev(["--stack", "TennisProd-App"], new FakeAws().deps())).toBe(2);
      expect(await triggerDev([], new FakeAws().deps())).toBe(0);
      expect(exit).not.toHaveBeenCalled();
    } finally {
      exit.mockRestore();
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Command shape and order (R19.2, R19.3, R19.6, R19.12, R19.18)
// ---------------------------------------------------------------------------------------------------------------

describe("R19.2 / R19.3 / R19.6 every AWS command", () => {
  it("runs sts, describe-stack-resources and invoke in order, sleeps, then reads the logs and queues", async () => {
    const aws = new FakeAws();
    expect(await triggerDev([], aws.deps())).toBe(0);
    const sequence = aws.journal.flatMap((e) =>
      e.kind === "aws" ? [`${e.command.service} ${e.command.operation}`] : e.kind === "sleep" ? [`sleep ${e.ms}`] : [],
    );
    expect(sequence.slice(0, 4)).toEqual([
      "sts get-caller-identity",
      "cloudformation describe-stack-resources",
      "lambda invoke",
      "sleep 30000",
    ]);
    expect(sequence.slice(4).sort()).toEqual([...LOG_AND_QUEUE_OPERATIONS].sort());
  });

  it("is `aws` with --region eu-west-2 once and no --profile", async () => {
    const aws = new FakeAws();
    await triggerDev([], aws.deps());
    expect(aws.commands().length).toBeGreaterThan(0);
    for (const cmd of aws.commands()) {
      expect(cmd.command).toBe("aws");
      expect(cmd.options["--region"]).toEqual(["eu-west-2"]);
      expect(cmd.args.filter((a) => a.startsWith("--profile"))).toEqual([]);
    }
  });

  it("asks sts for the caller identity with no other option", async () => {
    const aws = new FakeAws();
    await triggerDev([], aws.deps());
    const [sts] = aws.commandsFor("sts get-caller-identity");
    expect(sts === undefined ? undefined : optionsOf(sts)).toEqual(withCommon({}));
    expect(sts?.positionals).toEqual([]);
  });

  it("describes only TennisDev-App", async () => {
    const aws = new FakeAws();
    await triggerDev([], aws.deps());
    const describes = aws.commandsFor("cloudformation describe-stack-resources");
    expect(describes.map(optionsOf)).toEqual([withCommon({ "--stack-name": "TennisDev-App" })]);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Account check (R19.6, R19.7)
// ---------------------------------------------------------------------------------------------------------------

describe("R19.7 account check", () => {
  it("prints the account, stack and region it targets", async () => {
    const aws = new FakeAws();
    await triggerDev([], aws.deps());
    const line = aws.lines().find((l) => l.includes(ACCOUNT_ID));
    expect(line).toBeDefined();
    expect(aws.output()).toContain("TennisDev-App");
    expect(aws.output()).toContain("eu-west-2");
  });

  it.each([
    ["another account", (): CommandResult => ok({ UserId: "AIDAX", Account: "123456789012", Arn: "arn:aws:iam::123456789012:user/x" }), "123456789012"],
    ["failing sts", (): CommandResult => fail(253, "Unable to locate credentials. You can configure credentials by running \"aws configure\"."), "Unable to locate credentials"],
    ["a missing aws executable", (): CommandResult => fail(127, "spawn aws ENOENT"), "spawn aws ENOENT"],
    ["output without Account", (): CommandResult => ok({ UserId: "AIDAX", Arn: "arn:aws:iam::x:user/x" }), undefined],
    ["output that isn't JSON", (): CommandResult => ({ exitCode: 0, stdout: "not json", stderr: "" }), undefined],
  ] as const)(
    "%s exits 2 after only the sts command",
    async (_case: string, sts: () => CommandResult, printed: string | undefined) => {
      const aws = new FakeAws();
      aws.sts = sts;
      expect(await triggerDev([], aws.deps())).toBe(2);
      expect(aws.operations()).toEqual(["sts get-caller-identity"]);
      expect(aws.fileEvents("create")).toEqual([]);
      expect(aws.sleeps()).toEqual([]);
      if (printed !== undefined) expect(aws.output()).toContain(printed);
    },
  );
});

// ---------------------------------------------------------------------------------------------------------------
// Resource resolution (R19.8, R19.9)
// ---------------------------------------------------------------------------------------------------------------

describe("R19.8 resolveResources", () => {
  it("resolves the nine Dev_Resources by exact logical ID and type", () => {
    expect(resolveResources(ALL_RESOURCES.map(stackResource))).toEqual(EXPECTED_DEV_RESOURCES);
  });

  it("doesn't depend on the order of the stack's resources", () => {
    expect(resolveResources([...ALL_RESOURCES].reverse().map(stackResource))).toEqual(EXPECTED_DEV_RESOURCES);
  });

  it.each(ROW_NAMES)("throws TriggerError naming %s when it is missing", (name: RowName) => {
    const resources = ALL_RESOURCES.filter((r) => r !== ROWS[name]).map(stackResource);
    expect(() => resolveResources(resources)).toThrow(TriggerError);
    expect(() => resolveResources(resources)).toThrow(ROWS[name].logicalId);
  });

  it.each(ROW_NAMES)("throws TriggerError naming %s when it has the wrong type", (name: RowName) => {
    const wrongType = ROWS[name].type === "AWS::SQS::Queue" ? "AWS::SQS::QueuePolicy" : "AWS::SQS::Queue";
    const resources = ALL_RESOURCES.map((r) => (r === ROWS[name] ? { ...r, type: wrongType } : r)).map(stackResource);
    expect(() => resolveResources(resources)).toThrow(TriggerError);
    expect(() => resolveResources(resources)).toThrow(ROWS[name].logicalId);
  });

  it.each(ROW_NAMES)("throws TriggerError naming %s when it is listed twice", (name: RowName) => {
    const resources = [...ALL_RESOURCES, { ...ROWS[name], physicalId: `${ROWS[name].physicalId}-2` }].map(stackResource);
    expect(() => resolveResources(resources)).toThrow(TriggerError);
    expect(() => resolveResources(resources)).toThrow(ROWS[name].logicalId);
  });

  it("names every bad resource in one error", () => {
    const resources = ALL_RESOURCES.filter((r) => r !== ROWS.workerLogs)
      .map((r) => (r === ROWS.scheduleDlq ? { ...r, type: "AWS::SNS::Topic" } : r))
      .map(stackResource);
    let message = "";
    try {
      resolveResources(resources);
    } catch (error) {
      expect(error).toBeInstanceOf(TriggerError);
      message = error instanceof Error ? error.message : "";
    }
    expect(message).toContain(ROWS.workerLogs.logicalId);
    expect(message).toContain(ROWS.scheduleDlq.logicalId);
  });

  it("throws TriggerError for an empty stack", () => {
    expect(() => resolveResources([])).toThrow(TriggerError);
  });
});

describe("R19.9 resource failures in a run", () => {
  it.each([
    ["describe-stack-resources fails", (): CommandResult => fail(254, "An error occurred (ValidationError) when calling the DescribeStackResources operation: Stack with id TennisDev-App does not exist"), "Stack with id TennisDev-App does not exist"],
    ["the output isn't JSON", (): CommandResult => ({ exitCode: 0, stdout: "<html>", stderr: "" }), undefined],
    ["the output has no StackResources", (): CommandResult => ok({}), undefined],
    ["the orchestrator function is missing", (): CommandResult => ok({ StackResources: ALL_RESOURCES.filter((r) => r !== ROWS.orchestratorFunction).map(cliStackResource) }), ROWS.orchestratorFunction.logicalId],
    ["a failure queue is listed twice", (): CommandResult => ok({ StackResources: [...ALL_RESOURCES, ROWS.streamHandlerFailures].map(cliStackResource) }), ROWS.streamHandlerFailures.logicalId],
  ] as const)(
    "exits 2 with no invoke when %s",
    async (_case: string, describe: () => CommandResult, printed: string | undefined) => {
      const aws = new FakeAws();
      aws.describe = describe;
      expect(await triggerDev([], aws.deps())).toBe(2);
      expect(aws.operations()).toEqual(["sts get-caller-identity", "cloudformation describe-stack-resources"]);
      expect(aws.sleeps()).toEqual([]);
      if (printed !== undefined) expect(aws.output()).toContain(printed);
    },
  );
});

// ---------------------------------------------------------------------------------------------------------------
// Invoke (R19.10, R19.11, R19.18)
// ---------------------------------------------------------------------------------------------------------------

describe("R19.10 invokePayload", () => {
  it("is the UTC time truncated to whole seconds", () => {
    expect(invokePayload(new Date(NOW_MS))).toBe(`{"scheduledTime":"${PAYLOAD_TIME}"}`);
    expect(invokePayload(new Date("2026-03-29T00:59:59.999Z"))).toBe('{"scheduledTime":"2026-03-29T00:59:59Z"}');
  });
});

describe("R19.10 / R19.18 invoke", () => {
  it("invokes the orchestrator once with the exact arguments and the response file", async () => {
    const aws = new FakeAws();
    await triggerDev([], aws.deps());
    const invokes = aws.commandsFor("lambda invoke");
    expect(invokes).toHaveLength(1);
    const [invoke] = invokes;
    const [responseFile] = aws.fileEvents("create");
    expect(invoke === undefined ? undefined : optionsOf(invoke)).toEqual(
      withCommon({
        "--function-name": ROWS.orchestratorFunction.physicalId,
        "--invocation-type": "RequestResponse",
        "--cli-binary-format": "raw-in-base64-out",
        "--payload": `{"scheduledTime":"${PAYLOAD_TIME}"}`,
      }),
    );
    expect(invoke?.positionals).toEqual([responseFile]);
  });

  it("prints courtsQueued and reads, then removes, one response file", async () => {
    const aws = new FakeAws();
    await triggerDev([], aws.deps());
    expect(aws.lines().some((line) => labelled("courtsQueued", 2).test(line))).toBe(true);
    const created = aws.fileEvents("create");
    expect(created).toHaveLength(1);
    expect(aws.fileEvents("read")).toEqual(created);
    expect(aws.fileEvents("remove")).toEqual(created);
    const order = aws.journal.filter((e) => e.kind === "read" || e.kind === "remove").map((e) => e.kind);
    expect(order).toEqual(["read", "remove"]);
  });

  it.each([
    ["the CLI exits non-zero", (): InvokeReply => ({ result: fail(254, "An error occurred (ResourceNotFoundException) when calling the Invoke operation: Function not found") }), "Function not found"],
    ["the function returns a FunctionError", (): InvokeReply => ({ result: ok({ StatusCode: 200, FunctionError: "Unhandled", ExecutedVersion: "$LATEST" }), payload: '{"errorType":"ValidationError","errorMessage":"Invalid orchestrator event: scheduledTime: bad"}' }), "Invalid orchestrator event"],
    ["courtsQueued is a string", (): InvokeReply => ({ result: ok({ StatusCode: 200 }), payload: '{"courtsQueued":"two"}' }), "two"],
    ["courtsQueued is negative", (): InvokeReply => ({ result: ok({ StatusCode: 200 }), payload: '{"courtsQueued":-1}' }), undefined],
    ["courtsQueued is a fraction", (): InvokeReply => ({ result: ok({ StatusCode: 200 }), payload: '{"courtsQueued":1.5}' }), undefined],
    ["courtsQueued is missing", (): InvokeReply => ({ result: ok({ StatusCode: 200 }), payload: '{"queued":2}' }), undefined],
    ["the payload is null", (): InvokeReply => ({ result: ok({ StatusCode: 200 }), payload: "null" }), undefined],
    ["the payload is an array", (): InvokeReply => ({ result: ok({ StatusCode: 200 }), payload: "[2]" }), undefined],
    ["the payload isn't JSON", (): InvokeReply => ({ result: ok({ StatusCode: 200 }), payload: "Task timed out" }), "Task timed out"],
  ] as const)(
    "exits 1 with no wait and no log or queue read when %s",
    async (_case: string, invoke: () => InvokeReply, printed: string | undefined) => {
      const aws = new FakeAws();
      aws.invoke = invoke;
      expect(await triggerDev([], aws.deps())).toBe(1);
      expect(aws.operations()).toEqual([
        "sts get-caller-identity",
        "cloudformation describe-stack-resources",
        "lambda invoke",
      ]);
      expect(aws.sleeps()).toEqual([]);
      // The temporary response file is cleaned up on every invoke outcome.
      expect(aws.fileEvents("remove")).toEqual(aws.fileEvents("create"));
      if (printed !== undefined) expect(aws.output()).toContain(printed);
    },
  );
});

// ---------------------------------------------------------------------------------------------------------------
// Log and queue reads (R19.13, R19.17)
// ---------------------------------------------------------------------------------------------------------------

describe("R19.13 log and queue reads", () => {
  it("filters each log group from 5 s before the invoke with its exact pattern", async () => {
    const aws = new FakeAws();
    await triggerDev([], aws.deps());
    const byGroup = Object.fromEntries(
      aws.commandsFor("logs filter-log-events").map((cmd) => [single(cmd, "--log-group-name"), optionsOf(cmd)]),
    );
    expect(byGroup).toEqual({
      [ROWS.orchestratorLogs.physicalId]: withCommon({
        "--log-group-name": ROWS.orchestratorLogs.physicalId,
        "--start-time": START_TIME,
        "--filter-pattern": ORCHESTRATOR_PATTERN,
      }),
      [ROWS.workerLogs.physicalId]: withCommon({
        "--log-group-name": ROWS.workerLogs.physicalId,
        "--start-time": START_TIME,
        "--filter-pattern": WORKER_PATTERN,
      }),
      [ROWS.streamHandlerLogs.physicalId]: withCommon({
        "--log-group-name": ROWS.streamHandlerLogs.physicalId,
        "--start-time": START_TIME,
        "--filter-pattern": STREAM_PATTERN,
      }),
      [ROWS.notifierLogs.physicalId]: withCommon({
        "--log-group-name": ROWS.notifierLogs.physicalId,
        "--start-time": START_TIME,
        "--filter-pattern": NOTIFIER_PATTERN,
      }),
    });
    expect(aws.commandsFor("logs filter-log-events")).toHaveLength(4);
  });

  it("reads ApproximateNumberOfMessages once from each failure queue", async () => {
    const aws = new FakeAws();
    await triggerDev([], aws.deps());
    const reads = aws.commandsFor("sqs get-queue-attributes").map(optionsOf);
    const expected = [ROWS.courtCheckDlq, ROWS.scheduleDlq, ROWS.streamHandlerFailures, ROWS.userNotificationDlq].map((row) =>
      withCommon({ "--queue-url": row.physicalId, "--attribute-names": "ApproximateNumberOfMessages" }),
    );
    expect(reads).toHaveLength(4);
    expect(reads).toEqual(expect.arrayContaining(expected));
  });

  it("prints the orchestrator line, each court, the slot opened count and each queue depth, and exits 0", async () => {
    const aws = new FakeAws();
    expect(await triggerDev([], aws.deps())).toBe(0);
    const lines = aws.lines();
    expect(lines.some((l) => l.includes("court checks queued"))).toBe(true);
    expect(
      lines.some((l) => l.includes("highbury-tennis") && labelled("slotsFetched", 0).test(l) && labelled("slotsWritten", 0).test(l)),
    ).toBe(true);
    expect(
      lines.some(
        (l) => l.includes("tennis-court-outdoor") && labelled("slotsFetched", 13).test(l) && labelled("slotsWritten", 1).test(l),
      ),
    ).toBe(true);
    expect(lines.some((l) => /slot opened.*(?<!\d)1(?!\d)/.test(l))).toBe(true);
    for (const name of QUEUE_NAMES) expect(lines.some((l) => labelled(name, 0).test(l))).toBe(true);
    expect(lines.some((l) => /warning/i.test(l))).toBe(false);
  });

  it("prints the Worker lines in time order", async () => {
    const aws = new FakeAws();
    aws.logs[ROWS.workerLogs.physicalId] = () =>
      ok(logEvents([courtChecked("court-b", 1, 0, 0, at(3_000)), courtChecked("court-a", 2, 0, 0, at(2_000))]));
    await triggerDev([], aws.deps());
    const lines = aws.lines();
    const a = lines.findIndex((l) => l.includes("court-a"));
    const b = lines.findIndex((l) => l.includes("court-b"));
    expect(a).toBeGreaterThanOrEqual(0);
    expect(b).toBeGreaterThan(a);
  });

  it("exits 1 and prints the message ID and error for a court check failed line", async () => {
    const aws = new FakeAws();
    aws.logs[ROWS.workerLogs.physicalId] = () =>
      ok(
        logEvents([
          courtChecked("highbury-tennis", 0, 0, 0, at(2_600)),
          courtCheckFailed("059f36b4-87a3-44ab-83d2-661975830a7d", "BetterApiError", "Better times for x on 2026-12-28: HTTP 503", at(2_900)),
        ]),
      );
    expect(await triggerDev([], aws.deps())).toBe(1);
    const line = aws.lines().find((l) => l.includes("059f36b4-87a3-44ab-83d2-661975830a7d"));
    expect(line).toContain("BetterApiError");
    expect(line).toContain("Better times for x on 2026-12-28: HTTP 503");
  });

  it.each(QUEUE_NAMES)("exits 1 and prints the depth when %s holds messages", async (name: QueueName) => {
    const aws = new FakeAws();
    aws.queues[EXPECTED_DEV_RESOURCES.failureQueues[name]] = () => queueDepth(3);
    expect(await triggerDev([], aws.deps())).toBe(1);
    expect(aws.lines().some((l) => labelled(name, 3).test(l))).toBe(true);
  });

  it.each([
    ["fewer", [courtChecked("highbury-tennis", 0, 0, 0, at(2_600))]],
    ["more", [courtChecked("a", 0, 0, 0, at(1_000)), courtChecked("b", 0, 0, 0, at(2_000)), courtChecked("c", 0, 0, 0, at(3_000))]],
  ] as const)(
    "warns with both numbers when there are %s Worker lines than courtsQueued, keeping exit 0",
    async (_case: string, workerLines: readonly LogLine[]) => {
      const aws = new FakeAws();
      aws.logs[ROWS.workerLogs.physicalId] = () => ok(logEvents(workerLines));
      expect(await triggerDev([], aws.deps())).toBe(0);
      const warnings = aws.lines().filter((l) => /warning/i.test(l));
      expect(warnings.some((l) => digitsToken(workerLines.length).test(l) && digitsToken(2).test(l))).toBe(true);
    },
  );
});

// ---------------------------------------------------------------------------------------------------------------
// S05 R12: closed and skipped checks
// ---------------------------------------------------------------------------------------------------------------

// Answers the worker log read the way CloudWatch would: only lines whose message the run's --filter-pattern names
// come back, so a skipped line is seen (and counted) only if the script asks for it.
function workerLogsAsFiltered(aws: FakeAws, lines: readonly LogLine[]): () => CommandResult {
  return () => {
    const [read] = aws
      .commandsFor("logs filter-log-events")
      .filter((cmd) => single(cmd, "--log-group-name") === ROWS.workerLogs.physicalId)
      .slice(-1);
    const pattern = read === undefined ? "" : single(read, "--filter-pattern");
    return ok(logEvents(lines.filter((line) => pattern.includes(`$.message = "${String(line["message"])}"`))));
  };
}

const SKIPPED_MESSAGE_ID = "6c1e0f7a-3b52-4d8e-9a41-0f2d7b9c5e13";
// Sent 1,234.567 s before the skipped line's timestamp, so its age is 1,234 whole seconds.
const SKIPPED_LINE: LogLine = courtCheckSkipped(SKIPPED_MESSAGE_ID, String(NOW_MS + 2_900 - 1_234_567), 1_234, at(2_900));
const SKIPPED_SUMMARY = `Worker        court check skipped  messageId ${SKIPPED_MESSAGE_ID}  messageAge 1234 s`;

describe("S05 R12 dev trigger shows closes and skips", () => {
  it("prints slotsClosed after slotsWritten on a court checked line (R12.1)", async () => {
    const aws = new FakeAws();
    aws.logs[ROWS.workerLogs.physicalId] = () =>
      ok(
        logEvents([
          courtChecked("highbury-tennis", 0, 0, 0, at(2_603)),
          courtChecked("tufnell-park-tennis", 9, 2, 3, at(3_081)),
        ]),
      );
    expect(await triggerDev([], aws.deps())).toBe(0);
    const lines = aws.lines();
    expect(lines).toContain("Worker        court checked        highbury-tennis  slotsFetched 0  slotsWritten 0  slotsClosed 0");
    expect(lines).toContain(
      "Worker        court checked        tufnell-park-tennis  slotsFetched 9  slotsWritten 2  slotsClosed 3",
    );
  });

  it("prints a court check skipped line with its message ID and age, counts it towards courtsQueued and exits 0 (R12.2)", async () => {
    const aws = new FakeAws();
    aws.logs[ROWS.workerLogs.physicalId] = workerLogsAsFiltered(aws, [
      courtChecked("highbury-tennis", 0, 0, 0, at(2_603)),
      SKIPPED_LINE,
    ]);
    expect(await triggerDev([], aws.deps())).toBe(0);
    const lines = aws.lines();
    expect(lines).toContain(SKIPPED_SUMMARY);
    // One checked and one skipped line match courtsQueued 2, so there is no count warning.
    expect(lines.filter((l) => /warning/i.test(l))).toEqual([]);
    expect(lines).toContain("Result: OK (exit 0)");
  });

  it("still exits 1 when a court check skipped line comes with a court check failed line (R12.3)", async () => {
    const aws = new FakeAws();
    aws.logs[ROWS.workerLogs.physicalId] = workerLogsAsFiltered(aws, [
      SKIPPED_LINE,
      courtCheckFailed("059f36b4-87a3-44ab-83d2-661975830a7d", "CourtCheckError", "1 of 7 dates failed", at(3_100)),
    ]);
    expect(await triggerDev([], aws.deps())).toBe(1);
    const lines = aws.lines();
    expect(lines).toContain(SKIPPED_SUMMARY);
    expect(lines.some((l) => l.includes("059f36b4-87a3-44ab-83d2-661975830a7d") && l.includes("CourtCheckError"))).toBe(true);
    expect(lines).toContain("Result: FAILED (exit 1)");
  });
});

// ---------------------------------------------------------------------------------------------------------------
// S06 R16: the notifier
// ---------------------------------------------------------------------------------------------------------------

// A count follows its message, allowing column padding and a separator such as ":" or "=".
function countShown(lines: readonly string[], message: string, count: number): boolean {
  const pattern = new RegExp(`${escapeRegExp(message)}[\\s:=]*${count}(?!\\d)`);
  return lines.some((line) => pattern.test(line));
}

describe("S06 R16 dev trigger shows the notifier", () => {
  it("resolves the notifier log group and UserNotificationDlq by exact logical ID and type (R16.1)", () => {
    const resolved = resolveResources(ALL_RESOURCES.map(stackResource));
    expect(resolved.logGroups.notifier).toBe(ROWS.notifierLogs.physicalId);
    expect(resolved.failureQueues.UserNotificationDlq).toBe(ROWS.userNotificationDlq.physicalId);
  });

  it("reads the notifier log group once, from 5 s before the invoke, for its three messages (R16.2)", async () => {
    const aws = new FakeAws();
    await triggerDev([], aws.deps());
    const reads = aws
      .commandsFor("logs filter-log-events")
      .filter((cmd) => single(cmd, "--log-group-name") === ROWS.notifierLogs.physicalId)
      .map(optionsOf);
    expect(reads).toEqual([
      withCommon({
        "--log-group-name": ROWS.notifierLogs.physicalId,
        "--start-time": START_TIME,
        "--filter-pattern": NOTIFIER_PATTERN,
      }),
    ]);
  });

  it("prints each count and the UserNotificationDlq depth, counts slot opened lines alone, and exits 0 (R16.1–R16.3)", async () => {
    const aws = new FakeAws();
    aws.logs[ROWS.streamHandlerLogs.physicalId] = asFiltered([
      slotOpened("11:00", at(3_300)),
      slotOpened("12:00", at(3_310)),
      subscribersQueued(2, 2, 3, at(3_340)),
    ]);
    aws.logs[ROWS.notifierLogs.physicalId] = asFiltered([
      userNotified(USER_A, 2, "0102019a-example-ses-id-000001", at(4_100)),
      userNotified(USER_B, 1, "0102019a-example-ses-id-000002", at(5_200)),
      userNotified(USER_C, 1, "0102019a-example-ses-id-000003", at(6_300)),
      notificationSkipped(USER_A, "already-notified", 2, at(6_400)),
      notificationSkipped(USER_B, "no-matching-slots", 0, at(6_500)),
    ]);
    expect(await triggerDev([], aws.deps())).toBe(0);
    const lines = aws.lines();
    expect(countShown(lines, "slot opened", 2)).toBe(true);
    expect(countShown(lines, "subscribers queued", 1)).toBe(true);
    expect(countShown(lines, "user notified", 3)).toBe(true);
    expect(countShown(lines, "notification skipped", 2)).toBe(true);
    expect(lines.some((l) => labelled("UserNotificationDlq", 0).test(l))).toBe(true);
    expect(lines.filter((l) => /warning/i.test(l))).toEqual([]);
    expect(lines).toContain("Result: OK (exit 0)");
  });

  it("exits 1 and prints the count for a notification failed line (R16.2, D29)", async () => {
    const aws = new FakeAws();
    aws.logs[ROWS.notifierLogs.physicalId] = asFiltered([
      userNotified(USER_A, 1, "0102019a-example-ses-id-000001", at(4_100)),
      notificationFailed("7d2c9e41-5a3b-4f6c-8e1d-0b9a8c7d6e5f", USER_B, "EmailSendError", "SES rejected the send", at(4_900)),
    ]);
    expect(await triggerDev([], aws.deps())).toBe(1);
    const lines = aws.lines();
    expect(countShown(lines, "notification failed", 1)).toBe(true);
    expect(countShown(lines, "user notified", 1)).toBe(true);
    expect(lines).toContain("Result: FAILED (exit 1)");
  });

  it("exits 1 and prints the depth when UserNotificationDlq holds messages (R16.1, D29)", async () => {
    const aws = new FakeAws();
    aws.queues[ROWS.userNotificationDlq.physicalId] = () => queueDepth(2);
    expect(await triggerDev([], aws.deps())).toBe(1);
    const lines = aws.lines();
    expect(lines.some((l) => labelled("UserNotificationDlq", 2).test(l))).toBe(true);
    expect(lines).toContain("Result: FAILED (exit 1)");
  });

  it.each([
    ["the notifier log read", "filter-log-events", (aws: FakeAws): void => {
      aws.logs[ROWS.notifierLogs.physicalId] = () => fail(254, "An error occurred (ThrottlingException): Rate exceeded");
    }],
    ["the UserNotificationDlq read", "get-queue-attributes", (aws: FakeAws): void => {
      aws.queues[ROWS.userNotificationDlq.physicalId] = () => fail(254, "An error occurred (AccessDenied)");
    }],
  ] as const)("exits 2 naming the command when %s fails (R16.3)", async (_case: string, operation: string, breakRead: (aws: FakeAws) => void) => {
    const aws = new FakeAws();
    breakRead(aws);
    expect(await triggerDev([], aws.deps())).toBe(2);
    expect(aws.output()).toContain(operation);
    expect(aws.lines()).toContain("Result: could not run or check (exit 2)");
  });
});

describe("R19.17 read failures", () => {
  const groups = [
    ["orchestrator", ROWS.orchestratorLogs.physicalId],
    ["worker", ROWS.workerLogs.physicalId],
    ["stream-handler", ROWS.streamHandlerLogs.physicalId],
  ] as const;

  it.each(groups)("exits 2 naming the command when the %s log read fails", async (_name: string, group: string) => {
    const aws = new FakeAws();
    aws.logs[group] = () => fail(254, "An error occurred (ThrottlingException) when calling the FilterLogEvents operation: Rate exceeded");
    expect(await triggerDev([], aws.deps())).toBe(2);
    expect(aws.output()).toContain("filter-log-events");
    expect(aws.output()).toContain("Rate exceeded");
  });

  it.each(groups)("exits 2 when the %s log read returns output it can't parse", async (_name: string, group: string) => {
    const aws = new FakeAws();
    aws.logs[group] = () => ({ exitCode: 0, stdout: "{ truncated", stderr: "" });
    expect(await triggerDev([], aws.deps())).toBe(2);
    expect(aws.output()).toContain("filter-log-events");
  });

  it("exits 2 when a log read has no events list", async () => {
    const aws = new FakeAws();
    aws.logs[ROWS.workerLogs.physicalId] = () => ok({ searchedLogStreams: [] });
    expect(await triggerDev([], aws.deps())).toBe(2);
  });

  it.each([
    ["fails", (): CommandResult => fail(254, "An error occurred (AccessDenied) when calling the GetQueueAttributes operation")],
    ["isn't JSON", (): CommandResult => ({ exitCode: 0, stdout: "nope", stderr: "" })],
    ["has no ApproximateNumberOfMessages", (): CommandResult => ok({ Attributes: {} })],
    ["has a non-integer depth", (): CommandResult => ok({ Attributes: { ApproximateNumberOfMessages: "many" } })],
  ] as const)("exits 2 naming the command when a queue read %s", async (_case: string, reply: () => CommandResult) => {
    const aws = new FakeAws();
    aws.queues[ROWS.scheduleDlq.physicalId] = reply;
    expect(await triggerDev([], aws.deps())).toBe(2);
    expect(aws.output()).toContain("get-queue-attributes");
  });
});

// ---------------------------------------------------------------------------------------------------------------
// summarise examples (R19.13–R19.16)
// ---------------------------------------------------------------------------------------------------------------

const CLEAR_DEPTHS: RunObservations["queueDepths"] = {
  CourtCheckDlq: 0,
  ScheduleDlq: 0,
  StreamHandlerFailures: 0,
  UserNotificationDlq: 0,
};

describe("R19.15 / R19.16 summarise exit codes", () => {
  const base: RunObservations = {
    courtsQueued: 2,
    orchestratorLine: checksQueued(PAYLOAD_TIME, 2, at(600)),
    workerLines: [courtChecked("highbury-tennis", 0, 0, 0, at(2_600)), courtChecked("tennis-court-outdoor", 13, 1, 2, at(3_000))],
    slotsOpened: 1,
    subscribersQueued: 1,
    usersNotified: 1,
    notificationsSkipped: 0,
    notificationsFailed: 0,
    queueDepths: CLEAR_DEPTHS,
  };

  it("is 0 with no failed line and every queue empty", () => {
    expect(summarise(base).exitCode).toBe(0);
  });

  it("is 1 with a court check failed line", () => {
    const failed = courtCheckFailed("m-1", "ValidationError", "Invalid court-check message", at(2_700));
    expect(summarise({ ...base, workerLines: [...base.workerLines, failed] }).exitCode).toBe(1);
  });

  it("is 1 with a non-empty failure queue", () => {
    expect(summarise({ ...base, queueDepths: { ...CLEAR_DEPTHS, StreamHandlerFailures: 1 } }).exitCode).toBe(1);
  });

  it("still summarises when the orchestrator line wasn't found", () => {
    expect(summarise({ ...base, orchestratorLine: undefined }).lines.length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Entry-script guard and default runner (R19.19, R19.2), in child processes with no real `aws` on PATH
// ---------------------------------------------------------------------------------------------------------------

// A stand-in `aws` that logs its arguments and AWS_PAGER, then answers like sts for another account, so a run that
// starts stops after its first command.
const FAKE_AWS_SCRIPT = [
  "#!/bin/sh",
  "{",
  "  printf 'AWS_PAGER=[%s] set=[%s]\\n' \"${AWS_PAGER-}\" \"${AWS_PAGER+yes}\"",
  "  for arg in \"$@\"; do printf 'arg=[%s]\\n' \"$arg\"; done",
  "  printf 'end\\n'",
  "} >> \"$FAKE_AWS_LOG\"",
  "printf '{\"UserId\":\"AIDAFAKE\",\"Account\":\"000000000000\",\"Arn\":\"arn:aws:iam::000000000000:user/fake\"}\\n'",
  "",
].join("\n");

interface ChildRun {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly awsLog: string | undefined;
}

// PATH holds only the given folder, never the caller's PATH (which may hold the real AWS CLI); node is started by
// its absolute path, and tsx is resolved from the repo's node_modules.
function runChild(nodeArgs: readonly string[], withFakeAws: boolean): ChildRun {
  const dir = mkdtempSync(path.join(os.tmpdir(), "trigger-dev-test-"));
  try {
    const bin = path.join(dir, "bin");
    const log = path.join(dir, "aws.log");
    const home = path.join(dir, "home");
    mkdirSync(bin);
    mkdirSync(home);
    if (withFakeAws) {
      writeFileSync(path.join(bin, "aws"), FAKE_AWS_SCRIPT);
      chmodSync(path.join(bin, "aws"), 0o755);
    }
    const child = spawnSync(process.execPath, ["--import", "tsx", ...nodeArgs], {
      cwd: REPO_ROOT,
      env: {
        PATH: bin,
        HOME: home,
        FAKE_AWS_LOG: log,
        AWS_CONFIG_FILE: path.join(dir, "missing", "config"),
        AWS_SHARED_CREDENTIALS_FILE: path.join(dir, "missing", "credentials"),
        AWS_EC2_METADATA_DISABLED: "true",
      },
      encoding: "utf8",
      timeout: 60_000,
    });
    return {
      status: child.status,
      stdout: child.stdout,
      stderr: child.stderr,
      awsLog: existsSync(log) ? readFileSync(log, "utf8") : undefined,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("R19.19 importing trigger-dev starts no run", () => {
  it("loads the module without running aws or printing anything", () => {
    const child = runChild(["-e", `require(${JSON.stringify(SCRIPT)});`], true);
    expect({ status: child.status, stdout: child.stdout, awsLog: child.awsLog }).toEqual({
      status: 0,
      stdout: "",
      awsLog: undefined,
    });
  }, 90_000);
});

describe("R19.2 / R19.19 running trigger-dev as the entry script", () => {
  it("runs aws through the default runner with AWS_PAGER empty, and exits 2 for another account", () => {
    const child = runChild([SCRIPT], true);
    const invocations = (child.awsLog ?? "").split("end\n").filter((block) => block.length > 0);
    expect(invocations).toHaveLength(1);
    const [first = ""] = invocations;
    expect(first.split("\n")[0]).toBe("AWS_PAGER=[] set=[yes]");
    const args = [...first.matchAll(/^arg=\[(.*)\]$/gm)].map((m) => m[1]);
    expect(args.slice(0, 2)).toEqual(["sts", "get-caller-identity"]);
    expect(args).toEqual(expect.arrayContaining(["--region", "eu-west-2"]));
    expect(child.status).toBe(2);
    expect(child.stdout + child.stderr).toContain("000000000000");
  }, 90_000);

  it("exits 2 when no aws executable is on PATH", () => {
    const child = runChild([SCRIPT], false);
    expect(child.status).toBe(2);
    expect((child.stdout + child.stderr).trim()).not.toBe("");
  }, 90_000);
});

// ---------------------------------------------------------------------------------------------------------------
// Property 10
// ---------------------------------------------------------------------------------------------------------------

describe("Feature: 02-walking-skeleton, Property 10: The dev trigger's payload is the invoke time in whole UTC seconds", () => {
  // **Validates: Requirements 19.10**
  it("holds for any instant from 2000 to 2100", async () => {
    await fc.assert(
      fc.property(
        fc.date({ min: new Date("2000-01-01T00:00:00.000Z"), max: new Date("2100-12-31T23:59:59.999Z"), noInvalidDate: true }),
        (now: Date) => {
          const parsed = JSON.parse(invokePayload(now)) as Record<string, unknown>;
          expect(Object.keys(parsed)).toEqual(["scheduledTime"]);
          const value = parsed["scheduledTime"];
          expect(typeof value).toBe("string");
          expect(String(value)).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
          expect(Date.parse(String(value))).toBe(Math.floor(now.getTime() / 1000) * 1000);
        },
      ),
      { numRuns: 100 },
    );
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Property 11
// ---------------------------------------------------------------------------------------------------------------

// The oracle for R19.4/R19.5: nothing, or exactly `--wait` and a canonical decimal integer 0–600.
function validWait(argv: readonly string[]): number | undefined {
  if (argv.length === 0) return 30;
  if (argv.length !== 2 || argv[0] !== "--wait") return undefined;
  const value = argv[1] ?? "";
  if (!/^(0|[1-9]\d{0,2})$/.test(value)) return undefined;
  const seconds = Number(value);
  return seconds <= 600 ? seconds : undefined;
}

const ARG_TOKENS: readonly string[] = [
  "--wait",
  "--stack",
  "--stack-name",
  "--region",
  "--profile",
  "--wait=30",
  "TennisProd-App",
  "TennisDev-App",
  "TennisAccount",
  "eu-west-2",
  "us-east-1",
  "tennis",
  "0",
  "30",
  "600",
  "601",
  "-1",
  "1.5",
];

// Arbitrary strings skip digit strings with a leading zero ("007"), whose validity the requirements don't settle.
const argToken: fc.Arbitrary<string> = fc.oneof(
  { weight: 4, arbitrary: fc.constantFrom(...ARG_TOKENS) },
  { weight: 2, arbitrary: fc.integer({ min: -50, max: 1_000 }).map(String) },
  { weight: 1, arbitrary: fc.string({ maxLength: 12 }).filter((s) => !/^0\d+$/.test(s)) },
);

const argvArb: fc.Arbitrary<readonly string[]> = fc.oneof(
  { weight: 1, arbitrary: fc.constant([]) },
  { weight: 2, arbitrary: fc.integer({ min: 0, max: 600 }).map((n) => ["--wait", String(n)]) },
  { weight: 4, arbitrary: fc.array(argToken, { minLength: 1, maxLength: 5 }) },
);

interface Scenario {
  readonly sts: "ok" | "otherAccount" | "fails" | "notJson";
  readonly describe: "ok" | "fails" | "missing";
  readonly invoke: "ok" | "fails" | "functionError" | "badPayload";
  readonly logs: "ok" | "fails";
  readonly queues: "empty" | "nonEmpty" | "fails";
}

const scenarioArb: fc.Arbitrary<Scenario> = fc
  .tuple(
    fc.constantFrom("ok", "ok", "otherAccount", "fails", "notJson"),
    fc.constantFrom("ok", "ok", "fails", "missing"),
    fc.constantFrom("ok", "ok", "fails", "functionError", "badPayload"),
    fc.constantFrom("ok", "ok", "fails"),
    fc.constantFrom("empty", "empty", "nonEmpty", "fails"),
  )
  .map(([sts, describe, invoke, logs, queues]) => ({ sts, describe, invoke, logs, queues }) as Scenario);

function scripted(scenario: Scenario): FakeAws {
  const aws = new FakeAws();
  if (scenario.sts === "otherAccount") aws.sts = () => ok({ Account: "123456789012", Arn: "x", UserId: "y" });
  if (scenario.sts === "fails") aws.sts = () => fail(253, "Unable to locate credentials");
  if (scenario.sts === "notJson") aws.sts = () => ({ exitCode: 0, stdout: "?", stderr: "" });
  if (scenario.describe === "fails") aws.describe = () => fail(254, "Stack with id TennisDev-App does not exist");
  if (scenario.describe === "missing") aws.describe = () => ok({ StackResources: OTHER_RESOURCES.map(cliStackResource) });
  if (scenario.invoke === "fails") aws.invoke = () => ({ result: fail(254, "Function not found") });
  if (scenario.invoke === "functionError") {
    aws.invoke = () => ({ result: ok({ StatusCode: 200, FunctionError: "Unhandled" }), payload: '{"errorMessage":"x"}' });
  }
  if (scenario.invoke === "badPayload") aws.invoke = () => ({ result: ok({ StatusCode: 200 }), payload: "{}" });
  if (scenario.logs === "fails") aws.logs[ROWS.workerLogs.physicalId] = () => fail(254, "Rate exceeded");
  if (scenario.queues === "nonEmpty") aws.queues[ROWS.courtCheckDlq.physicalId] = () => queueDepth(4);
  if (scenario.queues === "fails") aws.queues[ROWS.scheduleDlq.physicalId] = () => fail(254, "AccessDenied");
  return aws;
}

describe("Feature: 02-walking-skeleton, Property 11: Arguments can't change the dev trigger's target", () => {
  // **Validates: Requirements 19.2, 19.3, 19.4, 19.5, 19.6, 19.12, 19.18**
  it("holds for any argument list and any scripted AWS responses", async () => {
    await fc.assert(
      fc.asyncProperty(argvArb, scenarioArb, async (argv: readonly string[], scenario: Scenario) => {
        const aws = scripted(scenario);
        const code = await triggerDev(argv, aws.deps());
        const commands = aws.commands();
        const wait = validWait(argv);
        expect([0, 1, 2]).toContain(code);
        if (wait === undefined) {
          expect(code).toBe(2);
          expect(commands).toEqual([]);
          expect(aws.sleeps()).toEqual([]);
          return;
        }
        expect(commands.length).toBeGreaterThan(0);
        expect(`${commands[0]?.service} ${commands[0]?.operation}`).toBe("sts get-caller-identity");
        for (const cmd of commands) {
          expect(cmd.command).toBe("aws");
          expect(cmd.options["--region"]).toEqual(["eu-west-2"]);
          expect(cmd.args.filter((a) => a.startsWith("--profile"))).toEqual([]);
        }
        for (const cmd of aws.commandsFor("cloudformation describe-stack-resources")) {
          expect(cmd.options["--stack-name"]).toEqual(["TennisDev-App"]);
        }
        expect(aws.commandsFor("lambda invoke").length).toBeLessThanOrEqual(1);
        const sleeps = aws.sleeps();
        expect(sleeps.length).toBeLessThanOrEqual(1);
        // `--wait 0` may skip the sleep; any other wait that is reached sleeps exactly once (checked by example).
        expect(sleeps.filter((ms) => ms !== wait * 1_000)).toEqual([]);
      }),
      { numRuns: 100 },
    );
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Property 12
// ---------------------------------------------------------------------------------------------------------------

// Values exclude the word "warning", so a warning line can only come from the summary itself.
const noWarning = (s: string): boolean => !/warning/i.test(s);

const courtIdArb: fc.Arbitrary<string> = fc.stringMatching(/^[a-z0-9-]{1,20}$/).filter(noWarning);
const errorWord: fc.Arbitrary<string> = fc.stringMatching(/^[A-Za-z0-9:#()./-]{1,10}$/);
const errorMessageArb: fc.Arbitrary<string> = fc
  .array(errorWord, { minLength: 1, maxLength: 6 })
  .map((words) => words.join(" "))
  .filter(noWarning);

type WorkerEntry =
  | { readonly kind: "checked"; readonly courtId: string; readonly slotsFetched: number; readonly slotsWritten: number }
  | { readonly kind: "failed"; readonly messageId: string; readonly name: string; readonly message: string };

const workerEntryArb: fc.Arbitrary<WorkerEntry> = fc.oneof(
  {
    weight: 3,
    arbitrary: fc
      .tuple(courtIdArb, fc.integer({ min: 0, max: 100 }), fc.integer({ min: 0, max: 100 }))
      .map(([courtId, a, b]): WorkerEntry => ({ kind: "checked", courtId, slotsFetched: Math.max(a, b), slotsWritten: Math.min(a, b) })),
  },
  {
    weight: 1,
    arbitrary: fc
      .tuple(fc.uuid(), fc.constantFrom("ValidationError", "BetterApiError", "TypeError", "Error"), errorMessageArb)
      .map(([messageId, name, message]): WorkerEntry => ({ kind: "failed", messageId, name, message })),
  },
);

const depthArb: fc.Arbitrary<number> = fc.oneof(
  { weight: 3, arbitrary: fc.constant(0) },
  { weight: 1, arbitrary: fc.integer({ min: 1, max: 20 }) },
);

interface SummaryCase {
  readonly courtsQueued: number;
  readonly hasOrchestratorLine: boolean;
  readonly entries: readonly WorkerEntry[];
  readonly slotsOpened: number;
  // S06 counts that can't fail a run; "notification failed" stays 0 so the oracle below is S02's.
  readonly notifierCounts: readonly [number, number, number];
  // The fourth depth, UserNotificationDlq, is always 0 for the same reason.
  readonly depths: readonly [number, number, number, number];
}

const summaryCaseArb: fc.Arbitrary<SummaryCase> = fc
  .tuple(
    fc.integer({ min: 0, max: 5 }),
    fc.boolean(),
    fc.array(workerEntryArb, { maxLength: 6 }),
    fc.integer({ min: 0, max: 50 }),
    fc.tuple(fc.integer({ min: 0, max: 50 }), fc.integer({ min: 0, max: 50 }), fc.integer({ min: 0, max: 50 })),
    fc.tuple(depthArb, depthArb, depthArb, fc.constant(0)),
  )
  .map(([courtsQueued, hasOrchestratorLine, entries, slotsOpened, notifierCounts, depths]) => ({
    courtsQueued,
    hasOrchestratorLine,
    entries,
    slotsOpened,
    notifierCounts,
    depths,
  }));

function toObservations(c: SummaryCase): RunObservations {
  return {
    courtsQueued: c.courtsQueued,
    orchestratorLine: c.hasOrchestratorLine ? checksQueued(PAYLOAD_TIME, c.courtsQueued, at(600)) : undefined,
    workerLines: c.entries.map((e, i) =>
      e.kind === "checked"
        ? courtChecked(e.courtId, e.slotsFetched, e.slotsWritten, 0, at(1_000 + i * 100))
        : courtCheckFailed(e.messageId, e.name, e.message, at(1_000 + i * 100)),
    ),
    slotsOpened: c.slotsOpened,
    subscribersQueued: c.notifierCounts[0],
    usersNotified: c.notifierCounts[1],
    notificationsSkipped: c.notifierCounts[2],
    notificationsFailed: 0,
    queueDepths: {
      CourtCheckDlq: c.depths[0],
      ScheduleDlq: c.depths[1],
      StreamHandlerFailures: c.depths[2],
      UserNotificationDlq: c.depths[3],
    },
  };
}

function matchesEntry(line: string, e: WorkerEntry): boolean {
  return e.kind === "checked"
    ? line.includes(e.courtId) && labelled("slotsFetched", e.slotsFetched).test(line) && labelled("slotsWritten", e.slotsWritten).test(line)
    : line.includes(e.messageId) && line.includes(e.name) && line.includes(e.message);
}

describe("Feature: 02-walking-skeleton, Property 12: The dev trigger's summary is complete and its exit code follows the failures", () => {
  // **Validates: Requirements 19.13, 19.14, 19.15, 19.16**
  it("holds for any observations", async () => {
    await fc.assert(
      fc.property(summaryCaseArb, (c: SummaryCase) => {
        const { lines, exitCode }: { readonly lines: readonly string[]; readonly exitCode: number } = summarise(
          toObservations(c),
        );
        const all: string[] = lines.flatMap((l: string) => l.split("\n"));

        // Every Worker line is shown; repeated identical lines each need their own summary line.
        for (const entry of c.entries) {
          const needed = c.entries.filter((other) => JSON.stringify(other) === JSON.stringify(entry)).length;
          expect(all.filter((line) => matchesEntry(line, entry)).length).toBeGreaterThanOrEqual(needed);
        }

        expect(all.some((line) => new RegExp(`slot opened.*(?<!\\d)${c.slotsOpened}(?!\\d)`).test(line))).toBe(true);
        QUEUE_NAMES.forEach((name, i) => {
          expect(all.some((line) => labelled(name, c.depths[i] ?? -1).test(line))).toBe(true);
        });

        const warnings = all.filter((line) => /warning/i.test(line));
        if (c.entries.length === c.courtsQueued) {
          expect(warnings).toEqual([]);
        } else {
          expect(
            warnings.some((line) => digitsToken(c.entries.length).test(line) && digitsToken(c.courtsQueued).test(line)),
          ).toBe(true);
        }

        const failed = c.entries.some((e) => e.kind === "failed") || c.depths.some((d) => d > 0);
        expect(exitCode).toBe(failed ? 1 : 0);
      }),
      { numRuns: 100 },
    );
  });
});
