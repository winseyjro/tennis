# Design Document: 03-domain-model

## Overview

S03 builds the rest of the domain and application core from SOFTWARE_ARCHITECTURE.md §4 and §5: every value object,
entity and domain service, every port, the six use cases S02 didn't build, `EmailComposer`, the in-memory fakes and the
shared repository contract suites. Everything is tested with unit tests against fakes. Nothing new is wired into a
Lambda, and no adapter, table or construct is added: S04 writes the DynamoDB adapters, S05–S07 wire the use cases.

S02's domain classes are extended in place rather than replaced by a second set. The deployed skeleton keeps doing
exactly what it does today: the worker still writes only new or changed open slots, and the stream handler still only
logs openings. The one S02 change that isn't purely additive, widening the `SlotRepository` port to all four access
patterns, is made in the last implementation task, with `DynamoSlotRepository` and `CheckCourtAvailability` typed so
they keep compiling until S04 and S05 fill them in (D13).

S03 also settles the matching rules that S05–S07 build on: `hourEnd` is exclusive, a slot matches by its start hour
(10:30 counts as hour 10), days and hours are London wall-clock values taken from the slot's date and start time, and
`Preferences.wants(slot)` agrees exactly with `subscriptionKeys()`, so the stream handler's AP-04 lookup and the
notifier's filter can never disagree. The legacy matching code is ported with its tests. Two of those tests have been
failing since before S01; the evidence below shows the tests are stale and the code is right, so they are ported with
corrected expectations (D3, Q1).

## Scope

- **Domain, new:** `UserId`, `DayTimeWindow`, `CourtDayHour`, `Preferences` (with `PreferencePolicy`),
  `SubscriptionPlan`, `Notification`, `NotFoundError`.
- **Domain, extended (S02 files):** `LondonDate.dayOfWeek()`, `SlotId.parse` and `startHour()`, `CourtSlot.close()`,
  `SlotChangeDetector` `toClose`, `CourtCatalogue.find`, and the `DayOfWeek` type.
- **Ports:** `PreferencesRepository`, `SubscriptionRepository`, `NotificationRepository`, `EmailSender`,
  `UserNotificationQueue` (with its `UserNotificationMessage` contract, S02 D7), `Page`/`PageRequest`; `SlotRepository`
  widened to AP-01, AP-02, AP-03, AP-06. `BookingProvider`, `BookingProviders`, `CourtCheckQueue`, `Clock` unchanged.
- **Use cases, new:** `FindSubscribersForOpenedSlots` (AP-04), `NotifyUser` (AP-05 to AP-08), `SyncSubscriptions`
  (AP-12, AP-13), `GetPreferences` (AP-09), `SavePreferences` (AP-10), `ListNotifications` (AP-11).
  `QueueCourtChecks` and `CheckCourtAvailability` keep their S02 behaviour.
- **Application service:** `EmailComposer` (subject, text and HTML from a recipient and slots).
- **Test support:** in-memory fakes for every new port, and contract suites for the four repository ports, run
  against the fakes. The S02 slot contract suite gains AP-03 and AP-06 cases.
- **Legacy port:** `legacy/lambda/src/userStore.ts` matching (`slotMatchesDayAndTime`, `slotMatchesCourt`) becomes
  `DayTimeWindow.contains` and `Preferences.wants`, with the `tests/userStore.test.ts` cases; the `worker.ts`
  comparison becomes `SlotChangeDetector.toClose` (worker.ts has no legacy tests, so these are new).
- **Checks:** a domain import scan (domain imports only domain), and branch coverage of `backend/src/domain/` (Q11).
- **Regression:** S02's unit, contract, integration, bundle and infrastructure tests keep passing. The App stack
  snapshots are regenerated because the bundle hashes change (D24).
- **Close-out:** fold decisions into `docs/architecture/*`, answer DATA_MODEL.md §8 Q2 and Q5, mark S03 done in
  SPEC_IMPLEMENTATION_PLAN.md.

## Out of scope

- DynamoDB adapters for UserPreferences, CourtSubscription and NotificationHistory, `DynamoTable.update`/`get`/
  `queryPage`/`batchWrite`, cursor encoding in DynamoDB, and the AP-03/AP-06 methods of `DynamoSlotRepository`: S04.
- `CheckCourtAvailability` applying `toClose` (AP-03), more courts, ClubSpark, parallel and per-date isolated fetches,
  stale-message skipping: S05. S03 computes `toClose` but the worker ignores it, so nothing deployed changes.
- Entrypoints, composition builders, the SES and SQS user-notification adapters, the stream handler's AP-04 path,
  the notifier, and the email golden file: S06.
- `decodePreferencesChange`, the HTTP entrypoints, `auth.ts`, `httpErrors.ts`, `api-contracts` schemas, Cognito, and
  the row-cap config value: S07.
- Any infrastructure change, IAM change or new environment variable. Any new dependency.
- `legacy/**`. The legacy tests are read and ported, not edited or fixed in place.

## Must not change

| Item | Rule | How it's checked |
|---|---|---|
| Deployed S02 behaviour | The worker writes only new or changed open slots (AP-02) and never closes one; the stream handler logs only openings; the orchestrator queues every catalogue court | S02 use-case, entrypoint and contract test cases pass with unchanged names and expectations |
| `infrastructure/lib/**`, `cdk.json`, IAM, `TennisFunction` | Unchanged | `git diff --stat -- infrastructure/lib` is empty; `NotificationEngine.test.ts`, `nag.test.ts`, `bundles.test.ts` pass unchanged |
| Infrastructure snapshots | Only the Lambda asset hashes (`S3Key` values) in the two App stacks may change | Review the snapshot diff; no other line changes |
| `entrypoints/**`, `composition/**`, `config/**`, `courts.ts`, all adapters except one `implements` clause | Unchanged (D13 is the only adapter edit) | Diff review |
| `legacy/**` | Not edited, not run against AWS | `git diff --stat -- legacy/` is empty |
| Layer rules, `.dependency-cruiser.cjs`, `eslint.config.mjs` | No new exception. The domain import scan is a new test, not a rule change | `layer-rules*.test.ts` pass unchanged |
| Dependencies | None added (S02 D16 set stays) | `package.json` diffs |
| `docs/reference/`, `har/`, root `SPEC.md`, `ARCHITECTURE.md` | Untouched (S01 Q1) | Diff review |
| `scripts/verify.ts` steps | Unchanged, except `--coverage` on the `unit` step if Q11 is accepted | `verify.test.ts` |

## References

Authoritative; this design cites them instead of copying.

- [SOFTWARE_ARCHITECTURE.md](../../../docs/architecture/SOFTWARE_ARCHITECTURE.md): §3 layers and rules; §4 domain
  classes; §5.1 use cases; §5.2 ports and the S02-fixed signatures; §6.2 repository rules 1–9 (the contract suites
  encode rules 2, 4 and 6); §7 message contracts next to ports, only entrypoints log; §8 folders; §9 test levels;
  §10 legacy mapping.
- [DATA_MODEL.md](../../../docs/architecture/DATA_MODEL.md): conventions (London day and hour, `day` 0 = Sunday,
  `hourEnd` exclusive); §1 entities; §2 AP-01 to AP-13; §3.1 UserPreferences, §3.2 CourtSubscription, §3.4
  NotificationHistory attributes (the domain fields follow them); §4 query plans for AP-04 to AP-13 (the use-case
  steps follow them); §8 open questions 1, 2 and 5.
- [SPEC_IMPLEMENTATION_PLAN.md §3](../../../docs/development/SPEC_IMPLEMENTATION_PLAN.md): S03 scope, and what S04–S07
  expect from it.
- [02-walking-skeleton design](../02-walking-skeleton/design.md): D5–D10, D12, D16, D18, D20, D27, D30, D33.

## Confirmed facts

Checked while writing this design, in the repository on branch `spec/03-domain-model` (main at `6eebbd4`).

- **Legacy `hourEnd`.** `legacy/lambda/src/userStore.ts` matches with `hour >= window.hourStart && hour < window.hourEnd`
  (exclusive). `tests/userStore.test.ts` "matches boundary hours correctly" expects `14:00` to match
  `{ day: 0, hourStart: 11, hourEnd: 14 }`, and "supports multiple day/time windows" expects Sunday `14:00` to match a
  window ending at 14, so both expect an inclusive end and fail. These are exactly the two failures S01 recorded
  (`.kiro/specs/01-foundation/tasks.md` task 1.1). Code and tests arrived in the same commit (`faa431c`), so git
  history can't show which came first. The rest of the evidence:
  - for exclusive: README.md "Known Issues" says a 10–18 window included the 18:00 slot because of `<=`, "Fixed in
    `userStore.ts` - `hourEnd` is now exclusive"; README.md "Time window format" says `hourEnd` is exclusive
    ("`hourEnd: 18` means slots up to 17:00"); DATA_MODEL.md conventions say exclusive and AP-10 validates
    `0 ≤ hourStart < hourEnd ≤ 24`; the deployed legacy prod stack runs the exclusive code;
  - for inclusive: the `DayTimeWindow` doc comment in `legacy/lambda/types/better-api.ts` ("Latest slot start hour to
    include (0–23, inclusive)", and its "Friday 12pm-3pm" example written as `hourEnd: 14`), root SPEC.md
    ("`hourStart` to `hourEnd` (inclusive)") and the two tests.
  So the code was fixed and the tests, the type comment and SPEC.md weren't updated. The other 10 `userStore` cases
  pass under the exclusive rule.
- **Legacy court rule.** `slotMatchesCourt` treats an empty court list as "all courts". DATA_MODEL.md §3.1 drops that
  ("1 to N court IDs") and §8 Q2 asks to confirm.
- **Legacy worker comparison.** `processDayAvailability` marks a stored slot unavailable when it is `available` and its
  start time is missing from the API response; it rewrites every API slot. There is no legacy worker test.
- **Legacy notifier dedupe.** `notifier.ts` compares sorted slot IDs with `lastNotifiedSlots` and writes the new list
  even when it is empty. Its tests are disabled (`describe.skip`).
- **Calendar.** 2026-11-13/14/15/16 are Friday/Saturday/Sunday/Monday (the legacy test dates). 2026-12-27 is a
  Sunday (day 0). UK clocks change on 2026-03-29, 2026-10-25, 2027-03-28 and 2027-10-31, all Sundays.
- **Snapshots hold asset hashes.** `infrastructure/test/__snapshots__/snapshot.test.ts.snap` contains each function's
  `S3Key` (the asset hash). Any change to a file the worker, orchestrator or stream-handler bundle imports (for example
  `LondonDate.ts`) changes those values.
- **No coverage config.** `jest.config.mjs` has no `collectCoverageFrom` or `coverageThreshold`, and the `verify`
  `unit` step runs `jest --selectProjects unit` without `--coverage`.
- **Domain imports.** Every S02 domain file imports only other domain files. The layer rules forbid SDK and Powertools
  imports in `domain/` but would allow `zod` or `node:` modules.

## Architecture

### Layers after S03

```mermaid
flowchart TB
    subgraph APP["application"]
        direction TB
        subgraph UC["use-cases"]
            QCC["QueueCourtChecks (S02, wired)"]
            CCA["CheckCourtAvailability (S02, wired)"]
            FSO["FindSubscribersForOpenedSlots"]
            NU["NotifyUser"]
            SS["SyncSubscriptions"]
            GP["GetPreferences"]
            SP["SavePreferences"]
            LN["ListNotifications"]
        end
        EC["services/EmailComposer"]
        PORTS["ports: SlotRepository, PreferencesRepository,<br/>SubscriptionRepository, NotificationRepository,<br/>BookingProvider(s), EmailSender, CourtCheckQueue,<br/>UserNotificationQueue, Clock, Page"]
    end
    subgraph DOM["domain"]
        COURTS["courts/: CourtId, Court, CourtCatalogue, COURTS"]
        SLOTS["slots/: SlotId, CourtSlot, SlotChange, SlotChangeDetector"]
        PREFS["preferences/: DayTimeWindow, CourtDayHour,<br/>Preferences, SubscriptionPlan"]
        NOTE["notifications/: Notification"]
        SHARED["shared/: LondonDate, UserId, errors"]
    end
    FAKES["backend/test/fakes: InMemory*Repository,<br/>Recording* queues and sender, FixedClock"]
    CONTRACT["backend/test/contract: one suite per repository port"]

    UC --> PORTS
    UC --> DOM
    NU --> EC
    EC --> DOM
    PORTS --> DOM
    FAKES -. implements .-> PORTS
    CONTRACT --> FAKES
```

The two S02 use cases stay wired to their Lambdas. The six new ones have no entrypoint or composition builder yet; the
spec that adds each Lambda wires it (S06: `FindSubscribersForOpenedSlots`, `NotifyUser`; S07: the other four).

### Domain model

```mermaid
classDiagram
    direction LR
    class LondonDate { +parse() +today(now) +next(n) +plusDays(n) +dayOfWeek() DayOfWeek }
    class UserId { +of(value) +equals() }
    class CourtId { +of(value) }
    class CourtCatalogue { +all() +get(id) +find(id) }
    class SlotId { +of() +parse() +startHour() +toString() }
    class CourtSlot { +create() +hasSameStateAs() +close() }
    class SlotChange { +opensSlot() }
    class SlotChangeDetector { +diff(stored, fetched) toWrite, toClose }
    class DayTimeWindow { +of() +contains(slotId) +hours() +overlaps() }
    class CourtDayHour { +of() +fromSlot(slotId) +parse() +toString() }
    class Preferences { +create(input, policy) +restore(props) +subscriptionKeys() +wants(slotId) +pause() }
    class SubscriptionPlan { +reconcile(desired, actual) add, remove }
    class Notification { +create() +coversSameSlotsAs(slotIds) }
    SlotId --> CourtId
    SlotId --> LondonDate
    CourtSlot --> SlotId
    SlotChange --> CourtSlot
    SlotChangeDetector ..> CourtSlot
    CourtDayHour --> CourtId
    CourtDayHour ..> SlotId : fromSlot
    DayTimeWindow ..> SlotId : contains
    Preferences --> UserId
    Preferences --> CourtId
    Preferences --> DayTimeWindow
    Preferences ..> CourtDayHour : subscriptionKeys
    Preferences ..> CourtCatalogue : create checks membership
    SubscriptionPlan ..> CourtDayHour
    Notification --> UserId
    Notification --> SlotId
```

### Backend files after S03

New files are marked `+`, S02 files that change `~`. Everything else under `backend/src` is unchanged.

```
backend/src/
├── domain/
│   ├── courts/          ~CourtCatalogue.ts (find)                Court.ts, CourtId.ts, courts.ts unchanged
│   ├── slots/           ~SlotId.ts (parse, startHour)  ~CourtSlot.ts (close)  ~SlotChangeDetector.ts (toClose)
│   │                    SlotChange.ts unchanged
│   ├── preferences/     +DayTimeWindow.ts  +CourtDayHour.ts  +Preferences.ts  +SubscriptionPlan.ts
│   ├── notifications/   +Notification.ts
│   └── shared/          ~LondonDate.ts (dayOfWeek, DayOfWeek)  ~errors.ts (NotFoundError)  +UserId.ts
├── application/
│   ├── ports/           ~SlotRepository.ts  +PreferencesRepository.ts  +SubscriptionRepository.ts
│   │                    +NotificationRepository.ts  +Page.ts  +EmailSender.ts  +UserNotificationQueue.ts
│   ├── use-cases/       ~CheckCourtAvailability.ts (dependency type only)  +FindSubscribersForOpenedSlots.ts
│   │                    +NotifyUser.ts  +SyncSubscriptions.ts  +GetPreferences.ts  +SavePreferences.ts
│   │                    +ListNotifications.ts
│   └── services/        +EmailComposer.ts
└── adapters/dynamodb/court-availability/  ~DynamoSlotRepository.ts (implements clause only, D13)
backend/test/
├── fakes/               ~InMemorySlotRepository.ts  +InMemoryPreferencesRepository.ts
│                        +InMemorySubscriptionRepository.ts  +InMemoryNotificationRepository.ts
│                        +RecordingEmailSender.ts  +RecordingUserNotificationQueue.ts
├── contract/            ~slotRepository.contract.ts  +preferencesRepository.contract.ts
│                        +subscriptionRepository.contract.ts  +notificationRepository.contract.ts
│                        + one inMemory*.test.ts per new suite
├── integration/         ~dynamoSlotRepository.test.ts (runs AP-01/AP-02 cases only until S04, D13)
└── unit/                domain/, application/ (new and extended test files), architecture/domain-imports.test.ts
```

## Data Flow

S03 builds the use cases in these flows against fakes. The adapters and Lambdas around them arrive in S04–S07.

### Slot opened to email (S06 wires it)

```mermaid
sequenceDiagram
    participant SH as stream-handler (S06)
    participant F as FindSubscribersForOpenedSlots
    participant SR as SubscriptionRepository
    participant UQ as UserNotificationQueue
    participant N as NotifyUser
    participant PR as PreferencesRepository
    participant SL as SlotRepository
    participant NR as NotificationRepository
    participant EC as EmailComposer
    participant ES as EmailSender
    SH->>F: execute(changes decoded from the batch)
    Note over F: keep change.opensSlot();<br/>keys = distinct CourtDayHour.fromSlot(after.id)
    par each distinct key
        F->>SR: userIdsFor(key) (AP-04)
    end
    Note over F: distinct userIds across the batch
    F->>UQ: enqueue(userIds) (skipped when empty)
    UQ-->>N: execute(userId), one message per user
    N->>PR: get(userId) (AP-05)
    alt null or inactive
        Note over N: skipped
    else active
        par each court × LondonDate.today(now).next(7)
            N->>SL: listOpenForCourtDay(court, date) (AP-06)
        end
        Note over N: matching = open slots where preferences.wants(slot.id)
        N->>NR: latestFor(userId) (AP-07)
        alt matching empty, or latest.coversSameSlotsAs(matching)
            Note over N: skipped
        else new set
            N->>EC: compose(preferences, matching)
            N->>ES: send(email)
            ES-->>N: messageId
            N->>NR: record(Notification sent at clock.now()) (AP-08)
        end
    end
```

### Preferences saved to subscription rows (S07 wires it)

```mermaid
sequenceDiagram
    participant API as put-preferences (S07)
    participant SP as SavePreferences
    participant PR as PreferencesRepository
    participant SY as SyncSubscriptions
    participant SR as SubscriptionRepository
    API->>SP: execute(input: userId, email, name from JWT; courts, windows, active from body)
    Note over SP: Preferences.create(input, policy)<br/>ValidationError lists every problem
    SP->>PR: save(preferences, clock.now()) (AP-10)
    Note over PR: UserPreferences stream (S07) → decodePreferencesChange
    PR-->>SY: execute(userId, current preferences or null)
    Note over SY: desired = current?.subscriptionKeys() ?? [] (empty when inactive)
    SY->>SR: keysFor(userId) (AP-12)
    Note over SY: SubscriptionPlan.reconcile(desired, actual)
    SY->>SR: apply(userId, add, remove) (AP-13, skipped when both empty)
```

### Court check (unchanged in behaviour)

`CheckCourtAvailability` runs exactly as in S02's design. `SlotChangeDetector.diff` now also returns `toClose`, which
the use case doesn't read until S05 adds AP-03 to the worker.

## Components and Interfaces

TypeScript, strict, same conventions as S02 (CommonJS for the type checker, no file extensions in relative imports,
comments explain why). Signatures are binding; bodies are left to the tasks. Every factory throws `ValidationError`
with one `details` entry per problem.

### Domain: shared

```typescript
// domain/shared/errors.ts (ValidationError unchanged)
/** A requested thing doesn't exist (GetPreferences with no saved preferences). S07 maps it to 404. */
export class NotFoundError extends Error {
  override readonly name: string = "NotFoundError";
  constructor(message: string);
}

// domain/shared/LondonDate.ts (additions)
/** 0 = Sunday … 6 = Saturday (DATA_MODEL.md conventions, and JavaScript's getUTCDay order). */
export type DayOfWeek = 0 | 1 | 2 | 3 | 4 | 5 | 6;
export function isDayOfWeek(value: number): value is DayOfWeek;
class LondonDate {
  /** The weekday of this calendar date. Calendar arithmetic only, so a clock change can't move it (D5). */
  dayOfWeek(): DayOfWeek;
}

// domain/shared/UserId.ts
export class UserId {
  /** A Cognito `sub`: lowercase UUID, 8-4-4-4-12 hex digits. Throws ValidationError otherwise (D11). */
  static of(value: string): UserId;
  readonly value: string;
  equals(other: UserId): boolean;
  toString(): string;
}
```

### Domain: courts and slots (S02 files, extended)

```typescript
// domain/courts/CourtCatalogue.ts (addition)
/** The court, or undefined. For lookups that must not throw: Preferences.create collects every unknown ID, and
 *  EmailComposer falls back to the ID for a court removed from the catalogue. */
find(id: CourtId): Court | undefined;

// domain/slots/SlotId.ts (additions)
/** Inverse of toString ("highbury-tennis#2026-12-27#10:00"). S04's NotificationHistory mapper reads slotIds with it,
 *  so the format stays defined in one place. Throws ValidationError. */
static parse(value: string): SlotId;
/** The hour of startTime, 0–23: "10:30" → 10. The one place a start time becomes an hour (D4). */
startHour(): number;

// domain/slots/CourtSlot.ts (addition)
/** The same slot with isOpen false. Spaces, cost and URL are kept, because AP-03 changes only `available`, so the
 *  domain value and the stored item stay the same state (D14). */
close(): CourtSlot;

// domain/slots/SlotChangeDetector.ts (SlotDiff gains toClose)
export interface SlotDiff {
  readonly toWrite: readonly CourtSlot[]; // unchanged S02 rule, fetched order
  /** Stored open slots with no fetched slot of the same SlotId, in stored order (the legacy worker rule). Stored
   *  slots that are already closed are left out, so AP-03 never gets a no-op. S05 applies these. */
  readonly toClose: readonly CourtSlot[];
}
// diff also throws ValidationError when `stored` repeats a SlotId (S02 already throws for `fetched`).
```

### Domain: preferences

```typescript
// domain/preferences/DayTimeWindow.ts
export interface DayTimeWindowProps { readonly day: number; readonly hourStart: number; readonly hourEnd: number }
export class DayTimeWindow {
  /** Integers with 0 ≤ day ≤ 6 and 0 ≤ hourStart < hourEnd ≤ 24 (DATA_MODEL.md AP-10). hourEnd is exclusive, so
   *  { 6, 10, 14 } covers 10:00–13:59 starts and hourEnd 24 allows a 23:00 start (D3). */
  static of(props: DayTimeWindowProps): DayTimeWindow;
  readonly day: DayOfWeek;
  readonly hourStart: number;
  readonly hourEnd: number;
  /** day = slotId.date.dayOfWeek() and hourStart ≤ slotId.startHour() < hourEnd (D4). */
  contains(slotId: SlotId): boolean;
  /** hourStart, hourStart + 1, …, hourEnd − 1. */
  hours(): readonly number[];
  /** Same day and at least one hour in common. */
  overlaps(other: DayTimeWindow): boolean;
}

// domain/preferences/CourtDayHour.ts
export class CourtDayHour {
  /** CourtId format, day 0–6, hour integer 0–23. */
  static of(courtId: CourtId, day: number, hour: number): CourtDayHour;
  /** court, slotId.date.dayOfWeek(), slotId.startHour(): the AP-04 key of a slot. */
  static fromSlot(slotId: SlotId): CourtDayHour;
  /** Inverse of toString, for S04's CourtSubscription mapper. Throws ValidationError. */
  static parse(value: string): CourtDayHour;
  readonly courtId: CourtId;
  readonly day: DayOfWeek;
  readonly hour: number;
  equals(other: CourtDayHour): boolean;
  /** "highbury-tennis#0#10", day and hour in decimal without leading zeros ("#0#9", not "#0#09"): the only place the
   *  `court#day#hour` format is written (SOFTWARE_ARCHITECTURE.md §4). */
  toString(): string;
}

// domain/preferences/Preferences.ts
/** What a user submits plus the identity fields from their token, before validation. Courts are strings, so every
 *  bad ID is reported at once rather than failing on the first CourtId.of. */
export interface PreferencesInput {
  readonly userId: UserId;
  readonly email: string;
  readonly name?: string;
  readonly courts: readonly string[];
  readonly windows: readonly DayTimeWindowProps[];
  readonly active: boolean;
}
/** Rules that depend on configuration, passed in so the domain holds no values (D10). */
export interface PreferencePolicy {
  readonly catalogue: CourtCatalogue;
  readonly maxCourts: number;           // integer ≥ 1
  readonly maxSubscriptionRows: number; // integer ≥ 1: courts × distinct (day, hour) pairs
}
/** Already-validated values, as S04's mapper rebuilds them from a stored item. */
export interface PreferencesProps {
  readonly userId: UserId;
  readonly email: string;
  readonly name: string | undefined;
  readonly courts: readonly CourtId[];
  readonly windows: readonly DayTimeWindow[];
  readonly active: boolean;
}
export class Preferences {
  /** New input (SavePreferences): the structural rules plus catalogue membership, maxCourts, maxSubscriptionRows,
   *  no duplicate courts, no overlapping windows on one day. Throws ValidationError listing every problem (D6). */
  static create(input: PreferencesInput, policy: PreferencePolicy): Preferences;
  /** Stored data: the structural rules only (email shape, ≥ 1 court, ≥ 1 window, no duplicates, no overlaps), so a
   *  court later removed from the catalogue or a lowered cap never makes a stored item unreadable (D6). */
  static restore(props: PreferencesProps): Preferences;
  readonly userId: UserId;
  readonly email: string;
  readonly name: string | undefined;
  readonly courts: readonly CourtId[];       // input order
  readonly windows: readonly DayTimeWindow[]; // sorted by day, then hourStart
  readonly active: boolean;
  /** Every court × every (day, hour) the windows cover, each once, sorted by toString. [] when inactive (D7). */
  subscriptionKeys(): readonly CourtDayHour[];
  /** active, slotId's court is one of `courts`, and some window contains it. Equivalent to
   *  subscriptionKeys() containing CourtDayHour.fromSlot(slotId) (Property 3). */
  wants(slotId: SlotId): boolean;
  /** The same preferences with active false. */
  pause(): Preferences;
}

// domain/preferences/SubscriptionPlan.ts
export interface SubscriptionChanges {
  readonly add: readonly CourtDayHour[];    // desired − actual, sorted by toString
  readonly remove: readonly CourtDayHour[]; // actual − desired, sorted by toString
}
/** The sync reconciles instead of replaying diffs (DATA_MODEL.md §4 "Keeping subscriptions in sync"). Instance
 *  method and injectable, like SlotChangeDetector. Duplicates in either input are ignored. */
export class SubscriptionPlan {
  reconcile(desired: readonly CourtDayHour[], actual: readonly CourtDayHour[]): SubscriptionChanges;
}
```

### Domain: notifications

```typescript
// domain/notifications/Notification.ts
export type DeliveryStatus = "sent" | "failed" | "bounced"; // DATA_MODEL.md §3.4
export interface NotificationProps {
  readonly userId: UserId;
  readonly sentAt: Date;
  readonly slotIds: readonly SlotId[];
  readonly deliveryStatus: DeliveryStatus;
  readonly messageId: string | undefined; // SES message ID; stored as sesMessageId (S04)
}
export class Notification {
  /** sentAt a valid Date; slotIds ≥ 1 and no repeats (ValidationError); stored sorted by toString, which is the
   *  order NotificationHistory keeps (DATA_MODEL.md §3.4 "Sorted"). */
  static create(props: NotificationProps): Notification;
  readonly userId: UserId;
  readonly sentAt: Date;
  readonly slotIds: readonly SlotId[];
  readonly deliveryStatus: DeliveryStatus;
  readonly messageId: string | undefined;
  readonly slotCount: number;
  /** Set equality on SlotId strings, ignoring order and repeats in the argument (AP-07 dedupe). */
  coversSameSlotsAs(slotIds: readonly SlotId[]): boolean;
}
```

### Ports

```typescript
// application/ports/SlotRepository.ts (widened, D13)
export interface SlotRepository {
  /** AP-01 */ listForCourtDay(courtId: CourtId, date: LondonDate): Promise<readonly CourtSlot[]>;
  /** AP-06: open slots only, any order. */ listOpenForCourtDay(courtId: CourtId, date: LondonDate): Promise<readonly CourtSlot[]>;
  /** AP-02 */ save(slot: CourtSlot, at: Date): Promise<void>;
  /** AP-03: true when an open stored slot was closed; false when it is missing or already closed, and nothing is
   *  written (rule 4). */
  close(slotId: SlotId, at: Date): Promise<boolean>;
}

// application/ports/PreferencesRepository.ts
export interface PreferencesRepository {
  /** AP-05, AP-09: null when the user has never saved. */
  get(userId: UserId): Promise<Preferences | null>;
  /** AP-10: create or replace; `at` becomes updatedAt, and createdAt on the first save (D12). */
  save(preferences: Preferences, at: Date): Promise<void>;
}

// application/ports/SubscriptionRepository.ts
export interface SubscriptionRepository {
  /** AP-04: every user subscribed to the key, each once, any order. */
  userIdsFor(key: CourtDayHour): Promise<readonly UserId[]>;
  /** AP-12: every key the user has a row for, each once, any order. */
  keysFor(userId: UserId): Promise<readonly CourtDayHour[]>;
  /** AP-13: add then remove rows for one user. Idempotent; a key in both lists is a ValidationError. */
  apply(userId: UserId, add: readonly CourtDayHour[], remove: readonly CourtDayHour[]): Promise<void>;
}

// application/ports/Page.ts
export interface PageRequest {
  readonly limit: number;   // integer 1–100
  readonly cursor?: string; // opaque, from a previous Page of the same user
}
export interface Page<T> {
  readonly items: readonly T[];
  readonly nextCursor: string | null; // null on the last page
}

// application/ports/NotificationRepository.ts
export interface NotificationRepository {
  /** AP-07: the newest by sentAt, or null. */
  latestFor(userId: UserId): Promise<Notification | null>;
  /** AP-08: false when this user already has a notification with the same sentAt, and nothing is written (rule 4). */
  record(notification: Notification): Promise<boolean>;
  /** AP-11: newest first. A cursor that isn't one this method issued for `userId` is a ValidationError (rule 6). */
  listFor(userId: UserId, page: PageRequest): Promise<Page<Notification>>;
}

// application/ports/EmailSender.ts
export interface OutgoingEmail {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
  readonly html: string;
}
export interface EmailSender {
  /** Resolves to the provider's message ID; throws when the email isn't accepted. The sender address is adapter
   *  configuration (S06). */
  send(email: OutgoingEmail): Promise<string>;
}

// application/ports/UserNotificationQueue.ts (message contract next to its port, S02 D7)
export const UserNotificationMessage: z.ZodType<{ userId: string }>; // z.object({ userId: z.string().min(1) }).strict()
export type UserNotificationMessage = z.infer<typeof UserNotificationMessage>;
export interface UserNotificationQueue {
  /** One message per user. Throws if any message isn't accepted. */
  enqueue(userIds: readonly UserId[]): Promise<void>;
}
```

### Use cases

```typescript
// application/use-cases/CheckCourtAvailability.ts: only the dependency type changes (D13)
constructor(
  catalogue: CourtCatalogue,
  providers: BookingProviders,
  slots: Pick<SlotRepository, "listForCourtDay" | "save">, // S05 adds "close" when it applies toClose
  clock: Clock,
  detector?: SlotChangeDetector,
);

// application/use-cases/FindSubscribersForOpenedSlots.ts
export interface FindSubscribersResult {
  readonly slotsOpened: number;  // changes where opensSlot()
  readonly keysQueried: number;  // distinct CourtDayHour keys
  readonly usersQueued: number;  // distinct users enqueued
}
export class FindSubscribersForOpenedSlots {
  constructor(subscriptions: SubscriptionRepository, queue: UserNotificationQueue);
  /** One batch of decoded stream changes (DATA_MODEL.md AP-04: de-duplicate across the batch). Non-openings are
   *  ignored. Port errors propagate. No enqueue call when nobody is subscribed. */
  execute(changes: readonly SlotChange[]): Promise<FindSubscribersResult>;
}

// application/use-cases/NotifyUser.ts
export type SkipReason = "no-preferences" | "inactive" | "no-matching-slots" | "already-notified";
export type NotifyUserResult =
  | { readonly userId: string; readonly outcome: "sent"; readonly slotCount: number; readonly messageId: string;
      readonly recorded: boolean }
  | { readonly userId: string; readonly outcome: "skipped"; readonly reason: SkipReason; readonly slotCount: number };
export class NotifyUser {
  constructor(
    preferences: PreferencesRepository,
    slots: SlotRepository,
    notifications: NotificationRepository,
    sender: EmailSender,
    composer: EmailComposer,
    clock: Clock,
  );
  /** AP-05 → AP-06 (every court × the 7 London dates, in parallel) → AP-07 → send → AP-08. Port errors propagate,
   *  so SQS retries the message; a send that succeeds and a record that fails can repeat the email on retry, as
   *  DATA_MODEL.md AP-08 accepts. */
  execute(userId: UserId): Promise<NotifyUserResult>;
}

// application/use-cases/SyncSubscriptions.ts
export interface SyncSubscriptionsResult { readonly userId: string; readonly added: number; readonly removed: number }
export class SyncSubscriptions {
  constructor(subscriptions: SubscriptionRepository, plan?: SubscriptionPlan);
  /** `current` is the stream's NewImage as Preferences, or null for REMOVE. ValidationError when current.userId
   *  isn't userId. No apply call when there is nothing to change. */
  execute(userId: UserId, current: Preferences | null): Promise<SyncSubscriptionsResult>;
}

// application/use-cases/GetPreferences.ts
export class GetPreferences {
  constructor(preferences: PreferencesRepository);
  /** NotFoundError when the user has never saved (AP-09 → 404). */
  execute(userId: UserId): Promise<Preferences>;
}

// application/use-cases/SavePreferences.ts
export class SavePreferences {
  constructor(preferences: PreferencesRepository, policy: PreferencePolicy, clock: Clock);
  /** Preferences.create, then save(preferences, clock.now()). ValidationError before any write. Returns what was
   *  saved, so the API can echo it. */
  execute(input: PreferencesInput): Promise<Preferences>;
}

// application/use-cases/ListNotifications.ts
export const NOTIFICATIONS_PAGE_SIZE: number = 20; // DATA_MODEL.md AP-11
export class ListNotifications {
  constructor(notifications: NotificationRepository);
  execute(userId: UserId, cursor?: string): Promise<Page<Notification>>;
}
```

### Application service

```typescript
// application/services/EmailComposer.ts
export class EmailComposer {
  constructor(catalogue: CourtCatalogue);
  /** Pure. `to` = recipient.email. Subject "🎾 N tennis court(s) available!". Slots grouped by court (display name,
   *  or the court ID if the catalogue no longer has it), then by date and start time. Each line has the weekday
   *  (fixed English names from dayOfWeek, no locale dependency), date, start time, price as £x.yy from pence,
   *  spaces and the booking URL. Every interpolated value is HTML-escaped in `html`. ValidationError for no slots. */
  compose(recipient: Preferences, slots: readonly CourtSlot[]): OutgoingEmail;
}
```

The layout is the legacy notifier's (`legacy/lambda/src/notifier.ts`, `sendNotificationEmail`), with a text part
added (§5.1 asks for subject, text and HTML) and escaping added (the legacy code puts `user.name` into HTML as is).

### Test fakes

| Fake | Port | Behaviour |
|---|---|---|
| `InMemorySlotRepository` (extended) | `SlotRepository` | Adds `listOpenForCourtDay` (filter `isOpen`) and `close` (replace with `slot.close()`, return true only for a stored open slot). Records closes in `closes` and the shared journal. |
| `InMemoryPreferencesRepository` | `PreferencesRepository` | Map by `UserId`; records `saves` with `at`. |
| `InMemorySubscriptionRepository` | `SubscriptionRepository` | Set of `(key, userId)` pairs; `apply` rejects overlapping add/remove; records `applies`. |
| `InMemoryNotificationRepository` | `NotificationRepository` | Per-user list sorted by `sentAt`; cursor = base64url JSON of `{ userId, sentAt }`; rejects a malformed cursor or one for another user. |
| `RecordingEmailSender` | `EmailSender` | Records emails, returns `msg-1`, `msg-2`…; `failNext(error)`. |
| `RecordingUserNotificationQueue` | `UserNotificationQueue` | Records calls, like `RecordingCourtCheckQueue`. |
| `FakeBookingProvider`, `FixedClock`, `RecordingCourtCheckQueue`, `RecordingLogSink` | unchanged | |

Every fake supports an optional shared `journal`, as the S02 fakes do, so a use-case test can assert call order across
ports (for example send before record).

### Contract suites

One suite per repository port in `backend/test/contract/`, each exported as `<port>Contract(name, factory, options)`
and run by an `inMemory<Port>.test.ts` in the `unit` project. S04 runs the same suites against the DynamoDB
repositories on DynamoDB Local. Each suite has example cases plus one model-based fast-check property (Properties 10
to 13), with the run count chosen by the caller as in S02.

| Suite | Encodes |
|---|---|
| `slotRepository.contract.ts` (extended) | AP-01, AP-02 as in S02; AP-03 `close` true for an open slot and false (no change) for a closed or missing one; AP-06 returns open slots only. Takes `patterns?: readonly ("AP-01" \| "AP-02" \| "AP-03" \| "AP-06")[]`, default all (D13). |
| `preferencesRepository.contract.ts` | `get` null before any save; `get` after `save` returns equal preferences (every field, window order); a second save replaces. |
| `subscriptionRepository.contract.ts` | `userIdsFor` and `keysFor` agree with the applied rows; `apply` is idempotent; other users' rows untouched; a key in both lists is a `ValidationError`. |
| `notificationRepository.contract.ts` | `latestFor` is the newest; `record` false for a repeated `(userId, sentAt)` and nothing changes; `listFor` pages newest first with no repeats or gaps; a cursor from another user or a malformed one is a `ValidationError` (rule 6). |

## Key Algorithms

### `SlotChangeDetector.diff` (extended)

```typescript
diff(stored, fetched):
  require: no SlotId repeats within stored, none within fetched (else ValidationError)
  storedById = map stored by id.toString()
  toWrite = [s in fetched where storedById has no s.id or !storedById[s.id].hasSameStateAs(s)]   // S02 rule
  fetchedIds = set of fetched ids
  toClose = [s in stored where s.isOpen and s.id ∉ fetchedIds]                                   // legacy worker rule
  ensure: toWrite ∩ toClose = ∅ by SlotId; applying toWrite then close(toClose) and diffing again gives empty lists
```

### `Preferences.subscriptionKeys` and `wants`

```typescript
subscriptionKeys():
  if !active: return []
  pairs = distinct (w.day, h) for w in windows, h in w.hours()
  return sort-by-toString([CourtDayHour.of(c, day, h) for c in courts, (day, h) in pairs])
  ensure: length = courts.length × pairs.length (no duplicates: courts are distinct, pairs are distinct)

wants(slotId):
  return active and courts.some(c => c.equals(slotId.courtId)) and windows.some(w => w.contains(slotId))
  ensure: wants(slotId) ⇔ subscriptionKeys() contains CourtDayHour.fromSlot(slotId)
```

### `Preferences.create` validation (all problems collected)

| Rule | Detail text names |
|---|---|
| `email`: non-empty, ≤ 254 characters, no whitespace, exactly one `@` with text on both sides | the field |
| `name` (when present): 1–256 characters after trimming | the field |
| `courts`: ≥ 1; each passes `CourtId.of`; each in `policy.catalogue`; no repeats; count ≤ `policy.maxCourts` | each bad ID |
| `windows`: ≥ 1; each passes `DayTimeWindow.of`; no two on the same day overlap | each bad window by index |
| rows: `courts × distinct (day, hour)` ≤ `policy.maxSubscriptionRows` (checked only when the rules above pass) | the count and the cap |

`restore` applies the same rules except catalogue membership and the two caps.

### `NotifyUser.execute`

```typescript
preferences = await preferencesRepo.get(userId)                   // AP-05
if preferences is null: return skipped("no-preferences")
if !preferences.active: return skipped("inactive")
dates = LondonDate.today(clock.now()).next(7)
open = flatten(await Promise.all(courts × dates → slots.listOpenForCourtDay(court, date)))   // AP-06
matching = open.filter(s => preferences.wants(s.id))
if matching is empty: return skipped("no-matching-slots")
latest = await notifications.latestFor(userId)                    // AP-07
if latest?.coversSameSlotsAs(matching.map(s => s.id)): return skipped("already-notified")
messageId = await sender.send(composer.compose(preferences, matching))
recorded = await notifications.record(Notification.create({ userId, sentAt: clock.now(),
             slotIds: matching ids, deliveryStatus: "sent", messageId }))                  // AP-08
return sent(matching.length, messageId, recorded)
```

## Data Models

The domain fields follow the DATA_MODEL.md §3 attributes. Stored shapes, keys, TTLs, `createdAt`/`updatedAt` and
cursor encoding are adapter concerns (S04).

| Domain type | Stored as (S04) | Domain-only rules |
|---|---|---|
| `Preferences` | UserPreferences item: `userId`, `email`, `name`, `courts`, `dayTimeWindows`, `active` | windows sorted; `name` optional (D11) |
| `CourtDayHour` | CourtSubscription `courtDayHour` | format owned by `toString`/`parse` |
| `Notification` | NotificationHistory: `userId`, `sentAt` (ISO), `slotIds` (strings, sorted), `slotCount`, `deliveryStatus`, `sesMessageId` | `slotCount` derived; ≥ 1 slot |
| `UserNotificationMessage` | SQS body `{ "userId": "<uuid>" }`, strict | as `CourtCheckMessage` |

### Matching rules (one table for S05–S07)

| Case | Rule | Example |
|---|---|---|
| Day | `slotId.date.dayOfWeek()`, 0 = Sunday | 2026-12-27 → 0 |
| Hour | `slotId.startHour()` | `10:30` → 10 |
| Window | `hourStart ≤ hour < hourEnd` | `{0, 11, 14}` matches 11:00, 13:30; not 10:00 or 14:00 |
| Whole day | `{d, 0, 24}` | matches 00:00 to 23:59 starts |
| Clock-change day | No instant conversion: Better's start time is London wall clock and the date is a London date | 2027-03-28 01:30 doesn't exist and is never listed; 2026-10-25 01:30 occurs twice but is one slot |
| Court | `courts` contains `slotId.courtId` | no "empty = all" |
| Inactive | matches nothing; no keys | |

## Decisions

| ID | Decision | Why |
|---|---|---|
| D1 | Extend S02's domain classes in place; no second set of types. The plan's "replace its minimal types with the full domain types in the last task" is read as: additive changes (new methods, `toClose`, `NotFoundError`) land in the task that needs them, each keeping S02's tests green; the one non-additive change (the `SlotRepository` port, D13) lands in the last implementation task. | The S02 classes already are the §4 classes with fewer methods. A parallel set would mean two `CourtSlot`s until the swap, and a large final diff. |
| D2 | Domain files import only other domain files: no `zod`, no `node:` modules, no packages. Validation is hand-written, as in S02, and every factory reports all problems in `ValidationError.details`. A source-scan test in `backend/test/unit/architecture/domain-imports.test.ts` (reusing `sourceScan.ts`) enforces it. | SOFTWARE_ARCHITECTURE.md §3: the domain is pure. The layer rules only block the SDK and Powertools. A test is cheaper than a new depcruise rule and doesn't touch `.dependency-cruiser.cjs`. |
| D3 | `hourEnd` is exclusive and `0 ≤ hourStart < hourEnd ≤ 24`. The legacy code's rule is kept; the two failing legacy tests are ported with corrected expectations (Sunday `14:00` doesn't match a window ending at 14), each with a comment citing the README fix. The other legacy cases are ported unchanged. (Q1) | DATA_MODEL.md settles exclusive. Confirmed facts: the code and README fix are exclusive; the tests, a type comment and SPEC.md were left from before the fix. |
| D4 | A slot matches by its start hour: `10:30` → hour 10, so it matches a window `{d, 10, 11}`. `SlotId.startHour()` is the only conversion, and `DayTimeWindow.contains` and `CourtDayHour.fromSlot` both use it. (Q2, DATA_MODEL.md §8 Q5) | DATA_MODEL.md AP-04 already maps 10:30 to 10. Using the same rule in both places makes the stream handler (AP-04) and notifier (`wants`) agree (Property 3). |
| D5 | Day of week comes from the London calendar date by calendar arithmetic, and the hour from the slot's London wall-clock start time. No instant or offset is involved, so clock changes can't move a slot's day or hour. `LondonDate.today` keeps the S02 `Intl` lookup. | Removes the legacy UTC-date bug (`toISOString`) without adding time-zone code to matching. |
| D6 | `Preferences` has two factories: `create(input, policy)` for new input, with catalogue membership and caps, and `restore(props)` for stored data, with structural rules only. | Removing a court from the catalogue or lowering a cap must not make stored preferences unreadable, or that user would silently stop getting any email. `NotifyUser` just finds no slots for a removed court. |
| D7 | Inactive preferences have no subscription keys and want nothing. `SyncSubscriptions` therefore needs no `active` branch: desired = `current?.subscriptionKeys() ?? []`. | DATA_MODEL.md: "desired set is empty when … `active = false`". Keeping the rule in the domain gives one place to test it, and keeps Property 3 true for paused users. |
| D8 | `create` and `restore` reject empty `courts` and empty `windows`. (Q3, DATA_MODEL.md §8 Q2) | DATA_MODEL.md §3.1 drops "empty = all courts". A user with no windows can't be notified; `active: false` is the way to pause. |
| D9 | Several windows per day are allowed; two windows on the same day that share an hour are rejected. There is no separate window count cap: non-overlapping windows are at most 24 a day, and the row cap bounds the total. (Q4) | Lets a user pick 07–09 and 18–21 on one day. Rejecting overlaps catches mistakes and keeps `subscriptionKeys` counts simple. |
| D10 | `maxCourts` and `maxSubscriptionRows` are `PreferencePolicy` parameters with no values in the domain. S07 supplies them from config. Tests use small values. (Q5, DATA_MODEL.md §8 Q1) | SPEC_IMPLEMENTATION_PLAN.md S07: "the row cap as a config value". |
| D11 | `UserId` is a lowercase UUID (Cognito `sub`). `email` is required with a shape check; `name` is optional, and the email greeting falls back to "Hi,". S07 can make `name` required if its user pool requires the attribute. (Q13) | DATA_MODEL.md §3.1 `userId` is the `sub`; a strict format makes a malformed cursor or message fail at the edge. Whether `name` is required is an S07 user-pool decision that can't be changed later. |
| D12 | Port signatures, following S02 D6 where §5.2 is silent or conflicts: `PreferencesRepository.save(preferences, at)` (repositories never read a clock); `NotificationRepository.record` returns `boolean` (rule 4: a failed `attribute_not_exists(sentAt)` is a result, not an exception); `listFor(userId, PageRequest)` returns `Page<T>` with an opaque `nextCursor`; "none" is `null`, as §5.2 says. (Q8) | Consistent with the S02-fixed rule and §6.2 rules 2, 4 and 6. |
| D13 | The `SlotRepository` port gains `listOpenForCourtDay` (AP-06) and `close` (AP-03) now, because `NotifyUser` needs AP-06 and S05 needs AP-03. Until S04 writes them, `DynamoSlotRepository` declares `implements Pick<SlotRepository, "listForCourtDay" \| "save">`, `CheckCourtAvailability` takes `Pick<SlotRepository, "listForCourtDay" \| "save">`, and the DynamoDB Local run of the slot contract suite passes `patterns: ["AP-01", "AP-02"]`. S04 restores `implements SlotRepository` and drops the option; S05 adds `"close"` to the use case's dependency. (Q7) | Keeps adapters out of S03 (S04's scope) while every port is final. No compiled code calls a method the deployed adapter lacks. |
| D14 | `SlotChangeDetector.diff` returns `toClose`: stored open slots with no fetched slot of the same ID (the legacy rule). It also rejects repeated stored IDs. `CheckCourtAvailability` doesn't read `toClose` until S05, so the deployed worker writes exactly what it writes today. `CourtSlot.close()` keeps spaces and cost. | Plan scope names `SlotChangeDetector`; §4 gives `{ toWrite, toClose }`. Applying it is S05's key criterion and needs `dynamodb:UpdateItem`, which the worker doesn't have. |
| D15 | S03 builds all six remaining use cases from §5.1 against fakes, with no entrypoint, composition builder or adapter. S06 and S07 wire them and may extend them with what their adapters reveal. Each returns a result object for its handler to log (S02 D9). (Q6) | SPEC_IMPLEMENTATION_PLAN.md S03 "use cases built against the fakes" and SOFTWARE_ARCHITECTURE.md §11 step 3. Settling the orchestration now lets S04 test its repositories against the exact port behaviour the use cases rely on. |
| D16 | `FindSubscribersForOpenedSlots.execute(changes)` takes the decoded changes of one stream batch, queries each distinct `CourtDayHour` once (in parallel), and enqueues the distinct users in one call. Batch failure mapping is S06's entrypoint concern. | DATA_MODEL.md AP-04: "collects unique user IDs across the batch". A 10:00 and a 10:30 slot on the same court-day share a key, so one query. |
| D17 | `NotifyUser` follows DATA_MODEL.md AP-05 to AP-08 as written: skip with no preferences, inactive, no matching open slot, or the same slot set as the latest notification; otherwise compose, send, then record with status `sent`. Courts × 7 London dates are read in parallel. A matching set of zero slots records nothing. (Q9 names the gap this leaves.) | The settled design. The parallel reads are DATA_MODEL.md §7 "Notifier slot queries: run in parallel". |
| D18 | `SyncSubscriptions.execute(userId, current)` reconciles against `keysFor(userId)` and calls `apply` only when there is something to add or remove. | DATA_MODEL.md §4 sync: reconcile, safe to retry, self-healing. |
| D19 | `GetPreferences` throws `NotFoundError`; `SavePreferences` validates with `Preferences.create` before any write and saves with `clock.now()`; `ListNotifications` uses a fixed page size of 20. | DATA_MODEL.md AP-09 (404), AP-10 (validate before the write), AP-11 (`Limit 20`). |
| D20 | `EmailComposer` lives in `application/services/`, is pure, ports the legacy layout, produces text and HTML, escapes every interpolated value in HTML, and uses fixed English weekday names. S06 adds the golden-file test and owns the final wording. (Q10) | §5.1 and §8. The plan lists `EmailComposer` under both S03 and S06. Escaping closes a legacy gap: `name` comes from the user's token and lands in HTML. |
| D21 | Every new port gets an in-memory or recording fake in `backend/test/fakes/`, and each repository port gets a contract suite with a model-based property, run against the fake in S03 and against DynamoDB Local in S04 (S02 D18). | SOFTWARE_ARCHITECTURE.md §9; plan S04 "the contract suites from S03 run against DynamoDB Local". |
| D22 | `UserNotificationMessage` (Zod, strict) lives in `application/ports/UserNotificationQueue.ts`. | S02 D7 pattern. |
| D23 | Branch coverage of `backend/src/domain/` is enforced by Jest: `collectCoverageFrom` for `backend/src/domain/**` and `backend/src/application/**`, and a `coverageThreshold` of 100 % lines, functions and statements and at least 95 % branches for `./backend/src/domain/`. The `verify` `unit` step runs with `--coverage`. (Q11) | Plan S03 verification: "near-complete branch coverage of `domain/`". A threshold in `verify` keeps it true after S03. |
| D24 | No new dependency, no infrastructure change. The `TennisProd-App` and `TennisDev-App` snapshots are regenerated in the task that first changes bundled code, and the diff is reviewed to contain only `S3Key` changes. A dev redeploy is optional and user-run (Q12). | Confirmed facts: snapshots hold asset hashes, so adding `LondonDate.dayOfWeek` changes them. The behaviour of all three bundles is unchanged. |
| D25 | The 12 `legacy/lambda/tests/userStore.test.ts` cases (7 `slotMatchesDayAndTime`, 5 `slotMatchesCourt`) become `DayTimeWindow` and `Preferences` tests, each with a `// ported from legacy userStore.test.ts: "<case name>"` comment. The legacy file itself is untouched and stays failing until S11 deletes `legacy/`. The "no day/time windows (empty array)" and "no court restrictions (empty array)" cases become `create` rejection tests (D8); the ClubSpark and mixed-court cases use a test catalogue with those IDs. | "Port with their tests" made explicit. Legacy is must-not-change. Under D8 an empty list can't reach matching, so the nearest faithful test is the rejection. |
| D26 | Each task's failing tests are written first, in their own sub-task, by the normal task agent. | S00 is still deferred (S02 D27). |
| D27 | Close-out updates: SOFTWARE_ARCHITECTURE.md §4 (as built: `costPence`, format-only `CourtId`, `restore`, `close` semantics), §5.1 (no `CourtCatalogue` port; result types), §5.2 (D12, D13 signatures and the transitional `Pick`), §9 (domain import scan, coverage); DATA_MODEL.md conventions and §8 (Q2 and Q5 answered, Q1 handed to S07), the §3.2/§4 example key fix (Conflicts); SPEC_IMPLEMENTATION_PLAN.md S03 done, with S04 (finish `DynamoSlotRepository`, drop the contract `patterns` option), S05 (apply `toClose`) and S06 (Q9 gap, golden file) hand-offs. | Plan §5: decisions are folded back in the spec's last task. |

## Error Handling

| Scenario | Condition | Response | Recovery |
|---|---|---|---|
| Invalid preferences input | Any `create` rule fails | `ValidationError` with one detail per problem; nothing saved | S07 maps to 400 with the details |
| Stored preferences invalid | `restore` fails (S04 mapper) | `ValidationError` naming the fields | Fix the item; S04's rule 3 |
| Unknown court in input | ID not in catalogue | Listed in `create`'s details | User picks a listed court |
| Court removed from catalogue | Stored preferences name it | `restore` accepts; `NotifyUser` finds no slots for it; `EmailComposer` would show the ID | User re-saves; S07 rejects the old ID then |
| Unknown court on a check | `CourtCatalogue.get` fails | `ValidationError` (S02, unchanged) | As S02 |
| No preferences | `GetPreferences` | `NotFoundError` | S07 maps to 404 |
| Duplicate slot IDs | Repeated in `fetched` or `stored`, or in `Notification.create` | `ValidationError` naming the ID | Caller bug or provider anomaly; the record fails and retries |
| Bad cursor | Malformed, or issued for another user | `ValidationError` from `listFor` | S07 maps to 400 |
| Key in both add and remove | `SubscriptionRepository.apply` | `ValidationError` | Never produced by `reconcile`; guards a caller bug |
| Port failure | Any repository, queue or sender throws | Propagates unchanged from every use case | The S06/S07 handler fails the record; SQS or the stream retries |
| Send succeeds, record fails | `record` throws after `send` | Error propagates | A retry may send a duplicate email (accepted, DATA_MODEL.md AP-08) |
| Duplicate record | `record` returns false | `NotifyUser` returns `sent` with `recorded: false` | Nothing to do; the handler can log it |
| Mismatched sync input | `current.userId ≠ userId` | `ValidationError` | Decoder bug (S07) |

## Testing Strategy

### Unit testing approach (`unit` project, no AWS, no Docker)

- **Domain:** one test file per class, mirroring `src`. Cases include the plan's key criteria:
  - empty windows and empty courts rejected; `hourEnd` exclusive at both ends; a 10:30 slot; `{d, 0, 24}`;
  - clock-change days: `dayOfWeek` and `next(7)` across 2026-03-29, 2026-10-25, 2027-03-28 and 2027-10-31;
    `LondonDate.today` at 00:30 London on those days; `wants` for 00:00, 01:00, 01:30 and 02:00 slots on them;
  - unknown court IDs in `create` (all listed), accepted by `restore`;
  - duplicate slot IDs in `diff` (both lists) and `Notification.create`; duplicate courts; overlapping windows;
  - `toClose`: missing open slot closed, missing closed slot ignored, reopened slot written not closed.
- **Legacy port:** the 12 `userStore.test.ts` cases (D25), with the two corrected expectations called out.
- **Use cases with fakes:** every skip reason and the sent path of `NotifyUser`, including call order (send before
  record) and the 7 London dates from `FixedClock` on a clock-change day; `FindSubscribersForOpenedSlots` ignores
  non-openings, queries each key once, enqueues each user once, and skips `enqueue` for no users;
  `SyncSubscriptions` for create, change, pause and REMOVE; `SavePreferences` saves nothing on invalid input;
  `GetPreferences` not found; `ListNotifications` passes the cursor and page size. Port errors propagate unchanged.
- **EmailComposer:** subject singular and plural; grouping and ordering; price formatting (`0`, `5`, `1285` pence);
  missing `name`; unknown court falls back to the ID; HTML escaping of `<>&"'` in name and display name.
- **Contract suites:** the four suites against the fakes (D21).
- **Architecture:** `domain-imports.test.ts` (D2). The existing layer-rule tests already show no SDK imports in
  `domain/` or `application/`.
- **S02 regression:** every S02 test case passes with unchanged names and expectations; `bundles.test.ts` passes;
  the App snapshots change only in `S3Key` (D24).

### Property-based testing approach

**Property Test Library**: fast-check 5.0.1 (`import * as fc from "fast-check"`), 100 runs per property unless stated,
in `*.property.test.ts` files next to the example tests. Shared generators in `backend/test/unit/domain/arbitraries.ts`:
court IDs from a small pool (so courts repeat), `LondonDate`s from 2000 to 2100 with extra weight on the four
clock-change Sundays, `HH:mm` start times with extra weight on `:00` and `:30`, windows from valid props, UUIDs,
instants from 2000 to 2100. Each test is tagged `Feature: 03-domain-model, Property N: <title>`.

### Integration testing approach

None new. The S02 DynamoDB Local suite keeps running the slot contract's AP-01/AP-02 cases (D13). S04 runs the new
contract suites there.

### Coverage

D23. The close-out task records the coverage summary for `domain/` and `application/` next to the `verify` summary.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

Each property names the [requirements.md](./requirements.md) criteria it validates. Fixed examples, edge cases and
smoke checks that no property covers are listed under "Example-based checks" below.

### Property 1: London weekdays are consecutive and agree with the time zone

For any instant `now` and any n in 1–14, the dates of `LondonDate.today(now).next(n)` have weekdays that each follow
the previous one modulo 7, and the first date's `dayOfWeek()` equals the weekday of `now` in Europe/London as computed
by `Intl.DateTimeFormat`, including on clock-change days.

**Validates: Requirements 1.2, 1.3, 1.4**

### Property 2: A window contains exactly the slots that start inside it

For any `DayTimeWindow` and any `SlotId`, `window.contains(slotId)` is true exactly when
`slotId.date.dayOfWeek() = window.day` and `window.hourStart ≤ Number(startTime.slice(0, 2)) < window.hourEnd`, so a
slot starting at `hourEnd:00` never matches and an `HH:30` slot matches when hour HH does.

**Validates: Requirements 3.2, 3.3, 3.4, 3.5, 3.8**

### Property 3: Matching and subscription keys agree

For any valid `Preferences` (active or not) and any `SlotId`, `preferences.wants(slotId)` is true exactly when
`preferences.subscriptionKeys()` contains a key equal to `CourtDayHour.fromSlot(slotId)`.

**Validates: Requirements 4.4, 7.2, 7.3, 7.4, 7.5, 7.6**

### Property 4: Subscription keys are the court × hour expansion, each once

For any valid active `Preferences`, `subscriptionKeys()` has no two equal keys, is sorted by `toString`, and its set
equals {(c, d, h) : c ∈ courts, some window has day d and hourStart ≤ h < hourEnd}; its length is
`courts.length ×` the number of distinct (day, hour) pairs. For any inactive `Preferences` it is empty.

**Validates: Requirements 7.1, 7.2**

### Property 5: Preference validation accepts exactly the valid inputs

For any `PreferencesInput` and `PreferencePolicy`, `Preferences.create` succeeds exactly when every rule in the
validation table holds. When it fails, `details` has an entry for each injected defect. When it succeeds,
`Preferences.restore` of the created values gives preferences with the same fields and the same `subscriptionKeys()`.

**Validates: Requirements 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8, 5.9, 5.10, 5.11, 6.1**

### Property 6: Reconciling makes actual equal desired

For any two lists of `CourtDayHour` (repeats allowed), `reconcile(desired, actual)` gives `add` and `remove` with no
common key and no repeats, `add ⊆ desired`, `remove ⊆ actual`, and (actual − remove) ∪ add equals desired as a set.
`reconcile(x, x)` is empty for any `x`, and reconciling the result again is empty.

**Validates: Requirements 9.1, 9.2, 9.3, 9.4**

### Property 7: Key formats round trip

For any valid `CourtDayHour` k, `CourtDayHour.parse(k.toString())` equals k; for any valid `SlotId` s,
`SlotId.parse(s.toString())` equals s. Two different values never produce the same string.

**Validates: Requirements 2.2, 4.2, 4.3, 4.5**

### Property 8: Change detection writes the changes and closes exactly the vanished open slots

For any stored and fetched slot lists for one court-day (no repeats within either), `diff` returns `toWrite` as in
S02's Property 4, and `toClose` = the stored slots that are open and whose ID is not fetched, in stored order. No ID
is in both lists. Applying `toWrite` (replace) and `toClose` (`close()`) to `stored`, then diffing again with the same
`fetched`, gives two empty lists.

**Validates: Requirements 10.1, 10.2, 10.3, 10.4, 10.7**

### Property 9: Notification dedupe ignores order and repeats

For any non-empty list of distinct `SlotId`s and any permutation of it with repeats added, a `Notification` created
from the list `coversSameSlotsAs` the permutation; adding one `SlotId` not in the list, or removing one, makes it false.

**Validates: Requirements 11.2, 11.3, 11.4**

### Property 10: The slot repository is a map with close and open-only reads

For any sequence of `save`, `close`, `listForCourtDay` and `listOpenForCourtDay` operations over a few court-days,
the repository agrees with a map keyed by `SlotId`: lists return the last state of each slot in that court-day only,
`listOpenForCourtDay` returns the open ones, and `close` returns true exactly when the slot is stored and open, after
which it is stored closed with its other fields unchanged. Extends S02 Property 7; run against
`InMemorySlotRepository` (100 runs) and, for the AP-01/AP-02 operations only, against DynamoDB Local (25 runs) until S04.

**Validates: Requirements 12.2, 12.3, 12.4, 12.5, 12.6**

### Property 11: The subscription repository is a set of (key, user) pairs

For any sequence of `apply` calls over a few users and keys, `userIdsFor(k)` and `keysFor(u)` equal the pairs a set
model holds, each value once, and other users' pairs are never changed by a call for user u.

**Validates: Requirements 14.1, 14.2, 14.3, 14.4, 14.6**

### Property 12: Notification pages cover the history newest first

For any set of notifications for a few users (distinct `sentAt` per user) and any page limit 1–5, following
`nextCursor` from the first page returns each of one user's notifications exactly once, newest first, then
`nextCursor` null; `latestFor` returns the newest; a cursor issued for one user is rejected for another.

**Validates: Requirements 15.1, 15.3, 15.4, 15.6**

### Property 13: The preferences repository returns the last save

For any sequence of `save` calls over a few users, `get(u)` returns preferences equal to the last saved for u (every
field, window order) and null for a user never saved.

**Validates: Requirements 13.1, 13.2, 13.3, 13.5**

### Property 14: Openings reach exactly their subscribers, each once

For any subscription rows (in the fake) and any batch of `SlotChange`s, `FindSubscribersForOpenedSlots` enqueues
exactly the distinct users subscribed to `CourtDayHour.fromSlot(change.after.id)` for some opening change, in one
call (or none when empty), queries each distinct key once, and changes that don't open a slot contribute nothing.

**Validates: Requirements 17.1, 17.2, 17.3, 17.4, 17.7**

### Property 15: An email goes out exactly when the matching set is new

For any stored preferences (or none), open and closed stored slots over the London week, latest notification (or
none) and clock instant, `NotifyUser` sends exactly when the preferences exist and are active, the matching open set M
is non-empty, and M differs from the latest notification's slots; when it sends, the email lists exactly M and the
recorded notification's `slotIds` are M sorted, with `sentAt` = the clock instant. Otherwise nothing is sent or
recorded.

**Validates: Requirements 18.1, 18.2, 18.3, 18.4, 18.5, 18.6, 18.7**

### Property 16: Sync leaves exactly the desired rows

For any rows already in the fake (for several users) and any `current` preferences or null, after
`SyncSubscriptions.execute(userId, current)` the fake's `keysFor(userId)` equals `current?.subscriptionKeys() ?? []`
as a set, other users' rows are unchanged, and a second run makes no `apply` call.

**Validates: Requirements 19.1, 19.2, 19.3**

### Property 17: Composed emails list every slot and escape user text

For any recipient name (arbitrary strings, weighted towards `<`, `>`, `&`, `"`, `'`) and any non-empty list of slots,
`EmailComposer.compose` gives text and HTML that each contain every slot's date, start time, `£x.yy` price and booking
URL, and the HTML contains no `<`, `>` or `&` from the name or a display name except as entities.

**Validates: Requirements 21.3, 21.5**

### Example-based checks (not properties)

Fixed values and one-off rules are example tests or smoke checks rather than properties:

| Criteria | Check |
|---|---|
| R1.1, R1.5, R2.1, R2.3–R2.5, R3.1, R3.6, R3.7, R4.1 | Valid and invalid value lists per class |
| R5.12, R6.2, R6.3 | Policy-only caps, `restore` leniency and rejections, `pause` |
| R8.1–R8.4 | The 12 ported legacy cases, the two corrected expectations called out |
| R10.5, R10.6, R11.1 | Repeated stored IDs, `close()` fields, `Notification.create` rejections |
| R12.1, R12.7, R13.4, R14.5, R15.2, R15.5 | Port shape, `patterns` default, fake `saves`, overlapping `apply`, duplicate `record`, page limits |
| R16.1–R16.5 | Message schema and the recording fakes |
| R17.5, R17.6, R18.8–R18.10, R19.4–R19.6, R20.1–R20.5 | Result fields, error propagation, the thin API use cases (page size 20) |
| R21.1, R21.2, R21.4, R21.6, R21.7 | Subject wording, grouping, greeting, empty input, locale independence |
| R8.5, R22.1–R22.4, R23.1–R23.4, R24.1–R24.7 | Domain import scan, layer rules, dependency and diff checks, coverage threshold, S02 regression and snapshot review |
| R25.1–R25.3 | User-run dev redeploy and `npm run trigger:dev` (one run) |
| R26.1–R26.4 | Doc review and the final `verify` |

## Cost

None. No resource, request or dependency is added, and nothing new is deployed. An optional dev redeploy (Q12) costs a
CloudFormation update and, with `npm run trigger:dev`, one run (14 Better requests).

## S02 files that change

| File | Change | Behaviour |
|---|---|---|
| `domain/shared/errors.ts` | add `NotFoundError` | additive |
| `domain/shared/LondonDate.ts` | add `DayOfWeek`, `isDayOfWeek`, `dayOfWeek()` | additive |
| `domain/courts/CourtCatalogue.ts` | add `find(id)` | additive |
| `domain/slots/SlotId.ts` | add `parse`, `startHour()` | additive |
| `domain/slots/CourtSlot.ts` | add `close()` | additive |
| `domain/slots/SlotChangeDetector.ts` | `SlotDiff.toClose`; reject repeated stored IDs | additive for valid input; the worker ignores `toClose` |
| `application/ports/SlotRepository.ts` | add `listOpenForCourtDay`, `close` (last task) | breaks implementers; handled by D13 |
| `application/use-cases/CheckCourtAvailability.ts` | `slots` typed `Pick<…, "listForCourtDay" \| "save">`; comment that `toClose` is S05's | none |
| `adapters/dynamodb/court-availability/DynamoSlotRepository.ts` | `implements Pick<SlotRepository, …>` until S04 | none |
| `test/fakes/InMemorySlotRepository.ts` | add `listOpenForCourtDay`, `close`, `closes` | test only |
| `test/contract/slotRepository.contract.ts` | AP-03/AP-06 cases, `patterns` option, Property 10 | test only |
| `test/integration/dynamoSlotRepository.test.ts` | pass `patterns: ["AP-01", "AP-02"]` | test only |
| `test/unit/domain/**` (existing files) | new cases for the added methods | test only |
| `infrastructure/test/__snapshots__/snapshot.test.ts.snap` | regenerated: App stacks' `S3Key` values only | none |
| `jest.config.mjs`, `scripts/verify.ts`, `scripts/test/verify.test.ts` | coverage (D23), if Q11 is accepted | none |

Unchanged: `domain/courts/{Court,CourtId,courts}.ts`, `domain/slots/SlotChange.ts`, every entrypoint, composition and
config file, every other adapter, `infrastructure/lib/**`.

## Conflicts found in the design inputs

Each conflict is either settled by a decision in this design or left to a close-out doc edit (task 14), where the
architecture docs are brought into line with what S03 builds.

| Conflict | Resolution | Status |
|---|---|---|
| SOFTWARE_ARCHITECTURE.md §4 `CourtSlot` has `cost`; the code has integer `costPence` (S02 D12) | Code wins | Close-out doc edit: SOFTWARE_ARCHITECTURE.md §4 (D27, R26.1) |
| §4 `CourtId` "valid against the court catalogue"; the code checks format only (S02) | Code wins: membership is `CourtCatalogue.get`/`find` and `Preferences.create` | Resolved by D6; close-out doc edit: §4 (D27, R26.1) |
| §5.1 lists `CourtCatalogue` as a port of `QueueCourtChecks`; §4 and the code make it domain reference data | No port | Close-out doc edit: §5.1 (D27, R26.1) |
| §5.2 `PreferencesRepository.save(preferences)` vs the §5.2 S02 rule "repositories never read a clock" | `save(preferences, at)` | Resolved by D12 (Q8); close-out doc edit: §5.2 (R26.1) |
| §5.2 `NotificationRepository.record(notification) void` vs §6.2 rule 4 and AP-08's `attribute_not_exists` guard | Returns `boolean` | Resolved by D12 (Q8); close-out doc edit: §5.2 (R26.1) |
| SPEC_IMPLEMENTATION_PLAN.md lists `EmailComposer` under both S03 and S06 | S03 builds it, S06 owns the golden file | Resolved by D20 (Q10); recorded in the plan's S03 scope changes (R26.3) |
| Plan S03 "use cases built against the fakes" vs S05–S07 "Implements use cases …" | S03 builds, later specs wire and extend | Resolved by D15 (Q6); recorded in the plan's S03 scope changes (R26.3) |
| `hourEnd`: legacy tests, `types/better-api.ts` and root SPEC.md say inclusive; legacy code, README.md and DATA_MODEL.md say exclusive | Exclusive | Resolved by D3 (Q1). DATA_MODEL.md already says exclusive. Root SPEC.md and `legacy/` stay untouched (S01 Q1); the stale note is recorded in the plan's S03 scope changes for whichever spec rewrites SPEC.md (R26.3) |
| DATA_MODEL.md §3.2/§4 example key `highbury-tennis#6#10` sits beside the example slot `highbury-tennis#2026-12-27`, which is a Sunday (day 0) | If the examples are meant to be the same slot, the key becomes `highbury-tennis#0#10` | Close-out doc edit: DATA_MODEL.md §3.2 and §4 (D27, R26.2) |
| DATA_MODEL.md §3.1 "court IDs, checked against `config.ts`" | The catalogue is `domain/courts/courts.ts` | Close-out doc edit: DATA_MODEL.md §3.1 wording (D27, R26.2) |
| DATA_MODEL.md §3.1 `dayTimeWindows` "× up to 7" | A size guess, not a rule; several windows per day are allowed | Resolved by D9 (Q4); close-out doc edit: DATA_MODEL.md §3.1 wording (R26.2) |

## Open questions

All 13 are resolved: at the design gate the user accepted the recommendation for every question. The design above
assumes those answers; the Resolution column names the decision that records each one.

| # | Question | Resolution | Alternatives considered |
|---|---|---|---|
| Q1 | Is `hourEnd` exclusive, and are the two failing legacy tests ported with corrected expectations? | **Resolved: D3, D25.** Yes to both. Evidence in Confirmed facts: the code, the README bug fix and DATA_MODEL.md say exclusive; the tests, a type comment and SPEC.md were never updated. | (a) Inclusive: change the rule to `<=`, matching the tests, but this brings back the README "10–18 includes 18:00" bug and contradicts DATA_MODEL.md and the live legacy behaviour. (b) Port only the 10 passing cases and drop the two. |
| Q2 | Does a 10:30 slot count for a 10:00–11:00 window (DATA_MODEL.md §8 Q5)? | **Resolved: D4.** Yes: match by start hour. It is the only rule that keeps `wants` and the AP-04 key in agreement. | (a) Only slots that end by `hourEnd` (10:30–11:30 wouldn't count): needs end times in `CourtSlot`, and the hour-granular subscription key could no longer decide a match alone, so AP-04 would queue users the notifier then rejects. (b) Round to the nearest hour. |
| Q3 | Reject empty `courts` and empty `windows` (DATA_MODEL.md §8 Q2)? | **Resolved: D8.** Reject both; pausing is `active: false`. | (a) Allow empty `windows` meaning "no notifications" (legacy). (b) Empty `courts` = all courts: every such user gets rows for every court, rebuilt when a court is added. |
| Q4 | How many windows per day? | **Resolved: D9.** Several, non-overlapping on the same day. | (a) One per day, at most 7 (matches DATA_MODEL.md's size guess, simplest UI). (b) Any windows, overlaps merged silently. |
| Q5 | Row cap values (DATA_MODEL.md §8 Q1)? | **Resolved: D10.** `PreferencePolicy` parameters in S03; the values are settled at the S07 gate (DATA_MODEL.md suggests 10 courts and 500 rows). | Settle now and put the values in a domain constant. |
| Q6 | Build all six new use cases in S03, unwired until S06/S07? | **Resolved: D15.** Yes, as the plan and §11 step 3 say. | Build only the domain, ports, fakes and contract suites in S03, and leave each use case to the spec that wires it. Smaller S03 and no unwired code, but S06 and S07 get bigger and S04 tests repositories without their callers. |
| Q7 | How does `SlotRepository` gain AP-03 and AP-06 before S04 writes them? | **Resolved: D13.** Final port now; `DynamoSlotRepository` and `CheckCourtAvailability` use `Pick<…>` until S04/S05; the DynamoDB Local contract run is limited to AP-01/AP-02. | (a) Implement `close` and `listOpenForCourtDay` in `DynamoSlotRepository` now (with `DynamoTable.update`), pulling about one task of S04 forward and adding integration tests to S03. (b) Leave the port at AP-01/AP-02 until S04, and build `NotifyUser` then. |
| Q8 | Accept the port signatures that differ from the §5.2 diagram: `save(preferences, at)`, `record` returning `boolean`, `Page`/`PageRequest`, `null` for none? | **Resolved: D12.** Yes, folded into §5.2 at close-out. | Follow §5.2 literally: `save(preferences)` with the adapter reading a clock (breaks the S02 rule), and `record` returning `void` and throwing on a duplicate (breaks rule 4). |
| Q9 | A slot that is emailed, then booked, then freed again is not emailed a second time, because the AP-07 check sees the same slot set as the last email. Legacy behaves the same. Fix it now? | **Resolved: D17.** No: AP-07 is built as DATA_MODEL.md specifies, and the gap is handed to S06, which owns the notifier's key criteria (recorded at close-out, R26.3). | (a) Now: carry the opened slot IDs and their opening time in `UserNotificationMessage`, and send when an opened slot opened after the latest email (changes the message shape in DATA_MODEL.md). (b) Expire the dedupe after a set time (for example 6 hours). |
| Q10 | `EmailComposer` in S03 or S06? | **Resolved: D20.** S03 builds it with structural and escaping tests; S06 adds the golden file and owns wording. | S03 defines only the signature; S06 builds it. |
| Q11 | How is "near-complete branch coverage of `domain/`" enforced? | **Resolved: D23.** A Jest `coverageThreshold` on `./backend/src/domain/` (100 % lines, functions, statements; ≥ 95 % branches) and `--coverage` on the `verify` `unit` step. Adds a few seconds to `verify`. | (a) A separate `npm run test:coverage`, run and recorded at close-out only. (b) Report coverage without a threshold. |
| Q12 | Redeploy dev at close-out? | **Resolved: D24.** Optional and user-run (task 13): `aws-vault exec tennis -- npx cdk deploy TennisDev-App` and one `aws-vault exec tennis -- npm run trigger:dev` (exit 0), so dev matches `main` for S04. | No redeploy: dev keeps the S02 bundles until S04 or S05 deploys. |
| Q13 | Identity fields: strict UUID `UserId`, required `email`, optional `name`? | **Resolved: D11.** Yes. | (a) Any non-empty string as `UserId` (looser, but a malformed message or cursor would reach the repositories). (b) `name` required now, which commits S07 to a required Cognito attribute that can't be changed after the user pool exists. |
