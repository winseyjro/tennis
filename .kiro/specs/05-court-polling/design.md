# Design Document: 05-court-polling

## Overview

S05 turns S02's polling skeleton into the finished polling path. After S05:

1. **Schedules.** A second EventBridge Scheduler schedule, `ReleaseWindow`, fires at 22:00, 22:05, 22:15, 22:30 and
   22:45 London time, next to S02's `Every15Minutes`. Together they make 69 runs a day with no minute run twice.
2. **Catalogue.** `COURTS` holds three Better courts. `tufnell-park-tennis` joins `highbury-tennis` and
   `tennis-court-outdoor`. A Court_Limit of 8 lives in `backend/src/config/courtLimit.ts`, and a unit test fails when
   the catalogue is larger.
3. **Worker use case.** `CheckCourtAvailability` starts all 7 date fetches at once, then for each date reads the stored
   court-day (AP-01), diffs it, saves new or changed slots (AP-02) and closes vanished open slots (AP-03). A failure on
   one date no longer stops the others. When any date fails, the use case finishes every date and then throws
   `CourtCheckError`, which names the failed dates and the counts of the work that succeeded.
4. **Worker handler.** The handler skips a court-check record whose SQS `SentTimestamp` is more than 15 minutes old,
   and logs `court check skipped`. A record with a missing or malformed `SentTimestamp` fails. `court checked` gains
   `slotsClosed`, and `court check failed` gains `failedDates` for a `CourtCheckError`.
5. **Queue timing.** The worker timeout drops from 180 s to 30 s, and the court-check visibility timeout from 1,080 s
   to 180 s. `maxReceiveCount` 5 and the 1-hour retention stay. A message that fails on every receive now reaches
   `CourtCheckDlq` at about 15 minutes, which fixes S02 D29.
6. **IAM.** The worker gains `dynamodb:UpdateItem` on the CourtAvailability table, in the same statement as `Query`
   and `PutItem`.
7. **Evidence and docs.** The dev trigger prints `slotsClosed` and `court check skipped` lines. The user deploys both
   dev stacks and collects the R14 evidence. The architecture docs, README and plan are updated at close-out.

Nothing in the Stateful stacks changes. No Lambda, queue, table, role or event source mapping is added.

## Scope

- **Infrastructure (`NotificationEngine`):** `ReleaseWindow` schedule; worker timeout 30 s; court-check queue
  visibility 180 s; `dynamodb:UpdateItem` on the worker; `AwsSolutions-SQS3` reason naming both schedules.
- **Domain data:** `tufnell-park-tennis` in `courts.ts`.
- **Config:** `backend/src/config/courtLimit.ts` with `COURT_LIMIT = 8`.
- **Application:** `CheckCourtAvailability` rewritten for parallel dates, AP-03, per-date failure isolation,
  `slotsClosed` and `CourtCheckError`. `SlotRepository`'s doc comment loses its pre-S04 sentence.
- **Entrypoints:** `createWorkerHandler` gains a `Clock`, the stale check, the `SentTimestamp` check, and the new log
  fields. `worker.ts` passes the clock from the composition module.
- **Composition:** `checkCourtAvailability.ts` exports `workerClock`, the one clock shared by the use case and the
  handler.
- **Test support:** `FakeBookingProvider` gains a way to hold fetches (new option, existing behaviour unchanged). A
  recorded Better response for `tufnell-park-tennis`.
- **Scripts:** `scripts/trigger-dev.ts` reads and prints `court check skipped` lines and `slotsClosed`.
- **Deploy (user-run):** `TennisDev-Stateful` and `TennisDev-App` after `npm run build` and `npm run verify`.
- **Close-out:** INFRASTRUCTURE.md, SOFTWARE_ARCHITECTURE.md, DATA_MODEL.md, README.md, SPEC_IMPLEMENTATION_PLAN.md.

## Out of scope

- **ClubSpark** (Q4, D4). No ClubSpark adapter, court or `BookingSystem` value.
- **Alarms** on `CourtCheckDlq` and the other failure queues: S08 (Monitoring).
- **Notifier, user-notification queue, stream-handler changes:** S06. The stream handler keeps logging `slot opened`.
- **Prod deploy:** the user decides when; this spec names only the dev stacks (R14.9).
- **Root `SPEC.md` and `ARCHITECTURE.md`** (Q9): S00 rewrites them. Their content already matches S05 (SPEC.md FR1
  lists the three Islington activities, 15-minute polling and the 22:00 and 22:05 polls).
- **Rate limiting or backoff towards Better.** The load per run is recorded (Cost), not throttled.
- **Any change to the Better client's behaviour** (R13.5). Only its comment about the worker's 180 s timeout is
  updated, because that number changes.

## Must not change

| Item | Rule | How it's checked |
|---|---|---|
| Stateful stacks | No resource, output or property change (R13.2) | Stateful_Snapshots unchanged; `cdk diff` shows no `TennisDev-Stateful` change (Q10: any change is a stop) |
| Port interfaces | Unchanged apart from the `SlotRepository` doc comment (R13.3, R5.8) | `git diff -- backend/src/application/ports` shows only that comment |
| Domain | Only `courts/courts.ts` changes; `BookingSystem` stays `"better"` (R13.4) | `git diff -- backend/src/domain` |
| Better client | Request, timeout, 422 rule and errors unchanged (R13.5) | `BetterApiClient.test.ts` unchanged and passing |
| Stream handler | Code and event source mapping unchanged (R13.6) | `createStreamHandler.test.ts`, `NotificationEngine.test.ts` R12.5 case |
| Dependencies | None added (R13.7) | `package.json` diffs |
| Fakes | Existing behaviour unchanged; new options only (R13.8) | `recordingFakes.test.ts`, contract runs on the fakes |
| S02–S04 tests | Pass with unchanged names and expectations except the cases R13.9 lists | Test diff review |
| App snapshots | Differ only in the listed resources and `S3Key` (R13.10) | Snapshot diff review |
| Legacy stack | Not deployed or edited (R13.11) | `git diff --stat -- legacy/` |
| `legacy/`, `har/`, `docs/reference/`, root `SPEC.md`, `ARCHITECTURE.md` | Untouched (R13.1) | `git diff --stat` |

## References

- [requirements.md](./requirements.md): R1–R15, and the Q1–Q11 answers they encode.
- [INFRASTRUCTURE.md](../../../docs/architecture/INFRASTRUCTURE.md): §5 (worker timeout), §6.4 (schedules, queues,
  D29 problem, Better load, worker cost flag), §7 (worker grants), §10 (deploy workflow and notes), §11 (cost).
- [SOFTWARE_ARCHITECTURE.md](../../../docs/architecture/SOFTWARE_ARCHITECTURE.md): §5.1 and §5.2 (use cases, the
  `Pick` types), §6.4 (sketch), §7 (entry files, factories, logging), §9 (testing).
- [DATA_MODEL.md](../../../docs/architecture/DATA_MODEL.md): §4 AP-01, AP-02, AP-03 and the polling sequence.
- [SPEC_IMPLEMENTATION_PLAN.md](../../../docs/development/SPEC_IMPLEMENTATION_PLAN.md): S05 entry; S02, S03 and S04
  scope changes and hand-offs.
- [02-walking-skeleton design](../02-walking-skeleton/design.md): D7 (message body), D8 (entry files), D29 (DLQ
  timing), D30 (no AP-03), D31 (failure log line), D32 (unreleased date), D33 (second court), D34 (dev trigger).
- [03-domain-model design](../03-domain-model/design.md): D13 and D14 (`Pick` without `close`, `toClose` ignored).
- [04-persistence-adapters design](../04-persistence-adapters/design.md): `DynamoSlotRepository.close` (AP-03), and
  this document's format.
- AWS: [Lambda SQS event source configuration](https://docs.aws.amazon.com/lambda/latest/dg/services-sqs-configure.html)
  recommends `maxReceiveCount` of at least 5; [Lambda SQS retries](https://repost.aws/knowledge-center/lambda-retrying-valid-sqs-messages)
  recommends a visibility timeout of at least 6 × the function timeout; [SQS dead-letter queues](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-dead-letter-queues.html)
  and the [DLQ knowledge-center article](https://repost.aws/knowledge-center/sqs-dead-letter-queue) say SQS moves a
  message to the DLQ once its receive count exceeds `maxReceiveCount`. (Paraphrased.)
- AWS: [Lambda log-level filtering](https://docs.aws.amazon.com/lambda/latest/dg/monitoring-cloudwatchlogs-log-level.html)
  maps a `report` system event to INFO when its status is success and to WARN otherwise, and sends only events at or
  above the function's system log level; [Lambda function metrics](https://docs.aws.amazon.com/lambda/latest/dg/monitoring-metrics-types.html)
  list `Duration` in the `AWS/Lambda` namespace, in milliseconds, by `FunctionName`. (Paraphrased; D27.)

## Confirmed facts

Checked in the repository on branch `spec/05-court-polling` (main at `e6de957`).

- **Use case.** `CheckCourtAvailability` loops over the 7 dates one after another, takes
  `Pick<SlotRepository, "listForCourtDay" | "save">`, ignores `diff.toClose`, and lets the first error stop the check.
  Its result is `{ courtId, dates, slotsFetched, slotsWritten }`. Writes for one date already run in parallel.
- **Detector.** `SlotChangeDetector.diff` returns `toWrite` (fetched slots that are new or differ in `isOpen`, `spaces`
  or `costPence`) and `toClose` (stored open slots with no fetched slot of the same `SlotId`, as the stored
  instances). It throws `ValidationError` if either list repeats a `SlotId`.
- **AP-03 exists.** `DynamoSlotRepository.close` (S04) is a conditional `UpdateItem` returning `false` on a failed
  guard. `InMemorySlotRepository.close` records every call in `closes`, with the boolean it returned.
- **Fake provider.** `FakeBookingProvider` records each call synchronously, answers from `respond`/`failOn`, and has no
  way to keep a fetch pending, so it can't show that all 7 fetches start before one completes.
- **Catalogue.** `COURTS` holds `highbury-tennis` and `tennis-court-outdoor`. `docs/reference/COURT_CONFIGURATION.md`
  and the legacy config list `tufnell-park-tennis` (Tufnell Park Tennis) at venue `islington-tennis-centre`.
  `backend/src/config/` holds only `env.ts`. The layer rules forbid `domain → config`; nothing forbids tests
  importing `config/`.
- **Worker handler.** `createWorkerHandler({ checkCourt, logger })` reads only `record.body`, logs `court checked` with
  four fields and `court check failed` with `messageId` and `error`, and runs records with
  `processInParallel: false`. It has no clock.
- **Entry-file rules.** `entrypoint-layout.test.ts` allows `worker.ts` to import only its factory,
  `composition/checkCourtAvailability` and `entrypoints/shared/observability`, with one `export const handler = …`
  statement. Factories may not import `composition/`, `config/` or `adapters/`. So the handler's clock must come
  through the composition module (D15), and the Stale_Age constant can't live in `config/` (D16).
- **Fixture time.** `sqs-court-check.json` has `SentTimestamp` `1798365600000`, which is 2026-12-27T10:00:00Z.
- **Infrastructure.** Worker timeout 180 s; `CourtCheckQueue` visibility 1,080 s, retention 1 h, `maxReceiveCount` 5;
  worker grant `Query` and `PutItem`; one schedule; the `AwsSolutions-SQS3` reason on `ScheduleDlq` names only
  `Every15Minutes`. The scheduler-role acknowledgement is added after the schedule, because the role's policy exists
  only once a schedule has bound its target.
- **Tests that assume one schedule.** In `NotificationEngine.test.ts`, the `R1.1–R1.3 Every15Minutes schedule`
  block's `beforeAll` expects exactly one `AWS::Scheduler::Schedule`, and its case "is the Every15Minutes schedule"
  expects the list of schedules to be exactly `[Every15Minutes]`. Both fail once `ReleaseWindow` exists.
- **Resource-type list.** `app.test.ts` compares a sorted list with one entry per resource, so one more schedule
  adds one `AWS::Scheduler::Schedule` entry to the App list.
- **Better client.** 10 s timeout per request; a 422 with a non-empty `errors.date` returns `[]` (S02 D32). Its
  comment says the timeout is "well inside the Worker's 180 s for 7 dates".
- **Dev trigger.** `WORKER_PATTERN` is `{ $.message = "court checked" || $.message = "court check failed" }`, and
  `scripts/test/trigger-dev.test.ts` asserts that exact pattern. The checked line prints `slotsFetched` and
  `slotsWritten`. A `court check failed` line or a non-empty failure queue gives exit 1.
- **Log levels.** `TennisFunction` sets the JSON log format, `applicationLogLevelV2: INFO` and
  `systemLogLevelV2: WARN` for every function. A successful invocation's `report` event is INFO, so Lambda doesn't
  write its `platform.report` record; only an invocation that errors or times out writes one. INFRASTRUCTURE.md §10
  says Lambda writes each invocation's report as a `platform.report` record, which is wrong for these functions (D27).
- **Untracked file.** `better-d7.json` at the repository root holds a Better 422 body. It isn't part of this spec and
  is left alone.

## Architecture

### Polling path after S05

```mermaid
flowchart LR
    E15["Every15Minutes<br/>cron(0/15 7-21,23 * * ? *)"] --> O
    RW["ReleaseWindow<br/>cron(0,5,15,30,45 22 * * ? *)"] --> O
    E15 -. failed invoke .-> SDLQ[ScheduleDlq]
    RW -. failed invoke .-> SDLQ
    O["orchestrator λ<br/>QueueCourtChecks"] -->|"3 × { courtId }"| Q["CourtCheckQueue<br/>visibility 180 s, retention 1 h"]
    Q -->|"batch 1, maxConcurrency 2"| W["worker λ (30 s)<br/>stale check → CheckCourtAvailability"]
    Q -. "6th receive" .-> CDLQ[CourtCheckDlq]
    W -->|"7 dates in parallel"| B[(Better /v2/times)]
    W -->|"AP-01 Query · AP-02 PutItem · AP-03 UpdateItem"| CA[(CourtAvailability)]
    CA --> S["stream λ (unchanged)"]
```

### One court check

```mermaid
sequenceDiagram
    participant W as worker handler
    participant U as CheckCourtAvailability
    participant P as BookingProvider
    participant R as SlotRepository
    W->>W: SentTimestamp valid? age ≤ 15 min?
    W->>U: execute(courtId)
    U->>U: catalogue.get(courtId), dates = today..today+6
    par each of the 7 dates (all fetches start together)
        U->>P: fetchAvailability(court, date)
        P-->>U: open slots (422 date error → [])
        U->>R: listForCourtDay (AP-01), after that date's fetch
        U->>U: diff(stored, fetched)
        par every listed write
            U->>R: save (AP-02) for each toWrite
            U->>R: close (AP-03) for each toClose
        end
    end
    alt every date succeeded
        U-->>W: { courtId, dates, slotsFetched, slotsWritten, slotsClosed }
        W->>W: info "court checked"
    else one or more dates failed
        U-->>W: throws CourtCheckError (after every date finished)
        W->>W: error "court check failed" with failedDates, record fails
    end
```

### Worker record handling

```mermaid
flowchart TD
    A[SQS record] --> B{SentTimestamp present<br/>and decimal digits?}
    B -- no --> F1["error: court check failed<br/>(ValidationError naming SentTimestamp)<br/>record in batchItemFailures"]
    B -- yes --> C{"clock.now() − SentTimestamp<br/>> 900,000 ms?"}
    C -- yes --> S["warn: court check skipped<br/>record succeeds, SQS deletes it"]
    C -- "no (incl. = 900,000 or negative)" --> D{body is a valid<br/>CourtCheckMessage?}
    D -- no --> F2["error: court check failed<br/>record in batchItemFailures"]
    D -- yes --> E[CheckCourtAvailability.execute]
    E -- result --> OK["info: court checked"]
    E -- CourtCheckError --> F3["error: court check failed + failedDates"]
    E -- other error --> F4["error: court check failed"]
```

### Court-check queue timeline (Q1, D2)

A message whose check fails every time, for example one naming a court that isn't in the catalogue:

| Event | Time after send | Receive count | Message_Age at receive | What happens |
|---|---|---|---|---|
| Receive 1 | ~0 min | 1 | fresh | Worker fails within 30 s; message hidden until 3 min |
| Receive 2 | ~3 min | 2 | fresh | Fails again |
| Receive 3 | ~6 min | 3 | fresh | Fails again |
| Receive 4 | ~9 min | 4 | fresh | Fails again |
| Receive 5 | ~12 min | 5 | ≤ 12.5 min, below the 15 min Stale_Age | Fails again; the 5th `court check failed` line |
| Next receive | ~15 min | would be 6 | n/a | SQS moves it to `CourtCheckDlq` instead of delivering it |
| Retention | 60 min | n/a | n/a | Never reached for a failing message |

The rules behind the numbers (R9.1–R9.4): 180 s ≥ 6 × 30 s; (5 − 1) × 180 s = 720 s < 900 s, so the 5th receive is
fresh and runs the check instead of being skipped (a skip would succeed and delete the message, hiding the failure);
retention 3,600 s > 5 × 180 s = 900 s. Each receive can start a little late (poller delay, the 2-worker cap), and the
3-minute margin between the 5th receive and the Stale_Age covers that.

## Components and Interfaces

### `CheckCourtAvailability` (rewritten)

```ts
// backend/src/application/use-cases/CheckCourtAvailability.ts

/** The work that succeeded, summed over the 7 dates. */
export interface CourtCheckCounts {
  readonly slotsFetched: number; // open slots returned by every fetch that succeeded
  readonly slotsWritten: number; // AP-02 calls that resolved
  readonly slotsClosed: number;  // AP-03 calls that resolved true
}

export interface CheckCourtAvailabilityResult extends CourtCheckCounts {
  readonly courtId: string;
  readonly dates: readonly string[]; // the 7 Check_Dates, YYYY-MM-DD, in date order
}

export interface FailedDate {
  readonly date: string; // YYYY-MM-DD
  readonly error: Error; // the first error raised for that date (D6)
}

/** Thrown after every date has finished when at least one date failed (R6.4). */
export class CourtCheckError extends Error {
  override readonly name: string = "CourtCheckError";
  constructor(
    readonly courtId: string,
    readonly dates: readonly string[],
    readonly failedDates: readonly FailedDate[], // in date order
    readonly counts: CourtCheckCounts,
  );
}

export class CheckCourtAvailability {
  constructor(
    catalogue: CourtCatalogue,
    providers: BookingProviders,
    slots: Pick<SlotRepository, "listForCourtDay" | "save" | "close">, // R5.4
    clock: Clock,
    detector?: SlotChangeDetector,
  );
  /** ValidationError for an unknown court, before any call (R6.5). CourtCheckError if any date failed. */
  execute(courtId: CourtId): Promise<CheckCourtAvailabilityResult>;
}
```

`CourtCheckError.message` names the court, the number of failed dates and each failed date with its error's name and
message, for example `Court check for highbury-tennis failed on 2 of 7 dates: 2026-12-29 BetterApiError: Better
times for … HTTP 503; 2027-01-02 Error: DynamoDB throttled`. The class lives next to the use case, because it is
the use case's result type for a partial failure; `domain/` can't change (R13.4).

### `SlotRepository` doc comment (R5.8)

The sentence "Until S04 implements AP-03 and AP-06 in DynamoDB, the deployed adapter and the worker's use case depend
only on `Pick<SlotRepository, "listForCourtDay" | "save">` (S03 D13)" is replaced by one saying which use case takes
which methods: `CheckCourtAvailability` takes AP-01, AP-02 and AP-03, and `NotifyUser` takes AP-06. No signature
changes.

### Worker handler (`createWorkerHandler`)

```ts
// backend/src/entrypoints/engine/createWorkerHandler.ts

/** A court check older than one polling cycle is stale: the next run has already queued a fresh one (R8). */
export const STALE_AGE_MS: number = 900_000;

export interface WorkerHandlerDeps {
  readonly checkCourt: Pick<CheckCourtAvailability, "execute">;
  readonly clock: Clock;     // new (R8.4)
  readonly logger: LogSink;
}
```

Per record, in this order (D17):

1. Read `record.attributes.SentTimestamp`. If it is missing or doesn't match `^\d+$`, throw
   `ValidationError("SQS record has no valid SentTimestamp attribute: …")` (R8.3).
2. `ageMs = clock.now().getTime() − Number(SentTimestamp)`, read once per record. If `ageMs > STALE_AGE_MS`, log
   `court check skipped` at warn level and return, so the record succeeds and SQS deletes it (R8.1). Equal to
   900,000 or negative is fresh (R8.2).
3. Parse the body as today (R7.4).
4. Run the use case and log `court checked` with `slotsClosed` added (R7.2).
5. Any error from steps 1, 3 or 4 is logged as `court check failed` and rethrown, so Powertools reports the record in
   `batchItemFailures` (R7.3, R7.4, R8.3). For a `CourtCheckError` the line also carries `failedDates`.

`processInParallel: false` stays (R7.5), and so does the new `BatchProcessor` per invocation.

### Worker entry and composition (D15)

```ts
// backend/src/composition/checkCourtAvailability.ts
/** The one clock for the worker: the use case's write times and the handler's message ages read the same source. */
export const workerClock: Clock = systemClock;
export function buildCheckCourtAvailability(env?: WorkerEnv): CheckCourtAvailability; // passes workerClock

// backend/src/entrypoints/engine/worker.ts
export const handler: WorkerHandler = createWorkerHandler({
  checkCourt: buildCheckCourtAvailability(),
  clock: workerClock,
  logger,
});
```

The entry still imports only its factory, its composition module and the logger, so `entrypoint-layout.test.ts` holds
unchanged.

### Court catalogue and limit

```ts
// backend/src/domain/courts/courts.ts: third entry
{
  id: CourtId.of("tufnell-park-tennis"),
  displayName: "Tufnell Park Tennis", // as in docs/reference/COURT_CONFIGURATION.md
  venue: { system: "better", venueSlug: "islington-tennis-centre", activitySlug: "tufnell-park-tennis" },
}

// backend/src/config/courtLimit.ts
/** The most courts COURTS may hold before the worker cost estimate is redone (INFRASTRUCTURE.md §6.4). */
export const COURT_LIMIT: number = 8;
```

`backend/test/unit/config/courtLimit.test.ts` asserts `COURTS.length <= COURT_LIMIT` through a small test helper,
`courtLimitProblem(size, limit)`, that returns `"COURTS holds 9 courts, more than COURT_LIMIT 8: redo the worker cost
estimate (INFRASTRUCTURE.md §6.4) before raising the limit"` or `undefined`. The test fails with that message, and a
second case calls the helper with 9 and 8 to show the failing path names both numbers (R2.4). Nothing at runtime
reads `COURT_LIMIT` (D5).

### `FakeBookingProvider` (new option)

```ts
export interface FakeBookingProviderOptions {
  readonly journal?: string[];
  /** When true, every fetch stays pending until release(date) or releaseAll(). Calls are still recorded at call time. */
  readonly hold?: boolean;
}
// new methods
release(date: string): void;   // settles that date's pending fetch with its response or failure
releaseAll(): void;
```

Without `hold`, the fake behaves exactly as now (R13.8).

### `NotificationEngine` changes

```ts
const worker = new TennisFunction(this, "Worker", {
  entry: entry("engine/worker"),
  // 7 parallel fetches, each with Better's 10 s client timeout, plus DynamoDB writes (D2).
  timeout: Duration.seconds(30),
  environment: { COURT_AVAILABILITY_TABLE: table.tableName },
});

const courtCheckQueue = this.queue("CourtCheckQueue", {
  visibilityTimeout: Duration.seconds(180), // 6 × worker timeout; (5 − 1) × 180 s < the worker's 15 min Stale_Age
  retentionPeriod: Duration.hours(1),       // > 5 × 180 s, so a failing message reaches the DLQ first
  deadLetterQueue: { queue: courtCheckDlq, maxReceiveCount: 5 },
});

table.grant(worker.fn, "dynamodb:Query", "dynamodb:PutItem", "dynamodb:UpdateItem"); // AP-01, AP-02, AP-03

// One target definition for both schedules, so they can't drift apart (D19).
const orchestratorTarget = (): LambdaInvoke => new LambdaInvoke(orchestrator.fn, {
  role: schedulerRole,
  retryAttempts: 2,
  maxEventAge: Duration.minutes(10),
  deadLetterQueue: scheduleDlq,
  input: ScheduleTargetInput.fromObject({ scheduledTime: ContextAttribute.scheduledTime }),
});
new Schedule(this, "Every15Minutes", { schedule: /* unchanged */, target: orchestratorTarget() });
new Schedule(this, "ReleaseWindow", {
  // 22:00 London is Better's release time for the next day; 22:05 catches a late release.
  schedule: ScheduleExpression.cron({ minute: "0,5,15,30,45", hour: "22", timeZone: TimeZone.EUROPE_LONDON }),
  target: orchestratorTarget(),
});
// The scheduler-role IAM5 acknowledgement stays after the last schedule.
```

Both targets add the same two grants to `schedulerRole`. CDK merges identical statements, so the role keeps exactly
the two statements the S02 test asserts. If a synth shows duplicates, the fallback is one shared `LambdaInvoke`
instance for both schedules, which INFRASTRUCTURE.md §6.4's sketch already uses.

### Dev trigger (`scripts/trigger-dev.ts`)

- `WORKER_PATTERN` gains `|| $.message = "court check skipped"`.
- `court checked` prints `slotsFetched N  slotsWritten N  slotsClosed N`.
- `court check skipped` prints `Worker        court check skipped  messageId <id>  messageAge <n> s`. It is a worker
  line for the `courtsQueued` comparison, and it doesn't fail the run (R12.2, R12.3).
- Exit codes, the account and region checks, the resource table and every other line stay as they are.

## Data Models

### Log lines

| Message | Level | Attributes | Since |
|---|---|---|---|
| `court checks queued` | info | `scheduledTime`, `courtsQueued` | S02, unchanged |
| `court checked` | info | `courtId`, `dates` (7), `slotsFetched`, `slotsWritten`, `slotsClosed` | `slotsClosed` new |
| `court check skipped` | warn | `messageId`, `sentTimestamp` (the attribute string), `messageAgeSeconds` (⌊age / 1000⌋) | new |
| `court check failed` | error | `messageId`, `error` (Error: name, message, stack); for a `CourtCheckError` also `failedDates`: `[{ date, error: { name, message } }]` in date order | `failedDates` new |

`failedDates` holds plain `{ name, message }` objects rather than Error instances, so the line's shape doesn't depend
on how Powertools serialises Errors nested in arrays, and its size stays bounded (no stacks per date).

### Use-case result and error

As in Components. `slotsFetched` counts the slots of every successful fetch, including dates whose later step failed,
because the fetch itself is work that succeeded (R6.4, D6).

### SQS record fields read

| Field | Use |
|---|---|
| `messageId` | Log lines; Powertools' `itemIdentifier` |
| `attributes.SentTimestamp` | Message_Age (R8). Epoch milliseconds as a decimal string. |
| `body` | `CourtCheckMessage` `{ courtId }`, unchanged (S02 D7) |

### Court catalogue

| Order | ID | Display name | Venue slug | Activity slug |
|---|---|---|---|---|
| 1 | `highbury-tennis` | Highbury Fields Tennis | `islington-tennis-centre` | `highbury-tennis` |
| 2 | `tennis-court-outdoor` | Islington Outdoor Tennis | `islington-tennis-centre` | `tennis-court-outdoor` |
| 3 | `tufnell-park-tennis` | Tufnell Park Tennis | `islington-tennis-centre` | `tufnell-park-tennis` |

### Recorded fixture

`backend/test/fixtures/better/times-tufnell-park-tennis-<YYYY-MM-DD>.json`, the body of one
`GET https://better-admin.org.uk/api/activities/venue/islington-tennis-centre/activity/tufnell-park-tennis/v2/times?date=<YYYY-MM-DD>`
with the client's headers, stored as returned. `<YYYY-MM-DD>` is the requested date, which is also the date of every
entry (the client rejects entries for other dates). The capture date goes in `betterFixtures.ts`'s doc comment. The
body holds at least one bookable entry (R11.1); it is the first of up to 3 responses, for today + 1, + 2 and + 3,
that does (D25).

### Infrastructure values

| Setting | Before (S02) | After (S05) | Requirement |
|---|---|---|---|
| Worker timeout | 180 s | 30 s | R10.1 |
| `CourtCheckQueue` visibility | 1,080 s | 180 s | R9.1, R9.3 |
| `CourtCheckQueue` retention | 1 h | 1 h | R9.4 |
| `maxReceiveCount` | 5 | 5 | R9.2 |
| `CourtCheckDlq` retention | 14 days | 14 days | R9.5 |
| Worker DynamoDB actions | `Query`, `PutItem` | `Query`, `PutItem`, `UpdateItem` | R10.3 |
| Schedules | `Every15Minutes` | + `ReleaseWindow` | R1.1–R1.3 |
| Worker mapping | batch 1, partial failures, `maxConcurrency` 2 | unchanged | R10.2 |

## Key Algorithms

### `CheckCourtAvailability.execute`

```
execute(courtId):
    court    ← catalogue.get(courtId)                       # ValidationError before any call (R6.5)
    provider ← providers.forCourt(court)
    dates    ← LondonDate.today(clock.now()).next(7)        # computed once (R3.1)
    # map() calls checkDate for every date synchronously, and each checkDate starts its fetch before its first
    # await, so all 7 fetches are in flight before any completes (R3.1). checkDate never rejects.
    outcomes ← await Promise.all(dates.map(checkDate))      # outcomes[i] belongs to dates[i] (R3.4)
    counts   ← sum of slotsFetched, slotsWritten, slotsClosed over outcomes
    failed   ← [{ date, error } for outcomes with an error], in date order
    if failed is not empty: throw CourtCheckError(court.id, dates, failed, counts)   # after every date (R6.4)
    return { courtId, dates, ...counts }

checkDate(date):
    try fetched ← await provider.fetchAvailability(court, date)          # 422 date error → [] (R3.5)
    catch e: return { slotsFetched 0, slotsWritten 0, slotsClosed 0, error e }
    try
        stored ← await slots.listForCourtDay(court.id, date)             # after this date's fetch (R3.2)
        diff   ← detector.diff(stored, fetched)
    catch e: return { slotsFetched |fetched|, 0, 0, error e }            # no AP-02/AP-03 for this date (R6.2)
    at       ← clock.now()
    settled  ← await Promise.allSettled([save(s, at) for s in diff.toWrite] ++ [close(s.id, at) for s in diff.toClose])
    written  ← fulfilled saves
    closed   ← fulfilled closes whose value is true                      # false: lost a race, not an error (R5.3)
    error    ← first rejected reason in call order (saves, then closes), or none   (R6.3, D13)
    return { slotsFetched |fetched|, written, closed, error }
```

A thrown value that isn't an `Error` is wrapped in one (`new Error(String(value))`), as the worker handler already
does, so `FailedDate.error` always has a name and message.

### Stale check

```
handleRecord(record):
    raw ← record.attributes.SentTimestamp
    if raw is not a string matching ^\d+$: throw ValidationError naming SentTimestamp     (R8.3)
    ageMs ← clock.now().getTime() − Number(raw)
    if ageMs > 900_000: warn "court check skipped" { messageId, sentTimestamp: raw, messageAgeSeconds ⌊ageMs/1000⌋ }
                        return                                                            (R8.1)
    … body, use case, logs as before                                                      (R8.2, R7)
```

A digit string too large for exact `Number` conversion still converts to a huge finite number, which gives a negative
age, so the record is processed, as R8.2 requires for a negative Message_Age.

## Decisions

The first eleven record the answers to requirements Q1–Q11. D12–D24 were made while designing. D25 and D26 record
the answers to the design questions NQ1 and NQ2; the answer to NQ3 accepted D20 as written. D27 records your change
to how R14.4 measures worker durations.

| ID | Decision | Why |
|---|---|---|
| D1 | **(Q1)** Worker timeout 30 s, court-check visibility 180 s, `maxReceiveCount` 5, retention 1 h. A message that keeps failing is received at about 0, 3, 6, 9 and 12 minutes and moves to `CourtCheckDlq` at about 15 minutes (timeline above). This resolves S02 D29. | With parallel dates a check takes about as long as one Better request (10 s client timeout), so 30 s leaves room for a cold start and the writes. 180 s is AWS's 6 × timeout rule. 4 × 180 s = 12 min keeps every receive before the DLQ move inside the 15-minute Stale_Age, so the 5th receive fails visibly instead of being skipped. 1 h retention outlasts 5 × 180 s. `maxReceiveCount` 5 is AWS's recommended minimum. |
| D2 | **(Q2)** A failed date lets the other dates finish. The use case then throws `CourtCheckError`, the record fails, SQS retries it, and after 5 receives it reaches the DLQ. | One bad Better response no longer hides a week of changes (R6). Failing the record keeps the failure visible to SQS and, from S08, to the DLQ alarm. Retries are safe: AP-02 rewrites the same state and AP-03's guard makes a repeated close a no-op. |
| D3 | **(Q3)** `tufnell-park-tennis` joins the catalogue as the third Better court, with the slugs from COURT_CONFIGURATION.md and the legacy config. | SPEC.md FR1 names three Islington activities, and the legacy stack already polls this one at the same venue. |
| D4 | **(Q4)** ClubSpark stays out of scope. `legacy/lambda/src/clubsparkClient.ts` was reviewed and isn't reused (see "ClubSpark review" below). | The plan asks for a review before reuse. The client doesn't fit the port, the layer rules or R13, and no catalogue court uses ClubSpark. |
| D5 | **(Q5)** `COURT_LIMIT = 8` in `backend/src/config/courtLimit.ts`. A unit test fails with a message naming the catalogue size and the limit. Nothing reads it at runtime. | 8 is INFRASTRUCTURE.md §6.4's free-tier estimate. A test stops an oversized catalogue before deploy; a runtime check would instead stop polling for every court in production. |
| D6 | **(Q6)** Message_Age = `clock.now()` − SQS `SentTimestamp`. Stale means more than 900,000 ms. A stale record is logged at warn and succeeds. A missing or malformed `SentTimestamp` fails the record. | `SentTimestamp` is set by SQS when the orchestrator sends, so it survives redeliveries. Succeeding deletes a check the next run has already queued again; failing it would only redeliver it. A record without a usable timestamp can't be judged, so it fails loudly instead of being guessed. |
| D7 | **(Q7)** All 7 dates are fetched in parallel for each court. | A check takes about the slowest date instead of the sum of 7 (SPEC.md: under 20 s). This is what lets D1 shorten the timeouts. The load cap stays at the mapping's `maxConcurrency` 2 (Cost, Risks). |
| D8 | **(Q8)** The `tufnell-park-tennis` fixture is captured by agent-run GETs to the public Better API, not through AWS, after you approve them at task time. D25 sets how many. | Recorded fixtures keep tests off the live API (R11.3). Better's times endpoint is public and needs no credentials. |
| D9 | **(Q9)** Root `SPEC.md` and `ARCHITECTURE.md` are left unchanged. | S00 rewrites them. SPEC.md FR1 already describes what S05 builds. |
| D10 | **(Q10)** You deploy both dev stacks in one `cdk deploy TennisDev-Stateful TennisDev-App` after `npm run build` and `npm run verify`. Any `TennisDev-Stateful` change in `cdk diff` is a stop. | Dev then runs the branch's bundles, as in S04. S05 changes nothing stateful, so a Stateful diff would mean something unexpected changed. |
| D11 | **(Q11)** The dev trigger prints `slotsClosed` and `court check skipped` lines. A skipped line counts as a worker line and doesn't fail the run. | Lets you check S05 in dev without reading logs by hand (R12). A skip is the designed outcome for an old message, not a failure. |
| D12 | Each date runs fetch → AP-01 → diff → writes. A date's AP-02 and AP-03 calls run together with `Promise.allSettled`. The dates are read once from one clock read; each date reads `clock.now()` once for its write time. | `allSettled` lets every listed write run when one fails (R6.3). Reading after the fetch keeps the comparison against the freshest stored state (R3.2). |
| D13 | A failed date reports its first error, in call order (fetch, read, diff, then saves, then closes). `slotsFetched` counts every successful fetch, including dates whose later step failed; `slotsWritten` and `slotsClosed` count only calls that succeeded. | One error per date keeps `CourtCheckError` and its log line short; the record is retried whole, so the other errors are seen again if they persist. Counting the fetch keeps "work that succeeded" literal (R6.4). |
| D14 | `CourtCheckError` is exported from `CheckCourtAvailability.ts` and has `name` `"CourtCheckError"`. | It is the use case's partial-failure result. `domain/` can't change (R13.4). The worker logs `error.name` (R6.4, R7.3). |
| D15 | The worker's clock reaches the handler as `workerClock`, exported from `composition/checkCourtAvailability.ts`, which also passes it to the use case. | `entrypoint-layout.test.ts` lets `worker.ts` import only its factory, its composition module and the logger, and factories can't import adapters. One exported clock keeps both reads on one source with no layout-rule change. |
| D16 | `STALE_AGE_MS = 900_000` is exported from `createWorkerHandler.ts`. `NotificationEngine.test.ts` reads it with the TypeScript parser, as it already reads `WorkerEnv`, to check R9.3. | Factories can't import `config/`, and the port file can't change (R13.3). Parsing the constant means a change on either side fails the infrastructure test. |
| D17 | The handler checks `SentTimestamp`, then age, then the body. A stale record with a bad body is skipped, not failed. | R8.1 says a stale record isn't processed. Checking age first also means an old, malformed message can't cycle to the DLQ after it is already worthless. |
| D18 | `failedDates` in the log line is `[{ date, error: { name, message } }]`. | A fixed, small shape that doesn't depend on how Powertools serialises Errors inside arrays. |
| D19 | `ReleaseWindow` and `Every15Minutes` get their targets from one `orchestratorTarget()` definition, with the existing scheduler role. `ReleaseWindow` keeps the 600 s maximum event age of R1.3, although the 22:00 run's retries could land after 22:05. | One definition keeps the two schedules' role, retry policy, DLQ and input identical (R1.3). Scheduler retries only after a failed invoke, which is rare, and a duplicate run only rewrites the same state. |
| D20 | A date that Better answers with the 422 date error or an empty list closes every stored open slot of that date. | This follows from R3.5 and R5.1 together: zero fetched slots means none are open. Unreleased dates have no stored slots, so in practice this only happens when Better genuinely lists nothing. The stream filter drops closings, and S06's AP-07 check stops a repeat email when the slots reopen. You accepted this (NQ3). |
| D21 | `FakeBookingProvider` gains `hold`, `release(date)` and `releaseAll()`. | R3.1 and R3.4 need fetches that stay pending and complete in a chosen order. Without `hold` the fake behaves as now (R13.8). |
| D22 | S02 tests that assume sequential dates or the four-field result are updated, not deleted: R6.2, R6.3, R6.7 and R6.9 in `CheckCourtAvailability.test.ts`, S02 Property 5, the single-schedule checks in `NotificationEngine.test.ts`, and the dev trigger's worker pattern case. The S03 R24.2 block is removed and replaced by S05 R5.1–R5.3 cases (R5.7). | R13.9 names every one of them, with the worker handler and dev trigger test setup (RI1, applied by D26). |
| D23 | The Better client's comment about the worker's 180 s timeout is updated to 30 s with parallel dates. No code in the client changes. | The comment would otherwise state a wrong number. R13.5 covers behaviour, which is unchanged. |
| D24 | Close-out edits: INFRASTRUCTURE.md §5, §6.4 (schedules as built, queue table, D29 marked resolved, cost flag recomputed from the R14.4 `Duration` Maximums, Better load for 3 courts), §7 (worker `UpdateItem`), §10 (S05 deploy notes, and the `platform.report` bullet corrected as D27 says), §11; SOFTWARE_ARCHITECTURE.md §5.1, §5.2, §6.4, §7 (stale rule, new log fields); DATA_MODEL.md AP-03 as built, the polling sequence (dates in parallel) and the status line; README.md (three courts, 21 Better requests per run, new trigger output); SPEC_IMPLEMENTATION_PLAN.md S05 done with scope changes and hand-offs to S06 and S08. | R15 and the project documentation rule. |
| D25 | **(NQ1)** You approve, once at task time, up to 3 GETs to Better's times endpoint for `tufnell-park-tennis`, for today + 1, + 2 and + 3 (London dates), sent in that order from the agent's machine. The agent stops at the first response holding a bookable entry (`action_to_show.status` `"BOOK"` and `spaces` > 0), keeps that body as the fixture and makes no further request. If none of the 3 holds one, the agent stops and asks. No request goes through AWS. | R11.1 needs a bookable entry, and Tufnell can be fully booked on any one day. Three dates give a good chance of one without repeated approvals, and the cap keeps the load on Better to at most 3 requests. |
| D26 | **(NQ2)** The requirement edits RI1–RI4 are applied to requirements.md: R13.9 names the extra tests that change, R6.4 says "the first error raised for that date", R5.5 names `spaces` and `costPence`, and R11.1 requires a bookable entry, with the requested date in the file name and the capture date in `betterFixtures.ts`'s doc comment. | RI1 lets the tests in D22 change; RI2–RI4 make the wording match D13, the detector and D25. The R11.1 file-name wording follows from D25: the requested date can differ from the capture date. |
| D27 | R14.4's worker durations come from the `AWS/Lambda` `Duration` metric for the worker function, Maximum statistic, 60-second period, over 22:00–22:50 London on the 9.3 evening. Every datapoint must be at most 20,000 ms, 10 s below the 30 s timeout. `TennisFunction` and every log level stay as they are. At close-out, INFRASTRUCTURE.md §10's bullet saying Lambda writes each invocation's report as a `platform.report` record is corrected: at `systemLogLevelV2: WARN` only invocations whose report status isn't success write one. | The functions log system events at WARN, and AWS maps a successful `report` event to INFO, so a `platform.report` filter most likely finds nothing for a healthy run; it would sample only failures and timeouts. The metric is written for every invocation whatever the log level, costs nothing extra, and its per-minute Maximum bounds every run in that minute. 20,000 ms leaves room for one Better request at its 10 s client timeout plus a cold start and the writes (D1), so a breach shows a check is close to the timeout before it reaches it. Raising the system log level instead would add a log record per invocation and change every function's configuration. |

### ClubSpark review (D4)

`legacy/lambda/src/clubsparkClient.ts` (222 lines) and `scripts/investigate-clubspark.ts` were reviewed against the
`BookingProvider` port, the layer rules and R13:

- **Dependency.** It uses `axios` through a module-level instance. The backend has no `axios`, and R13.7 adds no
  dependency. The Better client uses `fetch` with an injected implementation, which the tests rely on (S02 D11).
- **Port shape.** `fetchVenueSessions` returns a whole venue's sessions for a date range, with every court
  (`Resources`) in it. The port is one court, one date, returning `CourtSlot`s. Fitting it needs a new venue-level
  cache or a different port.
- **Validation.** The response is cast to a TypeScript type with no runtime schema. SOFTWARE_ARCHITECTURE.md requires
  external input to be parsed (as `BetterTimesResponse` is with Zod).
- **Domain.** `BookingSystem` is `"better"` and `Court.venue` is `BetterVenue`. A ClubSpark court needs both to change,
  which R13.4 forbids in S05.
- **Catalogue.** No court in `COURTS` uses ClubSpark, so nothing would call an adapter.

Conclusion: a future ClubSpark spec writes a new adapter against the port (with Zod parsing and an injected fetch),
widens `BookingSystem` and `Court.venue`, and reuses only the endpoint knowledge (URL, `Category === 0 &&
Capacity >= 1` as "bookable", costs in pence). The review is recorded in SPEC_IMPLEMENTATION_PLAN.md's S05 scope
changes.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

The properties test `CheckCourtAvailability` and the worker handler with the in-memory fakes. The infrastructure
criteria (R1, R9, R10) are configuration and are checked with CDK assertions instead; R1.4 is checked exhaustively
over all 1,440 minutes of a day, which is stronger than sampling.

Reflection on the prework merged its candidates: R3.1–R3.4 are one scheduling property; R4.1–R4.3, R5.1, R5.2,
R5.5 and R7.1 are one model-based property, since the save and close oracles and the final-state check describe the
same run; R5.3 and R6.1–R6.4 and R6.6 are one failure-isolation property; R8.1–R8.3 are one property over the
`SentTimestamp` and clock.

### Property 1: All fetches start together and each date keeps its order

For any clock instant and any order in which the 7 held fetches are released, `execute` records exactly one fetch for
each of the 7 London dates (computed by an oracle independent of `LondonDate`), each for the catalogue court, before
the first fetch is released; for every date, its AP-01 read comes after its fetch and before every AP-02 and AP-03
call for that date; and the result's `dates` equal the oracle week in date order.

**Validates: Requirements 3.1, 3.2, 3.3, 3.4**

### Property 2: A successful check leaves the repository matching the provider

For any stored slots (for the checked court on and off the Check_Dates, and for another court) and any provider
responses without a repeated `SlotId`, a check with no failure: saves each fetched slot that is new or differs in
`isOpen`, `spaces` or `costPence` exactly once at `clock.now()`, and no other slot; calls `close` exactly once at
`clock.now()` for each stored open slot of a Check_Date with no fetched slot of the same `SlotId`, and for no other
slot; leaves each Check_Date holding every fetched slot open with its fetched `spaces` and `costPence`,
every other stored slot of that court-day closed, and no other slot; leaves every other court-day unchanged; and
returns `slotsFetched`, `slotsWritten` and `slotsClosed` equal to the oracle's counts.

**Validates: Requirements 4.1, 4.2, 4.3, 5.1, 5.2, 5.5, 7.1**

### Property 3: A repeated check changes nothing

For any scenario of Property 2, running the check a second time with the same provider responses and the same clock
makes no AP-02 call and no AP-03 call, and returns `slotsWritten` 0 and `slotsClosed` 0.

**Validates: Requirements 5.6, 4.2**

### Property 4: A failing date doesn't change what happens on the other dates

For any scenario of Property 2, any non-empty set of failing Check_Dates, each failing at a chosen step (fetch, AP-01
read, diff through a repeated fetched `SlotId`, or a chosen non-empty subset of its AP-02 and AP-03 calls), and any
subset of closes that resolve `false`: the AP-02 and AP-03 calls for the other dates are the same as in the run where
no date fails; a date failing at fetch, read or diff gets no AP-02 or AP-03 call; a date failing at a write still
gets every AP-02 and AP-03 call its diff lists; `execute` rejects with a `CourtCheckError` named `CourtCheckError`
whose `courtId` is the court, whose `failedDates` list exactly the failing dates in date order, and whose counts
equal the fetches, saves and true-resolving closes that succeeded; a close resolving `false` is never a failure and
never counted; and when no date fails but some closes resolve `false`, `execute` resolves.

**Validates: Requirements 5.3, 6.1, 6.2, 6.3, 6.4, 6.6**

### Property 5: The worker's outcome for a record follows its `SentTimestamp`

For any SQS record built from the fixture with a valid body, any `SentTimestamp` attribute (absent, any string, or
decimal digits) and any clock instant: if the attribute is absent or not all decimal digits, the record is in
`batchItemFailures`, a `court check failed` error line names `SentTimestamp`, and the use case isn't called; else if
`clock.now() − SentTimestamp` is greater than 900,000 ms, the record isn't in `batchItemFailures`, one
`court check skipped` warn line carries the message ID, the attribute and ⌊age / 1000⌋, and the use case isn't
called; otherwise (including an age of exactly 900,000 ms and negative ages) the use case is called once with the
message's court.

**Validates: Requirements 8.1, 8.2, 8.3**

### Reused properties

S02 Property 5 (`CheckCourtAvailability.property.test.ts`) keeps its name and oracles. Its journal check becomes
per-date (fetch, then read, then that date's writes and closes, with dates in any interleaving), and its expected
result gains `slotsClosed` equal to the closes the fake recorded. S02 Property 8 (`QueueCourtChecks`) and the S02
`BetterProvider` property run unchanged.

## Error Handling

| Scenario | Where | Response | Recovery |
|---|---|---|---|
| Unknown court in the message | Use case, before any call | `ValidationError`; record fails | Retried 4 times, then `CourtCheckDlq` at ~15 min (R14.6) |
| Body not JSON or not a `CourtCheckMessage` | Handler | `ValidationError`; record fails | Same as above |
| `SentTimestamp` missing or not digits | Handler | `ValidationError` naming `SentTimestamp`; record fails | Same as above; SQS always sets it, so this signals a changed event shape |
| Message_Age > 15 min | Handler | warn `court check skipped`; record succeeds | None needed: a newer check is already queued |
| Better 422 date error | Better client | `[]`, not a failure (S02 D32) | None; stored open slots of that date are closed (D20) |
| Better other error, timeout, bad body | Provider fetch for one date | Date fails; other dates finish; `CourtCheckError` | Record retried whole; persistent failure reaches the DLQ |
| AP-01 read fails | One date | Date fails; no AP-02/AP-03 for it | As above |
| Detector rejects a repeated `SlotId` | One date | `ValidationError` as the date's error | As above; a repeated ID in Better's answer would need an adapter fix |
| AP-02 or AP-03 call fails | One date | The date's other writes still run; date fails | As above; writes are idempotent |
| `close` resolves `false` | One slot | Not an error, not counted | None: the slot was already closed or expired |
| Several dates fail | Use case | One `CourtCheckError` after all dates, failed dates in date order | As above |
| Worker exceeds 30 s | Lambda | Invocation times out; record returns after 180 s | Retried; persistent timeouts reach the DLQ |
| Scheduler can't invoke the orchestrator | Scheduler | 2 retries within 600 s, then `ScheduleDlq` | S08 alarm |

## Testing Strategy

### Unit tests (`unit` project, no Docker)

**Use case** (`backend/test/unit/application/use-cases/CheckCourtAvailability.test.ts`):
- S02 cases updated as D22 says. R6.2 becomes "computes the week once and starts all 7 fetches before any completes"
  (held fake). R6.3 checks order within each date. R6.7 is replaced by S05 R6 cases. R6.9 expects `slotsClosed: 0`.
- `S03 R24.2 … ignores toClose until S05` is removed (R5.7).
- New `S05` blocks: R3.4 (reverse release order, dates still in order); R3.5 (empty date with stored open slots
  closes them, no throw); R4.3 (closed stored slot fetched open is saved); R5.1 (vanished open slot closed once at
  `clock.now()`); R5.2 (stored closed slot and fetched slots not closed); R5.3 (close resolving `false` counted as
  neither error nor close); R6.1–R6.4 (a provider failure on date 3, an AP-01 failure on date 2, a save failure and a
  close failure on one date, two failing dates in reverse order: error content and counts); R6.4 "after every date"
  (a held healthy date keeps `execute` pending after another date has failed); R6.5 (unknown court, unchanged).

**Worker handler** (`createWorkerHandler.test.ts`): every existing case passes a `FixedClock` at the fixture's
`SentTimestamp` + 1 s, and `resultFor` gains `slotsClosed`. New cases: R7.2 (`slotsClosed` in the line); R7.3
(`CourtCheckError` gives `failedDates` and a failed record); R7.5 (second record's `execute` isn't called before the
first resolves); R8.1 boundary examples at 900,000 and 900,001 ms; R8.2 negative age; R8.3 missing attribute and
`"abc"`, `""`, `"-1"`, `"1.5"`.

**Catalogue and limit**: `courts.test.ts` expects three courts in order with the Tufnell fields (R2.1, R2.2);
`config/courtLimit.test.ts` (R2.3, R2.4).

**Composition** (`composition/checkCourtAvailability.test.ts`): `workerClock` is `systemClock`, and the built use
case's slot dependency is a `DynamoSlotRepository` (R5.4).

**Better adapter** (`BetterProvider.test.ts`): the Tufnell fixture through an injected fetch gives exactly one open
`CourtSlot` per bookable entry (oracle read straight from the JSON: `action_to_show.status === "BOOK"` and
`spaces > 0`), each with the Tufnell booking URL for the date, and nothing else (R11.2, R11.4). A further case
asserts that the oracle finds at least one bookable entry in the fixture, so R11.2 can't pass on an empty mapping
(R11.1, D25). The S02 global fetch guard keeps tests off the live API (R11.3).

**Fakes** (`backend/test/unit/fakes/recordingFakes.test.ts`): `hold` keeps fetches pending and records them at call
time; `release` settles one date with its response or failure; without `hold` nothing changes.

**Infrastructure** (`infrastructure/test/NotificationEngine.test.ts`, `app.test.ts`, snapshots):
- `FUNCTIONS` worker timeout 30 (R10.1).
- The Every15Minutes block finds its schedule by construct ID, with the same exact property and target checks
  (R1.1). A new ReleaseWindow block checks its exact properties, its target, and that both schedules use the same
  role ARN (R1.2, R1.3). The schedule count is 2.
- R1.4: a small cron-field matcher in the test (`*`, `n`, `a-b`, `a/b`, lists) evaluates both synthesised expressions
  for every minute of the day; the union is the expected 69 times and the intersection is empty.
- Queue: exact `CourtCheckQueue` properties with visibility 180; 6 × timeout; (maxReceiveCount − 1) × visibility <
  `STALE_AGE_MS` parsed from `createWorkerHandler.ts`; retention > maxReceiveCount × visibility; DLQ 14 days
  (R9.1–R9.5).
- Worker statements: X-Ray, one DynamoDB statement with `PutItem`, `Query`, `UpdateItem` on the table ARN and no
  `index/`, and the SQS consume statement (R10.3). Mapping and environment cases unchanged (R10.2, R10.4).
- Scheduler role still exactly two statements; acknowledgements unchanged in number; the `ScheduleDlq` SQS3 reason
  names `Every15Minutes` and `ReleaseWindow` (R1.6).
- `app.test.ts` App resource list gains one `AWS::Scheduler::Schedule` (R10.5). cdk-nag, RequireRetention and synth
  cases unchanged (R10.6). Snapshots regenerated and reviewed against R13.2 and R13.10.

**Dev trigger** (`scripts/test/trigger-dev.test.ts`): the worker pattern includes `court check skipped`; a
`court checked` line prints `slotsClosed`; a skipped line prints its message ID and age, counts towards
`courtsQueued`, and leaves the exit code at 0 (R12.1–R12.3).

### Integration test (`integration` project, DynamoDB Local)

One file, `backend/test/integration/checkCourtAvailability.test.ts`: the real use case with `DynamoSlotRepository` on
a table from `court-availability.json` and a `FakeBookingProvider`. Run 1 stores two open slots; run 2 omits one, and
the raw item shows `available: false` with `updatedAt` = run 2's time and every other attribute unchanged; run 3
returns it again, and the item is open with run 3's time. This checks AP-03 with the real condition expression in the
worker's own sequence.

### Property-based tests

**Library:** fast-check 5 (`import * as fc from "fast-check"`), already a dev dependency. Each property is one test,
in `*.property.test.ts` files next to the example tests, with `numRuns: 100`, tagged with a comment
`Feature: 05-court-polling, Property N: <title>`:

| Property | File |
|---|---|
| 1, 2, 3, 4 | `backend/test/unit/application/use-cases/CheckCourtAvailability.polling.property.test.ts` |
| 5 | `backend/test/unit/entrypoints/engine/createWorkerHandler.property.test.ts` |

Generators: instants from the S02 Property 5 generator (clock changes, London midnight); per-date entries of kinds
new, same, other-state, stored-only, stored-closed; a second court's slots on the same dates and start times; stored
slots on dates outside the week; release permutations with `fc.shuffledSubarray` of the 7 indices; failure plans as
records of date index, step and write subset; `SentTimestamp` as absent, `fc.string()`, digit strings, and digit
strings at `now − 900,000 + δ` for small δ. The oracles use plain loops over the generated data, not
`SlotChangeDetector` or `hasSameStateAs`.

### Coverage

Unchanged. The `domain/` threshold still applies; S05 changes only `courts.ts` there.

### Requirements traceability

| Requirement | Design element | Checked by |
|---|---|---|
| R1 Schedules | `NotificationEngine` `ReleaseWindow`, shared target, SQS3 reason (D19) | NotificationEngine tests, R1.4 enumeration, orchestrator tests (R1.5) |
| R2 Catalogue and limit | `courts.ts`, `config/courtLimit.ts` (D3, D5) | `courts.test.ts`, `courtLimit.test.ts` |
| R3 Parallel dates | `execute` / `checkDate` (D7, D12) | Property 1, R3.4/R3.5 examples |
| R4 Writes | `checkDate` saves (D12) | Property 2, Property 3, R4.3 example |
| R5 Closes | `checkDate` closes, `Pick` with `close`, port comment (D12, D22) | Properties 2–4, R5.1–R5.3 examples, integration test |
| R6 Failure isolation | `checkDate` outcomes, `CourtCheckError` (D2, D13, D14) | Property 4, R6 examples |
| R7 Result and logs | Result type, handler log lines (D18) | Property 2, handler examples |
| R8 Stale messages | Handler stale check, `workerClock`, `STALE_AGE_MS` (D6, D15–D17) | Property 5, handler examples |
| R9 DLQ timing | Queue values (D1) | NotificationEngine queue cases |
| R10 Worker infrastructure | Timeout, grant, unchanged mapping (D1) | NotificationEngine and app tests, nag, synth |
| R11 Tufnell fixture | Fixture with a bookable entry, `BetterProvider` test (D8, D25) | `BetterProvider.test.ts` |
| R12 Dev trigger | `trigger-dev.ts` changes (D11) | `trigger-dev.test.ts` |
| R13 Must not change | "Must not change" table | Diff and snapshot review, existing suites |
| R14 Dev deploy | D10, D27 (R14.4 durations), Deploy evidence below | User-run commands; R14.4 by the `AWS/Lambda` `Duration` Maximum |
| R15 Docs | D24, D27 (INFRASTRUCTURE.md §10 correction) | Review, `npm run verify` |

### Deploy evidence (user-run, R14)

All commands are yours, from `infrastructure/` unless noted, after the agent's `npm run build` and `npm run verify`:

1. `aws-vault exec tennis -- npx cdk diff TennisDev-Stateful TennisDev-App`. Expect no `TennisDev-Stateful` change
   (stop otherwise, D10). In `TennisDev-App`: `[+] AWS::Scheduler::Schedule` (ReleaseWindow), worker `Timeout`,
   `CourtCheckQueue` `VisibilityTimeout`, the worker policy's `dynamodb:UpdateItem`, the `S3Key` of the orchestrator
   and worker (their bundles import `courts.ts` or the changed worker files), and nothing that "requires
   replacement" (R14.1).
2. `aws-vault exec tennis -- npx cdk deploy TennisDev-Stateful TennisDev-App`; the approval prompt lists only the
   worker's `dynamodb:UpdateItem` (R14.2).
3. After 22:45 London: orchestrator lines for 22:00 and 22:05 with `courtsQueued` 3, none for the other 22:xx minutes
   (R14.3), using a `'{ $.message = "court checks queued" }'` filter.
4. The 22:00 run: three `court checked` lines with 7 dates and `slotsClosed`. Then the worker's durations over the
   release window (D27):
   `aws-vault exec tennis -- aws cloudwatch get-metric-statistics --namespace AWS/Lambda --metric-name Duration --dimensions Name=FunctionName,Value=<worker physical name> --statistics Maximum --period 60 --start-time <22:00 London> --end-time <22:50 London> --region eu-west-2`,
   with the times in UTC (London is UTC in winter, UTC+1 in summer). Expect datapoints in the minutes of the 22:00,
   22:05, 22:15, 22:30 and 22:45 runs, each Maximum at most 20,000 ms against the 30 s timeout (R14.4). These
   Maximums feed the recomputed cost flag (D24).
5. A run with `slotsClosed` ≥ 1, and one CourtAvailability item from it with `available` false and that run's
   `updatedAt` (R14.5).
6. `aws-vault exec tennis -- aws sqs send-message --region eu-west-2 --queue-url <CourtCheckQueue URL> --message-body '{"courtId":"no-such-court"}'`;
   within 20 minutes, the message in `CourtCheckDlq` and five `court check failed` lines for its message ID; then
   `aws-vault exec tennis -- aws sqs purge-queue --region eu-west-2 --queue-url <CourtCheckDlq URL>` (R14.6).
7. The three failure queues at 0 (R14.7), then `aws-vault exec tennis -- npm run trigger:dev` from the repo root
   exits 0 (R14.8).

Step 6 sends one message to a dev queue and purges a dev DLQ. Both are reversible and dev-only, but they are your
commands to run.

## Cost

| Item | S02 dev | After S05 | Basis |
|---|---|---|---|
| Runs a day | 64 | 69 | R1.4 |
| Worker invocations a month | ~3,800 (2 courts) | ~6,200 (3 courts) | runs × courts × 30 |
| Worker GB-seconds a month | estimate ~90 s per run | ~7,800 at 5 s per check; ~46,600 if every check hit the 30 s timeout | invocations × duration × 0.25 GB; free tier 400,000 |
| Orchestrator invocations a month | ~1,900 | ~2,100 | 14 million free with Scheduler; Lambda 1 million free |
| Better requests a run | 14 | 21 (up to 14 at once) | 7 dates × courts; `maxConcurrency` 2 |
| Better requests a day (dev) | ~900 | ~1,450 | Next to the legacy stack's ~1,450 |
| DynamoDB | writes on change | + one `UpdateItem` per closed slot, tens a day | On-demand; well under $0.01 |
| SQS, logs, X-Ray | as S02 | + one log line per court per run | Within free tiers |

**Worker cost flag, recomputed.** Per court per month: 69 × 30 × duration × 0.25 GB. At 5 s that is about 2,600
GB-seconds (about 150 courts inside the free tier); in the worst case of 30 s every time, about 15,500 (about 25
courts). Court_Limit 8 stays as the review gate (D5); the close-out replaces the 5 s guess with the R14.4 `Duration`
Maximums, which overstate the average and so give a cautious estimate.

**Total change:** a few cents a month at most. Nothing here approaches the £5 a month flag.

## Risks

- **Better burst load.** Two workers × 7 parallel requests can put 14 requests on Better at once, where S02 had at
  most 2. If Better throttles (429 or 503), those dates fail, the record is retried whole, and each retry refetches 7
  dates. The cap is still `maxConcurrency` 2. The R14 evidence and S08's DLQ alarm will show it; a per-court
  concurrency limit inside the use case is the fix if it happens.
- **Empty answers close slots** (D20). A glitch that returns an empty list closes that date's stored open slots, and
  the next run reopens them. S06's AP-07 check must hold to stop a repeat email.
- **Release timing.** If Better releases late, 22:05 catches it; a release after 22:05 waits for 22:15.

## Existing files that change

| File | Change | Behaviour |
|---|---|---|
| `backend/src/application/use-cases/CheckCourtAvailability.ts` | Rewritten as Key Algorithms; `CourtCheckError`; `slotsClosed` | Parallel dates, AP-03, failure isolation |
| `backend/src/application/ports/SlotRepository.ts` | Doc comment only (R5.8) | None |
| `backend/src/domain/courts/courts.ts` | Third court | 3 courts polled |
| `backend/src/config/courtLimit.ts` | New | None at runtime |
| `backend/src/entrypoints/engine/createWorkerHandler.ts` | `clock`, `STALE_AGE_MS`, stale and timestamp checks, log fields | Stale records skipped |
| `backend/src/entrypoints/engine/worker.ts` | Passes `clock: workerClock` | None |
| `backend/src/composition/checkCourtAvailability.ts` | Exports `workerClock`, uses it | None |
| `backend/src/adapters/booking-providers/better/BetterApiClient.ts` | Comment only (D23) | None |
| `backend/test/fakes/FakeBookingProvider.ts` | `hold`, `release`, `releaseAll` | Test only |
| `backend/test/fixtures/better/times-tufnell-park-tennis-<date>.json` | New | Test only |
| `backend/test/unit/adapters/booking-providers/better/betterFixtures.ts` | New fixture name and Tufnell court | Test only |
| Backend tests listed in Testing Strategy | Updated and new | Test only |
| `infrastructure/lib/constructs/NotificationEngine.ts` | Schedule, timeout, visibility, grant, SQS3 reason | App stack changes in R13.10 |
| `infrastructure/test/NotificationEngine.test.ts`, `app.test.ts`, snapshot | Updated | Test only |
| `scripts/trigger-dev.ts`, `scripts/test/trigger-dev.test.ts` | Pattern and output | Trigger output |
| Docs in D24 | Close-out | None |

## Requirements issues found while designing

All five are resolved: the edits are applied to requirements.md (D26 for RI1–RI4; RI5 was found during task 1.2).

| # | Issue | Resolution | Status |
|---|---|---|---|
| RI1 | **R13.9 missed tests that must change.** (a) `NotificationEngine.test.ts`: the `R1.1–R1.3 Every15Minutes schedule` block's single-schedule `beforeAll` and its case "is the Every15Minutes schedule". (b) `CheckCourtAvailability.test.ts`: S02 R6.3 ("for every date: fetches, then reads that court-day, then writes its changes, before the next date") and R6.9 (the result gains `slotsClosed`). (c) S02 Property 5 (`CheckCourtAvailability.property.test.ts`): sequential journal and four-field result. (d) `trigger-dev.test.ts` R19.13 "filters each log group from 5 s before the invoke with its exact pattern" (worker pattern), and its `courtChecked` helper. (e) `createWorkerHandler.test.ts`: every case needs a `clock` in its setup and `slotsClosed` in `resultFor`. | R13.9 names each of these by file and case name, next to the catalogue and court-count cases (`courts.test.ts` R3.1 block, `createOrchestratorHandler.test.ts` `courtsQueued: 2` case), which it now also names. | Applied |
| RI2 | **R6.4 "each failed date … with its error"** was ambiguous when several calls fail on one date. | R6.4: "… each failed date in date order with the first error raised for that date …" (D13). | Applied |
| RI3 | **R5.5 "with its fetched state"** could be read to include `bookingUrl`, which the detector ignores, so a URL-only change is never written. | R5.5: "… every fetched slot as open with its fetched `spaces` and `costPence` …". Property 2 uses the same wording. | Applied |
| RI4 | **R11.2 was vacuous if the capture has no bookable entry** (Tufnell can be fully booked). | R11.1: the response "holds at least one bookable entry", with the requested date in the file name and the capture date in `betterFixtures.ts`'s doc comment (D25). | Applied |
| RI5 | **R13.9 missed a third court-count case**, found in task 1.2: `QueueCourtChecks.test.ts` runs the real `COURTS` in `enqueues both S02 catalogue courts once each, in order, and reports two courts queued (D33)`, which fails once Tufnell is added. | R13.9 names it next to the other court-count cases; the case expects the three IDs and `{ courtsQueued: 3 }` and its name says three courts (user-approved in task 1.2). | Applied |

Nothing else turned out untestable. R14 and R15 are checked by your deploy evidence and review, as intended.

## Open questions

The answers to requirements Q1–Q11 are recorded as D1–D11. The three design questions below are resolved: you
accepted every recommendation. The Recommendation column names the decision that records each one.

| # | Question | Recommendation (accepted) | Alternatives |
|---|---|---|---|
| NQ1 | If the one approved Tufnell GET returns no bookable entry, what then? | **Approve up to 3 GETs in one go** at task time, for today + 1, + 2 and + 3; the agent keeps the first response with a bookable entry and makes no further request. Still no Better calls through AWS (D25). | (a) Exactly one GET, and if it has nothing bookable, the agent stops and asks again. (b) Accept a response with no bookable entry (R11.2 then proves only that nothing is returned). |
| NQ2 | Accept the requirement edits RI1–RI4? | **Yes** (D26). RI1 is needed for the tests to be allowed to change; RI2–RI4 tighten wording to match the design. | Keep requirements.md as is, and record RI1's test changes as scope changes at close-out. |
| NQ3 | Accept that an empty or 422 answer for a date closes that date's stored open slots? | **Yes** (D20). It is what R3.5 plus R5.1 specify, and S06's AP-07 check stops repeat emails when they reopen. | Skip AP-03 for a date with zero fetched slots. That keeps stale open slots when a court is genuinely fully booked, so the notifier could list slots that have gone. |
