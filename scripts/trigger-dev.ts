// `npm run trigger:dev`: runs the dev pipeline once on demand and says whether it worked (S02 design D34,
// Requirement 19). The user runs it as `aws-vault exec tennis -- npm run trigger:dev [-- --wait <seconds>]`; this
// script never calls aws-vault and uses whatever credentials its environment holds.
//
// Every AWS call is the AWS CLI (`aws`) run through an injectable CommandRunner, with an argument list and no shell,
// so the root gains no SDK dependency (D16, R10.7) and no value needs quoting. The target is fixed: stack
// TennisDev-App in eu-west-2 in account 711801599713. The only option is `--wait`; anything else is a usage error
// before any AWS command, so no run can reach TennisProd-*, TennisAccount or another region.
//
// Exit codes: 0 the run worked; 1 the run failed (invoke error, a "court check failed" or "notification failed" line,
// a non-empty failure queue); 2 the script couldn't run or check (usage, wrong account, no credentials, missing
// `aws`, missing resource, a read command failed).
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

// The account and region are written out here rather than imported from infrastructure/lib/config.ts: the target is
// the script's safety property, so it stays readable in this file, and config.ts is documented as imported only by
// the CDK app. scripts/test/trigger-dev.test.ts checks both values against config.ts (R19.21), so they can't drift.
export const DEV_TARGET = { stackName: "TennisDev-App", region: "eu-west-2", accountId: "711801599713" } as const;
export const DEFAULT_WAIT_SECONDS = 30;
export const MAX_WAIT_SECONDS = 600;
/** Log events up to this long before the invoke still count, to allow for clock skew between this machine and AWS. */
export const LOG_SKEW_ALLOWANCE_MS = 5_000;

export interface CommandResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}
/** Runs `aws <args>` with no shell and the inherited environment plus AWS_PAGER="". A missing `aws` binary resolves
 *  with exitCode 127 and the spawn error in stderr instead of throwing. */
export type CommandRunner = (command: "aws", args: readonly string[]) => Promise<CommandResult>;

export interface TriggerDeps {
  readonly run: CommandRunner;
  readonly now: () => Date;
  readonly sleep: (ms: number) => Promise<void>;
  readonly print: (line: string) => void;
  /** Where `lambda invoke` writes the response payload: a fresh path in a temporary folder, read once, then removed. */
  readonly responseFile: { create(): string; read(path: string): string; remove(path: string): void };
}

export type ParsedArgs = { readonly waitSeconds: number } | { readonly usageError: string };

const USAGE = "Usage: npm run trigger:dev [-- --wait <seconds>]   (seconds: an integer from 0 to 600, default 30)";

/** [] → 30 s; ["--wait", "<integer 0–600>"] → that; anything else → usageError. */
export function parseArgs(argv: readonly string[]): ParsedArgs {
  if (argv.length === 0) return { waitSeconds: DEFAULT_WAIT_SECONDS };
  if (argv.length === 2 && argv[0] === "--wait") {
    const value = argv[1] ?? "";
    // Canonical decimal only: no sign, exponent, fraction, unit or leading zero.
    if (/^(0|[1-9]\d*)$/.test(value) && Number(value) <= MAX_WAIT_SECONDS) return { waitSeconds: Number(value) };
    return { usageError: `--wait must be an integer from 0 to ${MAX_WAIT_SECONDS}, got ${JSON.stringify(value)}` };
  }
  return { usageError: `unsupported arguments: ${JSON.stringify(argv)}` };
}

/** `{"scheduledTime":"YYYY-MM-DDTHH:mm:ssZ"}` for `now` in UTC, truncated to whole seconds. */
export function invokePayload(now: Date): string {
  return JSON.stringify({ scheduledTime: scheduledTimeFor(now) });
}

function scheduledTimeFor(now: Date): string {
  const wholeSeconds = new Date(Math.floor(now.getTime() / 1000) * 1000);
  return wholeSeconds.toISOString().replace(/\.\d{3}Z$/, "Z");
}

export interface StackResource {
  readonly LogicalResourceId: string;
  readonly PhysicalResourceId: string;
  readonly ResourceType: string;
}
export interface DevResources {
  readonly orchestratorFunction: string; // function name
  readonly logGroups: {
    readonly orchestrator: string;
    readonly worker: string;
    readonly streamHandler: string;
    readonly notifier: string;
  };
  readonly failureQueues: {
    readonly CourtCheckDlq: string;
    readonly ScheduleDlq: string;
    readonly StreamHandlerFailures: string;
    readonly UserNotificationDlq: string;
  }; // queue URLs
}

type QueueName = keyof DevResources["failureQueues"];
const QUEUE_NAMES: readonly QueueName[] = ["CourtCheckDlq", "ScheduleDlq", "StreamHandlerFailures", "UserNotificationDlq"];

/** A precondition or read failure; the run exits with code 2. */
export class TriggerError extends Error {
  override readonly name = "TriggerError";
}

// The design's dev trigger resource table. R12.8 fixes the construct IDs, and the drift test checks each ID and type
// against the TennisDev-App snapshot.
const RESOURCE_TABLE = {
  orchestratorFunction: { logicalId: "NotificationEngineOrchestratorFunction83206A75", type: "AWS::Lambda::Function" },
  orchestratorLogs: { logicalId: "NotificationEngineOrchestratorLogs5A80596A", type: "AWS::Logs::LogGroup" },
  workerLogs: { logicalId: "NotificationEngineWorkerLogs6E10BD93", type: "AWS::Logs::LogGroup" },
  streamHandlerLogs: { logicalId: "NotificationEngineStreamHandlerLogs406CD058", type: "AWS::Logs::LogGroup" },
  notifierLogs: { logicalId: "NotificationEngineNotifierLogsFEC42BA7", type: "AWS::Logs::LogGroup" },
  CourtCheckDlq: { logicalId: "NotificationEngineCourtCheckDlqC4171974", type: "AWS::SQS::Queue" },
  ScheduleDlq: { logicalId: "NotificationEngineScheduleDlqA011E84D", type: "AWS::SQS::Queue" },
  StreamHandlerFailures: { logicalId: "NotificationEngineStreamHandlerFailures9A0F4E99", type: "AWS::SQS::Queue" },
  UserNotificationDlq: { logicalId: "NotificationEngineUserNotificationDlqB120EB76", type: "AWS::SQS::Queue" },
} as const;

/** Exact logical ID and type for each row of the resource table. Throws TriggerError naming every resource that is
 *  missing, of the wrong type or listed more than once. */
export function resolveResources(resources: readonly StackResource[]): DevResources {
  const problems: string[] = [];
  const found: Partial<Record<keyof typeof RESOURCE_TABLE, string>> = {};
  for (const [key, row] of Object.entries(RESOURCE_TABLE) as [keyof typeof RESOURCE_TABLE, { logicalId: string; type: string }][]) {
    const matches = resources.filter((r) => r.LogicalResourceId === row.logicalId);
    const [match] = matches;
    if (match === undefined) {
      problems.push(`${row.logicalId} (${row.type}) is missing`);
    } else if (matches.length > 1) {
      problems.push(`${row.logicalId} is listed ${matches.length} times`);
    } else if (match.ResourceType !== row.type) {
      problems.push(`${row.logicalId} has type ${match.ResourceType}, expected ${row.type}`);
    } else {
      found[key] = match.PhysicalResourceId;
    }
  }
  if (problems.length > 0) {
    throw new TriggerError(`${DEV_TARGET.stackName} resources not usable: ${problems.join("; ")}`);
  }
  const get = (key: keyof typeof RESOURCE_TABLE): string => found[key] ?? "";
  return {
    orchestratorFunction: get("orchestratorFunction"),
    logGroups: {
      orchestrator: get("orchestratorLogs"),
      worker: get("workerLogs"),
      streamHandler: get("streamHandlerLogs"),
      notifier: get("notifierLogs"),
    },
    failureQueues: {
      CourtCheckDlq: get("CourtCheckDlq"),
      ScheduleDlq: get("ScheduleDlq"),
      StreamHandlerFailures: get("StreamHandlerFailures"),
      UserNotificationDlq: get("UserNotificationDlq"),
    },
  };
}

export interface RunObservations {
  readonly courtsQueued: number;
  readonly orchestratorLine: Readonly<Record<string, unknown>> | undefined;
  // "court checked", "court check skipped" and "court check failed", by time
  readonly workerLines: readonly Readonly<Record<string, unknown>>[];
  readonly slotsOpened: number;
  // The S06 notification path (S06 D29): one count per log message in the run's window.
  readonly subscribersQueued: number;
  readonly usersNotified: number;
  readonly notificationsSkipped: number;
  readonly notificationsFailed: number;
  readonly queueDepths: Readonly<Record<keyof DevResources["failureQueues"], number>>;
}

function text(value: unknown): string {
  return typeof value === "string" ? value : value === undefined ? "?" : JSON.stringify(value);
}

function workerSummaryLine(line: Readonly<Record<string, unknown>>): { readonly text: string; readonly failed: boolean } {
  if (line["message"] === "court check failed") {
    const error = line["error"];
    const record = typeof error === "object" && error !== null ? (error as Record<string, unknown>) : {};
    return {
      text: `Worker        court check failed   messageId ${text(line["messageId"])}  ${text(record["name"])}: ${text(record["message"])}`,
      failed: true,
    };
  }
  // A skipped message was too old to act on (S05 R8): the worker deleted it on purpose, so it doesn't fail the run.
  if (line["message"] === "court check skipped") {
    return {
      text: `Worker        court check skipped  messageId ${text(line["messageId"])}  messageAge ${text(line["messageAgeSeconds"])} s`,
      failed: false,
    };
  }
  return {
    text: `Worker        court checked        ${text(line["courtId"])}  slotsFetched ${text(line["slotsFetched"])}  slotsWritten ${text(line["slotsWritten"])}  slotsClosed ${text(line["slotsClosed"])}`,
    failed: false,
  };
}

function countLine(source: string, message: string, count: number): string {
  return `${source.padEnd(14)}${message.padEnd(21)}${count} line${count === 1 ? "" : "s"}`;
}

/** The summary lines and the exit code they imply: 1 if any "court check failed" or "notification failed" line or
 *  any depth > 0, else 0. */
export function summarise(observed: RunObservations): { readonly lines: readonly string[]; readonly exitCode: 0 | 1 } {
  const lines: string[] = [];
  const orchestrator = observed.orchestratorLine;
  lines.push(
    orchestrator === undefined
      ? 'Orchestrator  no "court checks queued" line found for this run'
      : `Orchestrator  court checks queued  ${text(orchestrator["timestamp"])}  courtsQueued ${text(orchestrator["courtsQueued"])}`,
  );
  let failed = false;
  for (const line of observed.workerLines) {
    const summary = workerSummaryLine(line);
    failed ||= summary.failed;
    lines.push(summary.text);
  }
  lines.push(countLine("Stream", "slot opened", observed.slotsOpened));
  lines.push(countLine("Stream", "subscribers queued", observed.subscribersQueued));
  lines.push(countLine("Notifier", "user notified", observed.usersNotified));
  lines.push(countLine("Notifier", "notification skipped", observed.notificationsSkipped));
  lines.push(countLine("Notifier", "notification failed", observed.notificationsFailed));
  // A skip is the notifier deciding on purpose not to send (already notified, nothing matches), so only a failed
  // send fails the run, as with the worker's lines.
  if (observed.notificationsFailed > 0) failed = true;
  lines.push(`Queues        ${QUEUE_NAMES.map((name) => `${name} ${observed.queueDepths[name]}`).join(" · ")}`);
  if (QUEUE_NAMES.some((name) => observed.queueDepths[name] > 0)) failed = true;

  const workerCount = observed.workerLines.length;
  if (workerCount !== observed.courtsQueued) {
    const hint =
      workerCount < observed.courtsQueued
        ? "the workers may not have finished; re-run with a longer --wait"
        : "a scheduled run may have fallen inside the window";
    lines.push(`Warning: ${workerCount} Worker line(s) but courtsQueued ${observed.courtsQueued}; ${hint}.`);
  }
  const exitCode = failed ? 1 : 0;
  lines.push(`Result: ${failed ? "FAILED" : "OK"} (exit ${exitCode})`);
  return { lines, exitCode };
}

// ---------------------------------------------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------------------------------------------

/** Every command gets the fixed region and JSON output. */
function awsArgs(args: readonly string[]): string[] {
  return [...args, "--region", DEV_TARGET.region, "--output", "json"];
}

function describeCommand(args: readonly string[]): string {
  return ["aws", ...args].join(" ");
}

function errorText(result: CommandResult): string {
  const stderr = result.stderr.trim();
  return stderr.length > 0 ? stderr : `exit code ${result.exitCode}`;
}

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Runs a read command; a failure or output that isn't a JSON object is a TriggerError naming the command. */
async function readJson(deps: TriggerDeps, args: readonly string[]): Promise<Record<string, unknown>> {
  const full = awsArgs(args);
  const result = await deps.run("aws", full);
  if (result.exitCode !== 0) throw new TriggerError(`${describeCommand(full)} failed: ${errorText(result)}`);
  const parsed = parseJson(result.stdout);
  if (!isRecord(parsed)) throw new TriggerError(`${describeCommand(full)} returned output that isn't a JSON object`);
  return parsed;
}

async function checkAccount(deps: TriggerDeps): Promise<void> {
  const identity = await readJson(deps, ["sts", "get-caller-identity"]);
  const account = identity["Account"];
  if (typeof account !== "string") throw new TriggerError("sts get-caller-identity returned no Account");
  if (account !== DEV_TARGET.accountId) {
    throw new TriggerError(
      `the credentials are for account ${account}, not the dev account ${DEV_TARGET.accountId}; run under aws-vault exec tennis --`,
    );
  }
}

async function findResources(deps: TriggerDeps): Promise<DevResources> {
  const output = await readJson(deps, ["cloudformation", "describe-stack-resources", "--stack-name", DEV_TARGET.stackName]);
  const list = output["StackResources"];
  if (!Array.isArray(list)) throw new TriggerError("describe-stack-resources returned no StackResources list");
  const resources: StackResource[] = list.flatMap((entry: unknown): StackResource[] => {
    if (!isRecord(entry)) return [];
    const { LogicalResourceId, PhysicalResourceId, ResourceType } = entry;
    return typeof LogicalResourceId === "string" &&
      typeof PhysicalResourceId === "string" &&
      typeof ResourceType === "string"
      ? [{ LogicalResourceId, PhysicalResourceId, ResourceType }]
      : [];
  });
  return resolveResources(resources);
}

type InvokeOutcome = { readonly courtsQueued: number } | { readonly failure: string };

async function invokeOrchestrator(deps: TriggerDeps, functionName: string, payload: string): Promise<InvokeOutcome> {
  const file = deps.responseFile.create();
  try {
    const full = awsArgs([
      "lambda",
      "invoke",
      "--function-name",
      functionName,
      "--invocation-type",
      "RequestResponse",
      "--cli-binary-format",
      "raw-in-base64-out",
      "--payload",
      payload,
    ]);
    // The response file is the CLI's one positional argument, after every option.
    const result = await deps.run("aws", [...full, file]);
    if (result.exitCode !== 0) return { failure: `${describeCommand(full)} failed: ${errorText(result)}` };
    const response = deps.responseFile.read(file);
    const meta = parseJson(result.stdout);
    if (isRecord(meta) && meta["FunctionError"] !== undefined) {
      return { failure: `the orchestrator failed (${text(meta["FunctionError"])}): ${response}` };
    }
    const body = parseJson(response);
    const courtsQueued = isRecord(body) ? body["courtsQueued"] : undefined;
    if (typeof courtsQueued !== "number" || !Number.isInteger(courtsQueued) || courtsQueued < 0) {
      return { failure: `the orchestrator response has no non-negative integer courtsQueued: ${response}` };
    }
    return { courtsQueued };
  } catch (error) {
    return { failure: `could not read the invoke response: ${error instanceof Error ? error.message : String(error)}` };
  } finally {
    deps.responseFile.remove(file);
  }
}

interface LogEvent {
  readonly timestamp: number;
  readonly line: Readonly<Record<string, unknown>>;
}

async function filterLogs(deps: TriggerDeps, logGroup: string, startTime: number, pattern: string): Promise<LogEvent[]> {
  const args = ["logs", "filter-log-events", "--log-group-name", logGroup, "--start-time", String(startTime), "--filter-pattern", pattern];
  const output = await readJson(deps, args);
  const events = output["events"];
  const where = describeCommand(awsArgs(args));
  if (!Array.isArray(events)) throw new TriggerError(`${where} returned no events list`);
  const parsed = events.map((event: unknown): LogEvent => {
    const message = isRecord(event) ? parseJson(String(event["message"])) : undefined;
    if (!isRecord(event) || !isRecord(message)) throw new TriggerError(`${where} returned a log event that isn't a JSON line`);
    return { timestamp: typeof event["timestamp"] === "number" ? event["timestamp"] : 0, line: message };
  });
  // Array.prototype.sort is stable, so events with the same timestamp keep CloudWatch's order.
  return parsed.sort((a, b) => a.timestamp - b.timestamp);
}

async function queueDepth(deps: TriggerDeps, queueUrl: string): Promise<number> {
  const args = ["sqs", "get-queue-attributes", "--queue-url", queueUrl, "--attribute-names", "ApproximateNumberOfMessages"];
  const output = await readJson(deps, args);
  const attributes = output["Attributes"];
  const depth = isRecord(attributes) ? attributes["ApproximateNumberOfMessages"] : undefined;
  if (typeof depth !== "string" || !/^\d+$/.test(depth)) {
    throw new TriggerError(`${describeCommand(awsArgs(args))} returned no integer ApproximateNumberOfMessages`);
  }
  return Number(depth);
}

async function observe(
  deps: TriggerDeps,
  resources: DevResources,
  courtsQueued: number,
  scheduledTime: string,
  startTime: number,
): Promise<RunObservations> {
  const orchestrator = await filterLogs(
    deps,
    resources.logGroups.orchestrator,
    startTime,
    `{ $.message = "court checks queued" && $.scheduledTime = "${scheduledTime}" }`,
  );
  const worker = await filterLogs(
    deps,
    resources.logGroups.worker,
    startTime,
    '{ $.message = "court checked" || $.message = "court check failed" || $.message = "court check skipped" }',
  );
  const stream = await filterLogs(
    deps,
    resources.logGroups.streamHandler,
    startTime,
    '{ $.message = "slot opened" || $.message = "subscribers queued" }',
  );
  const notifier = await filterLogs(
    deps,
    resources.logGroups.notifier,
    startTime,
    '{ $.message = "user notified" || $.message = "notification skipped" || $.message = "notification failed" }',
  );
  const depths: Record<QueueName, number> = { CourtCheckDlq: 0, ScheduleDlq: 0, StreamHandlerFailures: 0, UserNotificationDlq: 0 };
  for (const name of QUEUE_NAMES) depths[name] = await queueDepth(deps, resources.failureQueues[name]);
  // One read per log group returns several messages, so each count is taken by message.
  const count = (events: readonly LogEvent[], message: string): number =>
    events.filter((e) => e.line["message"] === message).length;
  return {
    courtsQueued,
    orchestratorLine: orchestrator[0]?.line,
    workerLines: worker.map((e) => e.line),
    slotsOpened: count(stream, "slot opened"),
    subscribersQueued: count(stream, "subscribers queued"),
    usersNotified: count(notifier, "user notified"),
    notificationsSkipped: count(notifier, "notification skipped"),
    notificationsFailed: count(notifier, "notification failed"),
    queueDepths: depths,
  };
}

/** The whole run. Resolves to the exit code 0, 1 or 2 and never calls process.exit. */
export async function triggerDev(argv: readonly string[], deps: TriggerDeps): Promise<number> {
  const args = parseArgs(argv);
  if ("usageError" in args) {
    deps.print(`Error: ${args.usageError}`);
    deps.print(USAGE);
    return 2;
  }
  try {
    await checkAccount(deps);
    deps.print(`Account ${DEV_TARGET.accountId} · stack ${DEV_TARGET.stackName} · ${DEV_TARGET.region}`);
    const resources = await findResources(deps);

    // One clock read: the payload is this instant in whole seconds, and the log window starts from the untruncated
    // instant minus the skew allowance.
    const invokedAt = deps.now();
    const payload = invokePayload(invokedAt);
    deps.print(`Invoking ${resources.orchestratorFunction} with ${payload}`);
    const outcome = await invokeOrchestrator(deps, resources.orchestratorFunction, payload);
    if ("failure" in outcome) {
      deps.print(`Error: ${outcome.failure}`);
      deps.print("Result: FAILED (exit 1)");
      return 1;
    }
    deps.print(`courtsQueued: ${outcome.courtsQueued}`);

    deps.print(`Waiting ${args.waitSeconds} s for the workers…`);
    await deps.sleep(args.waitSeconds * 1000);

    const observed = await observe(
      deps,
      resources,
      outcome.courtsQueued,
      scheduledTimeFor(invokedAt),
      invokedAt.getTime() - LOG_SKEW_ALLOWANCE_MS,
    );
    const summary = summarise(observed);
    for (const line of summary.lines) deps.print(line);
    return summary.exitCode;
  } catch (error) {
    deps.print(`Error: ${error instanceof Error ? error.message : String(error)}`);
    deps.print("Result: could not run or check (exit 2)");
    return 2;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Real dependencies
// ---------------------------------------------------------------------------------------------------------------

/** The real CommandRunner: no shell, inherited environment plus AWS_PAGER="" so the CLI never opens a pager. */
export const spawnRunner: CommandRunner = (command, args) =>
  new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let settled = false;
    const settle = (result: CommandResult): void => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    const child = spawn(command, [...args], {
      shell: false,
      env: { ...process.env, AWS_PAGER: "" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
    // A missing `aws` (ENOENT) or any other spawn failure is reported like a shell would: exit code 127.
    child.on("error", (error) => settle({ exitCode: 127, stdout, stderr: `${stderr}${error.message}` }));
    // A signal-killed child has no exit code; report it as a failure.
    child.on("close", (code) => settle({ exitCode: code ?? 1, stdout, stderr }));
  });

export function defaultDeps(): TriggerDeps {
  return {
    run: spawnRunner,
    now: () => new Date(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    print: (line) => {
      process.stdout.write(`${line}\n`);
    },
    responseFile: {
      // A fresh private folder per run; `remove` deletes that folder, which only ever holds the response file.
      create: () => path.join(mkdtempSync(path.join(os.tmpdir(), "trigger-dev-")), "response.json"),
      read: (file) => readFileSync(file, "utf8"),
      remove: (file) => rmSync(path.dirname(file), { recursive: true, force: true }),
    },
  };
}

// Only run when executed as the entry script, so tests can import the module without starting a run (as verify.ts).
if (require.main === module) {
  triggerDev(process.argv.slice(2), defaultDeps()).then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = 2;
    },
  );
}
