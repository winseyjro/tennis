# Software architecture and code structure

> **Status:** partly built. S01 (`01-foundation`) built the workspace, tooling, layer rules and empty `backend/`
> folders (§8). S02 (`02-walking-skeleton`) built the first code in every layer for the check path (orchestrator,
> worker, stream handler; AP-01 and AP-02). S03 (`03-domain-model`) built the whole domain (§4), every port (§5.2),
> the six remaining use cases and `EmailComposer` (§5.1), the in-memory fakes and the repository contract suites (§9),
> all tested against fakes and none of them wired into a Lambda yet. S04 (`04-persistence-adapters`) built the DynamoDB
> side of every repository port and the `decodePreferencesChange` stream decoder (§6), all tested on DynamoDB Local.
> S05 (`05-court-polling`) finished the worker: `CheckCourtAvailability` checks the 7 dates in parallel, closes
> vanished slots (AP-03) and keeps going when one date fails (§5.1, §6.4), and the worker handler skips stale
> court-check messages (§7). Deployed code now calls `DynamoSlotRepository`'s AP-01, AP-02 and AP-03. S07
> (`07-auth-and-preferences-api`) wired the preferences API's three Lambdas and the subscription sync (§5.1, §6.1,
> §6.3, §7), so deployed code also calls AP-09 to AP-13. S06 (`06-matching-and-notification`) wired the stream
> handler's subscriber lookup and the notifier (§5.1, §6.1, §7), and added the SQS and SES adapters, the send pacing
> and the Better rule for entries that can't be booked yet (§8), so deployed code now calls every access pattern.
> S10 (`10-frontend-app`) added the `GET /courts` route, which reads no table (§7), and the `frontend/` workspace
> (§8), whose architecture is in [`FRONTEND.md`](./FRONTEND.md). S13 (`13-auth-email-from-domain`) gave `NotifyUser`
> the dev recipient guard, the daily cap and the permanent-rejection outcome, gave the alert email the CourtPing
> sender name, sign-off and alerts link (§5.1, §5.2, §6.1, §7, §8), and moved the user pool's emails onto SES, which
> is infrastructure only. S14 (`14-welcome-email`) added the `kind` field on the queue message, `enqueueWelcome`, the
> `QueueWelcome` and `SendWelcomeEmail` use cases, `EmailComposer.composeWelcome`, the shared `wantedOpenSlots` and
> `londonTimeOfDay`, and cut `SEND_INTERVAL_MS` to 150.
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
| Event Handler (HTTP) | Routing only, for the HTTP API Lambdas. Handlers validate requests themselves with `PreferencesBody.safeParse` and `NotificationsQuery.safeParse` (S07 D9), and `entrypoints/shared/httpErrors.ts` maps errors to statuses (S07 D10, D12) |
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
| **config** | One Zod env schema per function (`OrchestratorEnv`, `WorkerEnv` …) and `loadEnv(schema)`, which the composition builders call once per cold start. A missing or empty variable throws a `ValidationError` that names it. This is the **only** code in `backend/src` that reads `process.env` (§8). | Be imported by anything but composition |

---

## 4. Domain model

These are small, behaviour-rich classes. They're immutable where practical, they check their own rules in factory
methods, and they never touch I/O. The names describe responsibilities. Exact fields follow `DATA_MODEL.md`. All of
them are built (S02 and S03); the code under `backend/src/domain/` is authoritative.

| Class | Kind | Responsibility |
|---|---|---|
| `CourtId` | value object | A court ID's **format** only: 1–64 lowercase letters, digits and hyphens, no `#`. Whether the court exists is `CourtCatalogue.get`/`find`'s job, and `Preferences.create` checks it. |
| `UserId` | value object | A Cognito `sub`: a lowercase UUID (8-4-4-4-12 hex digits). `equals()`, `toString()`. |
| `LondonDate` | value object | A calendar date in Europe/London. `today(now)` (the one `Intl` lookup), `next(n)`, `plusDays(n)` and `dayOfWeek()`, which returns a `DayOfWeek` (0 = Sunday … 6 = Saturday) by calendar arithmetic on the stored date, so a clock change can't move it. Removes the legacy UTC date bug. |
| `SlotId` | value object | `court + date + startTime`. Equality, `toString()` (`highbury-tennis#2026-12-27#10:00`) and its inverse `parse()`. `startHour()` ("10:30" → 10) is the only place a start time becomes an hour. |
| `CourtDayHour` | value object | The subscription key. `of()`, `fromSlot(slotId)` (court, `dayOfWeek()`, `startHour()`), `parse()` and `toString()` are the single source of the `court#day#hour` format, written without leading zeros (`highbury-tennis#0#9`). |
| `DayTimeWindow` | value object | `day`, `hourStart`, `hourEnd`, integers with `0 ≤ day ≤ 6` and `0 ≤ hourStart < hourEnd ≤ 24`. `hourEnd` is exclusive. `contains(slotId)` matches by the slot's date weekday and start hour; also `hours()` and `overlaps(other)`. |
| `CourtSlot` | entity | A slot's state: `isOpen`, `spaces`, `costPence` (integer pence), `bookingUrl`. `hasSameStateAs(other)`, and `close()`, which returns a copy with `isOpen` false and every other field kept, as AP-03 changes only `available`. |
| `SlotChange` | value object | A stream record's `before` and `after` slots. `opensSlot()`. |
| `SlotChangeDetector` | domain service | `diff(stored, fetched)` → `{ toWrite, toClose }`. Pure version of the worker's comparison logic. `toWrite` is the fetched slots that are new or changed; `toClose` is the **stored** open slots (the stored instances, not `close()`d copies) with no fetched slot of the same `SlotId`, in stored order. A repeated `SlotId` in either list is a `ValidationError`. |
| `Preferences` | aggregate root | A user's identity fields (`userId`, `email`, optional `name`), courts, windows and `active` flag. Two factories: `create(input, policy)` for new input checks every rule, including catalogue membership and the `PreferencePolicy` caps (`maxCourts`, `maxSubscriptionRows`), and reports every problem in one `ValidationError`; `restore(props)` for stored data checks only the structural rules, so a court later removed from the catalogue or a lowered cap never makes a stored item unreadable. `subscriptionKeys()` expands to `CourtDayHour`s (sorted, each once, empty when inactive), `wants(slotId)` matches, and `pause()`. |
| `SubscriptionPlan` | domain service | `reconcile(desired, actual)` → `{ add, remove }` for the sync, each sorted, repeats in either input ignored |
| `Notification` | entity | A sent email: user, `sentAt`, `SlotId` set (≥ 1, no repeats, stored sorted), `slotCount`, delivery status (`sent`, `failed`, `bounced`), SES message ID. `coversSameSlotsAs(slotIds)` is set equality for the AP-07 dedupe. |
| `CourtCatalogue` | domain reference data | Court ID → `Court` (display name, venue identifiers). `all()`, `get(id)` (throws for an unknown court) and `find(id)` (returns `undefined`). Built from `COURTS` in `domain/courts/courts.ts`, which holds the three Better courts and then the five ClubSpark courts (S12 D10). Code, not data, and not a port: use cases receive it through the constructor like any other value. |
| Domain errors | classes | `ValidationError` (with one `details` entry per problem), `NotFoundError`. The entrypoints map them to responses. |

Inheritance only appears for error classes. Everything else uses composition.

**Matching rules** (S03; `DATA_MODEL.md` conventions):
- A slot's day is `slotId.date.dayOfWeek()` and its hour is `slotId.startHour()`, both London wall-clock values taken
  from the slot's date and start time, with no instant or offset involved. A 10:30 slot counts as hour 10.
- `hourEnd` is exclusive: `{ day: 0, hourStart: 11, hourEnd: 14 }` matches 11:00 and 13:30, not 14:00. `{ d, 0, 24 }`
  covers the whole day. This is the legacy code's rule (the README's "`hourEnd` is now exclusive" fix). Two legacy
  `userStore.test.ts` cases still expected an inclusive end; they were ported with corrected expectations.
- `Preferences` needs at least one court and one window (there is no "empty means all courts"; `active: false` pauses).
  A day may have several windows, but two windows on the same day may not share an hour.
- `wants(slotId)` is true exactly when `subscriptionKeys()` contains `CourtDayHour.fromSlot(slotId)`, so the stream
  handler's AP-04 lookup and the notifier's filter can't disagree. A property test checks it.

**The domain imports only the domain.** No packages (not even `zod`), no `node:` modules, no other layer. Validation
is hand-written. `backend/test/unit/architecture/domain-imports.test.ts` enforces this with a source scan, because the
layer rules (§8) only block the AWS SDK and Powertools in `domain/`.

---

## 5. Application layer

### 5.1 Use cases

There's one class per operation. Each class's constructor lists every port it needs, so its dependencies can be read
straight from its constructor. Domain values the use case needs (`CourtCatalogue`, `PreferencePolicy`) and domain
services (`SlotChangeDetector`, `SubscriptionPlan`, which have defaults) are constructor arguments too, but they aren't
ports. Each `execute` returns a result object for its handler to log; no use case logs.

All eight are built and wired, each into its own Lambda through one composition builder (§6.1). S02 wired the first
two. S07 wired `GetPreferences`, `SavePreferences`, `ListNotifications` and `SyncSubscriptions`. S06 wired
`FindSubscribersForOpenedSlots` and `NotifyUser`, which S03 had built against the in-memory fakes; neither class
changed in S06 apart from a comment in `NotifyUser.ts`.

| Use case | Triggered by (entrypoint) | Ports used | Access patterns | Returns |
|---|---|---|---|---|
| `QueueCourtChecks` | `engine/orchestrator` | `CourtCheckQueue` | none | `{ courtsQueued }` |
| `CheckCourtAvailability` | `engine/worker` | `BookingProviders`, `SlotRepository` (AP-01, AP-02, AP-03), `Clock` | AP-01, AP-02, AP-03 | `{ courtId, dates, slotsFetched, slotsWritten, slotsClosed }`; throws `CourtCheckError` if any date failed |
| `FindSubscribersForOpenedSlots` | `engine/stream-handler` | `SubscriptionRepository`, `UserNotificationQueue` | AP-04 | `{ slotsOpened, keysQueried, usersQueued }` |
| `NotifyUser` | `engine/notifier` | `PreferencesRepository`, `SlotRepository` (AP-06 only), `NotificationRepository`, `EmailSender`, `Clock`; uses `EmailComposer`; takes `NotifyUserLimits` (S13) | AP-05, AP-06, AP-07, AP-11 (S13), AP-08 | `{ userId, outcome: "sent", slotCount, messageId, recorded }`, `{ userId, outcome: "skipped", reason, slotCount }` or, since S13, `{ userId, outcome: "failed", reason: "rejected", slotCount, error, recorded }` |
| `SyncSubscriptions` | `engine/subscription-sync` | `SubscriptionRepository` | AP-12, AP-13 | `{ userId, added, removed }` |
| `GetPreferences` | `api/get-preferences` (`GET /me/preferences`) | `PreferencesRepository` | AP-09 | `Preferences`; `NotFoundError` if never saved |
| `SavePreferences` | `api/put-preferences` (`PUT /me/preferences`) | `PreferencesRepository`, `Clock` (plus a `PreferencePolicy`) | AP-10 | the saved `Preferences` |
| `ListNotifications` | `api/list-notifications` (`GET /me/notifications`) | `NotificationRepository` | AP-11 | `Page<Notification>`, `NOTIFICATIONS_PAGE_SIZE` 20 |

How `CheckCourtAvailability.execute(courtId)` behaves (S05; sketch in §6.4):
- **Order.** It looks the court up first, so an unknown court is a `ValidationError` before any call to Better or
  DynamoDB. It reads the clock once for the week, `LondonDate.today(now).next(7)`, so a check that runs across
  midnight still covers one week.
- **Dates in parallel.** All 7 fetches start before any of them completes, so a check takes about as long as its
  slowest date. Each date then runs its own steps: fetch, AP-01 read of that court-day (after its fetch, so the
  comparison uses the freshest stored state), `SlotChangeDetector.diff`, then its AP-02 saves (`toWrite`) and AP-03
  closes (`toClose`) together, all with one `clock.now()` as the write time. The result's `dates` are in date order
  whatever order the dates finish in.
- **Closing (AP-03).** Only the detector's `toClose` is closed: stored open slots with no fetched slot of the same
  `SlotId`. A date Better lists nothing for, including the 422 date error for an unreleased date (which
  `BetterProvider` turns into `[]`), has its stored open slots closed. `close` resolving `false` means the slot was
  already closed or had expired; it is neither an error nor counted.
- **One failing date doesn't stop the others.** A failed fetch, AP-01 read or diff means no AP-02 or AP-03 call for
  that date. A failed save or close doesn't stop that date's other writes (`Promise.allSettled`), but the date counts
  as failed. Once every date has finished, if any failed, `execute` throws `CourtCheckError`.
- **`CourtCheckError`** is exported from `CheckCourtAvailability.ts` (`domain/` holds no use-case results) and has
  `name` `"CourtCheckError"`. It holds `courtId`, `dates`, `failedDates` and `counts`. `failedDates` lists
  `{ date, error }` in date order, with the first error raised for that date in call order (fetch, read, diff, saves,
  closes); a thrown non-`Error` is wrapped in one. Its message names the court, how many of the 7 dates failed, and
  each failed date with its error's name and message.
- **Counts.** `slotsFetched` is the open slots of every fetch that succeeded, including dates whose later step failed.
  `slotsWritten` is the saves that resolved. `slotsClosed` is the closes that resolved `true`. A result has them
  summed over the 7 dates; a `CourtCheckError`'s `counts` hold the same sums for the work that succeeded.
- **Retries are safe.** The worker fails the whole record and SQS redelivers it. A repeated AP-02 rewrites the same
  state, and AP-03's guard turns a repeated close into a no-op.

How the S03 use cases behave:
- **`FindSubscribersForOpenedSlots.execute(changes)`** takes one stream batch, keeps the changes where `opensSlot()`,
  queries each distinct `CourtDayHour` once (in parallel), and enqueues the distinct users in one call, or makes no
  call when nobody is subscribed.
- **`NotifyUser.execute(userId)`** skips with `no-preferences` or `inactive` before any slot read. Otherwise it reads
  AP-06 for every court × `LondonDate.today(now).next(7)` in parallel, keeps the slots `preferences.wants`, and skips
  with `no-matching-slots`, or `already-notified` when the latest notification `coversSameSlotsAs` the set. Then it
  sends, and records a `sent` notification after the send. `recorded: false` means `record` found a notification
  with the same `sentAt`. Port errors propagate, so a failed record after a successful send can repeat the email on
  retry, as `DATA_MODEL.md` AP-08 accepts.
- **`NotifyUser` since S13** takes `NotifyUserLimits` (`{ allowedRecipients: ReadonlySet<string> | null }`) as its
  seventh constructor argument, and runs three more checks (S13 D12 to D14):
  - **Guard.** After AP-05, when `allowedRecipients` isn't `null` and the preferences' email in lower case isn't in
    it, it skips with `recipient-not-allowed` and `slotCount` 0, before any slot read.
  - **Cap.** After the AP-07 check passes, it reads AP-11 (`listFor(userId, { limit: DAILY_EMAIL_CAP })`). When all
    `DAILY_EMAIL_CAP` (20) are `sent` with `sentAt` strictly after `now − DAILY_CAP_WINDOW_MS` (24 hours), it skips
    with `daily-cap`. Only `sent` counts, so the worst case is 2 × 20 − 1 = 39 emails in 24 hours.
  - **Rejection.** When the send throws `PermanentEmailRejection` (§5.2), it records a `failed` notification with
    the matched slot IDs and no message ID, and returns `outcome: "failed"`, `reason: "rejected"`, the slot count,
    the error's (already redacted) message and `recorded`. Any other send error is rethrown, as before. A failing
    record of the `failed` notification is rethrown too. A latest `failed` notification with the same set makes the
    next run skip with `already-notified`.
- **`SyncSubscriptions.execute(userId, current)`** reconciles `current?.subscriptionKeys() ?? []` (empty when paused
  or deleted) against `keysFor(userId)` and calls `apply` only when there is something to add or remove. `current`
  for another user is a `ValidationError`.
- **`SavePreferences.execute(input)`** runs `Preferences.create(input, policy)` before any write, then
  `save(preferences, clock.now())`.

How S07 wired its four use cases (builders in §6.1, handlers in §7):
- **`GetPreferences`** returns paused preferences too, because the SPA shows them for editing. Never saved is a
  `NotFoundError` rather than `null`, so `httpErrors.ts` turns it into the 404 and the handler needs no branch of its
  own.
- **`SavePreferences`** gets its `PreferencePolicy` from `composition/savePreferences.ts`: `new CourtCatalogue(COURTS)`
  with `MAX_COURTS` (10) and `MAX_SUBSCRIPTION_ROWS` (50) from `config/preferencePolicy.ts`. The policy object is built
  in composition so that `config/` holds only values and imports nothing from the domain, as `courtLimit.ts` does. The
  catalogue is the same `COURTS` list the orchestrator queues, so every court a user can save is one that gets polled.
  With 3 catalogue courts the court cap can't bite yet; the row cap can (3 courts × 17 hours is 51 rows). The row cap
  is lower than `DATA_MODEL.md` §8 Q1's suggested 500 because sign-up is open: a script alternating its PUT between
  two maximal sets makes the sync remove and add every row on each save, about 100 rows at 50 against about 1,000 at
  500 (S07 D14). The handler builds the input from the token's identity and the body's choices, so `create` only ever
  sees the email and name from the verified ID token (§7).
- **`ListNotifications`** reads pages of `NOTIFICATIONS_PAGE_SIZE` (20) and passes the cursor through unchanged. The
  repository checks the cursor belongs to the caller (§6.2 rule 6), so the use case has no cursor rule to keep in step
  with the key format; a foreign or broken cursor arrives at the handler as a `ValidationError`, which is a 400.
- **`SyncSubscriptions`** runs once per UserPreferences stream record, on the arguments `decodePreferencesChange`
  returns (§6.3). It reconciles against the stored rows instead of replaying the change, so a retried record whose
  rows already match makes no `apply` call. Running a whole batch again leaves every user's rows unchanged, but may
  still make `apply` calls: the records replay in stream order against the rows stored at that moment, so a REMOVE
  then an INSERT for one user removes the rows and adds them back (S07 R11.9, as amended).

How S06 wired its two use cases (builders in §6.1, handlers in §7, adapters in §8):
- **`FindSubscribersForOpenedSlots`** runs once per CourtAvailability stream batch, not once per record, because
  AP-04's deduplication across records is the point of the batch. `composition/findSubscribers.ts` gives it
  `DynamoSubscriptionRepository` for AP-04 and `SqsUserNotificationQueue` for the user-notification queue. The handler
  passes every decoded change, and the use case keeps only those that `opensSlot()`. The handler doesn't call it when
  nothing in the batch opens (S06 D14). The stream mapping's 30 s batching window (S06 D4) puts one polling run's
  writes into one batch in most cases, so a user subscribed to several slots that open together is queued once.
- **`NotifyUser`** runs once per user-notification message. `composition/notifyUser.ts` gives it
  `DynamoPreferencesRepository` (AP-05), `DynamoSlotRepository` (AP-06), `DynamoNotificationRepository` (AP-07,
  AP-08), all on one shared `documentClient()`, then `PacedEmailSender` wrapped around `SesEmailSender` as its
  `EmailSender`, `new EmailComposer(new CourtCatalogue(COURTS), env.SITE_URL)` (the URL since S13), `systemClock`
  and, since S13, `{ allowedRecipients: env.ALLOWED_RECIPIENTS ?? null }`. `SesEmailSender` gets
  `senderName: SENDER_NAME` (`"CourtPing"`, a constant beside `SEND_INTERVAL_MS`). The dedupe stays set equality
  against the latest notification (S06 D2): a slot that is booked and freed again isn't sent a second time, and
  `DATA_MODEL.md` §8 Q7 records that gap for a later spec. The notifier runs its records one after another, so a
  second message for the same user sees the first one's AP-08 write and is skipped as `already-notified` (S06 D16).
  A user queued twice, for example after a stream batch is retried, is skipped in the same way.
- **Send pacing is wiring, not use-case logic.** `NotifyUser` doesn't know about SES's rate limit. The
  `PacedEmailSender` that `buildNotifyUser` builds once per cold start starts each send at least `SEND_INTERVAL_MS`
  (150 ms since S14 Q8, exported from `composition/notifyUser.ts`) after the previous one. Two containers
  (`maxConcurrency` 2) then send at most about 13.3 a second, under the 14 a second granted with production access;
  S06 D7 set 1,000 ms for the sandbox's 1 email a second (§8).
- **The welcome (S14)** is a second use case, not a branch in `NotifyUser` (S14 D6). `SubscriptionSync`'s handler
  decides whether a stream record is a fresh first save (INSERT, active, under 15 minutes old) and calls
  `QueueWelcome`, best effort (D3), which calls `UserNotificationQueue.enqueueWelcome`. The rule lives in the handler
  because the event name and record age are stream details the application layer doesn't see.
  `createNotifierHandler` dispatches on the message's `kind` to `SendWelcomeEmail`, built in
  `composition/notifyUser.ts` from the same adapters and the same paced sender as `NotifyUser`. Both use
  `application/services/wantedOpenSlots.ts` (moved out of `NotifyUser`) for the week's wanted open slots; only the
  welcome drops slots that have started, using `domain/shared/LondonTime.ts` (D9). `EmailComposer.composeWelcome`
  reuses the alert's greeting, slot lines, escaping and footer.

`EmailComposer` (`application/services/`) is a pure application service. `compose(recipient, slots)` turns a
`Preferences` and its slots into an `OutgoingEmail` with subject, text and HTML, and `NotifyUser` uses it. Rendering
is kept apart from sending, so the email format can be tested without SES. It groups slots by court (display name, or
the court ID if the catalogue no longer has the court), orders them by date and start time, prints prices as `£x.yy`
from pence and weekdays from a fixed English table (no `Intl` or locale call), and HTML-escapes every interpolated
value, which the legacy notifier didn't. S03 built it with structural and escaping tests. S06 kept S03's wording and
locked it with golden files: `EmailComposer.golden.test.ts` compares the subject, text and HTML of five cases byte
for byte with the files in `backend/test/fixtures/emails/`, and rewrites them only when run with `UPDATE_GOLDEN=1`.
S13 changed only the footer (S13 D15, D18): the constructor takes `siteUrl`, and after "Book quickly before they're
gone!" both bodies have `Change or pause these alerts: <siteUrl>/alerts` (a link in HTML, the URL escaped) and the
sign-off "The CourtPing team", replacing "Best regards, Tennis Court Notifier". The subject, heading, greeting,
summary and slot list are unchanged, and the golden files changed only in their footer lines.

### 5.2 Ports

```mermaid
classDiagram
    direction LR
    class PreferencesRepository {
        <<interface>>
        +get(userId) Preferences
        +save(preferences, at) void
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
        +save(slot, at) void
        +close(slotId, at) boolean
    }
    note for SlotRepository "listForCourtDay: AP-01\nlistOpenForCourtDay: AP-06\nsave: AP-02\nclose: AP-03"
    class NotificationRepository {
        <<interface>>
        +latestFor(userId) Notification
        +record(notification) boolean
        +listFor(userId, pageRequest) Page~Notification~
    }
    note for NotificationRepository "latestFor: AP-07 (null if none)\nrecord: AP-08\nlistFor: AP-11"
    class BookingProvider {
        <<interface>>
        +fetchAvailability(court, date) CourtSlot[]
    }
    class BookingProviders {
        <<interface>>
        +forCourt(court) BookingProvider
    }
    class EmailSender {
        <<interface>>
        +send(email) string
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

Signatures that S02 fixed:
- `BookingProvider.fetchAvailability(court: Court, date: LondonDate)` takes the catalogue `Court`, not a venue or a
  court ID. The use case never handles venue identifiers, and the adapter gets the venue without a second catalogue
  lookup. It returns open (bookable) `CourtSlot`s only and throws on transport or format errors.
  `BookingProviders.forCourt(court)` picks the provider for `court.venue.system`; `BookingProviderRegistry` is its
  adapter.
- `SlotRepository.save(slot: CourtSlot, at: Date)`: `at` becomes the item's `updatedAt`, as in `close(slotId, at)`.
  The use case reads `clock.now()`, so repositories never read a clock.

Signatures that S03 fixed (each port is one file in `application/ports/`):
- "None" is `null`: `PreferencesRepository.get` and `NotificationRepository.latestFor` return `null` when there is
  nothing stored.
- `PreferencesRepository.save(preferences, at)`: `at` becomes `updatedAt` (and `createdAt` on the first save), so
  this repository doesn't read a clock either.
- `NotificationRepository.record(notification)` returns `boolean`: `false` when the user already has a notification
  with the same `sentAt`, and nothing is written. A failed `attribute_not_exists` guard is a result, not an exception
  (§6.2 rule 4), in the same way as `SlotRepository.close`.
- `NotificationRepository.listFor(userId, { limit, cursor? })` returns `Page<Notification>` (`{ items, nextCursor }`,
  newest first, `nextCursor` `null` on the last page). `PageRequest` and `Page<T>` live in `ports/Page.ts`; `limit` is
  an integer 1–100 and the cursor is opaque. A malformed cursor, or one issued for another user, is a
  `ValidationError` (§6.2 rule 6).
- `SlotRepository.listOpenForCourtDay` (AP-06) returns open slots only, in any order. `close(slotId, at)` (AP-03)
  returns `true` when an open stored slot was closed, and `false` with nothing written when the slot is missing or
  already closed.
- `SubscriptionRepository.userIdsFor` and `keysFor` return each value once, in any order. `apply(userId, add, remove)`
  is idempotent, and a key in both lists is a `ValidationError`.
- `EmailSender.send(email: OutgoingEmail)` resolves to the provider's message ID and throws when the email isn't
  accepted. `OutgoingEmail` is `{ to, subject, text, html }`; the sender address is adapter configuration. Since S13
  the port file also exports `PermanentEmailRejection`: the provider refused this one email for good, so a retry
  won't help, and `NotifyUser` records it as `failed`. Any other rejection may succeed later, so `NotifyUser`
  rethrows it. The class lives in the port so the use case can catch it without importing an adapter, and its
  message must already be safe to log.
- `UserNotificationQueue.enqueue(userIds)` sends one message per user. Its message contract `UserNotificationMessage`
  (`{ userId }`, strict Zod) lives in the port file, like `CourtCheckMessage` (§7).

**Slot repository use.** `DynamoSlotRepository` implements the whole `SlotRepository` port (AP-01, AP-02, AP-03,
AP-06) since S04, and each use case depends on only the methods it calls:
- `CheckCourtAvailability` takes `Pick<SlotRepository, "listForCourtDay" | "save" | "close">` (AP-01, AP-02, AP-03),
  and `composition/checkCourtAvailability.ts` passes `DynamoSlotRepository`. The worker's role has
  `dynamodb:UpdateItem` for AP-03, next to `Query` and `PutItem` (`INFRASTRUCTURE.md` §7).
- `NotifyUser` takes `Pick<SlotRepository, "listOpenForCourtDay">` (AP-06), because the notifier never writes slots.
  `composition/notifyUser.ts` passes `DynamoSlotRepository`, and the notifier's role has only `dynamodb:Query` on
  CourtAvailability (`INFRASTRUCTURE.md` §7).

`BookingProvider` came from `legacy/lambda/types/booking-provider.ts`. It now lives in `application/ports` and returns
domain `CourtSlot`s instead of `NormalizedSlot`.

---

## 6. DynamoDB access design

### 6.1 Structure

```mermaid
classDiagram
    direction TB
    class DynamoTable {
        -client: DynamoDBDocumentClient
        +tableName: string
        +constructor(client, tableName, options?)
        +get(key) Item | undefined
        +queryAll(input) Item[]
        +queryPage(input, page) QueryPage
        +put(item, condition?) boolean
        +update(input) boolean
        +batchWrite(puts, deletes) void
    }
    class DynamoSlotRepository {
        -table: DynamoTable
    }
    class DynamoSubscriptionRepository {
        -table: DynamoTable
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

**`DynamoTable` as built (S02, S04).** It knows the table name and the SDK calls, and nothing about any table's
attributes. Every read is eventually consistent (`DATA_MODEL.md` §6).

| Method | SDK call | Behaviour | Used by |
|---|---|---|---|
| `get(key)` | `GetItem` | The item, or `undefined` when there is none | AP-05, AP-09 |
| `queryAll(input)` | `Query` through `paginateQuery` | Every item over every page, in page order. For bounded patterns only | AP-01, AP-04, AP-06, AP-12 |
| `queryPage(input, { limit, startKey? })` | One `Query` | `{ items, lastEvaluatedKey }` with `Limit` and `ExclusiveStartKey` set from `page`. Never follows `LastEvaluatedKey`, so `limit` bounds what is read | AP-07, AP-11 |
| `put(item, condition?)` | `PutItem` | `false` only when `condition` was given and failed; other errors propagate | AP-02, AP-08 |
| `update(input)` | `UpdateItem` | `false` only when `input` has a `ConditionExpression` and it failed. Without one, a `ConditionalCheckFailedException` propagates like any other error | AP-03, AP-10 |
| `batchWrite(puts, deletes)` | `BatchWriteItem` | Puts, then deletes, in chunks of 25 sent one after another. `UnprocessedItems` are resent up to 6 requests per chunk, with full-jitter backoff (50 ms doubling to a 1 s cap, at most 1.55 s of waiting per chunk). After the 6th request it rejects with an `Error` naming the table and the requests left; later chunks are not sent and earlier ones stay written | AP-13 |

The constructor's third argument, `{ sleep?, random? }`, defaults to a `setTimeout` sleep and `Math.random`. Only
tests pass it, so batch retries run instantly with exact delays. The SDK's own retries still cover throttled or
failed requests; `batchWrite`'s loop covers the 200 reply that leaves `UnprocessedItems`.

Two shared modules sit next to `DynamoTable`:
- **`cursor.ts`**: `encodeCursor(fields)` writes base64url of the JSON object of `fields`, in the given order, so one
  key always gives one string. `decodeCursor(cursor)` returns the decoded object, or the reason it isn't a cursor
  (`cursor is not base64url`, `cursor is not JSON`, `cursor is not a JSON object`). A string counts as base64url only
  if it re-encodes to itself, because Node's decoder skips characters outside the alphabet. The codec knows no table;
  each table's keys module checks the fields and the owner.
- **`itemErrors.ts`**: `parseItem(schema, item, table, keyNames)` parses an item with its Zod schema, and
  `invalidItem(...)` builds the error a domain factory's failure becomes. Both give one `ValidationError` with the
  message `Invalid <table> item <key>: <details>`, where the key is `name=<JSON>` per key attribute and each detail is
  `<path>: <message>` (or the unknown attribute names). All four mappers use it (rule 3).

What each table's folder adds:

| Folder | Repository | Patterns | As built |
|---|---|---|---|
| `court-availability/` | `DynamoSlotRepository` | AP-01, AP-02, AP-03, AP-06 | AP-06 is AP-01's key condition plus `FilterExpression available = :true`. AP-03 is an `update` with `SET available = :false, updatedAt = :now` and `attribute_exists(courtDate) AND available = :true`, so a missing or closed slot gives `false` and nothing is written |
| `user-preferences/` | `DynamoPreferencesRepository` | AP-05, AP-09, AP-10 | `save` is an unconditional `update`: every attribute is aliased through `ExpressionAttributeNames` (so the reserved word `name` needs no special case), `createdAt` is set with `if_not_exists`, and an absent `name` is `REMOVE`d. The attribute list is `USER_PREFERENCES_UPDATE_ATTRIBUTES` in `UserPreferencesItem.ts` |
| `court-subscription/` | `DynamoSubscriptionRepository` | AP-04, AP-12, AP-13 | AP-04 reads whole items with no projection, so the schema checks every read. AP-12 queries the index named by `SUBSCRIPTIONS_BY_USER` in `courtSubscriptionKeys.ts`. `apply` rejects a key in both lists before any request, drops repeats within each list (`BatchWriteItem` rejects two requests for one key), then calls `batchWrite` |
| `notification-history/` | `DynamoNotificationRepository` | AP-07, AP-08, AP-11 | Both reads use `queryPage`, newest first: AP-07 with limit 1, AP-11 with the caller's limit. `record` is a `put` guarded by `attribute_not_exists(sentAt)`. `listFor` checks the limit (1–100), then the cursor, before any request. `notificationHistoryKeys.ts` holds `cursorFor`, `startKeyFor(cursor, caller)` and `pageEndKey`, which checks a `LastEvaluatedKey` before it becomes a cursor |

**Which builder constructs which repository (S05, S06, S07).** Each Lambda's composition builder constructs only the
repositories its use case needs, on the shared `documentClient()` (rule 9), with the table names its env schema
reads. A function then holds no table name its IAM role can't use (`INFRASTRUCTURE.md` §7). Each builder takes the
parsed env as an optional argument and calls `loadEnv(<schema>)` only when none is given, so tests build the use case
with an explicit env and no AWS call.

| Builder (`composition/`) | Lambda | Repository | Env schema (`config/env.ts`) | Variable | Patterns called |
|---|---|---|---|---|---|
| `buildCheckCourtAvailability` | worker | `DynamoSlotRepository` | `WorkerEnv` | `COURT_AVAILABILITY_TABLE` | AP-01, AP-02, AP-03 |
| `buildGetPreferences` | get-preferences | `DynamoPreferencesRepository` | `PreferencesApiEnv` | `USER_PREFERENCES_TABLE` | AP-09 |
| `buildSavePreferences` | put-preferences | `DynamoPreferencesRepository` | `PreferencesApiEnv` | `USER_PREFERENCES_TABLE` | AP-10 |
| `buildListNotifications` | list-notifications | `DynamoNotificationRepository` | `NotificationsApiEnv` | `NOTIFICATION_HISTORY_TABLE` | AP-11 |
| `buildSyncSubscriptions` | subscription-sync | `DynamoSubscriptionRepository` | `SubscriptionSyncEnv` | `COURT_SUBSCRIPTION_TABLE` | AP-12, AP-13 |
| `buildFindSubscribers` | stream-handler | `DynamoSubscriptionRepository` | `StreamHandlerEnv` | `COURT_SUBSCRIPTION_TABLE` (and `USER_NOTIFICATION_QUEUE_URL` for `SqsUserNotificationQueue`) | AP-04 |
| `buildNotifyUser` | notifier | `DynamoPreferencesRepository`, `DynamoSlotRepository`, `DynamoNotificationRepository` | `NotifierEnv` | `USER_PREFERENCES_TABLE`, `COURT_AVAILABILITY_TABLE`, `NOTIFICATION_HISTORY_TABLE` (and `SENDER_ADDRESS`, `SES_CONFIGURATION_SET` for `SesEmailSender`; since S13 `SITE_URL` for `EmailComposer` and the optional `ALLOWED_RECIPIENTS` for the guard) | AP-05, AP-06, AP-07, AP-11 (S13), AP-08 |

The get and put functions share `PreferencesApiEnv`, but each is its own Lambda with its own builder, because each
role grants one action (`GetItem` or `UpdateItem`). The sync's env names only CourtSubscription: it never receives the
UserPreferences table name, and its role can only read that table's stream, so it can't write to the table it listens
to and start a loop. The stream handler's env names only CourtSubscription and the queue, so it can read
subscriptions but can't touch the CourtAvailability table whose stream it reads. `NotifierEnv` checks
`SENDER_ADDRESS` as an email address, so a bad deploy fails at cold start instead of at the first send; the address
appears in no backend file (S06 D21). Since S13 it also checks `SITE_URL` (an `https` URL with no trailing slash)
and, when set, `ALLOWED_RECIPIENTS` (comma-separated email addresses, at least one, lower-cased into a set); a bad
value fails at cold start naming the variable but not its value. The new Zod schemas are module-level calls that
esbuild can't drop, so every bundle that includes `config/env.ts` changed in S13, not only the notifier's.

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
5. **Pagination is handled inside.** `queryAll` uses the SDK's `paginateQuery` for bounded patterns. `queryPage`
   makes one request, for the API's pages (AP-11) and for reading only the newest item (AP-07).
6. **Cursors are checked against the caller.** A decoded cursor is accepted only if its partition key equals the
   caller's `userId`. Otherwise a crafted cursor could point the query at someone else's data.
7. **Batch writes retry.** `batchWrite` chunks into groups of 25 and retries `UnprocessedItems` with exponential
   backoff and jitter (numbers in §6.1). That retry code is written once, in `DynamoTable`.
8. **Table names come from configuration.** They're injected through the constructor, never read from `process.env`
   inside a repository.
9. **One DocumentClient per execution environment.** It's created in the composition root with
   `marshallOptions: { removeUndefinedValues: true }` and shared by every repository in that Lambda.

### 6.3 Stream records

Stream records arrive in DynamoDB JSON. `adapters/dynamodb/streams/` turns a stream image into a domain object using
the **same** item schema and mapper as the repository, so a table's stored shape is defined in exactly one place.
Entrypoints call `decodeSlotChange(record)` or `decodePreferencesChange(record)` and receive domain objects.

| Decoder | Stream | INSERT | MODIFY | REMOVE | Called by |
|---|---|---|---|---|---|
| `decodeSlotChange` | CourtAvailability | `SlotChange(undefined, NewImage)` | `SlotChange(OldImage, NewImage)` | `null`, without reading any image, so TTL deletions never fail a batch | the stream handler (S02) |
| `decodePreferencesChange` | UserPreferences | `{ userId, current }` from NewImage | as INSERT | `{ userId, current: null }`, without reading any image | subscription-sync (S07) |

`decodePreferencesChange` returns exactly `SyncSubscriptions.execute(userId, current)`'s arguments. It takes `userId`
from `dynamodb.Keys`, which every event type carries, because a REMOVE (account deletion) must still clear the user's
rows. It throws `ValidationError` for missing, unreadable or invalid `Keys`, and for a NewImage whose `userId` differs
from the key's. Apart from a slot REMOVE, which returns before anything else is read, both decoders also throw
`ValidationError` naming the record's key (or its `eventID` when there is no key to name) for a missing `dynamodb`
section, a missing or invalid image, or an unsupported `eventName`.

**How subscription-sync uses `decodePreferencesChange` (S07).** The entry file `engine/subscription-sync.ts` imports
the decoder directly and passes it to `createSubscriptionSyncHandler` as its `decode` dependency, next to
`buildSyncSubscriptions()`. It is imported directly, as `stream-handler.ts` imports `decodeSlotChange`, because §8
already allows entrypoints this one adapter import and routing it through a builder would only hide an adapter in
composition (S07 D20). The factory types `decode` structurally, as `(record) => { userId, current }`, so the factory
itself imports no adapter. The handler calls `SyncSubscriptions.execute(userId, current)` with the result unchanged:
INSERT and MODIFY sync to the NewImage's keys, which are none when `active` is false, and REMOVE clears every row. A
record that fails to decode fails only itself: the handler logs `subscription sync failed` and Powertools reports it
in `batchItemFailures` (§7). If it is never processed, the user's next save repairs the rows, because the sync
reconciles against what is stored.

`streams/streamImage.ts` holds what both decoders share, with no table's attribute names: `toPlainObject` (unmarshall,
with its errors turned into `ValidationError`s), `readKeys` and `describeKey` (the key as `name=<JSON>`), and
`decodeImage`, which reads an image with the table's mapper and keeps the mapper's details.

### 6.4 Sketch

The port and the DynamoDB code are shown as built in S04, and the worker's use case, composition and handler as built
in S05, all abridged. Where a sketch and the code under `backend/src` differ, the code is authoritative.

```ts
// application/ports/SlotRepository.ts
export interface SlotRepository {
  /** AP-01: every stored slot for one court-day. */
  listForCourtDay(courtId: CourtId, date: LondonDate): Promise<readonly CourtSlot[]>;
  /** AP-06: open slots only. */
  listOpenForCourtDay(courtId: CourtId, date: LondonDate): Promise<readonly CourtSlot[]>;
  /** AP-02: create or replace a slot; `at` becomes updatedAt. */
  save(slot: CourtSlot, at: Date): Promise<void>;
  /** AP-03: returns false if the slot was already closed or has expired. */
  close(slotId: SlotId, at: Date): Promise<boolean>;
}
```

```ts
// adapters/dynamodb/court-availability/DynamoSlotRepository.ts
export class DynamoSlotRepository implements SlotRepository {
  constructor(private readonly table: DynamoTable) {}

  async listForCourtDay(courtId: CourtId, date: LondonDate): Promise<readonly CourtSlot[]> {
    const items = await this.table.queryAll({
      KeyConditionExpression: "courtDate = :courtDate",
      ExpressionAttributeValues: { ":courtDate": courtDate(courtId, date) }, // courtAvailabilityKeys
    });
    return items.map((item) => toDomain(item)); // courtAvailabilityMapper
  }

  async close(slotId: SlotId, at: Date): Promise<boolean> {
    // Guard against recreating a slot that TTL already deleted, and against no-op writes.
    return this.table.update({
      Key: primaryKey(slotId),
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
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly random: () => number;

  constructor(
    private readonly client: DynamoDBDocumentClient,
    readonly tableName: string,
    options: DynamoTableOptions = {}, // { sleep?, random? }: only tests pass them
  ) {
    this.sleep = options.sleep ?? realSleep; // setTimeout
    this.random = options.random ?? Math.random;
  }

  async queryAll(input: Omit<QueryCommandInput, "TableName">): Promise<Record<string, unknown>[]> {
    const items: Record<string, unknown>[] = [];
    for await (const page of paginateQuery({ client: this.client }, { ...input, TableName: this.tableName })) {
      items.push(...(page.Items ?? []));
    }
    return items;
  }

  /** Returns false only when the input's ConditionExpression fails. Other errors propagate. */
  async update(input: Omit<UpdateCommandInput, "TableName">): Promise<boolean> {
    try {
      await this.client.send(new UpdateCommand({ ...input, TableName: this.tableName }));
      return true;
    } catch (error: unknown) {
      if (input.ConditionExpression !== undefined && error instanceof ConditionalCheckFailedException) return false;
      throw error;
    }
  }
  // get, queryPage, put, batchWrite (chunks of 25, UnprocessedItems retried with this.sleep and this.random) ...
}
```

```ts
// application/use-cases/CheckCourtAvailability.ts
export interface CourtCheckCounts { slotsFetched: number; slotsWritten: number; slotsClosed: number }
export interface CheckCourtAvailabilityResult extends CourtCheckCounts { courtId: string; dates: readonly string[] }
export interface FailedDate { date: string; error: Error } // the first error raised for that date

/** Thrown after every date has finished when at least one date failed. */
export class CourtCheckError extends Error {
  override readonly name: string = "CourtCheckError"; // the worker logs error.name
  constructor(
    readonly courtId: string,
    readonly dates: readonly string[],
    readonly failedDates: readonly FailedDate[], // in date order
    readonly counts: CourtCheckCounts,
  ) {
    super(describeFailure(courtId, dates.length, failedDates)); // "Court check for <id> failed on 2 of 7 dates: ..."
  }
}

export class CheckCourtAvailability {
  constructor(
    private readonly catalogue: CourtCatalogue,
    private readonly providers: BookingProviders,
    private readonly slots: Pick<SlotRepository, "listForCourtDay" | "save" | "close">,
    private readonly clock: Clock,
    private readonly detector: SlotChangeDetector = new SlotChangeDetector(),
  ) {}

  async execute(courtId: CourtId): Promise<CheckCourtAvailabilityResult> {
    const court = this.catalogue.get(courtId); // unknown court: ValidationError before any I/O
    const provider = this.providers.forCourt(court);
    const dates = LondonDate.today(this.clock.now()).next(7); // one clock read for the week
    // map() starts every date's fetch before anything is awaited; outcomes[i] belongs to dates[i].
    const outcomes = await Promise.all(dates.map((date) => this.checkDate(provider, court, date)));
    const counts = { slotsFetched: sum(...), slotsWritten: sum(...), slotsClosed: sum(...) }; // over the outcomes
    const failedDates = /* { date, error } for each outcome with an error, in date order */;
    if (failedDates.length > 0) throw new CourtCheckError(court.id.value, dateStrings, failedDates, counts);
    return { courtId: court.id.value, dates: dateStrings, ...counts }; // the handler logs it
  }

  /** Never rejects: a failure becomes the outcome's error, with the counts of the work that succeeded. */
  private async checkDate(provider: BookingProvider, court: Court, date: LondonDate): Promise<DateOutcome> {
    let fetched;
    try {
      fetched = await provider.fetchAvailability(court, date); // Better's 422 date error arrives as []
    } catch (error) {
      return { slotsFetched: 0, slotsWritten: 0, slotsClosed: 0, error: asError(error) };
    }
    let diff;
    try {
      const stored = await this.slots.listForCourtDay(court.id, date); // AP-01, after this date's fetch
      diff = this.detector.diff(stored, fetched);
    } catch (error) {
      return { slotsFetched: fetched.length, slotsWritten: 0, slotsClosed: 0, error: asError(error) }; // no writes
    }
    const at = this.clock.now();
    const [saved, closed] = await Promise.all([
      Promise.allSettled(diff.toWrite.map((slot) => this.slots.save(slot, at))), // AP-02
      Promise.allSettled(diff.toClose.map((slot) => this.slots.close(slot.id, at))), // AP-03
    ]);
    const rejected = [...saved, ...closed].find(isRejected); // saves before closes: first error in call order
    return {
      slotsFetched: fetched.length,
      slotsWritten: saved.filter((r) => r.status === "fulfilled").length,
      slotsClosed: closed.filter((r) => r.status === "fulfilled" && r.value).length, // false: lost a race, not an error
      ...(rejected === undefined ? {} : { error: asError(rejected.reason) }),
    };
  }
}
```

```ts
// composition/checkCourtAvailability.ts (runs once per cold start)
/** The one clock for the worker: the use case's write times and the handler's message ages read the same source. */
export const workerClock: Clock = systemClock;

export function buildCheckCourtAvailability(env: WorkerEnv = loadEnv(WorkerEnv)): CheckCourtAvailability {
  return new CheckCourtAvailability(
    new CourtCatalogue(COURTS),
    new BookingProviderRegistry({ better: new BetterProvider(new BetterApiClient()) }),
    new DynamoSlotRepository(new DynamoTable(documentClient(), env.COURT_AVAILABILITY_TABLE)),
    workerClock,
  );
}
```

```ts
// entrypoints/engine/worker.ts: the Lambda entry, wiring only (§7)
export const handler: WorkerHandler = createWorkerHandler({
  checkCourt: buildCheckCourtAvailability(),
  clock: workerClock,
  logger,
});

// entrypoints/engine/createWorkerHandler.ts: thin. Check age, parse, delegate, log, report partial failures.
export const STALE_AGE_MS = 900_000; // one polling cycle (§7)

export function createWorkerHandler(deps: WorkerHandlerDeps): WorkerHandler { // { checkCourt, clock, logger }
  const handleRecord = async (record: SQSRecord): Promise<void> => {
    try {
      const sentTimestamp = readSentTimestamp(record); // ValidationError unless the attribute is decimal digits
      const ageMs = deps.clock.now().getTime() - Number(sentTimestamp);
      if (ageMs > STALE_AGE_MS) {
        deps.logger.warn("court check skipped", {
          messageId: record.messageId,
          sentTimestamp,
          messageAgeSeconds: Math.floor(ageMs / 1_000),
        });
        return; // the record succeeds, so SQS deletes it
      }
      const courtId = parseBody(record.body); // JSON.parse + CourtCheckMessage (Zod) + CourtId.of, at the trust boundary
      const result = await deps.checkCourt.execute(courtId);
      deps.logger.info("court checked", { courtId, dates, slotsFetched, slotsWritten, slotsClosed }); // from result
    } catch (error) {
      deps.logger.error("court check failed", {
        messageId: record.messageId,
        error: asError(error),
        ...(error instanceof CourtCheckError ? { failedDates: error.failedDates.map(describeFailedDate) } : {}),
      });
      throw error; // Powertools reports the record in batchItemFailures
    }
  };
  return async (event, context) => {
    deps.logger.addContext(context);
    const processor = new BatchProcessor(EventType.SQS); // one per invocation
    return processPartialResponse(event, handleRecord, processor, { processInParallel: false });
  };
}
```

---

## 7. Entrypoints

| Lambda | File | Event | Notes |
|---|---|---|---|
| orchestrator | `entrypoints/engine/orchestrator.ts` | EventBridge schedule | |
| worker | `entrypoints/engine/worker.ts` | SQS, batch size 1 | Powertools `BatchProcessor(SQS)` |
| stream-handler | `entrypoints/engine/stream-handler.ts` | CourtAvailability stream, batch size 100, 30 s batching window | Decodes the whole batch, runs `FindSubscribersForOpenedSlots` once, then `BatchProcessor(DynamoDBStreams)` reports the outcomes (S06). Filtering is done in CDK `FilterCriteria`, not in code. |
| notifier | `entrypoints/engine/notifier.ts` | SQS user-notification queue, batch size 10, `maxConcurrency` 2 | `BatchProcessor(SQS)`, records one after another (S06) |
| subscription-sync | `entrypoints/engine/subscription-sync.ts` | UserPreferences stream | `BatchProcessor(DynamoDBStreams)`, records one after another (S07) |
| get-preferences | `entrypoints/api/get-preferences.ts` | HTTP API, `GET /me/preferences` | Powertools HTTP `Router` with one route (S07) |
| put-preferences | `entrypoints/api/put-preferences.ts` | HTTP API, `PUT /me/preferences` | One-route Router; the body is checked with `PreferencesBody.safeParse`, not the Router's `validation` option (S07) |
| list-notifications | `entrypoints/api/list-notifications.ts` | HTTP API, `GET /me/notifications` | One-route Router; the cursor is read from `event.queryStringParameters` (S07) |
| list-courts | `entrypoints/api/list-courts.ts` | HTTP API, `GET /courts` | One-route Router; the catalogue and caps for the SPA, with no table read (S10, "Courts route" below) |

Each Lambda has two files in its folder:
- **The entry file** (`<name>.ts`, the path in the table and the `TennisFunction` entry) is wiring only: it imports its
  factory, its composition builder (the stream handler also imports `decodeSlotChange`, and subscription-sync
  `decodePreferencesChange`, §6.3) and `logger` from
  `entrypoints/shared/observability.ts`, and its only other statement is
  `export const handler = create<Name>Handler({ <use case>: build<UseCase>(), logger })`. The worker also passes
  `clock: workerClock`, imported from the same composition module (§6.4), because its factory can't import the
  `systemClock` adapter. Composition runs at import, once per cold start, so a missing environment variable fails the
  first invocation with its name. The four API entries annotate their handler as `ApiHandler`. That type is declared
  in `createGetPreferencesHandler.ts` and re-exported by the put, list-notifications and list-courts factories, so
  each entry imports it from its own factory and the "only its factory, its builder and the logger" rule holds for
  all four. list-courts spreads its builder's result instead of naming one use case:
  `createListCourtsHandler({ ...buildListCourts(), logger })`, because the builder also hands over Better's
  `bookingUrlTemplate` (S10).
- **The factory** (`create<Name>Handler.ts`) takes its dependencies (the use case as `Pick<UseCase, "execute">`;
  for the stream handler and subscription-sync also the stream decoder; for the worker also a `Clock`) and a
  `LogSink`, and returns the handler. It holds the event parsing, logging and batch handling. Tests import the factory
  with fakes, so they never run composition, parse the environment or build SDK clients. Factories don't import
  `composition/`, `config/`, adapters, the AWS SDK or the Powertools Logger. The API factories also import the
  Powertools `Router`, `@tennis/api-contracts`, `mappers.ts` and the shared `auth.ts` and `httpErrors.ts`.

A source-scan test in `backend/test/unit/architecture/entrypoint-layout.test.ts` enforces this layout. It also fixes
each folder's file list: `entrypoints/engine/` holds exactly its five entries and their five factories (the notifier's
pair joined in S06), and `entrypoints/api/` exactly the four entries, their four factories and `mappers.ts` (S10 added
list-courts and `createListCourtsHandler`). Code the
API factories share therefore goes into `mappers.ts` or `entrypoints/shared/`, never a new file next to them.

**Queue message contracts live next to their ports.** A queue message's Zod schema and inferred type are exported
from the port file, for example `CourtCheckMessage` in `application/ports/CourtCheckQueue.ts`. The SQS adapter encodes
with it and the consuming entrypoint decodes with it, so producer and consumer share one definition and the
entrypoint never imports `adapters/sqs`. `UserNotificationMessage` (`{ userId }`, strict) in
`application/ports/UserNotificationQueue.ts` (S03) follows the same pattern: `SqsUserNotificationQueue` builds every
body through it and `createNotifierHandler` parses with it (S06). `entrypoint-layout.test.ts` checks that only the
port file declares it and that those two files import it by value.

**Only entrypoints log.** Use cases return result objects (for example `{ courtId, dates, slotsFetched,
slotsWritten, slotsClosed }`) and the handler logs them; domain, application and adapters never log. Every handler
calls `logger.addContext(context)` first. Batch handlers build a new Powertools `BatchProcessor` per invocation, so no
state leaks between invocations, and failed records are reported in `batchItemFailures`. The worker also logs each
failed record at error level (`court check failed`) before rethrowing it, and runs its records one after another
(`processInParallel: false`) so a larger batch never multiplies the load on Better. The stream handler and the
notifier (S06) log every error attribute as a plain `{ name, message }`, without the stack: the Powertools Logger
copies every own property of an `Error` into the line, which could carry a `ValidationError`'s `details` or an SDK
error's metadata (S06 D17).

**Stale court-check messages (S05).** The worker handler takes each record through these steps, in this order:
1. **`SentTimestamp`.** The record's SQS `SentTimestamp` attribute (epoch milliseconds, set when the orchestrator
   sent the message, so it survives redeliveries) must be a string of decimal digits. Otherwise the handler throws a
   `ValidationError` naming `SentTimestamp` and the record fails, because its age can't be judged.
2. **Age.** The message age is `clock.now()` minus `SentTimestamp`. Above `STALE_AGE_MS` (900,000 ms, one polling
   cycle, exported from `createWorkerHandler.ts`), the handler logs `court check skipped` and returns without running
   the use case. The record succeeds and SQS deletes it, because the next run has already queued a fresh check for
   that court. An age of exactly 900,000 ms, or a negative age (the worker's clock behind SQS's), is fresh.
3. **Body and use case.** Only then is the body parsed and the use case run. Checking the age first means an old,
   malformed message is dropped instead of cycling to the DLQ after it is already worthless.

The clock is `workerClock` from `composition/checkCourtAvailability.ts`, the same `systemClock` the use case reads
for its write times; tests pass a `FixedClock`. `NotificationEngine.test.ts` reads `STALE_AGE_MS` from the source to
check that the court-check queue's (`maxReceiveCount` − 1) × visibility timeout stays below it, so every receive
before the move to the DLQ runs the check instead of skipping it (`INFRASTRUCTURE.md` §6.4).

Worker log lines:

| Message | Level | Attributes |
|---|---|---|
| `court checked` | info | `courtId`, `dates` (the 7 dates), `slotsFetched`, `slotsWritten`, `slotsClosed` |
| `court check skipped` | warn | `messageId`, `sentTimestamp` (the attribute string), `messageAgeSeconds` (⌊age / 1000⌋) |
| `court check failed` | error | `messageId`, `error` (name, message, stack); for a `CourtCheckError` also `failedDates`: `[{ date, error: { name, message } }]` in date order |

`failedDates` holds plain `{ name, message }` objects rather than `Error`s, so the line's shape doesn't depend on how
Powertools serialises errors nested in arrays, and no stack is logged per date. A `court check failed` line comes
from an invalid `SentTimestamp`, an invalid body, an unknown court, a `CourtCheckError` or any other error from the
use case, and in every case the record is reported in `batchItemFailures`.

**Stream handler (S06).** `createStreamHandler` takes `decode` (`decodeSlotChange`), `findSubscribers`
(`Pick<FindSubscribersForOpenedSlots, "execute">`) and a `LogSink`. Each invocation:
1. **Decodes every record.** A REMOVE decodes to `null` and is skipped. A record the decoder rejects is logged as
   `slot change undecodable` and fails on its own; the others carry on.
2. **Logs each opening.** One `slot opened` line per decoded change whose `opensSlot()` is true, with S02's
   attributes.
3. **Looks up subscribers once.** If at least one change opens a slot, it calls `findSubscribers.execute` once with
   every decoded change and logs `subscribers queued` with the result. A batch that opens nothing makes no call and
   writes no line (S06 D14). If AP-04 or the enqueue fails, it logs `subscribers lookup failed` and every decoded
   record fails, because the use case gives no per-record result (S06 D15). The mapping then retries and bisects the
   batch, and a user queued twice is skipped by the notifier's AP-07 check.
4. **Reports the outcomes.** A new `BatchProcessor(EventType.DynamoDBStreams)` runs over the batch with a reporter that
   throws each record's stored error, from a map keyed by the record objects Powertools passes through unchanged. So
   the response keeps S02's behaviour: a record with no `SequenceNumber` is reported as `""`, and when every record
   failed Powertools rejects with `FullBatchFailureError` and Lambda retries the whole batch (S06 D13).

The filter (only INSERT or MODIFY records whose new image is open), the 30 s batching window, the retries, bisecting
and the `StreamHandlerFailures` destination are set on the event source mapping (`INFRASTRUCTURE.md` §6.4).

**Notifier handler (S06).** `createNotifierHandler` takes `notifyUser` (`Pick<NotifyUser, "execute">`) and a
`LogSink`. Each invocation builds a new `BatchProcessor(EventType.SQS)` and runs the records one after another
(`processInParallel: false`), so a second message for the same user sees the first one's AP-08 write (S06 D16). Per
record:
1. **Body.** `JSON.parse`, `UserNotificationMessage.safeParse` and `UserId.of`. Every failure is a `ValidationError`
   that names the problem without quoting the body; `JSON.parse`'s own message is dropped, because it quotes the start
   of the body.
2. **Use case.** `notifyUser.execute(userId)`, then `user notified` for a send or `notification skipped` for a skip.
   When the send succeeded but `record` returned `false`, it also logs `notification not recorded` at warn and the
   record still succeeds, because the email has gone and a retry would send it again (S06 R6.9). Since S13 a
   `failed` result (a permanent rejection) logs `notification rejected` at warn with the redacted `error`, plus
   `notification not recorded` with only the `userId` when `recorded` is false, and the record succeeds, because a
   retry can't help (S13 D12).
3. **Errors.** Any error is logged as `notification failed` and rethrown, so Powertools reports the record in
   `batchItemFailures` and SQS retries only that user. When every record fails, Powertools rejects with
   `FullBatchFailureError` instead.

The pacing between sends lives in the email sender the builder wraps, not in the handler (§5.1, §8).

Stream handler and notifier log lines:

| Lambda | Message | Level | Attributes |
|---|---|---|---|
| stream-handler | `slot opened` | info | `courtId`, `date`, `startTime`, `spaces`, `costPence`, `eventName` (S02, unchanged) |
| stream-handler | `slot change undecodable` | error | `eventID`, `sequenceNumber`, `error` (`{ name, message }`) |
| stream-handler | `subscribers queued` | info | `slotsOpened`, `keysQueried`, `usersQueued` |
| stream-handler | `subscribers lookup failed` | error | `records` (the number of decoded records failed), `error` (`{ name, message }`) |
| notifier | `user notified` | info | `userId`, `slotCount`, `sesMessageId` |
| notifier | `notification skipped` | info | `userId`, `reason` (`no-preferences`, `inactive`, `no-matching-slots`, `already-notified`; since S13 `recipient-not-allowed`, `daily-cap`), `slotCount` |
| notifier | `notification rejected` (S13) | warn | `userId`, `slotCount`, `error` (the redacted `<name>: <message>`) |
| notifier | `notification not recorded` | warn | `userId`, `sesMessageId` (only `userId` after a rejection, which has no message ID) |
| notifier | `notification failed` | error | `messageId` (SQS), `userId` (when the body parsed), `error` (`{ name, message }`) |

No line holds an email address, a name, a message body or validation details. An `EmailSendError`'s or
`PermanentEmailRejection`'s message has every address replaced by `<address>` (§8), so neither `notification failed`
nor `notification rejected` can carry a recipient. A thrown
non-`Error` is logged with the name `Error`.

Shared entrypoint code lives in `entrypoints/shared/`:
- `observability.ts`: the one Powertools `Logger`, and the `LogSink` type (`Pick<Logger, "info" | "warn" | "error" |
  "addContext">`) that factories take. It is the only file that imports `@aws-lambda-powertools/logger`. The
  Powertools `Tracer` joins it in S08.
- `auth.ts` (S07): `identityFrom(event)` returns `{ ok: true, identity }` or `{ ok: false, reason }`. This is the only
  place identity is read; no header, path, query or body value is ever consulted, so a request can't name another
  user. The checks run in order: `requestContext.authorizer.jwt.claims` is an object; `token_use` is `"id"`, because
  the JWT authorizer also accepts access tokens and only the ID token carries the email PUT saves; `sub` passes
  `UserId.of`; `email` is a non-empty string. Each failure has one fixed reason (for example
  `an ID token is required`) that goes into the 401 body and the warn line, so neither ever echoes a claim value.
  `name` is taken when it is a string and is otherwise absent, because the pool doesn't require one. `emailVerified`
  is true for `true` or `"true"`: HTTP API passes JWT claims to Lambda as strings, and the boolean form keeps
  hand-written fixtures working (S07 D11).
- `httpErrors.ts` (S07): `jsonResponse` and `errorResponse` build Web `Response`s with
  `content-type: application/json` and an `ErrorResponse` body. `toErrorResponse` maps `ValidationError` → 400 with
  its message and details (the `details` key is left out when there are none), `NotFoundError` → 404 with its message,
  and anything else → 500 with exactly `{ "message": "Internal server error" }`, because an unexpected error's message
  can name hosts, tables or keys. A corrupt stored item is a `ValidationError` from the mapper and so also a 400; it
  can only come from a hand edit, and the warn line names the item key (S07 D12).

**HTTP API handlers (S07).** Each API factory builds one Powertools `Router` with one route
(`app.get(ROUTES.preferences, …)`, `app.put(ROUTES.preferences, …)` or `app.get(ROUTES.notifications, …)`) and a
`notFound` handler, and returns `async (event, context) => { logger.addContext(context); return app.resolve(event,
context); }`. One function per route keeps each role to one table action (`INFRASTRUCTURE.md` §7), and the Router
still gives event parsing and Web `Response` handling (S07 D8). The design choices that shape every factory:
- **No `validation` option.** The Router's built-in validation answers 422, while every other invalid request is a
  400; one status for invalid input is simpler for the SPA (S07 D9). The put handler calls
  `PreferencesBody.safeParse` and the list handler `NotificationsQuery.safeParse` themselves.
- **The route handler catches every error.** It returns a Web `Response` for every outcome, so the Router never builds
  an error body or writes a log line of its own, and every response and log line has our shape (S07 D10). The Router
  gets no `logger` option either. The `notFound` handler answers a fixed 404 `Not found`, so the body never echoes the
  path; API Gateway sends each function only its own route, so it only answers events that reach the function some
  other way.
- **Identity comes from `reqCtx.event`,** the Lambda event, through `identityFrom` (S07 D10).
- **Errors are logged as plain objects.** The error is logged as `{ name, message }`, plus `stack` for a 500, never as
  the `Error` instance. The Powertools Logger copies every own property of an `Error`, so logging a `ValidationError`
  would write its `details`, which can echo body values such as a court ID the user typed. The details go to the
  client in the 400 body and never to the log (S07 D12).
- **Private helpers.** `routeKeyOf` (the HTTP API route key, as the access log names it), `failureResponse` (the
  response and log line for a thrown error) and `describeError` (name, message and stack of anything thrown) are
  private copies in each of the four factories (S10's list-courts factory has its own). A change to the error log
  shape has to be made in all four.

What each route handler does, in order:
1. `identityFrom(reqCtx.event)`; on failure, 401 with the reason.
2. PUT only: `emailVerified` false is 403 `email address not verified`. The email is copied into preferences the
   notifier sends to, so only a verified address may be saved; reading your own data needs no verified address.
3. PUT only: `reqCtx.req.text()` and `JSON.parse`. An empty or non-JSON body is 400 `Invalid request body` with the
   detail `body must be a JSON object`. The parse returns a result instead of throwing, so the parser's message, which
   can quote the body, never reaches `failureResponse` and the log. A `PreferencesBody` failure is 400
   `Invalid request body` with `bodyIssues(error)` as the details.
4. LIST only: `NotificationsQuery.safeParse` of `event.queryStringParameters`, the values API Gateway already decoded.
   The request URL's `URLSearchParams` would read a literal `+` in the cursor as a space. A failure is 400
   `Invalid request` with the fixed detail `cursor must be 1-512 characters`, so the cursor itself is never echoed.
5. The use case. A thrown error goes through `toErrorResponse` in `failureResponse`.
6. Success: `jsonResponse(200, <mapped body>)`. PUT also logs `preferences saved`.

`mappers.ts` holds the conversions between the contracts and the domain:
- `toPreferencesInput(identity, body)` takes `userId`, `email` and `name` from the token and `courts`, `dayTimeWindows`
  (as `windows`) and `active` from the body. The body schema is strict, so it can't carry an email or name; taking
  them from the identity is what makes the claims authoritative.
- `toPreferencesResponse` leaves the `name` key out when there is no name, because the schema has no `null`.
- `toNotificationsResponse` lists each view's fields one by one (`sentAt`, `slots` as `{ courtId, date, startTime }`
  from each `SlotId`, `slotCount`, `deliveryStatus`) instead of spreading the `Notification`, so the SES message ID
  can't reach the client by accident. Structured slots spare the SPA from parsing `court#date#time` strings.
- `bodyIssues(zodError)` gives one `<path>: <message>` detail per failing field, the path joined by dots as
  `itemErrors.ts` writes them. Zod reports all of an object's unknown keys in one issue, so that issue is split into
  one `<path>: unknown field` detail per key, with the key as the path's last part (`email: unknown field`,
  `dayTimeWindows.0.x: unknown field`): each unknown key is a separate field the client must remove. An empty path is
  named `body` (`body: Invalid input: expected object, received array`), as `itemErrors.ts` names it `item`.
- `toCourtsResponse(list, bookingUrlTemplate)` (S10) maps each catalogue `Court` to
  `{ id, name, providerName, bookingUrlTemplate }` (the ID's value, its `displayName`, "Better" or "ClubSpark" from
  its booking system (S12 D14) and the template built from its venue) and copies the two limits.

API log lines (S07):

| Message | Level | Attributes |
|---|---|---|
| `request rejected` | warn | `routeKey`, `status` (400, 401, 403 or 404), and either `reason` (a fixed text, for the handler's own checks) or `error` (`{ name, message }`, for a thrown 4xx and the `notFound` handler) |
| `request failed` | error | `routeKey`, `error` (`{ name, message, stack }`), for every 500 |
| `preferences saved` | info | `userId`, `courts` (count), `windows` (count), `active` |

No API line holds an email, a name, a token, a body or a `ValidationError`'s `details` array. User IDs are Cognito
`sub`s, not personal data on their own.

**Courts route (S10).** `GET /courts` gives the SPA the courts a user may choose and the caps a save is checked
against, so the SPA copies neither. The pieces:
- **Use case.** `ListCourts` (`application/use-cases/ListCourts.ts`) takes the same `PreferencePolicy` that
  `SavePreferences` validates against and returns `{ courts: catalogue.all(), limits: { maxCourts,
  maxSubscriptionRows } }`. `execute()` is synchronous, because the catalogue and caps are in memory.
- **Composition.** `buildListCourts()` (`composition/listCourts.ts`) builds that policy from `COURTS`, `MAX_COURTS`
  and `MAX_SUBSCRIPTION_ROWS` and returns it with `bookingUrlTemplate` from
  `adapters/booking-providers/bookingUrlTemplate.ts`, which picks the template by booking system (S12 R17.1). It builds the policy itself instead
  of importing it from `savePreferences.ts`, because that module pulls in the DynamoDB client;
  `composition/listCourts.test.ts` checks the two policies agree. It reads no environment and imports no SDK client,
  so the function can't reach DynamoDB, SQS or SES.
- **Factory.** `createListCourtsHandler` takes `listCourts` (`Pick<ListCourts, "execute">`), `bookingUrlTemplate`
  and a `LogSink`, and has the S07 shape: one Router on `ROUTES.courts`, a route handler that catches every error,
  and the fixed 404 `notFound` handler.

What the route handler does, in order:
1. `identityFrom(reqCtx.event)`; on failure, 401 with the reason. The body is the same for every caller, but the
   route still requires an ID token, like the S07 routes.
2. `listCourts.execute()` and `toCourtsResponse`.
3. 200 with `cache-control: private, max-age=3600`. The catalogue changes only with a deploy, so the SPA may reuse
   the body for an hour. The header is `private` because a shared cache must not answer a caller who hasn't signed
   in. Only the 200 carries it, because a cached 401 or 500 would outlive the sign-in or fix that should clear it.
4. A thrown error goes through `failureResponse` and `toErrorResponse`, so an unexpected one is 500 `Internal
   server error` with a `request failed` line.

The route writes only the `request rejected` and `request failed` lines above, and none on success. A property test
(`createListCourtsHandler.property.test.ts`) checks that the body is identical for any valid ID-token claims.
Better's `bookingUrlTemplate(venue)` sits next to `bookingUrl` in `BetterProvider.ts` and builds the same URL with
`{date}` in place of the date. Property 9 checks the two agree for every Better catalogue court and London date. A
ClubSpark court's template is its `bookingPageUrl`, with no `{date}`, because LTA Play's venue page takes no date
(S12 D13, Q8 option 1).

**Subscription-sync handler (S07).** `createSubscriptionSyncHandler` takes `decode`, the use case and a `LogSink`. Per
record it decodes, runs `SyncSubscriptions.execute(userId, current)` and logs `subscriptions synced` (info: `userId`,
`eventName`, `added`, `removed`); the images hold the user's email and name, so the line has counts only. Any error is
logged as `subscription sync failed` (error: `eventID`, `sequenceNumber`, `error` as `{ name, message }`) and
rethrown, because Powertools reports a failed record by its sequence number alone and this line says why it failed.
Each invocation builds a new `BatchProcessor(EventType.DynamoDBStreams)`, so a warm container can't carry one batch's
failures into the next response, and runs it with `processInParallel: false`: two records for one user must apply in
stream order, or the older image's rows could be written last (S07 D16). When some records fail, the response lists
them in `batchItemFailures` and the others still sync. When every record fails, Powertools rejects with
`FullBatchFailureError` instead, and Lambda retries the whole batch; each record's error line is still written.
Retries, bisecting and the `SyncFailures` destination are set on the event source mapping (`INFRASTRUCTURE.md` §6.4).

**API contracts (S07).** Request and response schemas live in the `packages/api-contracts` workspace, as Zod schemas
plus inferred types under one name each: `ROUTES`, `PreferencesBody`, `DayTimeWindowBody`, `PreferencesResponse`,
`DayTimeWindowView`, `NotificationsQuery`, `NotificationsResponse`, `NotificationView`, `NotificationSlot` and
`ErrorResponse`, plus `CourtView` and `CourtsResponse` since S10 (`courts.ts`). The backend validates against them
and the SPA (S10) imports the same types, so the two can't drift apart. `ROUTES` (`/me/preferences`,
`/me/notifications` and, since S10, `/courts`) is what the handlers' Routers match. The HTTP API's routes in
`PreferencesApi.ts` are written as literals, and `infrastructure/test/PreferencesApi.test.ts` reads `routes.ts` with the
TypeScript parser and checks they are equal, so a path changed on one side fails the infrastructure tests until the
other follows. The package depends only on `zod` 4.6.7 and its `src/` imports no `node:` module, so the SPA can bundle
it for the browser. The rules it holds (S07 D13):
- **The request body checks shape only:** types, unknown keys (the schemas are strict) and array lengths. Integer and
  range rules, the catalogue, repeats, overlaps and the caps stay in `Preferences.create`, so each rule has one message
  and one set of tests. The bounds (court IDs at most 64 characters, at most 50 courts and 168 windows) only limit
  parse work: 50 is five times `MAX_COURTS`, and 168 (7 × 24) is the most windows a week can hold without two
  overlapping.
- **The response schemas are stricter,** because the handlers build those bodies from valid domain objects; a body
  that fails one is a mapping bug, and the handler tests check every body against its schema.
- **`NotificationsQuery` isn't strict,** because the handler reads only `cursor`, and an unrelated query parameter
  shouldn't turn a read into a 400.
- **`NotificationView` has no `sesMessageId`,** because the SES ID is an internal delivery detail.

---

## 8. Folder structure

npm workspaces in one repository: application code and infrastructure together, as the AWS guidance recommends.

```
tennis_app/
├── package.json                  # workspaces + root scripts (build, test, test:unit, test:integration, lint, synth, verify)
├── package-lock.json             # the one committed lockfile; NodejsFunction bundles from it
├── tsconfig.base.json            # strict, ES2022, NodeNext, shared by every workspace
├── eslint.config.mjs             # typescript-eslint everywhere, eslint-plugin-awscdk in infrastructure/
├── jest.config.mjs               # Jest projects: unit, integration, frontend, frontend-build (S10); coverage and thresholds (§9)
├── .dependency-cruiser.cjs       # enforces the layer dependency rule
├── scripts/
│   ├── verify.ts                 # npm run verify (AGENTIC_WORKFLOW.md §3)
│   ├── synth.ts                  # npm run synth: credential-free cdk synth --strict
│   └── test/
├── docs/
│   ├── architecture/             # this file, DATA_MODEL.md, INFRASTRUCTURE.md, FRONTEND.md, component diagram
│   └── reference/                # research notes
│
├── backend/
│   ├── package.json              # SDK v3 clients, Powertools, zod
│   ├── tsconfig.json
│   ├── src/
│   │   ├── domain/
│   │   │   ├── courts/           # CourtId, Court, CourtCatalogue, courts.ts (COURTS)
│   │   │   ├── slots/            # CourtSlot, SlotId, SlotChange, SlotChangeDetector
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
│   │   │   │   ├── cursor.ts              # page cursor codec (§6.1)
│   │   │   │   ├── itemErrors.ts          # schema failures → ValidationError, for every mapper
│   │   │   │   ├── user-preferences/      # Item, keys, mapper, repository
│   │   │   │   ├── court-subscription/
│   │   │   │   ├── court-availability/
│   │   │   │   ├── notification-history/
│   │   │   │   └── streams/               # decodeSlotChange, decodePreferencesChange, streamImage (§6.3)
│   │   │   ├── booking-providers/
│   │   │   │   ├── BookingProviderRegistry.ts
│   │   │   │   ├── better/                # BetterApiClient, BetterProvider, betterApi.ts (response schema)
│   │   │   │   └── clubspark/
│   │   │   ├── ses/                       # SesEmailSender, PacedEmailSender (S06)
│   │   │   ├── sqs/                       # SqsCourtCheckQueue, SqsUserNotificationQueue (S06)
│   │   │   └── clock/                     # systemClock
│   │   ├── entrypoints/
│   │   │   ├── api/                       # get-preferences, put-preferences, list-notifications, list-courts (S10)
│   │   │   ├── engine/                    # orchestrator, worker, stream-handler, notifier, subscription-sync
│   │   │   └── shared/                    # observability, auth, httpErrors
│   │   ├── composition/                   # one builder per use case + shared client factories
│   │   └── config/                        # env schemas (Zod), parsed once per cold start; the only process.env reader
│   └── test/
│       ├── unit/                          # mirrors src/domain and src/application
│       ├── integration/                   # repositories against DynamoDB Local
│       ├── contract/                      # one suite per repository port, run against both fake and Dynamo repositories
│       ├── fakes/                         # InMemory*Repository, Recording* queues, sender and log sink, FakeBookingProvider, FixedClock
│       └── fixtures/                      # sample SQS, stream and HTTP API events; provider API responses
│
├── packages/
│   └── api-contracts/                     # Zod request/response schemas shared with the frontend
│
├── infrastructure/                        # CDK app; full layout in INFRASTRUCTURE.md §4
│   ├── bin/app.ts
│   ├── lib/{config.ts, stacks/, constructs/, aspects/}
│   └── test/                              # fixtures/site/ is S09's placeholder site, used only by tests
│
├── legacy/                                # the live TennisNotifierStack until cut-over (S11); not a workspace
│   ├── infrastructure/                    # old CDK app (CDK 2.172, own node_modules)
│   └── lambda/                            # old Lambda code
│
└── frontend/                              # the SPA (S10); full layout and its layer rules in FRONTEND.md §3
    ├── package.json                       # exact pins; scripts dev, build, preview, config:dev, test:e2e:dev
    ├── vite.config.ts, index.html         # Vite config with the build-only plugins; the page template
    ├── playwright.config.ts
    ├── public/assets/                     # versioned icons, manifest and og-image
    ├── scripts/                           # prerender.ts (index.html, app.html, route-manifest.json), checks/
    ├── src/                               # main.tsx, app/, config/, content/, lib/{auth,api,format}/, features/, ui/, styles/
    ├── test/                              # Jest projects frontend and frontend-build
    ├── e2e/                               # Playwright smoke and search suites, run by the user against dev
    └── dist/                              # build output (git-ignored), deployed by WebHosting (INFRASTRUCTURE.md §6.6)
```

**Adapters added in S06.** The SQS and SES adapters take their SDK client as `Pick<Client, "send">` and their
settings through the constructor, so tests pass a recording client and no adapter reads `process.env`. `composition/clients.ts` creates one
`SESv2Client` per execution environment (`sesClient()`, like `sqsClient()`), with the SDK's standard retry kept, so a
throttled send is retried inside the invocation before SQS retries the record (S06 D19).
- **`SqsUserNotificationQueue`** implements `UserNotificationQueue`. It sends one message per user, with the body
  built through `UserNotificationMessage.parse` (exactly `{"userId":"<id>"}`), in `SendMessageBatch` calls of at most
  10 entries, in list order, with each entry's `Id` its position in the batch. Entries SQS rejects don't stop later
  batches: every batch is sent, then the rejected entries are thrown together as one `UserNotificationQueueError`
  naming each user ID, code and message. A `send` that rejects outright is rethrown unchanged at once, because later
  calls would most likely fail the same way. It copies `SqsCourtCheckQueue`'s structure rather than sharing a generic
  with it, so S02 code is unchanged (S06 D20). User IDs are Cognito `sub`s, so the error may name them.
- **`SesEmailSender`** implements `EmailSender` with one SESv2 `SendEmail` call: `FromEmailAddress` is the configured
  sender (`SENDER_ADDRESS`), `Destination.ToAddresses` is `[email.to]`, `Content.Simple` holds the subject, text and
  HTML, each with `Charset: "UTF-8"`, and `ConfigurationSetName` is `SES_CONFIGURATION_SET`. It sets no reply-to,
  tags or list options. It resolves to SES's `MessageId`. A rejected call becomes an `EmailSendError` whose message
  is `describeSesError(error)`; a response with no or an empty `MessageId` becomes
  `EmailSendError("MissingMessageId: …")`, because AP-08 can't record a notification without it.
- **Since S13** (S13 D12, D19), `FromEmailAddress` is `"<senderName>" <SENDER_ADDRESS>`, with the name in double
  quotes and not escaped, so `senderName` must not contain `"` or `\`; production passes `"CourtPing"`.
  `SENDER_ADDRESS` stays the bare address, because it is also the IAM grant's `ses:FromAddress` value. An SDK error
  whose `name` is `MessageRejected` becomes `PermanentEmailRejection(describeSesError(error))`, with no `cause`; every
  other error stays `EmailSendError`. It checks the name rather than the SDK's `MessageRejected` class, because the
  client builds a generic `SESv2ServiceException` for a code it has no class for.
- **Address redaction.** `EmailSendError` has no `cause`, because SES messages can name the recipient (for example
  "Email address is not verified. The following identities failed the check in region EU-WEST-2: <address>"), and
  Lambda's runtime and Powertools would serialise a cause into the logs (S06 D18). `describeSesError` builds
  `<name>: <message>` (`UnknownError: …` for a non-`Error`) and replaces, across the whole line, every match of
  `/[^\s<>()",;:@]+@[^\s<>()"',;:@]+/g` with `<address>`. The pattern is deliberately loose, because a missed
  address leaks personal data while an over-eager match only hides a word. It allows `'` before the `@`, because RFC
  5322 permits it in local parts (`o'brien@example.com`). Property 3 found that the design's pattern, which excluded
  `'` on both sides, left an address whose local part ends in `'` (`a'@example.com`) whole, and hid only the part
  after the `'` in `o'brien@example.com`. The looser pattern also hides a little more than the address, which
  is harmless: an opening quote just before an address, and text joined to it by a character the pattern allows,
  such as the `identity/` before the recipient in the dev `AccessDenied` message (S06 task 15.8).
- **`PacedEmailSender`** is a decorator on any `EmailSender`. Its `Pacing` holds `minIntervalMs`, `nowMs` and
  `sleep`; production passes `SEND_INTERVAL_MS` (150), `Date.now` and a `setTimeout` wait, and tests a manual clock.
  Each send starts at least `minIntervalMs` after the previous start, waiting exactly the remainder or not at all,
  and the first send never waits. The start is recorded before the inner call, so a send that fails still counts:
  SES saw the request. `buildNotifyUser` builds one per cold start, so the spacing also holds across warm
  invocations, and the notifier never calls it concurrently. Two containers (`maxConcurrency` 2) can still send in
  the same second; SES then throttles one, and the SDK retry or SQS absorbs it (S06 D7).

**Better entries that can't be booked yet (S06).** *(S19 amendment: the worker now fetches today + 6 only from the 22:00 run, so these `null` entries are rarely seen.)* Better can list an entry with `action_to_show.status` `null`.
S02's schema required a string, so such a response failed its date and with it the court check: on 27 December 2026
the dev worker logged 60 `CourtCheckError`s between 21:00 and 21:57 London, each failing on London today + 6 with
`data.N.action_to_show.status: Invalid input: expected string, received null`, and none after the 22:00 run
(S06 D11). The working explanation is that the newest date's entries carry a `null` status in the hour before they
are released; a recorded response to confirm it is still to be captured (S06 task 2). The rule since S06:
- `betterApi.ts` reads the status as `z.string().nullable().default(null)`, so `BetterSlot.action_to_show.status` is
  `string | null`, and a `null` status and a missing `status` key both become `null` (S06 D1). The default fills a
  missing key only. A missing `action_to_show`, or a status that is a number, boolean, object or array, still throws
  `BetterApiError` naming the date and the field, so a real API change stays visible.
- `BetterProvider.isBookable` (status `"BOOK"` and at least one space) drops a `null` entry as it drops `FULL`, with
  no branch of its own, and never parses its price, so a label such as `Members only` can't fail it. A stored open
  slot whose entry turns `null` is closed by AP-03 like any slot missing from the fetch.
- Only comments changed in `BetterApiClient.ts` and `BetterProvider.ts` (S06 D12). The request, the timeout, the 422
  rule and the start-time, spaces, price, date and date-mismatch checks are unchanged (S06 R1.6).

Root scripts (none of them touch `legacy/`):

| Script | Runs |
|---|---|
| `build` | `tsc --noEmit -p <project>` for `backend`, `packages/api-contracts`, `scripts`, `infrastructure` and, since S10, `frontend` (last). Nothing is compiled ahead of time: esbuild and ts-jest read the TypeScript source, and internal packages point `main`/`types` at `src/index.ts`. The SPA's bundle is built separately, by `npm run build -w frontend` (Vite, then the prerender step). |
| `test` | `jest --selectProjects unit`, then `npm test -w infrastructure` |
| `test:unit` | Jest `unit` project: `backend/test/{unit,contract}`, `packages/*/test`, `scripts/test` |
| `test:integration` | Jest `integration` project: `backend/test/integration` |
| `lint` | `eslint .` |
| `synth` | `cdk synth --strict` in `infrastructure/` with AWS credentials removed |
| `verify` | Every check, in order ([AGENTIC_WORKFLOW.md §3](../development/AGENTIC_WORKFLOW.md#3-verification)). Nine steps since S10: `typecheck`, `lint`, `layer-rules` (over `backend/src` and `frontend/src`), `unit` (Jest `unit` and `frontend` with coverage), `frontend-build` (the SPA build, then Jest `frontend-build`), `integration`, `infrastructure-tests`, `synth`, `audit`. `infrastructure-tests` and `synth` read `frontend/dist`, which `frontend-build` writes earlier in the run. |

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

The frontend has its own set, `frontendRules` in the same file, run over `frontend/src` by the same step and listed in
[FRONTEND.md §3](./FRONTEND.md#3-layout-and-layer-rules) (S10). S10 left the backend rules unchanged.

These rules would still let a domain file import `zod`, a `node:` module or any other package. The stricter rule that
the domain imports only the domain (§4) is a source-scan test, `backend/test/unit/architecture/domain-imports.test.ts`
(S03), rather than another dependency-cruiser rule. It counts value and type imports, `export … from`, `require()` and
`import()`.

**Environment access** is enforced by ESLint rather than dependency-cruiser, because it is a property read, not an
import: `eslint.config.mjs` sets `no-restricted-properties` (`process.env`) to `error` for `backend/src/**`, with the
whole `backend/src/config/**` folder exempt. So `config/` is the only code that reads `process.env`; composition
passes the parsed values into adapters through their constructors. `scripts/test/lint.test.ts` checks the rule applies
to `domain/` and `entrypoints/` and not to `config/env.ts`.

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
| Property | Rules that must hold for every input: `LondonDate` stepping and weekdays, `DayTimeWindow.contains`, `wants` agreeing with `subscriptionKeys()`, key expansion, preference validation, `SubscriptionPlan.reconcile`, `SlotChangeDetector.diff` (`toWrite` and `toClose`), `Notification` dedupe, key and mapper round trips, stream decoding, Better parsing, the two S02 use cases, `FindSubscribersForOpenedSlots`, `NotifyUser`, `SyncSubscriptions`, `EmailComposer` escaping | fast-check, in `*.property.test.ts` files next to the example tests. Shared generators in `test/unit/domain/arbitraries.ts` and `test/unit/domain/preferences/arbitraries.ts` | ms to seconds |
| Repository contract | The behaviour every implementation of a port must have, for example "`close` returns false when already closed" | One shared suite per repository port in `test/contract/` (`slotRepository`, `preferencesRepository`, `subscriptionRepository`, `notificationRepository`), each with example cases and one model-based property. Each runs against its in-memory fake in the unit project, and against its DynamoDB repository on DynamoDB Local in the integration project (S04, 25 property runs), so the fakes stay faithful | seconds |
| Repository integration | Real key conditions, condition expressions, pagination, GSI queries, and stored items compared with the `DATA_MODEL.md` §3 examples | DynamoDB Local in Docker, one test file and table per repository. Each table is created from its fixture in `test/fixtures/tables/` (`court-availability.json`, `user-preferences.json`, `court-subscription.json`, `notification-history.json`), which `DataTables.test.ts` compares with the CDK table. | seconds |
| Adapter error paths | `UnprocessedItems` retries, failed conditions, single-request pages, throttling, SES failures | A real SDK client with fake credentials and endpoint `http://127.0.0.1:9`, whose `send` is replaced by a recorder that answers with scripted replies (`test/unit/adapters/dynamodb/recordingClient.ts` for DynamoDB). No `aws-sdk-client-mock`. | ms |
| Booking provider adapters | Parsing provider responses and HTTP errors | Response bodies in `test/fixtures/better/` (one folder per provider), served through the injected `fetch`. `forbidLiveFetch()` fails any test that reaches `globalThis.fetch`. | ms |
| Entrypoint | Event parsing, auth claims, status mapping, batch-failure reporting | Fixture events, use cases replaced with fakes | ms |
| Architecture | Layer rules (§8), domain purity (§4) and the entrypoint layout (§7) | dependency-cruiser against deliberate violations in `test/fixtures/layers/`; TypeScript source scans in `domain-imports.test.ts` and `entrypoint-layout.test.ts` | seconds |
| Coverage | Every line, function and statement of `backend/src/domain/`, and at least 95 % of its branches | Jest `collectCoverageFrom` (`backend/src/domain/**`, `backend/src/application/**`) and a `coverageThreshold` for `./backend/src/domain/` in `jest.config.mjs`; the `verify` `unit` step runs `jest --selectProjects unit --coverage`, so a drop fails `verify`. `application/` is reported with no threshold. | part of the unit run |
| Infrastructure | Resources, IAM least privilege, stream filters, DLQs | `aws-cdk-lib/assertions` (project rule) | seconds |
| Bundles | Each Lambda bundle loads as Lambda loads it | `infrastructure/test/bundles.test.ts` builds the bundles with esbuild and imports each `index.mjs` in a child Node process run with `--permission` and no `--allow-net`, so any network call fails | seconds |

Notes on how S02 set these up:
- **SDK clients in adapter tests** are real instances with only `send` swapped, because some SDK helpers check the
  client's class (`paginateQuery` requires a real `DynamoDBDocumentClient`). The fake endpoint and credentials catch
  anything that bypasses the recorder. `SqsCourtCheckQueue` takes `Pick<SQSClient, "send">`; `DynamoTable` takes the
  whole `DynamoDBDocumentClient` because it calls `paginateQuery`. Either way the real instance needs no cast.
- **fast-check** ships only an ESM build. The root `jest.config.mjs` transpiles that one package to CommonJS, so
  tests import it as `import * as fc from "fast-check"` (there is no default export). `fc.record` builds
  null-prototype objects, which `toStrictEqual` treats as different from object literals, so expected values are
  written as plain literals.
- **DynamoDB Local** runs only for the integration project. Its Jest `globalSetup` starts one container
  (`docker run` of `amazon/dynamodb-local:3.3.2`, in-memory, bound to `127.0.0.1`) and `globalTeardown` removes it.
  Every container carries a label, and the next run removes any labelled container a killed run left behind.
- **Better fixtures:** `times-highbury-tennis-2026-11-12.json` (from the HAR) and `times-not-viewable-422.json` (a
  live 422 for an unreleased date) are recorded responses. The other Better fixtures are hand-written edge cases.

Notes on how S03 set these up:
- **Contract suite options.** Each suite is exported as a function taking the implementation's name and a factory,
  plus options. Every suite accepts `propertyRuns` (default 100), so the DynamoDB Local runs can use fewer (25 for
  each suite since S04). That is the only option: S04 removed the slot suite's `patterns` opt-out (S04 D14), so every
  implementation runs every case for all four access patterns.
- **Fresh IDs per case.** Every contract case and property run uses fresh court IDs or user IDs, so each DynamoDB
  Local run shares one table across the cases of a suite.
- **Shared journal.** Every fake takes an optional `journal` array and pushes one entry per call at call time, so a
  use-case test can assert call order across ports (for example `NotifyUser` sends before it records). Port failures
  are injected by subclassing a fake, not with mocks.
- **Legacy matching tests** from `legacy/lambda/tests/userStore.test.ts` are ported into the `DayTimeWindow` and
  `Preferences` tests, each with a `// ported from legacy userStore.test.ts: "<case name>"` comment (§10).
- **Time zone and locale independence** of `EmailComposer` is checked in child processes started with other `TZ`,
  `LC_ALL` and `LANG` values, because Jest gives each test file a copy of `process.env`, so setting `TZ` inside a test
  doesn't change the process's zone.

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
| `src/userStore.ts` (matching logic) | `domain/preferences/` (`Preferences.wants`, `DayTimeWindow.contains`) | Ported in S03 with its 12 `tests/userStore.test.ts` cases. The exclusive `hourEnd` rule is kept; the two cases that expected Sunday 14:00 to match a window ending at 14 were stale (the README records the fix to exclusive) and were ported with corrected expectations. The two "empty array" cases became `create` rejections, since empty courts or windows are no longer allowed. Its DynamoDB code is replaced by repositories. |
| `src/worker.ts` | `entrypoints/engine/worker.ts` + `CheckCourtAvailability` + `SlotChangeDetector` + `DynamoSlotRepository` | The "stored open slot missing from the response" comparison is `SlotChangeDetector`'s `toClose` (S03); since S05 the worker closes those slots with AP-03 |
| `src/stream-handler.ts` | `entrypoints/engine/stream-handler.ts` + `FindSubscribersForOpenedSlots` | The scan is replaced by AP-04. `FindSubscribersForOpenedSlots` built in S03; S06 wired it into the stream handler |
| `src/notifier.ts` | `entrypoints/engine/notifier.ts` + `NotifyUser` + `EmailComposer` + `SesEmailSender` | `NotifyUser` and `EmailComposer` built in S03 (the legacy email layout, plus a text part and HTML escaping); S06 added the entrypoint, `SesEmailSender`, `PacedEmailSender` and the email golden files |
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
| Test doubles for use cases | In-memory fakes plus contract tests | SDK mocks everywhere | Fakes test behaviour, not call shapes, and contract tests keep them faithful. |
| Test doubles for adapters | A real SDK client whose `send` is replaced by a recorder (fake credentials and endpoint) | `aws-sdk-client-mock` | Adapters only call `send`, so a recorder is enough and there is one less dependency. A real instance keeps SDK helpers such as `paginateQuery` working, since they check the client's class. |
