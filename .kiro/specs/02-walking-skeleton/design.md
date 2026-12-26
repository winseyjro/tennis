# Design Document: 02-walking-skeleton

## Overview

S02 builds the thinnest slice of the target system that runs end to end in the dev stage. An EventBridge Scheduler
schedule in Europe/London time invokes the `orchestrator` Lambda, which queues one message per court on the
court-check queue. The `worker` Lambda takes each message, fetches the next 7 London dates of availability for **one
Better court**, compares them with what CourtAvailability already holds (AP-01) and writes only the slots that are new
or changed (AP-02). The table's stream feeds the `stream-handler` Lambda, which logs every slot that opened. Nothing
is matched to users and no email is sent.

Every layer from SOFTWARE_ARCHITECTURE.md §3 gets its first real code here: domain value objects and entities, ports
and two use cases, DynamoDB and Better adapters, a composition root, thin entrypoints with Powertools Logger and Batch
Processing, and the first `DataTables` and `NotificationEngine` constructs. Later specs copy these patterns, so this
design fixes them deliberately (file split per entrypoint, where message contracts live, who logs, who reads
`process.env`, how fixtures and DynamoDB Local are used) and keeps the code itself minimal.

S02 adds the project's first runtime dependencies (AWS SDK v3, Powertools, Zod), so it also settles the deferred S01
question of whether the ESM bundles need a `createRequire` banner, with a test that imports each built bundle in
Node. It ends with a user-run dev deploy and evidence that one scheduled run wrote items and the stream handler logged
an INSERT (gate 5).

## Scope

- **Domain (minimal):** `CourtId`, `Court`, `CourtCatalogue` (one court), `LondonDate`, `SlotId`, `CourtSlot`,
  `SlotChange`, `SlotChangeDetector` (new-or-changed only), `ValidationError`.
- **Application:** ports `BookingProvider`, `BookingProviders`, `SlotRepository` (AP-01, AP-02 only),
  `CourtCheckQueue` (with the court-check message contract), `Clock`; use cases `QueueCourtChecks` and
  `CheckCourtAvailability`.
- **Adapters:** `DynamoTable` (`queryAll`, `put`), `documentClient`, the `court-availability/` item schema, keys,
  mapper and `DynamoSlotRepository`; `streams/decodeSlotChange`; the Better adapter (`BetterApiClient`,
  `BetterProvider`, response schema) built from the legacy client; `BookingProviderRegistry`; `SqsCourtCheckQueue`;
  `systemClock`.
- **Entrypoints:** `engine/orchestrator`, `engine/worker`, `engine/stream-handler`, `shared/observability`.
- **Composition and config:** one builder per use case, shared client factories, Zod env schemas per function.
- **Tests:** domain and use-case unit tests with fakes, adapter tests against recorded Better fixtures, entrypoint
  tests with fixture events, a slot-repository contract suite run against the fake and DynamoDB Local, property tests
  for the pure transforms, CDK assertion tests, and a bundle import test.
- **Infrastructure:** `DataTables` in `StatefulStack` with the CourtAvailability table only; `NotificationEngine` in
  `AppStack` with the one schedule, the court-check queue and DLQ, the schedule DLQ, the stream-handler failure queue,
  the three functions, the two event source mappings and their IAM grants. Typed Stateful → App props.
- **Bundles:** check every bundle loads in Node; add the `createRequire` banner to `TennisFunction` only if a bundle
  needs it.
- USER-RUN: dev deploy of `TennisDev-Stateful` and `TennisDev-App`, then the evidence commands.
- Close-out: fold the decisions below back into `docs/architecture/*`, mark S02 done in SPEC_IMPLEMENTATION_PLAN.md.

## Out of scope

- AP-03 (mark a slot unavailable) and the `toClose` half of `SlotChangeDetector`: S05. D30 records what this means
  for the skeleton's data.
- The `ReleaseWindow` schedule (22:00–22:45 London): S05. Until then nothing polls between 22:00 and 22:59.
- More courts, ClubSpark, parallel date fetching, per-date failure isolation, stale-message skipping: S05.
- `LondonDate.dayOfWeek()`, `CourtDayHour`, `DayTimeWindow`, `Preferences` and everything about users: S03, S06, S07.
- AP-04 onwards, the user-notification queue, the notifier, SES: S06.
- The other three tables and the full `DataTables` construct: S04.
- Alarms, the ops topic, the heartbeat alarm, the budget: S08. Dev has `alarms: false` anyway.
- Powertools Tracer and custom metrics: S08 (D9).
- Deploying `TennisProd-*` or `TennisAccount`. The prod stacks synthesise with the same engine but are not deployed.
- S00 items (hooks, custom agents, `test-author`, `researcher`). They stay deferred.

## Must not change

| Item | Rule | How it's checked |
|---|---|---|
| `legacy/**` and the live `TennisNotifierStack` | Not edited, not deployed. The legacy Better client is read and ported, not moved. | `git diff --stat -- legacy/` is empty; no task runs a legacy command against AWS |
| `TennisProd-*`, `TennisAccount`, `CDKToolkit` | Not deployed or changed | Every deploy command names only `TennisDev-Stateful TennisDev-App` |
| `TennisFunction` defaults (INFRASTRUCTURE.md §5) | Unchanged, except adding the `createRequire` banner if D24's bundle test shows a bundle needs it | `TennisFunction.test.ts` passes unchanged (or with one added banner assertion) |
| `RequireRetention`, cdk-nag registration in `buildApp`, `cdk.json` flags, `scripts/verify.ts` steps | Unchanged | Their existing tests pass unchanged |
| Layer rules (`.dependency-cruiser.cjs`) | No new rule exceptions; the one existing `adapters/dynamodb/streams/` exception is used as designed | `layer-rules.test.ts` and `layer-rules.property.test.ts` pass unchanged |
| S01 tests | Existing test cases unchanged, except the three that encode "no code yet" (D26). New S02 cases may be added to S01 test files (for example `lint.test.ts`, `workspace.test.ts`). | Diff review of `infrastructure/test/` and `scripts/test/` |
| `docs/reference/`, `har/`, root `SPEC.md`, `ARCHITECTURE.md` | Untouched. `har/` is only read to extract a fixture. | Diff review |
| Physical names | None hard-coded (INFRASTRUCTURE.md §2) | CDK tests assert no `TableName`, `QueueName`, `FunctionName`, schedule `Name` |

## References

The linked sections are authoritative; this design says "per §x" instead of copying them.

- [SOFTWARE_ARCHITECTURE.md](../../../docs/architecture/SOFTWARE_ARCHITECTURE.md): §3 layers and the dependency rule;
  §4 domain classes (only the rows this path needs); §5.1 use cases `QueueCourtChecks`, `CheckCourtAvailability`;
  §5.2 ports; §6.1–§6.4 `DynamoTable`, per-table file layout, repository rules 1–9, stream decoding, sketches;
  §7 entrypoints and `entrypoints/shared/`; §8 folder structure and layer rules; §9 test levels; §10 legacy mapping.
- [INFRASTRUCTURE.md](../../../docs/architecture/INFRASTRUCTURE.md): §2 stacks, stages, physical names, logical-ID
  stability, removal and deletion protection; §4 construct layout; §5 `TennisFunction`; §6.1 DataTables
  (CourtAvailability row); §6.4 schedules, court-check queue and DLQ, schedule DLQ, stream on-failure queue, worker
  SQS event source, stream-handler stream event source; §7 IAM rows for orchestrator, worker, stream-handler; §8
  cdk-nag and `RequireRetention`; §9 infrastructure tests; §10 deployment; §11 cost; §12 items 2, 4, 5, 10, 12.
- [DATA_MODEL.md](../../../docs/architecture/DATA_MODEL.md): §2 access patterns; §3.3 CourtAvailability; §4 AP-01,
  AP-02 and the worker sequence; §5 the CourtAvailability stream row and its filter.
- [AGENTIC_WORKFLOW.md](../../../docs/development/AGENTIC_WORKFLOW.md): §2 lifecycle and gates, §3 `verify`.
- [SPEC_IMPLEMENTATION_PLAN.md §3 S02](../../../docs/development/SPEC_IMPLEMENTATION_PLAN.md#s02--02-walking-skeleton-thinnest-end-to-end-slice).
- [01-foundation design](../01-foundation/design.md) and its tasks.md Result notes, for the toolchain facts below.

## Confirmed facts

Checked while writing this design, from the repo, the installed packages and npm.

- **Recorded Better data.** `har/bookings.better.org.uk.har` (git-ignored, captured 2026-11-12 13:04 UTC) holds a
  `GET https://better-admin.org.uk/api/activities/venue/islington-tennis-centre/activity/highbury-tennis/v2/times?date=2026-11-12`
  response: 8 slots, 6 with `action_to_show.status` `BOOK` and `spaces` 1–5, 2 `FULL` with `spaces` 0, all priced
  `£12.85`, hourly from 13:00 to 20:00. The same HAR's `/dates` response lists **6 dates** (2026-11-12 to 2026-11-17),
  so before the 22:00 release a 7th date is outside Better's booking window. No other recorded Better times response
  exists; the legacy tests build slots by hand (`legacy/lambda/tests/betterClient.test.ts`).
- **Legacy load on Better.** The live legacy worker fetches 3 courts × 7 dates every 15 minutes
  (`legacy/lambda/src/worker.ts`, `orchestrator.ts`), about 1,450 requests a day.
- **aws-cdk-lib 2.279.0** (installed):
  - `aws-scheduler-targets` `LambdaInvoke` creates a role whose trust policy has `aws:SourceAccount` and
    `aws:SourceArn` (the schedule group) conditions. This answers INFRASTRUCTURE.md §12 item 5.
  - Its target always calls `fn.grantInvoke(role)`, and `Function.grantInvoke` grants both `functionArn` and
    `functionArn:*`, even when a custom `role` is passed. cdk-nag will report `AwsSolutions-IAM5` for the `:*`.
  - `TableV2` stream read grants (used by `DynamoEventSource`) add `dynamodb:ListStreams` on `Resource: *`.
  - `TimeZone.EUROPE_LONDON` exists in `aws-cdk-lib` core.
- **cdk-nag 3.1.0 `AwsSolutions-SQS3`** treats a queue as a DLQ only if another queue's redrive policy or a Lambda
  `DeadLetterConfig` references it. The schedule DLQ and the stream on-failure queue are referenced by neither, so
  both will be reported.
- **npm, current versions:** `@aws-sdk/client-dynamodb`, `@aws-sdk/lib-dynamodb`, `@aws-sdk/client-sqs` 3.1197.0;
  `@aws-sdk/util-dynamodb` 3.996.11; `@aws-lambda-powertools/logger` and `/batch` 2.38.0 (each depends only on
  `@aws-lambda-powertools/commons`, plus `@standard-schema/spec` for batch; both ship ESM and CJS builds);
  `@aws-lambda-powertools/tracer` 2.38.0 depends on `aws-xray-sdk-core` (CommonJS); `zod` 4.6.7;
  `@types/aws-lambda` 8.10.166; `fast-check` 5.0.1 (one dependency, `pure-rand`); `testcontainers` 12.2.4 (15 direct
  dependencies including `dockerode`, `ssh2`, `undici`).
- **Carried over from S01:** `TennisFunction` bundles ESM with the SDK included and no banner; stacks use weak
  cross-stack references and must keep version reporting on; `verify` has eight steps and its `integration` step fails
  if Docker is down; `infrastructure/test/app.test.ts` asserts every stack holds only `AWS::CDK::Metadata`;
  `scripts/test/workspace.test.ts` asserts `backend/src` has no `.ts` files; both packages are CommonJS for
  TypeScript (`module: NodeNext`, no `"type": "module"`).

## Architecture

### The path

```mermaid
flowchart LR
    subgraph APP["TennisDev-App (AppStack) · NotificationEngine"]
        SCH["Schedule Every15Minutes<br/>Europe/London<br/>0/15 7-21,23"]
        SDLQ[("ScheduleDlq")]
        ORC["orchestrator λ<br/>10 s"]
        CCQ[("CourtCheckQueue<br/>visibility 1080 s, retention 1 h")]
        CCDLQ[("CourtCheckDlq<br/>14 days")]
        WRK["worker λ<br/>180 s, batch 1, maxConcurrency 2"]
        SH["stream-handler λ<br/>10 s, batch 100"]
        SHF[("StreamHandlerFailures<br/>14 days")]
    end
    subgraph ST["TennisDev-Stateful (StatefulStack) · DataTables"]
        CA[("CourtAvailability<br/>courtDate / startTime<br/>stream NEW_AND_OLD_IMAGES, TTL ttl")]
    end
    BETTER["better-admin.org.uk<br/>/v2/times"]
    LOGS["CloudWatch Logs<br/>'slot opened'"]

    SCH -- "invoke (2 retries, 10 min max age)" --> ORC
    SCH -. "undeliverable" .-> SDLQ
    ORC -- "SendMessageBatch { courtId }" --> CCQ
    CCQ -- "ESM" --> WRK
    CCQ -. "5 receives" .-> CCDLQ
    WRK -- "GET × 7 dates" --> BETTER
    WRK -- "AP-01 Query, AP-02 PutItem" --> CA
    CA -- "stream, filtered:<br/>INSERT/MODIFY, available = true" --> SH
    SH -. "after 2 retries / 1 h" .-> SHF
    SH --> LOGS
```

### Layers on this path

```mermaid
flowchart TB
    subgraph EP["entrypoints/engine"]
        O["orchestrator.ts → createOrchestratorHandler"]
        W["worker.ts → createWorkerHandler"]
        S["stream-handler.ts → createStreamHandler"]
    end
    subgraph COMP["composition"]
        BQ["buildQueueCourtChecks"]
        BC["buildCheckCourtAvailability"]
    end
    subgraph APPL["application"]
        QCC["QueueCourtChecks"]
        CCA["CheckCourtAvailability"]
        P["ports: BookingProviders, BookingProvider,<br/>SlotRepository, CourtCheckQueue (+ message), Clock"]
    end
    subgraph DOM["domain"]
        D["CourtId, Court, CourtCatalogue, LondonDate,<br/>SlotId, CourtSlot, SlotChange, SlotChangeDetector"]
    end
    subgraph AD["adapters"]
        DDB["dynamodb: DynamoTable, court-availability/*"]
        STR["dynamodb/streams: decodeSlotChange"]
        BET["booking-providers: registry, better/*"]
        SQS["sqs: SqsCourtCheckQueue"]
        CLK["clock: systemClock"]
    end
    CFG["config: env schemas"]

    O --> BQ --> QCC
    W --> BC --> CCA
    W -. "message schema" .-> P
    S --> STR
    S --> D
    BQ --> SQS
    BC --> DDB
    BC --> BET
    BC --> CLK
    BQ --> CFG
    BC --> CFG
    QCC --> P
    CCA --> P
    CCA --> D
    DDB --> P
    BET --> P
    SQS --> P
    STR --> DDB
```

The only entrypoint → adapter import is `stream-handler` → `adapters/dynamodb/streams/`, the one exception the layer
rules allow (SOFTWARE_ARCHITECTURE.md §8). No layer rule changes.

### Backend files after S02

```
backend/src/
├── domain/
│   ├── courts/          CourtId.ts, Court.ts, CourtCatalogue.ts, courts.ts (the catalogue data: one court)
│   ├── slots/           SlotId.ts, CourtSlot.ts, SlotChange.ts, SlotChangeDetector.ts
│   └── shared/          LondonDate.ts, errors.ts
├── application/
│   ├── ports/           BookingProvider.ts, BookingProviders.ts, SlotRepository.ts, CourtCheckQueue.ts, Clock.ts
│   └── use-cases/       QueueCourtChecks.ts, CheckCourtAvailability.ts
├── adapters/
│   ├── dynamodb/        DynamoTable.ts, documentClient.ts
│   │   ├── court-availability/  CourtAvailabilityItem.ts, courtAvailabilityKeys.ts, courtAvailabilityMapper.ts,
│   │   │                        DynamoSlotRepository.ts
│   │   └── streams/     decodeSlotChange.ts
│   ├── booking-providers/  BookingProviderRegistry.ts
│   │   └── better/      betterApi.ts (Zod response schema), BetterApiClient.ts, BetterProvider.ts
│   ├── sqs/             SqsCourtCheckQueue.ts
│   └── clock/           systemClock.ts
├── entrypoints/
│   ├── engine/          orchestrator.ts, createOrchestratorHandler.ts, worker.ts, createWorkerHandler.ts,
│   │                    stream-handler.ts, createStreamHandler.ts
│   └── shared/          observability.ts
├── composition/         clients.ts, queueCourtChecks.ts, checkCourtAvailability.ts
└── config/              env.ts
backend/test/
├── unit/                domain/, application/, adapters/, entrypoints/ (mirrors src)
├── contract/            slotRepository.contract.ts (suite) + inMemorySlotRepository.test.ts
├── integration/         dynamoSlotRepository.test.ts, globalSetup.ts, globalTeardown.ts, dynamoLocal.ts
├── fakes/               InMemorySlotRepository, FakeBookingProvider, FixedClock, RecordingCourtCheckQueue
└── fixtures/            better/, events/ (SQS, stream, schedule), tables/court-availability.json
```

### Infrastructure files after S02

```
infrastructure/lib/
├── app.ts                         # passes stateful.tables into AppStack (D21)
├── stacks/StatefulStack.ts        # creates DataTables, exposes `tables`
├── stacks/AppStack.ts             # takes `tables`, creates NotificationEngine
└── constructs/
    ├── DataTables.ts              # CourtAvailability only in S02
    ├── NotificationEngine.ts      # this path's schedule, queues, functions, event sources, grants
    └── TennisFunction.ts          # unchanged unless D24 needs the banner
infrastructure/test/
├── DataTables.test.ts, NotificationEngine.test.ts, bundles.test.ts   # new
└── app.test.ts, snapshot.test.ts                                     # updated (D26)
```

## Data Flow

### Scheduled run

```mermaid
sequenceDiagram
    participant SCH as Scheduler (Every15Minutes)
    participant O as orchestrator λ
    participant Q as CourtCheckQueue
    participant W as worker λ
    participant B as Better API
    participant CA as CourtAvailability
    SCH->>O: { scheduledTime } (async invoke)
    O->>O: QueueCourtChecks: catalogue.all()
    O->>Q: SendMessageBatch [{ courtId: "highbury-tennis" }]
    O-->>SCH: { courtsQueued: 1 } (logged)
    Q->>W: SQS batch of 1
    W->>W: CourtCheckMessage.parse(body), catalogue.get(courtId)
    loop LondonDate.today(clock).next(7), one date at a time
        W->>B: GET /activities/venue/{venue}/activity/{activity}/v2/times?date=D
        B-->>W: data[] (BOOK and FULL)
        W->>CA: AP-01 Query courtDate = court#D
        CA-->>W: stored slots
        Note over W: SlotChangeDetector.diff → toWrite = new or changed open slots
        W->>CA: AP-02 PutItem × toWrite (parallel per date)
    end
    W-->>Q: batchItemFailures: [] (logged "court checked" with counts)
```

### Stream to log

```mermaid
sequenceDiagram
    participant CA as CourtAvailability stream
    participant F as ESM filter
    participant H as stream-handler λ
    participant L as CloudWatch Logs
    CA->>F: INSERT / MODIFY / REMOVE records
    F->>H: only INSERT or MODIFY with NewImage.available = true
    loop each record (BatchProcessor DynamoDBStreams)
        H->>H: decodeSlotChange(record) → SlotChange | null
        alt change.opensSlot()
            H->>L: info "slot opened" { courtId, date, startTime, spaces, costPence, eventName }
        else not an opening (MODIFY of an already-open slot, e.g. spaces changed)
            H->>L: nothing
        end
    end
    H-->>CA: batchItemFailures for records that threw
```

On the first run every fetched open slot is new, so each write is an INSERT and each is logged. After that, only slots
that appear for the first time are logged, because AP-02 skips unchanged slots and nothing closes a slot until S05
(D30).

### Failure paths

```mermaid
sequenceDiagram
    participant Q as CourtCheckQueue
    participant W as worker λ
    participant DLQ as CourtCheckDlq
    Q->>W: message (receive 1)
    W--xQ: record fails (Better error, bad body, unknown court, DynamoDB error)
    Note over Q: visible again after 1,080 s
    Q->>W: receive 2 … 5
    Q->>DLQ: after 5 receives (14-day retention)
```

The diagram shows the intent of §6.4. With the §6.4 values, though, the court-check queue keeps messages for 1 hour
and a failed message only becomes visible again after the 1,080 s visibility timeout. Receives happen at about 0,
18, 36 and 54 minutes, and the message then expires at 60 minutes, before a 5th receive. So a message that keeps
failing expires without reaching `CourtCheckDlq`. S02 keeps these values and records the problem for S05/S08 (D29).

## Components and Interfaces

All code is TypeScript in strict mode, CommonJS for the type checker and bundled to ESM by esbuild. Signatures are
binding; bodies are left to the tasks. Relative imports have no file extension (D15).

### Domain

```typescript
// domain/shared/errors.ts
export class ValidationError extends Error {
  constructor(message: string, readonly details: readonly string[] = []);
}

// domain/courts/CourtId.ts
export class CourtId {
  /** Lowercase letters, digits and hyphens, 1–64 chars. Throws ValidationError otherwise. Catalogue membership is
   *  checked by CourtCatalogue.get, not here. */
  static of(value: string): CourtId;
  readonly value: string;
  equals(other: CourtId): boolean;
  toString(): string;
}

// domain/courts/Court.ts
export type BookingSystem = "better"; // "clubspark" arrives with the first ClubSpark court
export interface BetterVenue {
  readonly system: "better";
  readonly venueSlug: string;    // e.g. "islington-tennis-centre"
  readonly activitySlug: string; // e.g. "highbury-tennis"
}
export interface Court {
  readonly id: CourtId;
  readonly displayName: string;
  readonly venue: BetterVenue;   // a union once a second system exists
}

// domain/courts/CourtCatalogue.ts
export class CourtCatalogue {
  /** Throws ValidationError on duplicate IDs. */
  constructor(courts: readonly Court[]);
  all(): readonly Court[];
  /** Throws ValidationError("Unknown court …") for an ID not in the catalogue. */
  get(id: CourtId): Court;
}
// domain/courts/courts.ts: export const COURTS: readonly Court[]  (S02: exactly one court, D1)

// domain/shared/LondonDate.ts
export class LondonDate {
  /** Strict YYYY-MM-DD that exists in the calendar. Throws ValidationError otherwise. */
  static parse(value: string): LondonDate;
  /** The calendar date in Europe/London at instant `now` (Intl.DateTimeFormat, no dependency). */
  static today(now: Date): LondonDate;
  /** n consecutive dates starting with this one: next(7) = this, this+1, …, this+6. n ≥ 1. */
  next(n: number): readonly LondonDate[];
  plusDays(n: number): LondonDate;
  equals(other: LondonDate): boolean;
  toString(): string; // YYYY-MM-DD
}

// domain/slots/SlotId.ts
export class SlotId {
  /** startTime is HH:mm, 00:00–23:59. Throws ValidationError otherwise. */
  static of(courtId: CourtId, date: LondonDate, startTime: string): SlotId;
  readonly courtId: CourtId;
  readonly date: LondonDate;
  readonly startTime: string;
  equals(other: SlotId): boolean;
  toString(): string; // "highbury-tennis#2026-12-27#10:00", the dedupe key used later in NotificationHistory
}

// domain/slots/CourtSlot.ts
export interface CourtSlotProps {
  readonly id: SlotId;
  readonly isOpen: boolean;
  readonly spaces: number;     // integer ≥ 0
  readonly costPence: number;  // integer ≥ 0 (D12)
  readonly bookingUrl: string; // https URL
}
export class CourtSlot {
  /** Validates the props; throws ValidationError. */
  static create(props: CourtSlotProps): CourtSlot;
  readonly id: SlotId;
  readonly isOpen: boolean;
  readonly spaces: number;
  readonly costPence: number;
  readonly bookingUrl: string;
  /** Same isOpen, spaces and costPence. bookingUrl is derived from court and date, so it isn't compared. */
  hasSameStateAs(other: CourtSlot): boolean;
}

// domain/slots/SlotChange.ts
export class SlotChange {
  constructor(readonly before: CourtSlot | undefined, readonly after: CourtSlot);
  /** True for a new open slot (no before) or a slot going from closed to open. */
  opensSlot(): boolean;
}

// domain/slots/SlotChangeDetector.ts
export interface SlotDiff {
  readonly toWrite: readonly CourtSlot[]; // `toClose` is added in S05 with AP-03
}
export class SlotChangeDetector {
  /** Both lists are one court-day. toWrite = fetched slots with no stored slot of the same SlotId, or whose state
   *  differs. Order follows `fetched`. Throws ValidationError if `fetched` repeats a SlotId. */
  diff(stored: readonly CourtSlot[], fetched: readonly CourtSlot[]): SlotDiff;
}
```

### Application

```typescript
// application/ports/Clock.ts
export interface Clock { now(): Date }

// application/ports/BookingProvider.ts
export interface BookingProvider {
  /** Open (bookable) slots only, for one court and one London date. Throws on transport or format errors. */
  fetchAvailability(court: Court, date: LondonDate): Promise<readonly CourtSlot[]>;
}

// application/ports/BookingProviders.ts
export interface BookingProviders {
  /** The provider for court.venue.system. */
  forCourt(court: Court): BookingProvider;
}

// application/ports/SlotRepository.ts
export interface SlotRepository {
  /** AP-01: every stored slot for one court-day, any order. */
  listForCourtDay(courtId: CourtId, date: LondonDate): Promise<readonly CourtSlot[]>;
  /** AP-02: create or replace one slot; `at` becomes updatedAt (D6). */
  save(slot: CourtSlot, at: Date): Promise<void>;
  // listOpenForCourtDay (AP-06) arrives in S06, close (AP-03) in S05.
}

// application/ports/CourtCheckQueue.ts: the port and the message contract it carries (D7)
export const CourtCheckMessage: z.ZodType<{ courtId: string }>; // z.object({ courtId: z.string().min(1) }).strict()
export type CourtCheckMessage = z.infer<typeof CourtCheckMessage>;
export interface CourtCheckQueue {
  /** One message per court. Throws if any message isn't accepted. */
  enqueue(courtIds: readonly CourtId[]): Promise<void>;
}

// application/use-cases/QueueCourtChecks.ts
export interface QueueCourtChecksResult { readonly courtsQueued: number }
export class QueueCourtChecks {
  constructor(catalogue: CourtCatalogue, queue: CourtCheckQueue);
  execute(): Promise<QueueCourtChecksResult>;
}

// application/use-cases/CheckCourtAvailability.ts
export interface CheckCourtAvailabilityResult {
  readonly courtId: string;
  readonly dates: readonly string[]; // the 7 London dates checked, in order
  readonly slotsFetched: number;     // open slots returned by the provider, all dates
  readonly slotsWritten: number;     // AP-02 writes, all dates
}
export class CheckCourtAvailability {
  constructor(
    catalogue: CourtCatalogue,
    providers: BookingProviders,
    slots: SlotRepository,
    clock: Clock,
    detector?: SlotChangeDetector,
  );
  /** Throws ValidationError for an unknown court, and lets provider and repository errors propagate (D4). */
  execute(courtId: CourtId): Promise<CheckCourtAvailabilityResult>;
}
```

### Adapters

```typescript
// adapters/dynamodb/documentClient.ts
/** One per execution environment, removeUndefinedValues: true (rule 9). Tests pass endpoint + fake credentials. */
export function createDocumentClient(options?: { endpoint?: string; credentials?: AwsCredentialIdentity;
  region?: string }): DynamoDBDocumentClient;

// adapters/dynamodb/DynamoTable.ts (S02 needs only these two methods; S04 adds the rest)
export class DynamoTable {
  constructor(client: DynamoDBDocumentClient, tableName: string);
  readonly tableName: string;
  /** paginateQuery over every page (rule 5). */
  queryAll(input: Omit<QueryCommandInput, "TableName">): Promise<Record<string, unknown>[]>;
  /** PutItem. Returns false when a ConditionExpression fails; other errors propagate. */
  put(item: Record<string, unknown>, condition?: PutCondition): Promise<boolean>;
}

// adapters/dynamodb/court-availability/CourtAvailabilityItem.ts: the stored shape, the only place attribute names live
export const CourtAvailabilityItem: z.ZodObject<…>; // fields and rules in Data Models
export type CourtAvailabilityItem = z.infer<typeof CourtAvailabilityItem>;

// adapters/dynamodb/court-availability/courtAvailabilityKeys.ts
export function courtDate(courtId: CourtId, date: LondonDate): string; // "highbury-tennis#2026-12-27"
export function parseCourtDate(value: string): { courtId: CourtId; date: LondonDate };
export function primaryKey(id: SlotId): { courtDate: string; startTime: string };

// adapters/dynamodb/court-availability/courtAvailabilityMapper.ts
export function toItem(slot: CourtSlot, at: Date): CourtAvailabilityItem;
/** Parses with CourtAvailabilityItem first (rule 3); throws ValidationError naming the bad fields. */
export function toDomain(item: unknown): CourtSlot;
export function ttlFor(date: LondonDate): number; // D12

// adapters/dynamodb/court-availability/DynamoSlotRepository.ts
export class DynamoSlotRepository implements SlotRepository {
  constructor(table: DynamoTable);
}

// adapters/dynamodb/streams/decodeSlotChange.ts
/** INSERT/MODIFY → SlotChange, using the same item schema and mapper as the repository (§6.3). REMOVE → null.
 *  Throws ValidationError for a record without dynamodb.NewImage or with an invalid image. */
export function decodeSlotChange(record: DynamoDBRecord): SlotChange | null;

// adapters/booking-providers/better/betterApi.ts: only the fields the adapter reads; unknown fields are stripped
export const BetterTimesResponse: z.ZodObject<…>; // { data: BetterSlot[] }, rules in Data Models

// adapters/booking-providers/better/BetterApiClient.ts
export type Fetch = (input: string, init: RequestInit) => Promise<Response>;
export class BetterApiClient {
  /** fetchImpl defaults to globalThis.fetch; tests inject a fake that serves recorded fixtures (D11). */
  constructor(options?: { fetchImpl?: Fetch; baseUrl?: string; timeoutMs?: number });
  /** GET {baseUrl}/activities/venue/{venue}/activity/{activity}/v2/times?date=YYYY-MM-DD with the legacy headers.
   *  Throws BetterApiError on non-2xx, timeout or a body that fails BetterTimesResponse. */
  fetchTimes(venue: BetterVenue, date: LondonDate): Promise<BetterTimesResponse["data"]>;
}

// adapters/booking-providers/better/BetterProvider.ts
export class BetterProvider implements BookingProvider {
  constructor(client: BetterApiClient);
  // keeps status BOOK && spaces > 0; startTime = starts_at.format_24_hour; costPence from "£12.85";
  // bookingUrl = https://bookings.better.org.uk/location/{venue}/{activity}/{date}/by-time
}
export function bookingUrl(venue: BetterVenue, date: LondonDate): string;
export function parsePence(formatted: string): number; // "£12.85" → 1285; anything else throws ValidationError

// adapters/booking-providers/BookingProviderRegistry.ts
export class BookingProviderRegistry implements BookingProviders {
  constructor(providers: Readonly<Record<BookingSystem, BookingProvider>>);
}

// adapters/sqs/SqsCourtCheckQueue.ts
export class SqsCourtCheckQueue implements CourtCheckQueue {
  /** `client` is anything with SQSClient's send, so tests pass a recording fake instead of an SDK mock (D16). */
  constructor(client: Pick<SQSClient, "send">, queueUrl: string);
  // SendMessageBatch in chunks of 10; body = JSON.stringify(CourtCheckMessage.parse({ courtId }));
  // throws CourtCheckQueueError listing Failed entries.
}

// adapters/clock/systemClock.ts
export const systemClock: Clock;
```

### Config, composition and entrypoints

```typescript
// config/env.ts: the only module that reads process.env (D10)
export const OrchestratorEnv: z.ZodObject<{ COURT_CHECK_QUEUE_URL: z.ZodString }>;
export const WorkerEnv: z.ZodObject<{ COURT_AVAILABILITY_TABLE: z.ZodString }>;
export function loadEnv<T extends z.ZodTypeAny>(schema: T, env?: NodeJS.ProcessEnv): z.infer<T>;

// composition/clients.ts: created once per cold start
export function documentClient(): DynamoDBDocumentClient;
export function sqsClient(): SQSClient;

// composition/queueCourtChecks.ts and checkCourtAvailability.ts
export function buildQueueCourtChecks(env?: z.infer<typeof OrchestratorEnv>): QueueCourtChecks;
export function buildCheckCourtAvailability(env?: z.infer<typeof WorkerEnv>): CheckCourtAvailability;

// entrypoints/shared/observability.ts
export const logger: Logger; // @aws-lambda-powertools/logger; service name from POWERTOOLS_SERVICE_NAME

// entrypoints/engine/createOrchestratorHandler.ts
export const OrchestratorEvent: z.ZodType<{ scheduledTime: string }>; // set by the schedule's input (D2)
export interface OrchestratorResult { readonly courtsQueued: number }
export function createOrchestratorHandler(deps: { queueCourtChecks: Pick<QueueCourtChecks, "execute">;
  logger: LogSink }): (event: unknown, context: Context) => Promise<OrchestratorResult>;

// entrypoints/engine/createWorkerHandler.ts
export function createWorkerHandler(deps: { checkCourt: Pick<CheckCourtAvailability, "execute">;
  logger: LogSink }): (event: SQSEvent, context: Context) => Promise<SQSBatchResponse>;

// entrypoints/engine/createStreamHandler.ts
export function createStreamHandler(deps: { decode: (r: DynamoDBRecord) => SlotChange | null;
  logger: LogSink }): (event: DynamoDBStreamEvent, context: Context) => Promise<DynamoDBBatchResponse>;

/** The part of Powertools Logger the handlers use, so tests pass a recording logger. */
export type LogSink = Pick<Logger, "info" | "warn" | "error" | "addContext">;

// entrypoints/engine/worker.ts (the TennisFunction entry: wiring only, covered by the bundle test)
export const handler = createWorkerHandler({ checkCourt: buildCheckCourtAvailability(), logger });
// orchestrator.ts and stream-handler.ts follow the same three-line shape.
```

The worker and stream handlers use Powertools `BatchProcessor` (`EventType.SQS`, `EventType.DynamoDBStreams`) with
`processPartialResponse`, per SOFTWARE_ARCHITECTURE.md §6.4.

### Infrastructure

```typescript
// infrastructure/lib/constructs/DataTables.ts
export interface DataTablesProps { readonly config: StageConfig }
export class DataTables extends Construct {
  readonly courtAvailability: ITableV2; // TableV2 "CourtAvailability"; S04 adds the other three
  constructor(scope: Construct, id: string, props: DataTablesProps);
}

// infrastructure/lib/stacks/StatefulStack.ts
export interface StatefulTables { readonly courtAvailability: ITableV2 }
export class StatefulStack extends Stack {
  readonly tables: StatefulTables; // from new DataTables(this, "DataTables", { config })
}

// infrastructure/lib/stacks/AppStack.ts
export interface AppStackProps extends StackProps {
  readonly config: StageConfig;
  readonly tables: StatefulTables;
}

// infrastructure/lib/constructs/NotificationEngine.ts
export interface NotificationEngineProps {
  readonly config: StageConfig;
  readonly courtAvailability: ITableV2;
}
export class NotificationEngine extends Construct {
  constructor(scope: Construct, id: string, props: NotificationEngineProps);
}
/** Absolute entry path for a backend entrypoint, e.g. entry("engine/worker"). */
export function entry(name: string): string;
```

`NotificationEngine` children and their settings (fixed construct IDs, never renamed):

| Construct ID | What | Settings (source) |
|---|---|---|
| `Orchestrator` | `TennisFunction` | entry `engine/orchestrator`, timeout 10 s, env `COURT_CHECK_QUEUE_URL`; `configureAsyncInvoke({ retryAttempts: 0 })` (§6.4, §12 item 4) |
| `Worker` | `TennisFunction` | entry `engine/worker`, timeout 180 s, env `COURT_AVAILABILITY_TABLE` (§5, §6.4) |
| `StreamHandler` | `TennisFunction` | entry `engine/stream-handler`, timeout 10 s, no extra env (§5) |
| `CourtCheckQueue` | `Queue` | visibility 1,080 s, retention 1 h, `deadLetterQueue: { queue: CourtCheckDlq, maxReceiveCount: 5 }`, `SQS_MANAGED`, `enforceSSL` (§6.4) |
| `CourtCheckDlq` | `Queue` | retention 14 days, `SQS_MANAGED`, `enforceSSL` |
| `ScheduleDlq` | `Queue` | retention 14 days, `SQS_MANAGED`, `enforceSSL` |
| `StreamHandlerFailures` | `Queue` | retention 14 days, `SQS_MANAGED`, `enforceSSL` |
| `Every15Minutes` | `Schedule` | `cron({ minute: "0/15", hour: "7-21,23", timeZone: EUROPE_LONDON })`, target `LambdaInvoke(orchestrator, { retryAttempts: 2, maxEventAge: 10 min, deadLetterQueue: ScheduleDlq, input: { scheduledTime: <aws.scheduler.scheduled-time> } })` (§6.4) |
| (event source) | `SqsEventSource` on Worker | `batchSize: 1`, `reportBatchItemFailures: true`, `maxConcurrency: 2` (§6.4) |
| (event source) | `DynamoEventSource` on StreamHandler | `LATEST`, filter per DATA_MODEL.md §5, `batchSize: 100`, `bisectBatchOnError`, `reportBatchItemFailures`, `retryAttempts: 2`, `maxRecordAge: 1 h`, `parallelizationFactor: 1`, `onFailure: new SqsDlq(StreamHandlerFailures)` (§6.4) |

Grants (INFRASTRUCTURE.md §7, narrowed to this path):

| Function | Grant |
|---|---|
| orchestrator | `courtCheckQueue.grantSendMessages(fn)` |
| worker | `courtAvailability.grant(fn, "dynamodb:Query", "dynamodb:PutItem")`. `UpdateItem` arrives with AP-03 in S05. Queue consume permissions come from `SqsEventSource`. |
| stream-handler | Stream read from `DynamoEventSource`; send to `StreamHandlerFailures` from `SqsDlq`. No table read. |
| scheduler role | Created by `LambdaInvoke`: invoke the orchestrator, send to `ScheduleDlq` |

## Data Models

### CourtAvailability item (DATA_MODEL.md §3.3)

| Attribute | Zod rule | Written from |
|---|---|---|
| `courtDate` | string, must equal `${courtId}#${date}` (checked in a refinement) | `courtAvailabilityKeys.courtDate` |
| `startTime` | `/^([01]\d\|2[0-3]):[0-5]\d$/` | `SlotId.startTime` |
| `courtId` | string, `CourtId` rules | `SlotId.courtId` |
| `date` | strict `YYYY-MM-DD` | `SlotId.date` |
| `available` | boolean | `CourtSlot.isOpen` |
| `spaces` | integer ≥ 0 | `CourtSlot.spaces` |
| `cost` | number ≥ 0, pounds, at most 2 decimal places | `costPence / 100` (D12) |
| `bookingUrl` | `https://` URL | `CourtSlot.bookingUrl` |
| `ttl` | integer, epoch seconds | `ttlFor(date)` (D12) |
| `updatedAt` | ISO 8601 UTC | `save(slot, at)` |

Unknown attributes fail the parse (`strict()`), so a hand-edited or legacy-shaped item fails loudly at the adapter
(rule 3). The legacy fields `endTime`, `costPence`, `lastSeen` and `checkRunId` are not written (DATA_MODEL.md §7).

Table definition (INFRASTRUCTURE.md §6.1): PK `courtDate` (S), SK `startTime` (S), stream `NEW_AND_OLD_IMAGES`, TTL
attribute `ttl`, on-demand, AWS-owned key, no PITR, no `tableName`. `removalPolicy` RETAIN and
`deletionProtection: true` when `retainData` (prod), DESTROY and no protection in dev (§2).
`backend/test/fixtures/tables/court-availability.json` holds the key schema, attribute definitions and stream view
type. The integration tests create their table from it, and `DataTables.test.ts` asserts the synthesised table
matches it, so the two can't drift (D17).

### Court-check message

`{ "courtId": "highbury-tennis" }`. Strict: extra fields fail. Body only; no message attributes.

### Schedule input

`{ "scheduledTime": "<aws.scheduler.scheduled-time>" }`, which Scheduler replaces with the scheduled ISO time. The
orchestrator logs it, so each run's logs can be matched to its schedule slot.

### Better times response (adapter-internal)

`{ data: BetterSlot[] }` where each slot needs `starts_at.format_24_hour` (HH:mm), `action_to_show.status` (string),
`spaces` (integer ≥ 0), `price.formatted_amount` (string) and `date` (YYYY-MM-DD, must equal the requested date).
Other fields are stripped. Only `BOOK` with `spaces > 0` becomes a `CourtSlot`; `parsePence` is applied only to those,
so an odd price on a `FULL` slot can't fail the court.

### Stage configuration

No new `StageConfig` fields (S01 D11 rule: a field arrives with the spec that first reads it). Dev polls on the same
schedule as prod (D2), so no polling field is needed.

## Decisions

| ID | Decision | Why |
|---|---|---|
| D1 | The catalogue holds exactly one court: `highbury-tennis` (`islington-tennis-centre` / `highbury-tennis`). Resolves Q1. | Plan scope is one Better court. The recorded fixture and the DATA_MODEL.md examples are this court. |
| D2 | Build the `Every15Minutes` schedule from INFRASTRUCTURE.md §6.4 exactly, with its final construct ID, so S05 only adds `ReleaseWindow` and no logical ID moves. Target input `{ scheduledTime }`. Orchestrator async retries set to 0, because Scheduler invokes Lambda asynchronously (§12 item 4, confirmed in the task against AWS docs; if it turns out to be synchronous, the setting is removed and the doc corrected). Dev runs the same expression as prod, with no new `StageConfig` field. Resolves Q2. | §6.4 settles the expression and target settings. A partial copy now would mean a logical-ID change in S05. |
| D3 | The worker runs AP-01 then AP-02 for **new or changed** slots only; there is no AP-03 in S02. `SlotChangeDetector.diff` returns only `toWrite`. | DATA_MODEL.md §4 AP-02: skipping unchanged slots is what stops a stream record per slot per run. AP-03 is S05 scope. The consequence is accepted in D30. |
| D4 | Dates are `LondonDate.today(clock.now()).next(7)`: today plus the next 6 London dates. They are fetched one after another (S05 parallelises). An HTTP error, timeout or bad body for **any** date fails the whole message, so SQS retries it; a 200 with an empty list is zero slots. Resolves Q3; what Better returns for an unreleased 7th date is checked live by the user (D31), not by a test. | DATA_MODEL.md §4 "loops over 7 dates". Simplest correct behaviour: writes are idempotent, so a retry repeats nothing harmful. Per-date isolation is S05's key criterion. |
| D5 | Domain classes are the subset in Components and Interfaces. `CourtSlot` uses `isOpen` (stored as `available`). S03 replaces and extends them. | SOFTWARE_ARCHITECTURE.md §4, limited to this path (plan scope). |
| D6 | Port signatures: `BookingProvider.fetchAvailability(court: Court, date: LondonDate)`, and `SlotRepository.save(slot, at: Date)`. | SOFTWARE_ARCHITECTURE.md is inconsistent (§5.2 passes a venue, §6.4 a court ID) and marks both sketches illustrative. Passing the catalogue `Court` keeps venue identifiers out of the use case's hands while giving the adapter what it needs without a second lookup. `save(slot, at)` mirrors `close(slotId, at)` and lets the contract tests assert `updatedAt`. Resolves Q12; folded into SOFTWARE_ARCHITECTURE.md §5.2 and §6.4 at close-out (D28). |
| D7 | The court-check message schema (`CourtCheckMessage`, Zod) lives next to its port in `application/ports/CourtCheckQueue.ts`. `SqsCourtCheckQueue` encodes with it; the worker entrypoint decodes with it. Resolves Q4; later queues (the user-notification queue in S06) follow the same pattern. | One definition for producer and consumer without a new layer-rule exception (entrypoints may not import `adapters/sqs`). The message is the port's contract, not an SQS detail. |
| D8 | Each Lambda has an entry file (`entrypoints/engine/<name>.ts`, the `TennisFunction` entry, wiring only: three lines) and a factory (`create<Name>Handler.ts`) that receives its use case and a `LogSink`. Resolves Q5; every later Lambda copies this split. | Tests import the factory without running composition (which parses env and builds SDK clients at import). The entry stays at the path SOFTWARE_ARCHITECTURE.md §7 names. |
| D9 | Only entrypoints log, through the one Powertools `Logger` in `entrypoints/shared/observability.ts`. Use cases return result objects that the handler logs (`court checked`, `court checks queued`). The stream handler logs `slot opened` with `courtId`, `date`, `startTime`, `spaces`, `costPence`, `eventName`. The worker logs a failed record at error level as `court check failed` with the SQS message ID and the error (name and message) before rethrowing it to the batch processor. Handlers call `logger.addContext(context)`. No Powertools Tracer and no custom metrics: both are deferred to S08, and Lambda active tracing still records each invocation (resolves Q8). | §3: the domain doesn't log; adapters contain no business decisions. Keeps the deploy evidence a single, greppable log message. |
| D10 | `config/env.ts` is the only module that reads `process.env`. Each function has its own Zod env schema, parsed once at cold start by the composition builder. An ESLint `no-restricted-properties` rule (`process.env`) on `backend/src/**` except `backend/src/config/**` enforces it. | §3 "must not read process.env" for domain, and §6.2 rule 8 for repositories, enforced by a check rather than a convention (AGENTIC_WORKFLOW.md §1 principle 6). |
| D11 | The Better adapter uses Node's built-in `fetch` with `AbortSignal.timeout(10_000)` and the legacy headers (`Accept`, `Origin`, `Referer`, `User-Agent`); no `axios`. `BetterApiClient` takes an injectable `fetch`, which tests use to serve recorded fixtures. No test calls the live API. | SOFTWARE_ARCHITECTURE.md §10 says review axios; `fetch` removes a dependency. S01 found live-API tests flaky. |
| D12 | Money is integer pence in the domain and pounds in the item (`cost: 12.85`, DATA_MODEL.md §3.3); the mapper converts (`Math.round(cost * 100)` on read). `ttl` = UTC midnight at the start of (slot date + 7 days), in epoch seconds, computed by the mapper. | Integer pence makes `hasSameStateAs` exact. DATA_MODEL.md fixes the stored shape and "slot date + 7 days"; the exact instant within that day doesn't matter because TTL deletion takes days. |
| D13 | Items are parsed with `CourtAvailabilityItem` on every read (rule 3), including stream images. `decodeSlotChange` unmarshalls with `@aws-sdk/util-dynamodb` and reuses the item schema and `toDomain`. REMOVE records return `null` and are skipped. | §6.3: one stored shape. The ESM filter already drops REMOVE; skipping instead of failing means a filter mistake can't push TTL deletions into the failure queue. |
| D14 | `DynamoTable` gets only `queryAll` (with `paginateQuery`) and `put`. One `DynamoDBDocumentClient` per execution environment with `removeUndefinedValues: true`; SDK default retries. AP-02 is a plain `PutItem` without a condition. | §6.2 rules 5, 7, 9; YAGNI for the rest. DATA_MODEL.md §4 AP-02 has no write guard. |
| D15 | Relative imports have no file extension. Packages stay CommonJS for TypeScript; esbuild bundles to ESM. | Valid under `NodeNext` for CommonJS packages, and works in ts-jest and esbuild without a module-name mapper. |
| D16 | Runtime dependencies in `backend/package.json`, exact pins: `@aws-sdk/client-dynamodb`, `@aws-sdk/lib-dynamodb`, `@aws-sdk/util-dynamodb`, `@aws-sdk/client-sqs`, `@aws-lambda-powertools/logger`, `@aws-lambda-powertools/batch`, `zod`. Root devDependencies: `@types/aws-lambda`, `fast-check`. No `aws-sdk-client-mock`: adapters take `Pick<Client, "send">`, so tests pass small fakes. Approved by the user (resolves Q9). | Smallest set that covers this path. SDK packages pinned to versions that `lib-dynamodb` accepts. |
| D17 | DynamoDB Local runs in Docker through a Jest `globalSetup` for the `integration` project: `docker run -d --rm -p 127.0.0.1::8000 amazon/dynamodb-local:<exact tag> -jar DynamoDBLocal.jar -inMemory`, port read with `docker port`, stopped in `globalTeardown`. Each test file creates its own uniquely named table from the table fixture. The client uses the local endpoint and fixed fake credentials, so no real credentials are ever resolved. No new dependency. Resolves Q10. | `verify` already prechecks Docker. testcontainers would add 15 direct dependencies (`dockerode`, `ssh2`, …) to the audit surface for one container. |
| D18 | The slot-repository contract suite (`backend/test/contract/slotRepository.contract.ts`) runs against `InMemorySlotRepository` in the `unit` project and against `DynamoSlotRepository` in the `integration` project. | SOFTWARE_ARCHITECTURE.md §9. Both implementations exist in S02, so the fake is kept faithful from its first day. S03 adds suites for the other ports. |
| D19 | Fixtures: the `highbury-tennis` 2026-11-12 times **response body only** is extracted from the git-ignored HAR into `backend/test/fixtures/better/times-highbury-tennis-2026-11-12.json` (no headers, cookies or other entries; checked for personal data before commit). Edge cases (empty list, non-2xx, malformed body, odd price) are small hand-written fixtures. SQS, stream and schedule events are hand-written fixtures under `fixtures/events/`. | Recorded data for the happy path, minimal synthetic data for edge cases. The HAR is untrusted content and is treated as data (S00's `researcher` agent is deferred). |
| D20 | Property-based tests use `fast-check` (100 runs each; fewer, at least 25, for the DynamoDB Local contract property) for the pure transforms listed in Correctness Properties. | These are data transformations with large input spaces: round trips, diffs, date arithmetic and parsing. S01 had none. |
| D21 | `StatefulStack` creates `DataTables` (construct ID `DataTables`, table ID `CourtAvailability`) and exposes `tables: StatefulTables`. `buildApp` passes `stateful.tables` into `AppStack` props, which passes `courtAvailability` into `NotificationEngine`. References go Stateful → App only, as weak references. The table's logical ID is captured on first synth and locked by a test. | INFRASTRUCTURE.md §2 and §4. S04 adds the other tables to the same construct; renaming later would replace the table and orphan the stream mapping. |
| D22 | `NotificationEngine` (construct ID `NotificationEngine`) holds only this path's resources, with the settings in the table above. S05 and S06 add to it. | INFRASTRUCTURE.md §4 and §6.4. |
| D23 | cdk-nag acknowledgements, each on the narrowest construct with a reason: `AwsSolutions-DDB3` on CourtAvailability (rebuilt by the next poll, §8); `AwsSolutions-SQS3` on `ScheduleDlq` and `StreamHandlerFailures` (they are themselves failure destinations, which cdk-nag 3.1.0 can't detect); `AwsSolutions-IAM5[Resource::*]` on the stream-handler's default policy, with a reason that names both X-Ray and `dynamodb:ListStreams` (neither supports resource-level permissions); `TennisFunction` already acknowledges this ID with an X-Ray-only reason, so the task checks whether a second acknowledgement on the same construct is accepted, and otherwise adds an optional reason prop to `TennisFunction`; `AwsSolutions-IAM5[Resource::<orchestrator ARN>:*]` on the scheduler role's policy (CDK's `LambdaInvoke` always adds `function:*`, which only covers versions and aliases of that one function). Exact finding IDs are read from the first cdk-nag run. Resolves Q7: both CDK-generated wildcards are acknowledged, and INFRASTRUCTURE.md §8 is updated at close-out (D28). | INFRASTRUCTURE.md §8 policy. The last two are wildcards §8 didn't foresee. |
| D24 | `infrastructure/test/bundles.test.ts` synthesises the app, locates each function's asset (`index.mjs`) in the cloud assembly and, in a child Node process, imports it with the function's env vars set to dummy values. It passes when each module loads and exports a `handler` function. The stream-handler bundle is also invoked with the INSERT fixture, which needs no AWS call, and must return `{ batchItemFailures: [] }`. If any bundle fails with "Dynamic require of … is not supported", add the INFRASTRUCTURE.md §12 item 2 banner to `TennisFunction` and assert it there. | Resolves S01's deferred Q6 with evidence instead of guessing. |
| D25 | The dev deploy and the evidence are USER-RUN (Gate 5). The agent runs `npm run verify` just before; the user runs `aws-vault exec tennis -- npx cdk deploy TennisDev-Stateful TennisDev-App` from `infrastructure/`, waits for the next scheduled run, then runs the evidence commands in Testing Strategy. Physical names are read with `aws cloudformation describe-stack-resources`, so no stack outputs are added. | AGENTIC_WORKFLOW.md gate 5; S00 is deferred, so the agent never runs `aws-vault`. |
| D26 | Three S01 tests encode "no code yet" and change deliberately: `app.test.ts` "contains only AWS::CDK::Metadata" (Property 3) becomes an exact per-stack resource-type list; the five snapshots are regenerated; `workspace.test.ts` "has no production source files under backend/src" is removed. No other S01 test changes. | These assertions were true for S01 only. Changing them is part of S02's diff and is reviewed at gate 4. |
| D27 | Each task's failing tests are written first, in their own sub-task, by the normal task agent. | S00 (`test-author`) is still deferred, as in S01 D21. |
| D28 | Close-out updates: SOFTWARE_ARCHITECTURE.md §5.2 and §6.4 (D6 signatures), §7 (entry + factory split, D8; message contract location, D7), §3 or §8 (`config/` is the only `process.env` reader, D10); INFRASTRUCTURE.md §12 items 2, 4, 5, 10, 12 with what was found, §5 banner row (D24), §8 table (new acknowledgements, D23), §11 (SQS polling note from Cost), §6.4 (the DLQ-never-reached note, D29); SPEC_IMPLEMENTATION_PLAN.md S02 done and any scope change, with the D29 fix and the D30 limitation handed to S05/S08, and the D31 live-check result. | Plan §5: architecture decisions are folded back in the spec's last task. |
| D29 | Keep the INFRASTRUCTURE.md §6.4 court-check queue values (visibility 1,080 s, retention 1 h, `maxReceiveCount: 5`) in S02. With them a message that keeps failing gets about 4 receives and expires before reaching `CourtCheckDlq`. S02 records this in INFRASTRUCTURE.md §6.4 and hands the fix to S05 (worker timing) and S08 (DLQ alarm), for example `maxReceiveCount: 3` or a shorter visibility once dates are fetched in parallel. Resolves Q11. | Changing the values would re-decide §6.4 inside the skeleton. The problem only matters once the S08 alarm exists. |
| D30 | Accept that, without AP-03, a slot booked after it was written stays `available: true` until S05, and that a slot freeing up again then produces no MODIFY and no "slot opened" log. Dev data can be dropped (DESTROY) when S05 lands. Resolves Q6. | The skeleton's job is to prove the path. AP-03 and `toClose` are S05's key criteria. |
| D31 | What Better returns for an unreleased 7th date (before 22:00 London) is checked once by the user with `curl` against the live API, just before the dev deploy, and the HTTP status and body shape are recorded in the deploy task. No test calls the live API. If it is a non-2xx, D4 still applies: dates 1–6 are written before date 7 fails, the message is retried, and the finding goes into SPEC_IMPLEMENTATION_PLAN.md as an S05 input (per-date isolation). `BetterApiError` names the date and the HTTP status, so the worker's error log shows which date failed. Resolves the live-check part of Q3. | Live calls stay out of the test suite (S01 found them flaky). The answer decides how urgent S05's per-date isolation is, not whether S02 works. |

## Error Handling

| Scenario | Condition | Response | Recovery |
|---|---|---|---|
| Better HTTP error or timeout | Non-2xx, network error, or no response in 10 s for any date | `BetterApiError` naming the date and HTTP status (D31); the record fails, `batchItemFailures` names it; slots already written for earlier dates stay | SQS redelivers after 1,080 s; with the §6.4 values the message expires after 4 receives instead of reaching the DLQ (D29) |
| Better format change | Body fails `BetterTimesResponse`, or a `BOOK` slot has an unparseable price, or `date` differs from the request | `BetterApiError` / `ValidationError` naming the field; record fails | Update the schema and fixture; the next scheduled run recovers |
| Bad court-check message | Body isn't JSON or fails `CourtCheckMessage` | `ValidationError`; record fails; logged with the message ID | Retries can't fix it; it reaches the DLQ or expires. Acceptable at one producer we control. |
| Unknown court | `CourtCatalogue.get` doesn't know the ID | `ValidationError("Unknown court …")`; record fails | Same as above; fix the catalogue |
| DynamoDB error | Throttling or service error after SDK retries | Error propagates; record fails | SQS retry; PutItem is idempotent |
| Invalid stored item | AP-01 returns an item that fails `CourtAvailabilityItem` | `ValidationError` naming the key and fields; record fails | Fix or delete the item by hand (dev only); never written by S02 code |
| Invalid stream record | Missing `NewImage` or image fails the schema | Record fails; Powertools reports it | 2 retries, bisect, then metadata to `StreamHandlerFailures` after at most 1 h |
| Orchestrator fails | SQS rejects some batch entries, or any error | `CourtCheckQueueError` listing failed entries; invocation errors | No async retry (0); the next run is 15 minutes later |
| Scheduler can't invoke | Lambda throttled or unavailable | Scheduler retries twice within 10 minutes | Event goes to `ScheduleDlq` (alarm in S08) |
| Missing env var | A function starts without its env var | Zod error at cold start; every invocation fails | Fix the construct; `NotificationEngine.test.ts` asserts each function's env |
| Bundle can't load | A CommonJS dependency needs `require` in ESM | `bundles.test.ts` fails before deploy | Add the `createRequire` banner (D24) |
| Stream mapping starts late | `LATEST` begins when the mapping is enabled, a minute or so after deploy | Writes before that aren't delivered | Take the evidence from a scheduled run that starts after the deploy finished |

## Testing Strategy

### Unit testing approach (`unit` project)

- **Domain:** `CourtId`, `LondonDate` (parse rejects invalid dates; `today` at instants either side of midnight UTC in
  BST and GMT, and on both clock-change days; `next(7)`), `SlotId` format, `CourtSlot.create` validation and
  `hasSameStateAs`, `SlotChange.opensSlot` for every (before, after) open/closed combination, `SlotChangeDetector`
  (new, unchanged, changed spaces, changed cost, reopened, duplicate fetched IDs), `CourtCatalogue`.
- **Use cases with fakes:** `CheckCourtAvailability` writes new slots, skips unchanged, writes changed, uses the 7
  London dates from `FixedClock`, passes the catalogue court to the provider, stops and rethrows on a provider error,
  rejects an unknown court. `QueueCourtChecks` enqueues every catalogue court once.
- **Adapters:** `BetterProvider` + `BetterApiClient` against the recorded fixture (6 slots, 13:00 and 18:00 present,
  16:00 FULL absent, `costPence` 1285, booking URL), request URL, query and headers, non-2xx, timeout, malformed body,
  date mismatch; `parsePence`; keys and mapper; `decodeSlotChange` for INSERT, MODIFY opening, MODIFY not opening,
  REMOVE, missing image, invalid image; `SqsCourtCheckQueue` chunking and failed-entry error with a recording client;
  `BookingProviderRegistry`; `loadEnv`.
- **Entrypoints with fixture events and fake use cases:** worker parses the body, calls `execute` with the court ID,
  logs the result, returns no failures; a bad body or a throwing use case gives a batch item failure (the
  single-record batch then makes Powertools throw its full-batch error, which is the expected Lambda error). Stream
  handler logs exactly the opening records and reports failing records. Orchestrator validates `scheduledTime` and
  logs it with `courtsQueued`.
- **Lint rule:** extend `scripts/test/lint.test.ts` to show `no-restricted-properties` (`process.env`) applies to
  `backend/src/domain/x.ts` and not to `backend/src/config/env.ts`.

### Integration testing approach (`integration` project, DynamoDB Local)

- `dynamoSlotRepository.test.ts` runs the shared contract suite (D18) against `DynamoSlotRepository` on a table
  created from the table fixture, plus Dynamo-specific checks: the stored item matches the DATA_MODEL.md §3.3 shape
  attribute for attribute; `listForCourtDay` reads only its own partition; an item with an unknown attribute makes
  `listForCourtDay` throw `ValidationError`.
- No integration test calls AWS or Better.

### Infrastructure testing approach (`aws-cdk-lib/assertions`)

- **`DataTables.test.ts`:** key schema, attribute definitions and stream view type equal the table fixture; TTL `ttl`;
  on-demand; no `TableName`; prod `DeletionPolicy`/`UpdateReplacePolicy` `Retain` and deletion protection on; dev
  `Delete` and protection off; the locked logical ID (resolves §12 item 10: which resource type `TableV2` emits);
  `RequireRetention` passes in prod; the DDB3 acknowledgement exists with a reason.
- **`NotificationEngine.test.ts`:** per function runtime/entry/timeout/env exactly; orchestrator `EventInvokeConfig`
  `MaximumRetryAttempts: 0`; schedule `ScheduleExpression`, `ScheduleExpressionTimezone: Europe/London`,
  `FlexibleTimeWindow.Mode: OFF`, retry policy (2, 600 s), DLQ ARN, input; scheduler role trust conditions; queues
  (visibility ≥ 6 × worker timeout read with `Capture`, retention, redrive `maxReceiveCount: 5`, SSE, TLS-only
  policy on all four); worker ESM (`BatchSize 1`, `ReportBatchItemFailures`, `ScalingConfig.MaximumConcurrency 2`);
  stream ESM (`FilterCriteria` exactly, `LATEST`, `BatchSize 100`, bisect, `MaximumRetryAttempts 2`,
  `MaximumRecordAgeInSeconds 3600`, `ParallelizationFactor 1`, destination ARN); IAM statements per role with
  `Match.objectEquals` (worker: exactly `Query` and `PutItem` on the table ARN, no `index/*`, which resolves §12 item
  12 for this table); no physical names; cdk-nag passes with exactly the D23 acknowledgements.
- **`bundles.test.ts`:** D24.
- **`app.test.ts` / `snapshot.test.ts`:** D26; plus "AppStack has no `Fn::ImportValue`" (weak references) and "the
  dependency goes Stateful → App only".

### Property-based testing approach

**Property Test Library**: fast-check 5 (D20), 100 runs per property unless stated. Generators: court IDs from the
`CourtId` alphabet, any valid `LondonDate` between 2000 and 2100, `HH:mm` start times, spaces 0–50, cost 0–100,000
pence, any `Date` instant between 2000 and 2100 for clocks. Each property test is tagged
`Feature: 02-walking-skeleton, Property N: <title>`.

### Acceptance dry runs and deploy evidence

Before deploy (agent, recorded in the checkpoint task):
1. `npm run verify` passes; summary pasted.
2. `bundles.test.ts` output shows each bundle loaded, and whether the banner was needed.

USER-RUN before the deploy, before 22:00 London time (D31, no AWS credentials needed): the unreleased 7th date check.
`curl -sS -o better-d7.json -w '%{http_code}\n' -H 'Accept: application/json' -H 'Origin: https://bookings.better.org.uk' -H 'Referer: https://bookings.better.org.uk/' 'https://better-admin.org.uk/api/activities/venue/islington-tennis-centre/activity/highbury-tennis/v2/times?date=<today + 6>'`
(run in a temp folder, not the repo). Record the status code and whether the body has a `data` array, and whether it is
empty.

USER-RUN after `aws-vault exec tennis -- npx cdk deploy TennisDev-Stateful TennisDev-App` (from `infrastructure/`):
1. `aws-vault exec tennis -- aws cloudformation describe-stack-resources --stack-name TennisDev-Stateful --region eu-west-2`
   and the same for `TennisDev-App`: note the table name and the three log group names.
2. After the next quarter-hour inside 07:00–21:45 or 23:00–23:45 London time:
   `aws-vault exec tennis -- aws logs filter-log-events --region eu-west-2 --log-group-name <orchestrator group> --filter-pattern '"court checks queued"'`,
   then the same on the worker group with `'"court checked"'`.
3. `aws-vault exec tennis -- aws dynamodb query --region eu-west-2 --table-name <table> --key-condition-expression "courtDate = :k" --expression-attribute-values '{":k":{"S":"highbury-tennis#<today>"}}'`
   for today's London date: items present with the DATA_MODEL.md §3.3 attributes.
4. `aws-vault exec tennis -- aws logs filter-log-events --region eu-west-2 --log-group-name <stream-handler group> --filter-pattern '"slot opened"'`:
   at least one line with `eventName` `INSERT` whose slot matches an item from step 3.
5. `aws-vault exec tennis -- aws sqs get-queue-attributes --region eu-west-2 --queue-url <each of the three failure queues> --attribute-names ApproximateNumberOfMessages`: all 0.
6. If the 7th date check returned a non-2xx: `aws-vault exec tennis -- aws logs filter-log-events --region eu-west-2 --log-group-name <worker group> --filter-pattern '"court check failed"'`
   shows a `BetterApiError` with the failed date and status, and step 3 still shows items for dates 1–6 (D31). The finding is recorded for S05.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

Each property names the requirements.md criteria it validates. Each property test is tagged
`Feature: 02-walking-skeleton, Property N: <title>`.

### Property 1: Slot item round trip

For any valid `CourtSlot` and any instant `at`, `toDomain(toItem(slot, at))` equals `slot` (same `SlotId`, `isOpen`,
`spaces`, `costPence`, `bookingUrl`); the item passes `CourtAvailabilityItem`; its `courtDate` and `startTime` equal
`primaryKey(slot.id)`; its `ttl` equals `ttlFor(slot.id.date)`; and `updatedAt` equals `at.toISOString()`.

**Validates: Requirements 7.1, 7.2, 7.5**

### Property 2: Key builders round trip

For any `CourtId` and `LondonDate`, `parseCourtDate(courtDate(courtId, date))` returns the same court ID and date,
and two different (court, date) pairs never produce the same `courtDate`.

**Validates: Requirements 7.2, 7.3**

### Property 3: Stream decoding agrees with the mapper and detects openings exactly

For any `after` slot and optional `before` slot with the same `SlotId`, a stream record built by marshalling
`toItem(before)` and `toItem(after)` as `OldImage`/`NewImage` (INSERT when `before` is absent, MODIFY otherwise)
decodes to a `SlotChange` whose slots equal `before` and `after`, and `opensSlot()` is true exactly when `after.isOpen`
and (`before` is absent or `before.isOpen` is false). For any REMOVE record, `decodeSlotChange` returns `null`.

**Validates: Requirements 9.2, 9.3, 9.4, 9.6, 9.7**

### Property 4: Change detection writes exactly the new or changed slots

For any stored list and fetched list of slots for one court-day (fetched IDs unique), `diff(stored, fetched).toWrite`
contains exactly the fetched slots that have no stored slot with the same `SlotId` or whose state differs from it,
each once, in fetched order. Applying the writes to `stored` and diffing again with the same `fetched` gives an empty
`toWrite` (idempotence), and `diff(x, x).toWrite` is empty for any `x`.

**Validates: Requirements 6.4**

### Property 5: A check covers the London week and leaves the repository matching the provider

For any clock instant and any provider responses (open slots for the requested court and date), after
`CheckCourtAvailability.execute(court)` with fakes: the provider was called exactly once for each of the 7 consecutive
London dates starting at `LondonDate.today(now)`, in order; for every fetched slot, the repository holds a slot with
the same state; slots that were already stored with the same state were not saved again; and `slotsWritten` equals the
number of saves.

**Validates: Requirements 6.2, 6.3, 6.5, 6.9**

### Property 6: Better parsing keeps exactly the bookable slots

For any generated Better times response for date D (any mix of statuses, spaces 0–10, `£x.yy` prices),
`BetterProvider.fetchAvailability(court, D)` returns one `CourtSlot` per entry with status `BOOK` and `spaces > 0`,
with `startTime` = `starts_at.format_24_hour`, the same `spaces`, `costPence` = `parsePence(price)`, `isOpen` true and
`bookingUrl` = `bookingUrl(court.venue, D)`, and no others.

**Validates: Requirements 5.2, 5.3**

### Property 7: The slot repository behaves like a map keyed by SlotId

For any sequence of `save(slot, at)` calls on slots spread over a few court-days, `listForCourtDay(court, date)`
returns, for each `SlotId` in that court-day, the last saved state, and no slot from any other court-day. Run against
`InMemorySlotRepository` (unit, 100 runs) and `DynamoSlotRepository` on DynamoDB Local (integration, at least 25 runs).

**Validates: Requirements 7.3, 7.4, 7.7**

### Property 8: Every catalogue court is queued exactly once

For any catalogue of 1–25 distinct courts, `QueueCourtChecks.execute()` through `SqsCourtCheckQueue` with a recording
client sends exactly one message per court, each body parses with `CourtCheckMessage` back to that court's ID, every
`SendMessageBatch` call has at most 10 entries, and `courtsQueued` equals the catalogue size.

**Validates: Requirements 2.1, 2.2, 2.3**

### Property 9: London dates are consecutive across clock changes

For any instant `now` and n in 1–14, `LondonDate.today(now).next(n)` has n dates, the first equals the Europe/London
calendar date of `now` (as computed by `Intl.DateTimeFormat`), and each date is exactly one calendar day after the
previous, including across the March and October clock changes.

**Validates: Requirements 4.2, 4.3**

### Example-based checks (not properties)

Fixed values and one-off checks are example tests: the recorded Better fixture, error paths, entrypoint event
handling, every CDK setting, the bundle import, the lint rule, and the USER-RUN deploy evidence.

## Performance Considerations

- Worker duration is the main variable cost (INFRASTRUCTURE.md §6.4 cost flag). One court with 7 sequential requests
  at a few hundred milliseconds each is about 3–5 s per run, far below the 180 s timeout and the free tier.
- `maxConcurrency: 2` on the worker mapping caps parallel load on Better and cost, with no reserved concurrency.
- The bundle test uses local esbuild only; `CDK_DOCKER` stays unusable in tests as in S01.

## Security Considerations

- Least privilege per function (Grants table); the only wildcards are the acknowledged ones in D23.
- No secrets: the Better endpoints are public. Integration tests use a local endpoint and fake credentials, so they
  can't reach AWS even when the shell has credentials.
- Trust boundaries are validated with Zod: the schedule input, SQS bodies, Better responses, stored items and stream
  images.
- The HAR may contain cookies and request headers; only one response body is copied into the repo (D19).
- All `aws-vault exec tennis --` commands are USER-RUN; the agent never deploys and never touches prod (Q2 of S01
  still applies: no hooks enforce this while S00 is deferred).

## Cost

| Item | Monthly (dev) | Basis |
|---|---|---|
| Lambda | $0 | About 64 runs/day: orchestrator ≈ 1 s, worker ≈ 5 s, stream handler ≈ 1 s at 256 MB ≈ 3,000 GB-s/month, against 400,000 free (shared with legacy) |
| Scheduler | $0 | ≈ 1,900 invocations/month, 14 million free |
| DynamoDB | < $0.01 | ≈ 13,500 small Queries and a few hundred PutItems a month, on-demand; stream reads by Lambda are free |
| SQS | $0–$0.30 | **Flag:** an SQS event source mapping long-polls even when idle, roughly in the hundreds of thousands of requests a month per queue. The account's 1 million free requests are shared with the legacy stack's two queues. Check Cost Explorer a week after deploy and record the real figure in INFRASTRUCTURE.md §11. |
| CloudWatch Logs | $0 | A few MB a month at INFO, inside 5 GB |
| X-Ray | $0 | ≈ 6,000 traces a month, 100,000 free |
| **Total** | **≈ $0–$0.30** | Nothing approaches the £5 limit |

Better load: dev adds 7 requests per run, about 450 a day, on top of legacy's ≈ 1,450 (accepted in D2).

## Resolved questions

The user accepted the recommended answer to every question at the design gate. No question is left open.

| # | Question | Resolution | Decision |
|---|---|---|---|
| Q1 | Which Better court does the skeleton poll? | `highbury-tennis` (`islington-tennis-centre` / `highbury-tennis`) | D1 |
| Q2 | How does dev avoid hammering Better? | Dev uses the same schedule as prod; no new `StageConfig` field. About 450 extra requests a day behind `maxConcurrency: 2`. | D2 |
| Q3 | What does the worker do when one date fails, including an unreleased 7th date? | A 200 with an empty list is zero slots; any HTTP error, timeout or bad body fails the whole message. What Better returns for an unreleased date is a USER-RUN live check at deploy time, recorded in the deploy task, not a test. | D4, D31 |
| Q4 | Where does a queue's message contract live? | Next to its port in `application/ports/` | D7 |
| Q5 | Entry file plus `create<Name>Handler` factory per Lambda? | Yes; the entry file is wiring only | D8 |
| Q6 | Is the stale-`available` data without AP-03 acceptable? | Accepted; AP-03 and `toClose` stay in S05 | D3, D30 |
| Q7 | Acknowledge the two CDK-generated wildcards (`dynamodb:ListStreams` on `*`, scheduler `function:*`)? | Acknowledge both with reasons; update INFRASTRUCTURE.md §8 at close-out | D23, D28 |
| Q8 | Powertools Tracer now or in S08? | Deferred to S08 | D9 |
| Q9 | Approve the D16 dependencies? | Approved (7 runtime, 2 dev, exact pins) | D16 |
| Q10 | DynamoDB Local through `docker run` or testcontainers? | `docker run` Jest global setup, no new dependency | D17 |
| Q11 | The §6.4 queue values mean a failing message never reaches the DLQ. | Keep §6.4's values; record the problem in §6.4 and hand the fix to S05/S08 | D29, D28 |
| Q12 | Port signatures for `fetchAvailability` and `save`? | `fetchAvailability(court, date)` and `save(slot, at)`; fold into SOFTWARE_ARCHITECTURE.md at close-out | D6, D28 |

### Conflicts found in the design inputs

| Conflict | Status |
|---|---|
| SOFTWARE_ARCHITECTURE.md §5.2 vs §6.4: `fetchAvailability(venue, date)` vs `fetchAvailability(courtId, date)` | Resolved by Q12 (D6). Close-out doc edit: §5.2 and §6.4 get `fetchAvailability(court, date)`. |
| SOFTWARE_ARCHITECTURE.md §6.4 `save(slot)` vs `close(slotId, at)` | Resolved by Q12 (D6). Close-out doc edit: §6.4 gets `save(slot, at)`. |
| INFRASTRUCTURE.md §8 wildcard policy vs what CDK generates on this path | Resolved by Q7 (D23). Close-out doc edit: §8 lists both new acknowledgements and why. |
| INFRASTRUCTURE.md §6.4 court-check retention vs `maxReceiveCount` | Not fixed in S02 (Q11, D29). Close-out doc edit: §6.4 records the problem; SPEC_IMPLEMENTATION_PLAN.md hands the fix to S05/S08. |
| `infrastructure/lib/stacks/StatefulStack.ts` says "Empty until S04"; the plan gives S02 the CourtAvailability table | Resolved in code: S02 follows the plan and updates the comment (task 8). No doc edit. |
