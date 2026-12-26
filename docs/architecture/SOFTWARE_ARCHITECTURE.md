# Software architecture and code structure

> **Status:** partly built. S01 (`01-foundation`) built the workspace, tooling, layer rules and empty `backend/`
> folders (§8). The layers' code is still the proposed plan.
> **Last updated:** December 2026
> Goes with [`component-architecture.drawio`](./component-architecture.drawio) (what runs where) and
> [`DATA_MODEL.md`](./DATA_MODEL.md) (tables and access patterns `AP-01`…`AP-13`).

This document describes how the backend code is organised: its layers, what each one owns, how they depend on each
other, how DynamoDB is accessed, how it's tested, and where every file lives. It doesn't decide product features.

---

## 1. Summary

- **Layers:** the backend uses **hexagonal architecture** (also called ports and adapters), the structure AWS
  Prescriptive Guidance recommends for Lambda. There are four layers: **domain**, **application** (use cases and
  ports), **adapters** and **entrypoints**, plus a **composition root** that wires them together.
- **DynamoDB access:** each table is reached only through **one repository class per table**. Every repository method
  is one access pattern from `DATA_MODEL.md`, and there are no generic `findAll`/`scan`/`update(anything)` methods. If
  a query isn't in the access-pattern list, it doesn't exist in code.
- **Classes and composition:** domain entities and value objects are classes that enforce their own rules. Use cases
  are classes that receive their dependencies through the constructor. Shared behaviour comes from **composition**
  (a `DynamoTable` helper), not from base-class inheritance.
- **Lambda handlers stay thin:** parse and validate the event, call one use case, map the result. Powertools for AWS
  Lambda covers logging, tracing, batch failures, event parsing and HTTP routing.
- **Testing follows the layers:** pure unit tests for the domain; in-memory fakes for use cases; DynamoDB Local
  integration tests for repositories; CDK assertion tests for infrastructure.

---

## 2. Research: what best practice says

### 2.1 Structure: hexagonal architecture

AWS Prescriptive Guidance recommends splitting a Lambda codebase into **entrypoints** (primary adapters), **domain**
(business logic and the interfaces it needs) and **adapters** (secondary adapters such as database repositories). The
domain depends on nothing else. The same guidance says to use the repository pattern to store and load the domain
model, to prefer "composition over inheritance … do not build complex object hierarchies", and to keep application
and infrastructure code in one repository.
([Hexagonal architectures: best practices](https://docs.aws.amazon.com/prescriptive-guidance/latest/hexagonal-architectures/best-practices.html),
[FAQ](https://docs.aws.amazon.com/prescriptive-guidance/latest/hexagonal-architectures/faq.html),
[Developing evolutionary architecture with AWS Lambda](https://aws.amazon.com/blogs/compute/developing-evolutionary-architecture-with-aws-lambda/))

The AWS Lambda Handler Cookbook uses the same three layers: handler, logic, and integration adapters.
([Serverless blueprints best practices](https://aws.amazon.com/blogs/infrastructure-and-automation/best-practices-for-accelerating-development-with-serverless-blueprints/))

### 2.2 Lambda and SDK practices

From the Lambda developer guide and the AWS SDK for JavaScript v3 guidance:
- **Keep the Lambda handler separate from the core logic,** so the logic can be unit tested.
- **Create SDK clients outside the handler** so warm invocations reuse them and their connections. Make the API calls inside.
- Import client packages from their root, and use the small modular clients (`DynamoDBClient` + `send(Command)`).
- Use `@aws-sdk/lib-dynamodb` (DocumentClient) for native JS types, with `removeUndefinedValues: true`.
- Use the SDK's `paginate*` helpers instead of handling `LastEvaluatedKey` by hand.
- Keep each deployment package small. esbuild bundling per function (CDK `NodejsFunction`) does this.

### 2.3 Accessing DynamoDB: options compared

| Option | What it is | For | Against | Verdict |
|---|---|---|---|---|
| A. DocumentClient calls inside each Lambda (today) | Each handler builds its own parameters | No abstraction | Key formats and expressions copied across files; six separate clients; business logic can't be tested without mocking the SDK; any handler can run any query, including `Scan` | Replace |
| B. Hand-written repository per table, on DocumentClient | A class per table with one method per access pattern | Explicit and easy to read; matches the four known tables and 13 patterns; nothing new to learn; enforces "no pattern, no query" | Some expression boilerplate, which a shared helper removes | **Chosen** |
| C. Entity library: [ElectroDB](https://electrodb.dev) or [DynamoDB-Toolbox](https://www.dynamodbtoolbox.com) | A type-safe schema that builds keys and expressions | Typed builders; validation; best with single-table designs and composite keys | Another dependency and its own query language. Our keys are simple and the tables are separate, so the benefit is small. It still needs a repository in front to keep the domain independent. | Not now. It could be adopted inside the repositories later without changing any other layer. |
| D. Generic `BaseRepository<T>` with CRUD | A base class with `get/put/update/delete/list`, inherited per table | Less code per table | Encourages unplanned queries (`list` becomes `Scan`); inheritance ties every table to one shape; hides the access patterns | Rejected |

The principle behind B, from DynamoDB modelling guidance: every read must resolve to a planned `GetItem`, `Query` or
`BatchGetItem`. A repository whose public methods are exactly those planned patterns makes that rule visible in the
type system.

### 2.4 Powertools for AWS Lambda (TypeScript)

[Powertools](https://docs.aws.amazon.com/powertools/typescript/latest/) is AWS's library for these Lambda concerns. It
is modular, so each function installs only the parts it uses.

| Utility | Use here |
|---|---|
| Logger | Structured JSON logs with Lambda context and a correlation ID |
| Tracer | X-Ray traces through SQS, streams, DynamoDB and SES. Free tier: 100,000 traces a month, against an expected few thousand. |
| Batch Processing | Partial-batch failure reporting for both SQS consumers and both stream consumers |
| Parser (Zod) | Validate SQS bodies and stream records into typed objects at the edge |
| Event Handler (HTTP) | Routing, Zod request validation, and error-to-status mapping for the HTTP API Lambdas |
| Metrics | **Use sparingly.** Each custom CloudWatch metric costs about $0.30 a month. Prefer log-based queries until a metric earns an alarm. |
| Idempotency | Not used. `DATA_MODEL.md` §6 explains why no route needs it. |

---

## 3. Layers

```mermaid
flowchart LR
    subgraph EP["entrypoints (primary adapters)"]
        API["api/*<br/>HTTP API handlers"]
        ENG["engine/*<br/>SQS, stream, schedule handlers"]
    end
    subgraph APP["application"]
        UC["use cases<br/>(one class each)"]
        PORTS["ports<br/>(interfaces)"]
    end
    subgraph DOM["domain"]
        ENT["entities and value objects<br/>pure rules, no I/O"]
    end
    subgraph AD["adapters (secondary)"]
        DDB["dynamodb/*<br/>repositories"]
        OTHER["ses, sqs,<br/>booking providers"]
    end
    COMP["composition root<br/>wires adapters into use cases"]

    API --> UC
    ENG --> UC
    UC --> PORTS
    UC --> ENT
    PORTS --> ENT
    DDB -. implements .-> PORTS
    OTHER -. implements .-> PORTS
    DDB --> ENT
    COMP --> UC
    COMP --> DDB
    COMP --> OTHER
    API --> COMP
    ENG --> COMP
```

**The dependency rule:** arrows point inwards. `domain` imports nothing from the other layers and no AWS SDK.
`application` imports only `domain`. `adapters` import `application/ports` and `domain`. `entrypoints` import
`application` and the composition root. Only the composition root knows which adapter fills which port. A
dependency-cruiser rule in CI enforces this (§8).

| Layer | Owns | Must not |
|---|---|---|
| **domain** | Entities, value objects and pure domain services. Rules such as "this slot falls inside this window", "these preferences expand to these subscription keys", "what changed between stored and fetched slots" | Do I/O, import the AWS SDK, read `process.env`, or log |
| **application** | One use case class per business operation. Port interfaces for everything outside the process. Orchestration of the order of calls | Know table names, DynamoDB attribute names, HTTP status codes or event shapes |
| **adapters** | Port implementations: DynamoDB repositories, the SES sender, SQS publishers, Better and ClubSpark clients. Mapping between domain objects and stored items or API payloads. Turning AWS errors into domain results | Contain business decisions |
| **entrypoints** | One file per Lambda. Parse and validate the event (Zod), get the caller's identity, call one use case, map the result to a response or batch-failure list | Contain business logic, or call AWS directly |
| **composition** | Create clients and adapters once per cold start and inject them into use cases | Be imported by domain, application or adapters |

---

## 4. Domain model

These are small, behaviour-rich classes. They're immutable where practical, they check their own rules in factory
methods, and they never touch I/O. The names describe responsibilities. Exact fields follow `DATA_MODEL.md`.

| Class | Kind | Responsibility |
|---|---|---|
| `CourtId` | value object | A court ID that is valid against the court catalogue |
| `LondonDate` | value object | A calendar date in Europe/London, with `dayOfWeek()` and `next(n)`. Removes the current UTC date bug. |
| `SlotId` | value object | `court + date + startTime`. Equality and `toString()` for dedupe sets. |
| `CourtDayHour` | value object | The subscription key. `fromSlot(slot)` and `toString()` are the single source of the `court#day#hour` format in the domain. |
| `DayTimeWindow` | value object | `day`, `hourStart`, `hourEnd` with range rules, and `contains(date, time)` |
| `CourtSlot` | entity | A slot's state: `isOpen`, `spaces`, `cost`, `bookingUrl`. `hasSameStateAs(other)` and `close()`. |
| `SlotChangeDetector` | domain service | `diff(stored, fetched)` → `{ toWrite, toClose }`. Pure version of the worker's comparison logic. |
| `Preferences` | aggregate root | A user's courts, windows and `active` flag. `create()` checks the rules, `subscriptionKeys()` expands to `CourtDayHour`s, `wants(slot)` matches, and `pause()`. |
| `SubscriptionPlan` | domain service | `reconcile(desired, actual)` → `{ add, remove }` for the sync |
| `Notification` | entity | A sent email: user, time, `SlotId` set, delivery status. `coversSameSlotsAs(slots)` for dedupe. |
| `CourtCatalogue` | domain reference data | Court ID → display name, provider name, venue identifiers. Code, not data. |
| Domain errors | classes | `ValidationError`, `NotFoundError`. The entrypoints map them to responses. |

Inheritance only appears for error classes. Everything else uses composition.

---

## 5. Application layer

### 5.1 Use cases

There's one class per operation. Each class's constructor lists every port it needs, so its dependencies can be read
straight from its constructor.

| Use case | Triggered by (entrypoint) | Ports used | Access patterns |
|---|---|---|---|
| `QueueCourtChecks` | `engine/orchestrator` | `CourtCheckQueue`, `CourtCatalogue` | none |
| `CheckCourtAvailability` | `engine/worker` | `BookingProviderRegistry`, `SlotRepository`, `Clock` | AP-01, AP-02, AP-03 |
| `FindSubscribersForOpenedSlots` | `engine/stream-handler` | `SubscriptionRepository`, `UserNotificationQueue` | AP-04 |
| `NotifyUser` | `engine/notifier` | `PreferencesRepository`, `SlotRepository`, `NotificationRepository`, `EmailSender`, `Clock` | AP-05, AP-06, AP-07, AP-08 |
| `SyncSubscriptions` | `engine/subscription-sync` | `SubscriptionRepository` | AP-12, AP-13 |
| `GetPreferences` | `api/get-preferences` | `PreferencesRepository` | AP-09 |
| `SavePreferences` | `api/put-preferences` | `PreferencesRepository`, `Clock` | AP-10 |
| `ListNotifications` | `api/list-notifications` | `NotificationRepository` | AP-11 |

`EmailComposer` is a pure application service. It turns `(user, slots)` into subject, text and HTML, and `NotifyUser`
uses it. Rendering is kept apart from sending, so the email format can be tested without SES.

### 5.2 Ports

```mermaid
classDiagram
    direction LR
    class PreferencesRepository {
        <<interface>>
        +get(userId) Preferences
        +save(preferences) void
    }
    note for PreferencesRepository "get: AP-05, AP-09 (null if none)\nsave: AP-10"
    class SubscriptionRepository {
        <<interface>>
        +userIdsFor(key) UserId[]
        +keysFor(userId) CourtDayHour[]
        +apply(userId, add, remove) void
    }
    note for SubscriptionRepository "userIdsFor: AP-04\nkeysFor: AP-12\napply: AP-13"
    class SlotRepository {
        <<interface>>
        +listForCourtDay(courtId, date) CourtSlot[]
        +listOpenForCourtDay(courtId, date) CourtSlot[]
        +save(slot) void
        +close(slotId, at) boolean
    }
    note for SlotRepository "listForCourtDay: AP-01\nlistOpenForCourtDay: AP-06\nsave: AP-02\nclose: AP-03"
    class NotificationRepository {
        <<interface>>
        +latestFor(userId) Notification
        +record(notification) void
        +listFor(userId, page) Page~Notification~
    }
    note for NotificationRepository "latestFor: AP-07 (null if none)\nrecord: AP-08\nlistFor: AP-11"
    class BookingProvider {
        <<interface>>
        +fetchAvailability(venue, date) CourtSlot[]
    }
    class EmailSender {
        <<interface>>
        +send(email) MessageId
    }
    class CourtCheckQueue {
        <<interface>>
        +enqueue(courtIds) void
    }
    class UserNotificationQueue {
        <<interface>>
        +enqueue(userIds) void
    }
    class Clock {
        <<interface>>
        +now() Date
    }
```

The access-pattern IDs in the notes are the link to `DATA_MODEL.md`. Adding a method to a repository means adding a
pattern there first.

`BookingProvider` already exists in `lambda/types/booking-provider.ts` and is already a port. It moves into
`application/ports` and returns domain `CourtSlot`s instead of `NormalizedSlot`.

---

## 6. DynamoDB access design

### 6.1 Structure

```mermaid
classDiagram
    direction TB
    class DynamoTable {
        -client: DynamoDBDocumentClient
        +tableName: string
        +get(key) Item | undefined
        +queryAll(input) Item[]
        +queryPage(input, cursor, limit) Page~Item~
        +put(item, condition?) boolean
        +update(input) boolean
        +batchWrite(puts, deletes) void
    }
    class DynamoSlotRepository {
        -table: DynamoTable
    }
    class DynamoSubscriptionRepository {
        -table: DynamoTable
        -byUserIndex: string
    }
    class DynamoPreferencesRepository {
        -table: DynamoTable
    }
    class DynamoNotificationRepository {
        -table: DynamoTable
    }
    class SlotRepository {
        <<interface>>
    }
    class SubscriptionRepository {
        <<interface>>
    }
    class PreferencesRepository {
        <<interface>>
    }
    class NotificationRepository {
        <<interface>>
    }
    SlotRepository <|.. DynamoSlotRepository
    SubscriptionRepository <|.. DynamoSubscriptionRepository
    PreferencesRepository <|.. DynamoPreferencesRepository
    NotificationRepository <|.. DynamoNotificationRepository
    DynamoSlotRepository *-- DynamoTable
    DynamoSubscriptionRepository *-- DynamoTable
    DynamoPreferencesRepository *-- DynamoTable
    DynamoNotificationRepository *-- DynamoTable
```

Each table's folder under `adapters/dynamodb/<table>/` contains:

| File | Responsibility |
|---|---|
| `<Table>Item.ts` | The **stored shape**: a Zod schema plus the inferred `type`, using DynamoDB attribute names (`courtDate`, `startTime` …). The only place those names appear. |
| `<table>Keys.ts` | Key builders and parsers, e.g. `courtDate(courtId, date)`, `primaryKey(slotId)`. The only place key formats such as `court#YYYY-MM-DD` are written. |
| `<table>Mapper.ts` | `toItem(domain)` and `toDomain(item)`. Domain objects never see attribute names. |
| `Dynamo<Table>Repository.ts` | Implements the port. One method per access pattern, built on `DynamoTable`. |

### 6.2 Rules for repositories

1. **One public method per access pattern.** It's named for the business question (`userIdsFor`), and its doc
   comment carries the `AP-xx` ID. There's no `Scan` and no method that takes raw expressions.
2. **Domain types in, domain types out.** Callers never see DynamoDB items, keys, cursors or SDK types.
   `Page<T>` carries an **opaque cursor**.
3. **Validate items when reading.** `toDomain` parses the item with its Zod schema, so a schema drift or a bad
   hand-made item fails loudly at the adapter instead of somewhere deep in business logic.
4. **Write guards live in the repository.** `attribute_exists` and `attribute_not_exists` conditions from
   `DATA_MODEL.md` §4 are part of the method. A failed condition becomes a domain result (`close()` returns `false`)
   rather than an exception the caller has to recognise.
5. **Pagination is handled inside.** `queryAll` uses the SDK's `paginateQuery` for bounded patterns. `queryPage` is
   used where the API pages results (AP-11).
6. **Cursors are checked against the caller.** A decoded cursor is accepted only if its partition key equals the
   caller's `userId`. Otherwise a crafted cursor could point the query at someone else's data.
7. **Batch writes retry.** `batchWrite` chunks into groups of 25 and retries `UnprocessedItems` with exponential
   backoff and jitter. That retry code is written once, in `DynamoTable`.
8. **Table names come from configuration.** They're injected through the constructor, never read from `process.env`
   inside a repository.
9. **One DocumentClient per execution environment.** It's created in the composition root with
   `marshallOptions: { removeUndefinedValues: true }` and shared by every repository in that Lambda.

### 6.3 Stream records

Stream records arrive in DynamoDB JSON. `adapters/dynamodb/streams/` turns a stream image into a domain object using
the **same** item schema and mapper as the repository, so a table's stored shape is defined in exactly one place.
Entrypoints call `decodeSlotChange(record)` or `decodePreferencesChange(record)` and receive domain objects.

### 6.4 Sketch

Illustrative code, not final. Exact library signatures get checked when it's built.

```ts
// application/ports/SlotRepository.ts
export interface SlotRepository {
  /** AP-01: every stored slot for one court-day. */
  listForCourtDay(courtId: CourtId, date: LondonDate): Promise<CourtSlot[]>;
  /** AP-06: open slots only. */
  listOpenForCourtDay(courtId: CourtId, date: LondonDate): Promise<CourtSlot[]>;
  /** AP-02: create or replace a slot. */
  save(slot: CourtSlot): Promise<void>;
  /** AP-03: returns false if the slot was already closed or has expired. */
  close(slotId: SlotId, at: Date): Promise<boolean>;
}
```

```ts
// adapters/dynamodb/court-availability/DynamoSlotRepository.ts
export class DynamoSlotRepository implements SlotRepository {
  constructor(private readonly table: DynamoTable) {}

  async listForCourtDay(courtId: CourtId, date: LondonDate): Promise<CourtSlot[]> {
    const items = await this.table.queryAll({
      KeyConditionExpression: "courtDate = :courtDate",
      ExpressionAttributeValues: { ":courtDate": slotKeys.courtDate(courtId, date) },
    });
    return items.map(slotMapper.toDomain);
  }

  async close(slotId: SlotId, at: Date): Promise<boolean> {
    // Guard against recreating a slot that TTL already deleted, and against no-op writes.
    return this.table.update({
      Key: slotKeys.primary(slotId),
      UpdateExpression: "SET available = :false, updatedAt = :now",
      ConditionExpression: "attribute_exists(courtDate) AND available = :true",
      ExpressionAttributeValues: { ":false": false, ":true": true, ":now": at.toISOString() },
    });
  }
  // listOpenForCourtDay, save ...
}
```

```ts
// adapters/dynamodb/DynamoTable.ts (shared behaviour by composition)
export class DynamoTable {
  constructor(
    private readonly client: DynamoDBDocumentClient,
    readonly tableName: string,
  ) {}

  async queryAll(input: Omit<QueryCommandInput, "TableName">): Promise<Record<string, unknown>[]> {
    const items: Record<string, unknown>[] = [];
    for await (const page of paginateQuery({ client: this.client }, { ...input, TableName: this.tableName })) {
      items.push(...(page.Items ?? []));
    }
    return items;
  }

  /** Returns false when the ConditionExpression fails. Other errors propagate. */
  async update(input: Omit<UpdateCommandInput, "TableName">): Promise<boolean> {
    try {
      await this.client.send(new UpdateCommand({ ...input, TableName: this.tableName }));
      return true;
    } catch (error) {
      if (error instanceof ConditionalCheckFailedException) return false;
      throw error;
    }
  }
  // get, queryPage, put, batchWrite (chunking + UnprocessedItems retry) ...
}
```

```ts
// application/use-cases/CheckCourtAvailability.ts
export class CheckCourtAvailability {
  constructor(
    private readonly providers: BookingProviderRegistry,
    private readonly slots: SlotRepository,
    private readonly clock: Clock,
    private readonly detector = new SlotChangeDetector(),
  ) {}

  async execute(courtId: CourtId): Promise<CheckResult> {
    const provider = this.providers.forCourt(courtId);
    const result = new CheckResult(courtId);
    for (const date of LondonDate.today(this.clock).next(7)) {
      const [fetched, stored] = await Promise.all([
        provider.fetchAvailability(courtId, date),
        this.slots.listForCourtDay(courtId, date),
      ]);
      const { toWrite, toClose } = this.detector.diff(stored, fetched);
      await Promise.all(toWrite.map((slot) => this.slots.save(slot)));
      for (const slot of toClose) result.recordClose(await this.slots.close(slot.id, this.clock.now()));
      result.recordWrites(toWrite.length);
    }
    return result;
  }
}
```

```ts
// composition/checkCourtAvailability.ts (runs once per cold start)
export function buildCheckCourtAvailability(env = loadEngineEnv()): CheckCourtAvailability {
  const slots = new DynamoSlotRepository(new DynamoTable(documentClient(), env.COURT_AVAILABILITY_TABLE));
  return new CheckCourtAvailability(bookingProviders(), slots, systemClock);
}
```

```ts
// entrypoints/engine/worker.ts: thin. Parse, delegate, report partial failures.
const checkCourt = buildCheckCourtAvailability();
const processor = new BatchProcessor(EventType.SQS);

const recordHandler = async (record: SQSRecord): Promise<void> => {
  const { courtId } = CourtCheckMessage.parse(JSON.parse(record.body)); // Zod, at the trust boundary
  const result = await checkCourt.execute(CourtId.of(courtId));
  logger.info("court checked", result.summary());
};

export const handler: SQSHandler = async (event, context) =>
  processPartialResponse(event, recordHandler, processor, { context });
```

---

## 7. Entrypoints

| Lambda | File | Event | Notes |
|---|---|---|---|
| orchestrator | `entrypoints/engine/orchestrator.ts` | EventBridge schedule | |
| worker | `entrypoints/engine/worker.ts` | SQS, batch size 1 | Powertools `BatchProcessor(SQS)` |
| stream-handler | `entrypoints/engine/stream-handler.ts` | CourtAvailability stream | `BatchProcessor(DynamoDBStreams)`. Filtering is done in CDK `FilterCriteria`, not in code. |
| notifier | `entrypoints/engine/notifier.ts` | SQS, batch size 10 | `BatchProcessor(SQS)` |
| subscription-sync | `entrypoints/engine/subscription-sync.ts` | UserPreferences stream | `BatchProcessor(DynamoDBStreams)` |
| get-preferences | `entrypoints/api/get-preferences.ts` | HTTP API | Powertools HTTP `Router` |
| put-preferences | `entrypoints/api/put-preferences.ts` | HTTP API | Router with Zod body validation |
| list-notifications | `entrypoints/api/list-notifications.ts` | HTTP API | Router, cursor in the query string |

Shared entrypoint code lives in `entrypoints/shared/`:
- `observability.ts`: a single Powertools `Logger` and `Tracer`.
- `auth.ts`: reads `sub`, `email` and `name` from the JWT authorizer claims. This is the only place identity is read.
- `httpErrors.ts`: maps `ValidationError` → 400 and `NotFoundError` → 404. Anything else is a 500 with no internal details.

API request and response schemas live in the `packages/api-contracts` workspace, as Zod schemas plus inferred types.
The backend validates against them and the frontend imports the same types, so the two can't drift apart.

---

## 8. Folder structure

npm workspaces in one repository: application code and infrastructure together, as the AWS guidance recommends.

```
tennis_app/
├── package.json                  # workspaces + root scripts (build, test, test:unit, test:integration, lint, synth, verify)
├── package-lock.json             # the one committed lockfile; NodejsFunction bundles from it
├── tsconfig.base.json            # strict, ES2022, NodeNext, shared by every workspace
├── eslint.config.mjs             # typescript-eslint everywhere, eslint-plugin-awscdk in infrastructure/
├── jest.config.mjs               # Jest projects: unit, integration
├── .dependency-cruiser.cjs       # enforces the layer dependency rule
├── scripts/
│   ├── verify.ts                 # npm run verify (AGENTIC_WORKFLOW.md §3)
│   ├── synth.ts                  # npm run synth: credential-free cdk synth --strict
│   └── test/
├── docs/
│   ├── architecture/             # this file, DATA_MODEL.md, component diagram
│   └── reference/                # research notes
│
├── backend/
│   ├── package.json              # SDK v3 clients, Powertools, zod
│   ├── tsconfig.json
│   ├── src/
│   │   ├── domain/
│   │   │   ├── courts/           # CourtId, CourtCatalogue
│   │   │   ├── slots/            # CourtSlot, SlotId, SlotChangeDetector
│   │   │   ├── preferences/      # Preferences, DayTimeWindow, CourtDayHour, SubscriptionPlan
│   │   │   ├── notifications/    # Notification
│   │   │   └── shared/           # LondonDate, UserId, errors
│   │   ├── application/
│   │   │   ├── ports/            # one interface per file (§5.2)
│   │   │   ├── use-cases/        # one class per file (§5.1)
│   │   │   └── services/         # EmailComposer
│   │   ├── adapters/
│   │   │   ├── dynamodb/
│   │   │   │   ├── DynamoTable.ts
│   │   │   │   ├── documentClient.ts
│   │   │   │   ├── cursor.ts
│   │   │   │   ├── user-preferences/      # Item, keys, mapper, repository
│   │   │   │   ├── court-subscription/
│   │   │   │   ├── court-availability/
│   │   │   │   ├── notification-history/
│   │   │   │   └── streams/               # stream image → domain decoders
│   │   │   ├── booking-providers/
│   │   │   │   ├── BookingProviderRegistry.ts
│   │   │   │   ├── better/                # BetterApiClient, BetterProvider, API types
│   │   │   │   └── clubspark/
│   │   │   ├── ses/                       # SesEmailSender
│   │   │   ├── sqs/                       # SqsCourtCheckQueue, SqsUserNotificationQueue
│   │   │   └── clock/                     # systemClock
│   │   ├── entrypoints/
│   │   │   ├── api/                       # get-preferences, put-preferences, list-notifications
│   │   │   ├── engine/                    # orchestrator, worker, stream-handler, notifier, subscription-sync
│   │   │   └── shared/                    # observability, auth, httpErrors
│   │   ├── composition/                   # one builder per use case + shared client factories
│   │   └── config/                        # env schemas (Zod), parsed once per cold start
│   └── test/
│       ├── unit/                          # mirrors src/domain and src/application
│       ├── integration/                   # repositories against DynamoDB Local
│       ├── contract/                      # one suite run against both fake and Dynamo repositories
│       ├── fakes/                         # InMemory*Repository, FakeEmailSender, FixedClock
│       └── fixtures/                      # sample SQS, stream and HTTP API events; provider API responses
│
├── packages/
│   └── api-contracts/                     # Zod request/response schemas shared with the frontend
│
├── infrastructure/                        # CDK app; full layout in INFRASTRUCTURE.md §4
│   ├── bin/app.ts
│   ├── lib/{config.ts, stacks/, constructs/, aspects/}
│   └── test/
│
├── legacy/                                # the live TennisNotifierStack until cut-over (S11); not a workspace
│   ├── infrastructure/                    # old CDK app (CDK 2.172, own node_modules)
│   └── lambda/                            # old Lambda code
│
└── frontend/                              # later
```

Root scripts (none of them touch `legacy/`):

| Script | Runs |
|---|---|
| `build` | `tsc --noEmit -p <project>` for `backend`, `packages/api-contracts`, `scripts` and `infrastructure`. Nothing is compiled ahead of time: esbuild and ts-jest read the TypeScript source, and internal packages point `main`/`types` at `src/index.ts`. |
| `test` | `jest --selectProjects unit`, then `npm test -w infrastructure` |
| `test:unit` | Jest `unit` project: `backend/test/{unit,contract}`, `packages/*/test`, `scripts/test` |
| `test:integration` | Jest `integration` project: `backend/test/integration` |
| `lint` | `eslint .` |
| `synth` | `cdk synth --strict` in `infrastructure/` with AWS credentials removed |
| `verify` | Every check, in order ([AGENTIC_WORKFLOW.md §3](../development/AGENTIC_WORKFLOW.md#3-verification)) |

`legacy/` keeps its own toolchain until its code has moved (§10); run its tests with `npm test` inside
`legacy/lambda/` or `legacy/infrastructure/`.

Infrastructure is planned in [`INFRASTRUCTURE.md`](./INFRASTRUCTURE.md):
- stacks and stages;
- the shared `TennisFunction` Lambda construct;
- settings for each component;
- least-privilege IAM for each function, matching the use cases in §5.1;
- cdk-nag, infrastructure tests, the deploy workflow and cost.

**Layer rules** are enforced with [dependency-cruiser](https://github.com/sverweij/dependency-cruiser) by the
`layer-rules` step of `npm run verify` (and later in CI). Every rule has severity `error`:
- `domain-is-pure`: `domain` may not import `application`, `adapters`, `entrypoints`, `composition`, `config`, `@aws-sdk/*`, or `@aws-lambda-powertools/*`.
- `application-no-infra`: `application` may not import `adapters`, `entrypoints`, `composition`, or `@aws-sdk/*`.
- `adapters-no-inbound`: `adapters` may not import `entrypoints` or `composition`.
- `adapters-only-via-composition`: only `composition` may construct adapters. dependency-cruiser sees imports, not
  constructor calls, so this is enforced as "`entrypoints` may not import `adapters`", with one exception:
  `entrypoints` may import the stream decoders in `adapters/dynamodb/streams/` (§6.3).
- `no-circular`: no circular imports anywhere in `backend/src`.

Package rules match both the bare specifier and the resolved `node_modules/` path, so they fire even before the
package is installed. `.dependency-cruiser.cjs` also exports `layerRules(srcRoot)`, which the tests in
`backend/test/unit/architecture/` run against deliberate violations in `backend/test/fixtures/layers/` (excluded from
`tsc` and ESLint). The export is non-enumerable, because the `depcruise` CLI clones its config and can't clone a
function. dependency-cruiser is ESM-only, so the tests run it in a child process through `tsx`
(`cruise-layers.mts`) rather than inside Jest.

---

## 9. Testing strategy

| Level | What | How | Speed |
|---|---|---|---|
| Domain unit | Value objects, entities, `SlotChangeDetector`, `Preferences.subscriptionKeys()`, `LondonDate` around clock changes | Plain Jest, no mocks | ms |
| Use case unit | Each use case's orchestration and edge cases (empty preferences, provider error, duplicate notification) | Jest with in-memory fakes from `test/fakes`, not SDK mocks | ms |
| Repository contract | The behaviour every implementation of a port must have, for example "`close` returns false when already closed" | One shared suite, run against the in-memory fake and the Dynamo repository, so the fakes stay faithful | seconds |
| Repository integration | Real key conditions, condition expressions, pagination, GSI queries | DynamoDB Local in Docker. Tables are created from the same definitions as CDK, where practical. | seconds |
| Adapter error paths | `UnprocessedItems` retries, throttling, SES failures | `aws-sdk-client-mock` | ms |
| Entrypoint | Event parsing, auth claims, status mapping, batch-failure reporting | Fixture events, use cases replaced with fakes | ms |
| Infrastructure | Resources, IAM least privilege, stream filters, DLQs | `aws-cdk-lib/assertions` (project rule) | seconds |

This matches the project rules (unit tests for business logic, CDK assertion tests, edge cases) and AWS's advice that
hexagonal architecture is what makes test-driven development practical: you can test the domain without writing adapters.

---

## 10. Where the current code goes

Since S01 the current code lives under `legacy/`: the `lambda/` paths below are `legacy/lambda/`, and
`infrastructure/lib/tennis-notifier-stack.ts` is `legacy/infrastructure/lib/tennis-notifier-stack.ts`.

| Current (`lambda/`) | New location | Notes |
|---|---|---|
| `types/booking-provider.ts` | `application/ports/BookingProvider.ts` | Already a port. Returns `CourtSlot`. |
| `src/providers/betterProvider.ts`, `src/betterClient.ts`, `types/better-api.ts` | `adapters/booking-providers/better/` | API response types stay in the adapter |
| `src/providers/clubsparkProvider.ts`, `src/clubsparkClient.ts`, `types/clubspark-api.ts` | `adapters/booking-providers/clubspark/` | |
| `types/court-ids.ts`, `src/config.ts` (`COURT_CONFIGS`) | `domain/courts/` | Environment config separates out into `config/` |
| `src/userStore.ts` (matching logic) | `domain/preferences/` (`Preferences.wants`, `DayTimeWindow.contains`) | Its DynamoDB code is replaced by repositories |
| `src/worker.ts` | `entrypoints/engine/worker.ts` + `CheckCourtAvailability` + `SlotChangeDetector` + `DynamoSlotRepository` | |
| `src/stream-handler.ts` | `entrypoints/engine/stream-handler.ts` + `FindSubscribersForOpenedSlots` | The scan is replaced by AP-04 |
| `src/notifier.ts` | `entrypoints/engine/notifier.ts` + `NotifyUser` + `EmailComposer` + `SesEmailSender` | |
| `src/orchestrator.ts` | `entrypoints/engine/orchestrator.ts` + `QueueCourtChecks` | |
| `types/state.ts` | `adapters/dynamodb/court-availability/CourtAvailabilityItem.ts` | Legacy fields dropped (`DATA_MODEL.md` §7) |
| `src/index.ts`, `src/checker.ts`, `src/stateDiffer.ts` | delete | The legacy single-Lambda path. `index.ts` already says it's replaced. |
| `tests/*.test.ts` | `backend/test/unit/` and `test/integration/` | Kept and moved as the code they test moves |
| Dependencies `twilio`, `@aws-sdk/client-sns`, `@aws-sdk/client-secrets-manager`, `dotenv` | remove | Not used by the event-driven code |
| `axios` | review | Node's built-in `fetch` may replace it, which means one less dependency |
| `infrastructure/lib/tennis-notifier-stack.ts` | `infrastructure/lib/stacks/*` + `constructs/*` | `lambda.Function` with the whole folder as its asset becomes `NodejsFunction` per entry |

---

## 11. Build order

> **Superseded by** [`docs/development/SPEC_IMPLEMENTATION_PLAN.md`](../development/SPEC_IMPLEMENTATION_PLAN.md).
> That plan builds the same steps as Kiro specs (S00–S11). It adds a walking skeleton first, and builds each feature's
> infrastructure in the same spec as its code, instead of saving all the infrastructure for step 7. The list below is
> kept as the logical layer order.

Each step ends with green tests, and the existing deployed stack keeps running until the final step.

1. **Workspace and tooling.** Root `package.json` with workspaces, `tsconfig.base.json`, ESLint, dependency-cruiser,
   Jest, and an empty `backend/` with the folder layout.
2. **Domain.** Port the matching and diff logic out of `userStore.ts` and `worker.ts` into domain classes, test-first.
3. **Ports, fakes and use cases.** Interfaces, in-memory fakes, the eight use cases, `EmailComposer`, and their unit tests.
4. **DynamoDB adapters.** `DynamoTable`, the four repositories, stream decoders, and the contract and DynamoDB Local
   integration tests.
5. **Other adapters.** Move the booking providers in, plus the SES sender and SQS publishers.
6. **Entrypoints and composition.** Thin handlers with Powertools, `api-contracts`, and fixture-event tests.
7. **Infrastructure.** Follow [`INFRASTRUCTURE.md`](./INFRASTRUCTURE.md): bump CDK first, then add the stacks, constructs
   and `TennisFunction`, with cdk-nag and assertion tests for each construct. Infrastructure work can run alongside
   steps 2–6, as long as each construct is built after the handlers it deploys.
8. **Cut over.** Deploy, run end to end, then remove `legacy/` and the old stack.

---

## 12. Alternatives considered

| Question | Chosen | Alternative | Why |
|---|---|---|---|
| Layering | Hexagonal (ports and adapters) | Handler + service files with no ports | AWS's recommended structure for Lambda. Gives testable use cases and swappable adapters. |
| DynamoDB access | Repository per table on DocumentClient | ElectroDB / DynamoDB-Toolbox | Simple keys and separate tables don't need a query DSL. Can be adopted inside the adapters later. |
| Shared repository behaviour | Composition (`DynamoTable`) | `BaseRepository<T>` inheritance | AWS guidance: composition over inheritance. Generic CRUD encourages unplanned queries. |
| Dependency injection | Constructor injection, hand-written composition root | A DI container (InversifyJS, tsyringe) | Eight use cases don't need a container. Decorators and reflection add cold-start cost and hide the wiring. |
| Validation | Zod at every trust boundary (HTTP, SQS, stream, items read back) | Types only | Types don't exist at runtime. Powertools Parser and the HTTP Router support Zod natively. |
| API Lambdas | One per route (matches the component diagram) | One Lambda with the Powertools Router for all routes | Both work with the same use cases. Per-route gives least-privilege IAM per function. Switching later only changes the entrypoint files and CDK. |
| Test doubles for use cases | In-memory fakes plus contract tests | SDK mocks everywhere | Fakes test behaviour, not call shapes, and contract tests keep them faithful. SDK mocks stay for adapter error paths. |
