# Design Document: 04-persistence-adapters

## Overview

S04 writes the DynamoDB side of every repository port that S03 fixed, and creates the three tables they need. After
S04, each of the four ports (`SlotRepository`, `PreferencesRepository`, `SubscriptionRepository`,
`NotificationRepository`) has a DynamoDB implementation that passes the same contract suite as its in-memory fake,
run against DynamoDB Local. `DataTables` in `StatefulStack` holds all four tables from DATA_MODEL.md §3, with their
logical IDs locked by tests.

The work splits into four parts:

1. **`DynamoTable`** gains the shared calls the new access patterns need: `get`, `update`, `queryPage` and
   `batchWrite` (chunks of 25, with `UnprocessedItems` retried with backoff and jitter). It still knows nothing about
   any table's attributes.
2. **Four repositories**, one folder per table (`<Table>Item.ts`, `<table>Keys.ts`, `<table>Mapper.ts`,
   `Dynamo<Table>Repository.ts`, SOFTWARE_ARCHITECTURE.md §6.1). `DynamoSlotRepository` gains AP-03 (`close`) and
   AP-06 (`listOpenForCourtDay`) and goes back to `implements SlotRepository`. The other three are new. The
   NotificationHistory cursor is the format S03's fake already uses, checked against the caller.
3. **Stream decoders.** `decodeSlotChange` is unchanged. `decodePreferencesChange` is added for the UserPreferences stream (Q1).
4. **`DataTables`** adds UserPreferences, CourtSubscription (with the `SubscriptionsByUser` GSI) and
   NotificationHistory, with the retention, PITR and TTL settings from INFRASTRUCTURE.md §2 and §6.1.

Nothing deployed starts using the new repositories. No Lambda, environment variable, IAM statement or composition
builder is added: S05 wires `close`, S06 and S07 wire the rest. The dev deploy adds three empty tables to
`TennisDev-Stateful` and leaves CourtAvailability untouched.

## Scope

- **`DynamoTable`:** `get`, `update`, `queryPage`, `batchWrite`, next to the existing `queryAll` and `put`.
- **Cursor:** `adapters/dynamodb/cursor.ts` (base64url JSON of a primary key), used by the NotificationHistory keys
  module, which checks the decoded key against the caller (SOFTWARE_ARCHITECTURE.md §6.2 rule 6).
- **CourtAvailability:** `DynamoSlotRepository.listOpenForCourtDay` (AP-06) and `close` (AP-03); `implements
  SlotRepository` restored (S03 D13).
- **UserPreferences:** item schema, keys, mapper, `DynamoPreferencesRepository` (AP-05, AP-09, AP-10).
- **CourtSubscription:** item schema, keys (including the `SubscriptionsByUser` index name), mapper,
  `DynamoSubscriptionRepository` (AP-04, AP-12, AP-13).
- **NotificationHistory:** item schema, keys and cursor check, mapper, `DynamoNotificationRepository` (AP-07, AP-08,
  AP-11).
- **Stream decoders:** `decodePreferencesChange` for the UserPreferences stream, reusing its item schema and mapper
  (Q1).
- **Contract runs on DynamoDB Local:** all four suites, the slot suite without its `patterns` opt-out (Q5).
- **Infrastructure:** three new `TableV2`s in `DataTables`, `StatefulTables` widened, table fixtures for each,
  logical-ID lock tests, retention and PITR tests, cdk-nag acknowledgements.
- **Deploy:** dev, after `npm run build` and `npm run verify`, with a reviewed `cdk diff` (Q7).
- **Close-out:** fold the decisions into DATA_MODEL.md, SOFTWARE_ARCHITECTURE.md and INFRASTRUCTURE.md, answer
  DATA_MODEL.md §8 Q3, mark S04 done in SPEC_IMPLEMENTATION_PLAN.md.

## Out of scope

- The worker calling `close`, the `toClose` path, `dynamodb:UpdateItem` on the worker role, and the guard case
  `S03 R24.2 … ignores toClose until S05`: S05.
- Any Lambda that reads or writes the new tables, their IAM grants, environment variables and composition builders:
  S06 (stream-handler AP-04, notifier) and S07 (API, subscription-sync). INFRASTRUCTURE.md §12 item 12 (does
  `table.grant` on a table with a GSI add `index/*`?) stays open for whichever of them grants on CourtSubscription
  first.
- Event source mappings on the UserPreferences stream: S07.
- Cognito (`UserAuth`), although it also lives in `StatefulStack`: S07.
- Any change to a port's signature or doc comment (Q3).
- Use cases, domain classes, fakes' behaviour, `legacy/`, root `SPEC.md`, `ARCHITECTURE.md`, `har/`.

## Must not change

| Item | Rule | How it's checked |
|---|---|---|
| Port interfaces (`application/ports/*`) | No signature or behaviour change (D1, Q3) | `git diff -- backend/src/application` is empty |
| Domain and application code | Unchanged; the coverage threshold on `domain/` still holds | `git diff -- backend/src/domain backend/src/application`; the `verify` `unit` step |
| Fakes and contract cases | The fakes keep their behaviour. Contract cases keep their names and expectations; only the slot suite's `patterns` option is removed (Q5) | Contract runs on the fakes pass unchanged |
| Deployed behaviour | The worker still writes only new or changed open slots and never closes one; the stream handler still logs openings | S02/S03 use-case, entrypoint and bundle tests pass unchanged; `npm run trigger:dev` exits 0 after the deploy |
| CourtAvailability table | Same construct path, logical ID `DataTablesCourtAvailabilityDAB38167`, key schema, stream and TTL. Not replaced in either stage | `DataTables.test.ts`, `app.test.ts`; `cdk diff` shows no change to it |
| `TennisDev-App` / `TennisProd-App` templates | Only Lambda asset hashes (`S3Key`) change | Snapshot diff review |
| IAM, `NotificationEngine`, `TennisFunction`, `cdk.json`, `config.ts` | Unchanged | `NotificationEngine.test.ts`, `nag.test.ts`, `bundles.test.ts` pass unchanged; diff review |
| Layer rules, `.dependency-cruiser.cjs`, `eslint.config.mjs`, `jest.config.mjs` | No new exception | `layer-rules*.test.ts` unchanged |
| Dependencies | None added | `package.json` diffs |
| `legacy/`, `har/`, root `SPEC.md`, `ARCHITECTURE.md`, `docs/reference/` | Untouched | `git diff --stat` |

## References

Authoritative; this design cites them instead of copying.

- [DATA_MODEL.md](../../../docs/architecture/DATA_MODEL.md): §2 access patterns; §3.1–§3.4 table schemas, attribute
  lists and example items (the integration tests compare stored items with these examples); §4 query plans for AP-01
  to AP-13; §5 stream fan-out; §6 decisions; §8 Q3 (PITR on NotificationHistory).
- [SOFTWARE_ARCHITECTURE.md](../../../docs/architecture/SOFTWARE_ARCHITECTURE.md): §6.1 `DynamoTable` and the
  per-table file layout; §6.2 repository rules 1–9; §6.3 stream records; §6.4 sketch; §8 folders (`cursor.ts`); §9
  testing (recording SDK client, DynamoDB Local, contract options).
- [INFRASTRUCTURE.md](../../../docs/architecture/INFRASTRUCTURE.md): §2 "Removal and deletion protection" and
  "Logical ID stability"; §6.1 `DataTables`; §7 (no grant changes in S04); §8 cdk-nag; §9 logical-ID locks and
  retention tests; §10 deploy workflow; §12 items 10 and 12.
- [SPEC_IMPLEMENTATION_PLAN.md](../../../docs/development/SPEC_IMPLEMENTATION_PLAN.md) S04 entry, and the S02 and S03
  scope changes it hands over.
- [03-domain-model design](../03-domain-model/design.md): D6, D12, D13, D21; the contract suites and fakes.
- [02-walking-skeleton design](../02-walking-skeleton/design.md): D12–D18, D21, D23 (the CourtAvailability adapter,
  harness and table this spec extends).

## Confirmed facts

Checked while writing this design, in the repository on branch `spec/04-persistence-adapters` (main at `9dad5de`).

- **`DynamoTable`** has `queryAll` (over `paginateQuery`) and `put` (returns `false` on a failed condition). No
  `get`, `update`, `queryPage` or `batchWrite`.
- **`DynamoSlotRepository`** declares `implements Pick<SlotRepository, "listForCourtDay" | "save">`, and
  `dynamoSlotRepository.test.ts` passes `{ propertyRuns: 25, patterns: ["AP-01", "AP-02"] }`. The slot suite keeps a
  `BaseSlotRepository` type and overloads only for that run.
- **The fake's cursor** (`backend/test/fakes/InMemoryNotificationRepository.ts`) is base64url of
  `{"userId":…,"sentAt":…}`, built field by field. It is rejected with `ValidationError("Invalid page request",
  [reason])` when it doesn't re-encode to itself, isn't JSON, isn't an object with exactly `userId` and `sentAt`
  strings, has a `sentAt` that isn't the `toISOString` form, or names another user. The limit is checked first.
- **The preferences fake replaces the whole item**, and contract case R13.3 saves without `name` after a save with
  one and expects `name` to come back `undefined`. DATA_MODEL.md AP-10 is an `UpdateItem` with `SET` only, so a plain
  `SET` would keep the old name. The adapter needs `REMOVE` for absent optional attributes.
- **Reserved words.** `NAME` and `TTL` are DynamoDB reserved words
  ([Reserved words](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/ReservedWords.html)), so
  `name` can't appear bare in AP-10's expression.
- **AP-07 needs one Query.** `queryAll` pages with `paginateQuery`, which keeps going while there is a
  `LastEvaluatedKey`. With `Limit: 1` it would read the whole partition one item per request. AP-07 must use a single
  `Query`.
- **Subscription lists have no repeats in the contract.** Property 11 draws `add` and `remove` without repeats or
  overlap, because `BatchWriteItem` rejects two requests for one key in a batch (S03 task 8.3 notes "S04 must
  de-duplicate"). The fake accepts repeats silently.
- **Notification dates.** The notification contract draws `sentAt` from 2000 to 2099. `Notification.create` accepts
  any valid `Date`. For years after 9999, `toISOString` gives `+010000-…`, which sorts before `2026-…` as a string, so
  `sentAt` string order would no longer be time order (Q3).
- **Decoder ownership.** The plan's S04 scope says "stream image decoders" (plural) and SOFTWARE_ARCHITECTURE.md §6.3
  names `decodePreferencesChange`. S03's design listed `decodePreferencesChange` as S07's (Q1).
- **PITR.** INFRASTRUCTURE.md §2 and §6.1 put PITR on UserPreferences only, and the plan's S04 verification says
  "PITR on UserPreferences only". DATA_MODEL.md §8 Q3 (PITR on NotificationHistory) is still open (Q2).
- **DATA_MODEL.md AP-04** has `ProjectionExpression userId` (Q4).
- **Infrastructure.** `DataTables` holds CourtAvailability only, with logical ID
  `DataTablesCourtAvailabilityDAB38167` and an `AwsSolutions-DDB3` acknowledgement. `StatefulTables` has only
  `courtAvailability`, which `NotificationEngine` is the only user of. `app.test.ts` expects the Stateful stacks to
  hold exactly `AWS::CDK::Metadata` and one `AWS::DynamoDB::GlobalTable`. `RequireRetention` already checks every
  `CfnGlobalTable`.
- **Harness.** `backend/test/integration/dynamoLocal.ts` reads a strict `TableFixture` that requires
  `StreamViewType` and always enables a stream, with no GSIs. There is one fixture, `court-availability.json`.
- **Bundles.** The worker bundle imports `DynamoTable` and `DynamoSlotRepository`, and the stream-handler imports
  `decodeSlotChange` and the CourtAvailability mapper, so editing them changes the App snapshots' `S3Key` values.
  Nothing bundled will import the new repositories.
- **No reviewer agents.** `.kiro/agents/` doesn't exist, so there is no `spec-reviewer` or `cdk-reviewer` (S00 is
  deferred).

## Architecture

### Adapters after S04

```mermaid
flowchart TB
    subgraph PORTS["application/ports (unchanged)"]
        SR[SlotRepository]
        PR[PreferencesRepository]
        SUB[SubscriptionRepository]
        NR[NotificationRepository]
    end
    subgraph DDB["adapters/dynamodb"]
        DT["DynamoTable<br/>get · queryAll · queryPage · put · update · batchWrite"]
        CUR["cursor.ts"]
        DSR["court-availability/<br/>DynamoSlotRepository"]
        DPR["user-preferences/<br/>DynamoPreferencesRepository"]
        DSUB["court-subscription/<br/>DynamoSubscriptionRepository"]
        DNR["notification-history/<br/>DynamoNotificationRepository"]
        DEC["streams/<br/>decodeSlotChange · decodePreferencesChange"]
    end
    SR -.implements.- DSR
    PR -.implements.- DPR
    SUB -.implements.- DSUB
    NR -.implements.- DNR
    DSR --> DT
    DPR --> DT
    DSUB --> DT
    DNR --> DT
    DNR --> CUR
    DEC --> DSR
    DEC --> DPR
```

`DEC --> DSR` and `DEC --> DPR` stand for the decoders reusing each table's item schema and mapper, not the
repository classes.

### Backend files after S04

```
backend/src/adapters/dynamodb/
├── DynamoTable.ts                         # + get, update, queryPage, batchWrite
├── documentClient.ts                      # unchanged
├── cursor.ts                              # new: base64url JSON of a primary key
├── itemErrors.ts                          # new: Zod issue → detail text, moved out of courtAvailabilityMapper (D16)
├── court-availability/
│   ├── CourtAvailabilityItem.ts           # unchanged
│   ├── courtAvailabilityKeys.ts           # unchanged
│   ├── courtAvailabilityMapper.ts         # uses itemErrors.ts; messages unchanged
│   └── DynamoSlotRepository.ts            # + listOpenForCourtDay, close; implements SlotRepository
├── user-preferences/
│   ├── UserPreferencesItem.ts             # new
│   ├── userPreferencesKeys.ts             # new
│   ├── userPreferencesMapper.ts           # new
│   └── DynamoPreferencesRepository.ts     # new
├── court-subscription/
│   ├── CourtSubscriptionItem.ts           # new
│   ├── courtSubscriptionKeys.ts           # new, holds SUBSCRIPTIONS_BY_USER
│   ├── courtSubscriptionMapper.ts         # new
│   └── DynamoSubscriptionRepository.ts    # new
├── notification-history/
│   ├── NotificationHistoryItem.ts         # new
│   ├── notificationHistoryKeys.ts         # new, holds the cursor check
│   ├── notificationHistoryMapper.ts       # new
│   └── DynamoNotificationRepository.ts    # new
└── streams/
    ├── decodeSlotChange.ts                # shares streamImage.ts helpers; behaviour unchanged
    ├── decodePreferencesChange.ts         # new (Q1)
    └── streamImage.ts                     # new: unmarshall + key description, moved out of decodeSlotChange (Q1)
```

### Infrastructure after S04

`DataTables` (construct ID `DataTables` in each Stateful stack) holds four `TableV2`s with construct IDs
`CourtAvailability` (unchanged), `UserPreferences`, `CourtSubscription` and `NotificationHistory`. `StatefulTables`
exposes all four as `ITableV2`. `AppStack` still passes only `courtAvailability` to `NotificationEngine`; the other
three create no cross-stack output until a later spec references them.

## Components and Interfaces

### `DynamoTable` (extended)

```ts
export interface DynamoTableOptions {
  /** Only tests pass these, so batch retries run instantly and deterministically. */
  readonly sleep?: (ms: number) => Promise<void>;
  readonly random?: () => number; // [0, 1)
}

export interface QueryPage {
  readonly items: Record<string, unknown>[];
  /** DynamoDB's LastEvaluatedKey: present whenever the query stopped at `limit`, even if nothing follows. */
  readonly lastEvaluatedKey: Record<string, unknown> | undefined;
}

export class DynamoTable {
  constructor(client: DynamoDBDocumentClient, tableName: string, options?: DynamoTableOptions);
  /** GetItem, eventually consistent. undefined when there is no item. */
  get(key: Record<string, unknown>): Promise<Record<string, unknown> | undefined>;
  queryAll(input): Promise<Record<string, unknown>[]>;            // unchanged
  /** One Query request: Limit = limit, ExclusiveStartKey = startKey. Never pages on. */
  queryPage(input, page: { limit: number; startKey?: Record<string, unknown> }): Promise<QueryPage>;
  put(item, condition?): Promise<boolean>;                        // unchanged
  /** UpdateItem. false only when the input has a ConditionExpression and it failed; other errors propagate. */
  update(input: Omit<UpdateCommandInput, "TableName">): Promise<boolean>;
  /** BatchWriteItem in chunks of 25, retrying UnprocessedItems (D3). Resolves when every request is applied. */
  batchWrite(puts: readonly Record<string, unknown>[], deletes: readonly Record<string, unknown>[]): Promise<void>;
}
```

`update` mirrors `put`: a `ConditionalCheckFailedException` is a `false` result only when the caller asked for a
condition, so a stray exception without one still surfaces.

### `cursor.ts`

```ts
/** base64url of the JSON of `fields`, written in the given order so one key always gives one string. */
export function encodeCursor(fields: readonly (readonly [string, string])[]): string;
/** The decoded JSON object, or the reason the string isn't a cursor (not base64url, not JSON, not an object). */
export function decodeCursor(cursor: string): Record<string, unknown> | string;
```

`notificationHistoryKeys.ts` builds on it:

```ts
export function cursorFor(key: { userId: string; sentAt: string }): string;         // fields userId, sentAt
/** The ExclusiveStartKey for `cursor`, or ValidationError("Invalid page request", [reason]). */
export function startKeyFor(cursor: string, caller: UserId): { userId: string; sentAt: string };
```

`startKeyFor` applies the fake's checks in the fake's order with the fake's reason strings (exactly `userId` and
`sentAt`, both strings, `sentAt` in `toISOString` form, `userId` equal to the caller). The cursor stays opaque to
callers; only the adapter and the fake know the format.

### `DynamoSlotRepository` (CourtAvailability)

| Method | Pattern | Call |
|---|---|---|
| `listForCourtDay` | AP-01 | unchanged |
| `listOpenForCourtDay` | AP-06 | `queryAll`: `courtDate = :courtDate`, `FilterExpression available = :true`; every item parsed |
| `save` | AP-02 | unchanged |
| `close` | AP-03 | `update`: `SET available = :false, updatedAt = :now`, `ConditionExpression attribute_exists(courtDate) AND available = :true`; returns the boolean |

`close` leaves `spaces`, `cost`, `bookingUrl` and `ttl` as stored, which matches `CourtSlot.close()` and the fake.

### `DynamoPreferencesRepository` (UserPreferences)

| Method | Pattern | Call |
|---|---|---|
| `get` | AP-05, AP-09 | `get({ userId })`; `null` when absent, else `toDomain(item)` |
| `save` | AP-10 | `update` built from `toItem(preferences, at)` (D5) |

AP-10 as built (D5):

```
UpdateItem  UserPreferences
  Key               { userId }
  UpdateExpression  SET #email = :email, #courts = :courts, #dayTimeWindows = :dayTimeWindows,
                        #active = :active, #updatedAt = :updatedAt,
                        #createdAt = if_not_exists(#createdAt, :updatedAt)
                        [, #name = :name]          when name is set
                    [REMOVE #name]                 when name is undefined
```

Every attribute goes through `ExpressionAttributeNames`, so reserved words (`name`) need no special case. The
builder takes the attribute list from the item the mapper returns, so the names stay in `UserPreferencesItem.ts`.

### `DynamoSubscriptionRepository` (CourtSubscription)

| Method | Pattern | Call |
|---|---|---|
| `userIdsFor` | AP-04 | `queryAll`: `courtDayHour = :key`; whole items, parsed (D6, Q4) |
| `keysFor` | AP-12 | `queryAll`: `IndexName SubscriptionsByUser`, `userId = :userId`; items parsed |
| `apply` | AP-13 | overlap check, then de-duplicate each list by `toString`, then `batchWrite(puts, deletes)` (D7) |

`apply` with two empty lists sends nothing. The overlap check happens before any request, so a rejected call writes
nothing, as the fake does.

### `DynamoNotificationRepository` (NotificationHistory)

| Method | Pattern | Call |
|---|---|---|
| `latestFor` | AP-07 | `queryPage` with `ScanIndexForward false`, limit 1; `items[0]` parsed, or `null` |
| `record` | AP-08 | `put(toItem(n), { ConditionExpression: "attribute_not_exists(sentAt)" })`; returns the boolean |
| `listFor` | AP-11 | limit check (1–100), then `startKeyFor(cursor, userId)`, then `queryPage` newest first; `nextCursor` from `LastEvaluatedKey` |

`LastEvaluatedKey` is parsed with the key schema before it becomes a cursor, so a cursor is only ever built from a
well-formed key.

### `decodePreferencesChange` (Q1)

```ts
export interface PreferencesChange {
  readonly userId: UserId;          // from dynamodb.Keys, present on every event type
  readonly current: Preferences | null;
}
/** INSERT/MODIFY → NewImage through the UserPreferences mapper; REMOVE → current null. Throws ValidationError. */
export function decodePreferencesChange(record: DynamoDBRecord): PreferencesChange;
```

The result is exactly `SyncSubscriptions.execute(userId, current)`'s arguments. Unlike `decodeSlotChange`, a REMOVE
is meaningful here (account deletion clears the user's rows, DATA_MODEL.md §8 Q4), so it is decoded rather than
dropped. A NewImage whose `userId` differs from `Keys.userId` is a `ValidationError`. The unmarshalling and
key-description helpers move from `decodeSlotChange.ts` to `streamImage.ts`, with `decodeSlotChange`'s messages and
behaviour unchanged.

### `DataTables` (extended)

| Construct ID | Keys | Settings |
|---|---|---|
| `CourtAvailability` | unchanged | unchanged |
| `UserPreferences` | PK `userId` | `dynamoStream: NEW_AND_OLD_IMAGES`, PITR on (Q2) |
| `CourtSubscription` | PK `courtDayHour`, SK `userId` | GSI `SubscriptionsByUser`: PK `userId`, SK `courtDayHour`, `KEYS_ONLY`. No stream, no TTL |
| `NotificationHistory` | PK `userId`, SK `sentAt` | `timeToLiveAttribute: "ttl"`. No stream |

All four: no `tableName`, `removalPolicy` RETAIN and `deletionProtection: true` when `retainData`, DESTROY and no
protection otherwise, `TableV2` defaults for billing, encryption and class. The three tables with PITR off carry an
`AwsSolutions-DDB3` acknowledgement with a reason, as CourtAvailability does (INFRASTRUCTURE.md §6.1).

`StatefulTables` becomes `{ courtAvailability, userPreferences, courtSubscription, notificationHistory }`, all
`ITableV2`.

### Test harness (extended)

- `TableFixture` gains an optional `StreamViewType` (a stream is created only when present) and optional
  `GlobalSecondaryIndexes` (`IndexName`, `KeySchema`, `Projection: { ProjectionType }`).
- New fixtures: `user-preferences.json`, `court-subscription.json`, `notification-history.json`, next to
  `court-availability.json`. `DataTables.test.ts` compares each table's key schema, attribute definitions, stream
  view type and GSIs with its fixture, so the deployed and tested tables can't drift (S02 D17).
- One integration test file per repository, each with its own table, running its contract suite with
  `propertyRuns: 25` and adding the checks only a real table can make (D11).

## Key Algorithms

### `batchWrite`

```
requests ← puts as PutRequest, then deletes as DeleteRequest
for each chunk of 25 requests, in order:
    pending ← chunk
    for attempt ← 1 … 6:
        reply ← BatchWriteItem { RequestItems: { [tableName]: pending } }
        pending ← reply.UnprocessedItems[tableName] ?? []
        if pending is empty: next chunk
        if attempt = 6: throw Error("BatchWriteItem on <table> left <n> of <m> requests unprocessed after 6 attempts")
        sleep(random() × min(1000, 50 × 2^(attempt − 1)) ms)      # full jitter
```

The SDK's own retry strategy already retries a throttled or failed request as a whole. This loop handles the case
the SDK treats as success: a 200 response with `UnprocessedItems`. The worst-case wait per chunk is
50 + 100 + 200 + 400 + 800 ms = 1.55 s. Throwing after the last attempt fails the stream record, and the sync is
idempotent, so the retry repairs it (DATA_MODEL.md AP-13).

### AP-10 update builder

```
item ← toItem(preferences, at)                         # every attribute, createdAt = updatedAt = at
names, values, sets, removes ← {}, {}, [], []
for each attribute a in UserPreferencesItem except userId:
    if a = createdAt: sets += "#createdAt = if_not_exists(#createdAt, :updatedAt)"
    else if item[a] is undefined: removes += "#a"       # only name can be
    else: sets += "#a = :a"; values[:a] ← item[a]
    names[#a] ← a
UpdateExpression ← "SET " + sets.join(", ") + (removes ? " REMOVE " + removes.join(", ") : "")
```

The attribute list comes from one exported constant next to the item schema, and a unit test checks it lists every
schema key.

### Cursor round trip

```
listFor(userId, { limit, cursor }):
    limit not an integer in 1–100 → ValidationError (before reading the cursor, as the fake does)
    startKey ← cursor ? startKeyFor(cursor, userId) : undefined
    { items, lastEvaluatedKey } ← queryPage(userId = :userId, newest first, limit, startKey)
    nextCursor ← lastEvaluatedKey ? cursorFor(parseKey(lastEvaluatedKey)) : null
```

A cursor's position needn't still be stored: `ExclusiveStartKey` works for a key TTL has deleted, as the fake
assumes.

## Data Models

Stored shapes, each a strict Zod schema (unknown attributes rejected) in its `<Table>Item.ts`. DATA_MODEL.md §3 has
sizes and examples. Mappers parse with the schema first, then build the domain object through its factory, and throw
one `ValidationError` naming the item key and every failing field (rule 3).

| Table | Attributes (type) | `toDomain` | `toItem` |
|---|---|---|---|
| UserPreferences | `userId` S, `email` S, `name` S optional, `courts` L of S, `dayTimeWindows` L of M `{ day, hourStart, hourEnd }` (integers), `active` BOOL, `createdAt` S, `updatedAt` S (ISO UTC) | `Preferences.restore` with `UserId.of`, `CourtId.of`, `DayTimeWindow.of` (D6 of S03: structural rules only) | `courts` in stored order, windows in `Preferences` order, `createdAt` = `updatedAt` = `at` (the update keeps the first `createdAt`) |
| CourtSubscription | `courtDayHour` S, `userId` S | `{ key: CourtDayHour.parse, userId: UserId.of }` | `{ courtDayHour: key.toString(), userId }` |
| NotificationHistory | `userId` S, `sentAt` S (exact `toISOString` form), `slotIds` L of S (≥ 1), `slotCount` N (= `slotIds` length), `deliveryStatus` S (`sent`, `failed`, `bounced`), `sesMessageId` S optional, `ttl` N | `Notification.create` with `SlotId.parse`; `sesMessageId` → `messageId` | `slotIds` as `Notification` sorts them, `ttl` = ⌊`sentAt` ms / 1000⌋ + 90 × 86,400 (D8) |

`createdAt` and `updatedAt` are stored but not part of `Preferences`, so callers can't see them; the integration
tests read them from the raw item.

## Decisions

| ID | Decision | Why |
|---|---|---|
| D1 | Port interfaces stay as S03 left them. The adapters are held to the fakes' observable behaviour by running the same contract suites on DynamoDB Local; where a fake made a choice the port doesn't state (cursor format and messages, repeats in `apply`), the adapter copies it. | Plan "Must not change: port interfaces". The contract suites exist so fakes and adapters mean the same thing (S03 D21). |
| D2 | `DynamoTable` gains `get`, `update`, `queryPage` and `batchWrite` and stays attribute-agnostic. `update` returns `false` only for a failed condition the caller asked for. `queryPage` makes exactly one request. `get` and every query are eventually consistent. | SOFTWARE_ARCHITECTURE.md §6.1 and rules 4, 5 and 7. AP-07 needs a single request (Confirmed facts). DATA_MODEL.md §6: no path needs strong reads. |
| D3 | `batchWrite` sends chunks of 25 in order and retries `UnprocessedItems` up to 6 attempts per chunk, with full-jitter backoff (base 50 ms, cap 1 s), then throws. `sleep` and `random` are injectable for tests. (Q6) | Rule 7 and DATA_MODEL.md AP-13. The worst-case wait (1.55 s per chunk) fits subscription-sync's 10 s timeout for a few chunks; a sync over the row cap's 20 chunks only waits that long under sustained throttling, and the record is retried. |
| D4 | The cursor codec lives in `adapters/dynamodb/cursor.ts` (SOFTWARE_ARCHITECTURE.md §8). The NotificationHistory keys module checks the decoded key with the fake's rules, order and reason strings, and builds cursors field by field. | DATA_MODEL.md AP-11 fixes the format and says S04 uses the fake's. Same reasons let one contract case cover both. |
| D5 | AP-10 is an `UpdateItem` as DATA_MODEL.md specifies, with every attribute aliased, `createdAt` set with `if_not_exists`, and `REMOVE #name` when `name` is undefined. No condition. | Keeps `createdAt` from the first save. `REMOVE` is what makes "a second save replaces every field" (contract R13.3) true. Aliasing everything avoids a reserved-word list in code. |
| D6 | AP-04 reads whole subscription items, with no `ProjectionExpression`, and parses them with the item schema. (Q4) | The item is two attributes (~80 B); DynamoDB charges reads by item size, not by projected size, so the projection saves nothing. Reading whole items lets one schema validate every read (rule 3). DATA_MODEL.md AP-04 is updated at close-out. |
| D7 | `apply` checks for overlap first (rejecting as the fake does), then de-duplicates each list by `toString`, then calls `batchWrite`. | The fake tolerates repeats; `BatchWriteItem` rejects two requests for one key in a batch. De-duplicating keeps the adapter as lenient as the fake. |
| D8 | NotificationHistory `ttl` is ⌊`sentAt` / 1000⌋ + 90 days in seconds; CourtAvailability's TTL rule is unchanged. | DATA_MODEL.md §3.4. |
| D9 | `decodePreferencesChange` is built in S04 with the UserPreferences schema and mapper; S07 wires it. (Q1) | §6.3: a table's stored shape is defined once, and the decoder is where the stream reads it. The plan's S04 scope lists stream decoders. |
| D10 | Three `TableV2`s with construct IDs `UserPreferences`, `CourtSubscription` and `NotificationHistory` under `DataTables`. Their logical IDs are captured from the first synthesis and locked in `DataTables.test.ts` and `app.test.ts`, as S02 locked CourtAvailability's. Retention and deletion protection follow `retainData`. PITR is on for UserPreferences in every stage and off elsewhere (Q2). | INFRASTRUCTURE.md §2, §6.1 and §9. One PITR value for UserPreferences keeps dev a faithful test of prod at no measurable cost. |
| D11 | Each repository has one DynamoDB Local test file and table. It runs the contract suite with `propertyRuns: 25` and adds: the stored item equals the DATA_MODEL.md §3 example (with every field, `ttl` and timestamps), `createdAt` kept across saves, `close` and `record` leave a failed-guard item byte-for-byte unchanged, partition isolation, more than 25 rows in one `apply`, GSI reads through `SubscriptionsByUser`, and parse-on-read failures. | Plan verification ("contract tests pass against both the fakes and DynamoDB Local") plus the checks a fake can't make (S02 D18). |
| D12 | Error paths that DynamoDB Local can't produce (`UnprocessedItems`, a failed condition with no condition asked for, a single-request `queryPage`) are unit tests with S02's recording client (a real `DynamoDBDocumentClient` with `send` replaced). | SOFTWARE_ARCHITECTURE.md §9 "Adapter error paths". No `aws-sdk-client-mock` (S02 D16). |
| D13 | No Lambda, IAM statement, environment variable, event source or composition builder is added. The new repositories are constructed only by tests. The App snapshots change only in `S3Key`. | Plan scope ends at the adapters and tables; S05–S07 own the wiring and its least-privilege grants. |
| D14 | The slot contract's `patterns` option, the `BaseSlotRepository` type and the overloads that accepted it are removed, and `dynamoSlotRepository.test.ts` calls the suite with `{ propertyRuns: 25 }`. (Q5) | No caller needs them after S04, and keeping an opt-out invites a future adapter to skip patterns. Case names are unchanged. |
| D15 | Tests come first in each task, written by the normal task agent. With no `spec-reviewer` or `cdk-reviewer`, your branch review at gate 4 and your review of `cdk diff` before the dev deploy replace them. | S00 is still deferred (S03 D26). |
| D16 | The Zod-issue formatting in `courtAvailabilityMapper.ts` moves to `adapters/dynamodb/itemErrors.ts` and is reused by the three new mappers; the unmarshalling and key-description helpers in `decodeSlotChange.ts` move to `streams/streamImage.ts`. Messages and behaviour stay the same, which the existing tests check. | Four mappers and two decoders would otherwise carry copies of the same code. |
| D17 | Close-out updates: DATA_MODEL.md status, AP-04 (D6), AP-10 (D5), AP-13 retry numbers (D3), §8 Q3 answered (Q2), §3.4 `sentAt` range note (D18); SOFTWARE_ARCHITECTURE.md §6 "as built" (D2–D4, the transition note removed); INFRASTRUCTURE.md §2 and §6.1 "as built" (four tables, logical IDs), §12 item 12 still open; SPEC_IMPLEMENTATION_PLAN.md S04 done, with scope changes; README.md if any command or table listing changes. | Plan §5 and the project documentation rule. |
| D18 | `sentAt` isn't range-checked. Outside years 1970–9999, `sentAt` string order stops being time order (AP-07 could pick the wrong latest) and `ttl` could be negative; the gap is documented in DATA_MODEL.md §3.4 rather than guarded. Generators for NotificationHistory items draw `sentAt` from 1970 to 9999. (Q3) | `sentAt` always comes from `clock.now()`. A guard would change the port's documented behaviour and the fake for a case that can't happen in practice. |

## Error Handling

| Scenario | Condition | Response | Recovery |
|---|---|---|---|
| Stored item fails its schema | Any read, any table, or a stream image | `ValidationError` naming the key and every failing field | Fix the item; nothing is skipped silently (rule 3) |
| `close` on a missing or closed slot | Condition fails | `false`, nothing written | S05 counts it, no retry needed |
| `record` with an existing `sentAt` | Condition fails | `false`, nothing written | `NotifyUser` reports `recorded: false` |
| Bad page limit | Not an integer in 1–100 | `ValidationError("Invalid page request", …)` before any request | S07 maps to 400 |
| Bad or foreign cursor | `startKeyFor` rejects | `ValidationError("Invalid page request", [reason])` before any request | S07 maps to 400 |
| Key in both `add` and `remove` | `apply` | `ValidationError`, nothing written | Caller bug; `reconcile` never produces it |
| `UnprocessedItems` persist | 6 attempts in one chunk | `Error` naming the table and counts; earlier chunks stay written | The stream retries the record; the next sync reconciles |
| Throttling or service error | SDK gives up after its own retries | Propagates unchanged | Caller's record fails and is retried |
| Preferences REMOVE event | `decodePreferencesChange` | `{ userId, current: null }` | Sync removes every row |
| NewImage `userId` ≠ `Keys.userId` | `decodePreferencesChange` | `ValidationError` | Only a hand-edited item could cause it |
| `sentAt` outside 1970–9999 | `record` | Written as given; string order or `ttl` may be wrong (D18) | None needed: `sentAt` always comes from `clock.now()` |

## Testing Strategy

### Unit testing approach (`unit` project, no Docker)

- **`DynamoTable`:** each new method's request shape (table name added, input passed through); `update` and `put`
  with and without a condition; `queryPage` sends one request and returns `LastEvaluatedKey`; `batchWrite` chunking
  (0, 1, 25, 26, 51 requests), retry of `UnprocessedItems` (partial, repeated, cleared on the last attempt), the
  backoff delays from a fixed `random`, the throw after 6 attempts, and that an SDK error propagates.
- **Cursor:** encode/decode round trip, every rejection reason, and the owner check, against the same inputs the
  notification contract uses.
- **Keys and mappers:** each table's DATA_MODEL.md §3 example maps both ways; every schema rule has a rejecting case
  (unknown attribute, wrong type, bad `userId`, empty `slotIds`, `slotCount` mismatch, unknown `deliveryStatus`,
  non-integer window hours, bad timestamps); the AP-10 attribute list matches the schema.
- **`DynamoSlotRepository` request shapes:** AP-03's update expression and condition, AP-06's filter, with the
  recording client.
- **`decodePreferencesChange` (Q1):** fixture events for INSERT, MODIFY, REMOVE, missing NewImage, invalid image,
  mismatched `userId`, missing `Keys`; `decodeSlotChange`'s tests unchanged.
- **Infrastructure (`infrastructure/test`):** per-table definition against its fixture, GSI, stream view types,
  TTL, PITR per table, no `TableName`, exact property lists, locked logical IDs for all four tables, retention and
  deletion protection across the four `retainData`/stage combinations, `RequireRetention` control case per table,
  cdk-nag with exactly three DDB3 acknowledgements, the `StatefulTables` prop, the Stateful resource-type list
  (four `GlobalTable`s), and snapshots (Stateful: new tables; App: `S3Key` only).

### Integration testing approach (`integration` project, DynamoDB Local)

Per D11: four files, one table each, created from the fixtures. All four contract suites with `propertyRuns: 25`,
the slot suite with all four patterns. Raw-item checks with `GetCommand` and `PutCommand` on the same client.

### Property-based testing approach

**Property Test Library**: fast-check 5.0.1 (`import * as fc from "fast-check"`), 100 runs unless stated, in
`*.property.test.ts` files next to the example tests, tagged `Feature: 04-persistence-adapters, Property N: <title>`.
Generators reuse `backend/test/unit/domain/arbitraries.ts` and `backend/test/unit/domain/preferences/arbitraries.ts`.
`fc.record` builds null-prototype objects, so expected values are written as plain literals.

### Coverage

Unchanged: the `domain/` threshold still applies, and S04 adds no domain code. Adapters aren't under a threshold.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

Each property names the [requirements.md](./requirements.md) criteria it validates.

### Property 1: Items round trip through their mappers

For any valid `Preferences`, `(CourtDayHour, UserId)` row and `Notification`, `toDomain(toItem(x))` equals `x` in
every observable field, and `toItem(x)` passes its item schema. For preferences this includes window order, an
absent `name` and off-catalogue courts.

**Validates: Requirements 7.2, 7.3, 9.2, 11.2, 11.3**

### Property 2: Cursors round trip and only open the caller's history

For any NotificationHistory key, `startKeyFor(cursorFor(key), owner)` returns the key when `owner` is the key's user
and rejects with `ValidationError` for any other user. For any string that `cursorFor` didn't produce, `startKeyFor`
rejects with `ValidationError` and never throws anything else.

**Validates: Requirements 4.1, 4.2, 4.3, 4.4**

### Property 3: Batch writes apply every request exactly once

For any list of put and delete requests and any scripted sequence of `UnprocessedItems` replies, `batchWrite` sends
no request with more than 25 items, sends each request until it is processed and never again, and resolves exactly
when no chunk exceeds 6 attempts; otherwise it rejects and sends nothing after the failing chunk.

**Validates: Requirements 3.2, 3.3, 3.4**

### Property 4: Preferences stream records decode to what was stored

For any valid `Preferences` `p`, a stream record whose NewImage is the marshalled `toItem(p, at)` decodes to
`{ userId: p.userId, current }` with `current` equal to `p`, for INSERT and MODIFY; a REMOVE with the same keys
decodes to `{ userId: p.userId, current: null }`. (Q1)

**Validates: Requirements 14.1, 14.2**

### Reused properties

S02 Property 7 and S03 Properties 10–13 run unchanged in the contract suites, now against DynamoDB Local with 25
runs each.

### Example-based checks (not properties)

DATA_MODEL.md §3 example items; AP-10 `createdAt` kept and `name` removed; guarded writes leave items unchanged; more
than 25 rows in one `apply`; GSI reads; infrastructure settings, logical IDs, retention and cdk-nag; the dev deploy
evidence.

## Cost

Three on-demand tables with no traffic until S06 and S07: storage of a few KB, inside DynamoDB's always-free 25 GB.
PITR on UserPreferences is billed by table size (a few KB, under $0.01 a month). The GSI adds one write per row
change once S07 writes rows. No requests are added by S04 itself, apart from the dev deploy and one
`npm run trigger:dev` run (14 Better requests). Well under the £5 a month flag.

## Existing files that change

| File | Change | Behaviour |
|---|---|---|
| `adapters/dynamodb/DynamoTable.ts` | add `get`, `update`, `queryPage`, `batchWrite`, options | additive; the worker's `queryAll` and `put` unchanged |
| `adapters/dynamodb/court-availability/DynamoSlotRepository.ts` | add AP-03, AP-06; `implements SlotRepository` | additive; nothing deployed calls them |
| `adapters/dynamodb/court-availability/courtAvailabilityMapper.ts` | use `itemErrors.ts` (D16) | none |
| `adapters/dynamodb/streams/decodeSlotChange.ts` | use `streamImage.ts` (D16, Q1) | none |
| `test/contract/slotRepository.contract.ts` | remove `patterns`, `BaseSlotRepository`, overloads (D14) | test only |
| `test/integration/dynamoSlotRepository.test.ts` | drop `patterns`; AP-03/AP-06 raw-item checks | test only |
| `test/integration/dynamoLocal.ts`, `dynamoLocal.test.ts` | optional stream, GSIs | test only |
| `infrastructure/lib/constructs/DataTables.ts`, `lib/stacks/StatefulStack.ts` | three tables, widened `StatefulTables` | new resources in both Stateful stacks |
| `infrastructure/test/DataTables.test.ts`, `app.test.ts`, snapshots | new tables, locked IDs, type list | test only |

## Conflicts found in the design inputs

| Conflict | Resolution | Status |
|---|---|---|
| DATA_MODEL.md AP-10 `SET` only vs contract R13.3 (a second save without `name` must drop it) | `REMOVE #name` when absent | D5; close-out edit to DATA_MODEL.md AP-10 |
| DATA_MODEL.md AP-04 `ProjectionExpression userId` vs rule 3 (validate every item read) | Read whole items | D6 (Q4); close-out edit to AP-04 |
| S03 design: `decodePreferencesChange` is S07's; plan S04 scope and SOFTWARE_ARCHITECTURE.md §6.3: decoders belong with the stored shape | Build it in S04 | D9 (Q1) |
| DATA_MODEL.md §8 Q3 (PITR on NotificationHistory) open; plan S04 says "PITR on UserPreferences only" | Off | D10 (Q2); close-out answer in §8 |
| Plan S04 "`cdk-reviewer` confirms nothing stateful is replaced"; no such agent exists | Your review of `cdk diff` | D15 |
| `Notification.create` accepts any date; NotificationHistory's sort key needs 4-digit years for string order to be time order | Accept the gap and document it | D18 (Q3); close-out note in DATA_MODEL.md §3.4 |

## Open questions

All seven are resolved: at the design interview the user accepted every recommendation. The design above
assumes those answers; the Recommendation column names the decision that records each one.

| # | Question | Recommendation | Alternatives |
|---|---|---|---|
| Q1 | Build `decodePreferencesChange` in S04 (S03 had it in S07)? | **Yes** (D9). It reuses S04's UserPreferences schema and mapper; S07 only wires it. | Leave it to S07, which then edits an S04 folder and adds the shared stream helper itself. |
| Q2 | PITR: off on NotificationHistory (DATA_MODEL.md §8 Q3), and on for UserPreferences in dev as well as prod? | **Off on NotificationHistory; on for UserPreferences in both stages** (D10). History is a 90-day log; dev PITR costs under a cent and keeps one setting. | (a) PITR on NotificationHistory too (pennies, recoverable history). (b) UserPreferences PITR only when `retainData`. |
| Q3 | Guard `sentAt` years? Beyond 9999, string order stops being time order and AP-07 could return the wrong latest; before 1970, `ttl` would be negative. | **Accept the gap and document it** in DATA_MODEL.md §3.4, since `sentAt` always comes from `clock.now()`. No port change. | Make `record` reject `sentAt` outside 1970–9999 with `ValidationError` in both the adapter and the fake, with a new contract case. That changes the port's documented behaviour, so DATA_MODEL.md is edited first. |
| Q4 | Drop AP-04's `ProjectionExpression userId`? | **Yes** (D6): same read cost, one schema for every read. | Keep the projection and parse a `{ userId }`-only schema for AP-04. |
| Q5 | Remove the slot contract's `patterns` option entirely, not just stop passing it? | **Remove it** (D14), with `BaseSlotRepository` and the overloads. | Keep the option for a future partial adapter; the DynamoDB run just stops passing it. |
| Q6 | Batch retry numbers: 6 attempts, 50 ms base, 1 s cap, full jitter, then throw? | **Yes** (D3). | (a) Fewer attempts (for example 3) and let the stream retry do the rest. (b) Retry until the Lambda's remaining time runs low (needs the context passed in). |
| Q7 | Dev deploy: `TennisDev-Stateful` only, or Stateful and App? | **Both**, in one `cdk deploy TennisDev-Stateful TennisDev-App` that you run after `npm run build` and `npm run verify`. App changes only in bundle code, so dev matches the branch. Evidence: `cdk diff` with no change to CourtAvailability, `describe-table`, `describe-time-to-live` and `describe-continuous-backups` for the three new tables, and one `npm run trigger:dev` with exit 0. | Stateful only, as the plan's "Deploy" line says; dev's Lambdas keep the S03 bundles until S05. |
