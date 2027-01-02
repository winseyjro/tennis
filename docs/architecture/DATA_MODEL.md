# Data model and access patterns

> **Status:** tables and adapters built, and every pattern from AP-01 to AP-13 runs in dev. S02
> (`02-walking-skeleton`) built and deployed the CourtAvailability table (§3.3) with AP-01 and AP-02. S03
> (`03-domain-model`) defined the domain types and ports, tested against in-memory fakes. S04
> (`04-persistence-adapters`) added the UserPreferences, CourtSubscription and NotificationHistory tables (§3.1,
> §3.2, §3.4), deployed to dev on 2026-12-27, and a DynamoDB repository for every pattern from AP-01 to AP-13, each
> passing the same contract tests as its fake on DynamoDB Local (`backend/src/adapters/dynamodb/`). S05
> (`05-court-polling`), deployed to dev on 2026-12-27, made the worker call AP-03 as well, with `dynamodb:UpdateItem`
> added to its grant, and check a court's 7 dates in parallel (§4, Polling).
> S07 (`07-auth-and-preferences-api`), deployed to dev on 2026-12-28, wired AP-09 to AP-11 to three API functions
> behind an HTTP API with a Cognito JWT authorizer, and AP-12 and AP-13 to the subscription-sync function on the
> UserPreferences stream (§4, API and Keeping subscriptions in sync; §5). It set the row cap (§8 Q1).
> S06 (`06-matching-and-notification`), deployed to dev on 2026-12-28, wired AP-04 to the stream handler and AP-05
> to AP-08 to the new notifier, with their IAM grants, added a 30 s batching window to the CourtAvailability stream
> mapping, and kept set equality for "already emailed" (§4, Matching and Notifying; §5; §8 Q7).
> S13 (`13-auth-email-from-domain`), deployed to dev on 2026-12-30, made the notifier a second reader of AP-11 (its
> daily cap of 20 emails), made it write `failed` NotificationHistory items for permanent SES rejections (AP-08), and
> added the dev recipient guard after AP-05 (§3.4, §4 Notifying). No table, key or access pattern was added.
> S14 (`14-welcome-email`), deployed to dev on 2026-12-31, made the subscription sync queue a welcome message on a
> user's first save, and the notifier send it (AP-05, AP-07, AP-06 and, when it lists courts, AP-08), with the send
> interval cut to 150 ms (§4 Keeping subscriptions in sync, Notifying). No table, key or access pattern was added.
> Goes with [`component-architecture.drawio`](./component-architecture.drawio).
> **Last updated:** December 2026 (S14)

This document describes the four DynamoDB tables, every query the system runs against them, and why each one has its
shape. If code and this document disagree, one of them is wrong: fix it, don't work around it.

---

## How this document is organised

DynamoDB tables are designed from the questions the application asks, not from the entities it stores. A relational
schema can be normalised first and queried any way later. A DynamoDB key schema only serves the queries it was built for.
So the order here is:

1. [Entities](#1-entities): what we store, as an ER overview.
2. [Access patterns](#2-access-patterns): every read and write, ranked by frequency. Every key, index and table in
   section 3 has to trace back to a pattern here. If it can't, it shouldn't exist.
3. [Table schemas](#3-table-schemas): keys, indexes, attributes with estimated sizes, example items, table settings, and
   which components may read or write.
4. [Query plans](#4-query-plans): for each pattern, the exact API call, key condition, filter and write guard, with a
   sequence diagram.
5. [Stream fan-out](#5-stream-fan-out): what consumes each table's stream, and how failures are handled.
6. [Decisions and deviations](#6-decisions-and-deviations): where the design departs from the guidance, and why.
7. [Changes from current code](#7-changes-from-current-code), then [open questions](#8-open-questions).

The structure follows AWS's DynamoDB data-modelling guidance:
[First steps for modelling data in DynamoDB](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/bp-modeling-nosql.html)
and the AWS `amazon-dynamodb` design skill (access-pattern list, per-table schema, per-pattern plan, fan-out topology,
deviations).

**Conventions**
- Keys are named for what they hold (`userId`, `courtDayHour`), not `PK`/`SK`.
- Timestamps are ISO 8601 strings in UTC. TTL attributes are Unix epoch **seconds**, because DynamoDB TTL ignores anything else.
- Day of week and hour in subscription keys use **venue local time (Europe/London)**, because that's the time on the
  booking site. `day` is 0 = Sunday … 6 = Saturday. `hourEnd` is exclusive.
- Matching rules (S03 D3–D5), used by both the subscription key (AP-04) and the notifier's filter (AP-06), so the two
  always agree:
  - A slot's day is the weekday of its London calendar date, worked out by calendar arithmetic
    (`LondonDate.dayOfWeek()`). Its hour is the hour of its London wall-clock start time (`SlotId.startHour()`), so a
    `10:30` slot is hour `10`. Neither converts to an instant, so a clock change can't move a slot's day or hour.
  - A window `{ day, hourStart, hourEnd }` holds integers with `0 ≤ hourStart < hourEnd ≤ 24` and matches slots that
    start at `hourStart ≤ hour < hourEnd`. `{ 0, 11, 14 }` matches Sunday 11:00 and 13:30, not 10:00 or 14:00.
    `{ d, 0, 24 }` matches the whole day.
  - A slot matches a user when the user is active, the slot's court is in `courts` (there is no "empty = all"), and a
    window matches it.
- Byte sizes marked *guess* are estimates. Correct them as real data comes in.
- Mermaid diagrams render on GitHub. In Kiro or VS Code, the markdown preview needs a Mermaid extension.

---

## 1. Entities

```mermaid
erDiagram
    COGNITO_USER ||--|| USER_PREFERENCES : "owns (userId = sub)"
    USER_PREFERENCES ||--o{ COURT_SUBSCRIPTION : "expands into one row per court, day, hour"
    COGNITO_USER ||--o{ NOTIFICATION_HISTORY : "receives"
    COURT_CONFIG ||--o{ COURT_AVAILABILITY : "has slots"
    COURT_SUBSCRIPTION }o--o{ COURT_AVAILABILITY : "matched on court, day, hour"

    COGNITO_USER {
        string sub PK "Cognito, not DynamoDB"
        string email
        string name
    }
    USER_PREFERENCES {
        string userId PK
        string email
        string name
        list courts
        list dayTimeWindows
        boolean active
    }
    COURT_SUBSCRIPTION {
        string courtDayHour PK "court#day#hour"
        string userId "sort key"
    }
    NOTIFICATION_HISTORY {
        string userId PK
        string sentAt "sort key"
        list slotIds
        number ttl
    }
    COURT_AVAILABILITY {
        string courtDate PK "court#YYYY-MM-DD"
        string startTime "sort key, HH:mm"
        boolean available
        number spaces
        number cost
        number ttl
    }
    COURT_CONFIG {
        string id "backend/src/domain/courts/courts.ts, not DynamoDB"
    }
```

| Entity | Stored in | Source of truth? |
|---|---|---|
| User identity | Cognito user pool | Yes |
| Preferences | `UserPreferences` | Yes. The only data a user enters. |
| Subscriptions | `CourtSubscription` | No. Derived from preferences and can be rebuilt. |
| Slot availability | `CourtAvailability` | No. A cache of the booking APIs, rebuilt every poll. |
| Notification log | `NotificationHistory` | Yes, for 90 days. Also used to avoid sending the same email twice. |
| Courts | `COURTS` in `backend/src/domain/courts/courts.ts` | Yes. Code, not data. |

---

## 2. Access patterns

Frequencies assume today's scale: 3 Better courts polled (orchestrator Phase 0), 10 users, about 69 runs a day
(every 15 minutes, 07:00–23:45 London time, plus 22:05), and about 15 slots per court per day. All figures are rough guesses, used for ranking,
not for cost. The busiest pattern is a few per second at peak, so every table uses on-demand capacity.

| Rank | ID | Pattern | Caller | API → target | Est. per day | Items × size | Consistency | Authorization scope |
|---|---|---|---|---|---|---|---|---|
| 1 | AP-06 | Get available slots on a court for one date | notifier λ | `Query` → CourtAvailability | ~2,100 | ≤ 30 × 0.3 KB | Eventual | Lambda IAM role |
| 2 | AP-02 | Write a new or changed slot | worker λ | `PutItem` → CourtAvailability | ~2,000 *(guess)* | 1 × 0.3 KB | n/a | Lambda IAM role |
| 3 | AP-01 | Get stored slot state for a court and date | worker λ | `Query` → CourtAvailability | ~1,430 | ≤ 30 × 0.3 KB | Eventual | Lambda IAM role |
| 4 | AP-04 | Find users subscribed to a court, day and hour | stream-handler λ | `Query` → CourtSubscription | ~500 *(guess)* | ≤ users × 0.1 KB | Eventual | Lambda IAM role |
| 5 | AP-03 | Mark a slot unavailable | worker λ | `UpdateItem` → CourtAvailability | ~300 *(guess)* | 1 × 0.3 KB | n/a | Lambda IAM role |
| 6 | AP-05 | Get one user's preferences (engine) | notifier λ | `GetItem` → UserPreferences | ~100 | 1 × 0.5 KB | Eventual | Lambda IAM role |
| 7 | AP-07 | Get a user's most recent notification | notifier λ | `Query` → NotificationHistory | ~100 | 1 × 0.6 KB | Eventual | Lambda IAM role |
| 8 | AP-08 | Record a sent (or, since S13, a permanently rejected) notification | notifier λ | `PutItem` → NotificationHistory | ~100 | 1 × 0.6 KB | n/a | Lambda IAM role |
| 9 | AP-09 | Get my preferences | get-preferences λ | `GetItem` → UserPreferences | ~10 | 1 × 0.5 KB | Eventual | JWT `sub` = `userId` |
| 10 | AP-11 | List my notifications, newest first | list-notifications λ; notifier λ for the daily cap (S13) | `Query` → NotificationHistory | ~10 from the API, plus up to ~100 from the notifier | ≤ 20 × 0.6 KB per page | Eventual | JWT `sub` = `userId` (API); Lambda IAM role (notifier) |
| 11 | AP-10 | Save my preferences | put-preferences λ | `UpdateItem` → UserPreferences | ~5 | 1 × 0.5 KB | n/a | JWT `sub` = `userId` |
| 12 | AP-12 | List a user's subscription rows | subscription-sync λ | `Query` → GSI `SubscriptionsByUser` | ~5 | ≤ row cap × keys only | Eventual (GSI) | Lambda IAM role |
| 13 | AP-13 | Add or remove subscription rows | subscription-sync λ | `BatchWriteItem` → CourtSubscription | ~5 calls | ≤ 25 per batch | n/a | Lambda IAM role |

No application path uses `Scan`. Today the stream handler scans the whole users table on every change. AP-04 replaces that scan.

---

## 3. Table schemas

All four tables share these settings unless stated otherwise:
- On-demand capacity (`PAY_PER_REQUEST`).
- Encryption at rest with the AWS-owned key. That is the DynamoDB default, it costs nothing, and it meets the project's encryption rule.
- They live in `StatefulStack`.
- Access is granted per Lambda with CDK `grant*()` calls. No client reaches DynamoDB directly.

### 3.1 UserPreferences

What each user asked to be notified about. This is the only table holding data a user typed in.

| | |
|---|---|
| Partition key | `userId` (S): the Cognito `sub`, taken from the JWT, never from the request body |
| Sort key | none |
| GSIs | none |
| Stream | `NEW_AND_OLD_IMAGES` → subscription-sync λ |
| TTL | off |
| PITR | **on**, in dev as well as prod. This is the only table that can't be rebuilt. It costs pennies at this size, and one setting keeps dev a faithful test of prod (S04 D10). |
| Removal policy | `RETAIN` |
| Read by | get-preferences λ (AP-09), notifier λ (AP-05) |
| Written by | put-preferences λ only (AP-10) |

| Attribute | Type | Bytes | Source | Notes |
|---|---|---|---|---|
| `userId` | S | 36 | code | Cognito `sub` (UUID) |
| `email` | S | 30 | guess | Copied from the JWT `email` claim on every save, so it follows any verified change in Cognito (`INFRASTRUCTURE.md` §6.2) |
| `name` | S | 20 | guess | Copied from the JWT `name` claim on save. Optional: the user pool doesn't require it (S07 D1), and a save without the claim removes it (AP-10). |
| `courts` | L of S | 70 | guess | 1 to `maxCourts` distinct court IDs, in the order the user gave them, checked against the catalogue in `backend/src/domain/courts/courts.ts` on save (AP-10). "Empty = all courts" is dropped (§8 Q2). A stored item that names a court since removed from the catalogue still loads; it just finds no slots for that court (S03 D6). |
| `dayTimeWindows` | L of M | 140 | guess | One or more `{ day, hourStart, hourEnd }`, sorted by `day`, then `hourStart`. A day can have several windows, as long as no two share an hour: 07–09 with 18–21, or 10–12 with 12–14, is allowed (S03 D9). The row cap bounds the total. |
| `active` | BOOL | 1 | code | `false` pauses notifications and removes subscription rows. Preferences are kept. |
| `createdAt` | S | 24 | code | Set once, with `if_not_exists` |
| `updatedAt` | S | 24 | code | |
| **Total** | | **~0.5 KB** with attribute names | | 1 write unit per save, 1 read unit per read |

```json
{
  "userId": "8c1f2e9a-3b4d-4a6e-9f10-2d7c5b8e1a23",
  "email": "alice@example.com",
  "name": "Alice",
  "courts": ["highbury-tennis", "tufnell-park-tennis"],
  "dayTimeWindows": [
    { "day": 0, "hourStart": 10, "hourEnd": 14 },
    { "day": 6, "hourStart": 10, "hourEnd": 14 }
  ],
  "active": true,
  "createdAt": "2026-12-24T10:00:00.000Z",
  "updatedAt": "2026-12-24T10:00:00.000Z"
}
```

### 3.2 CourtSubscription

An inverted index of preferences: one row for each (court, day of week, hour) a user wants. When a slot opens, the
stream handler builds the key from the slot and reads exactly the users who want it, without touching anyone else.

| | |
|---|---|
| Partition key | `courtDayHour` (S): `{courtId}#{day}#{hour}`, e.g. `highbury-tennis#0#10` (Sunday, 10:00–10:59 starts). Day and hour are decimal with no leading zeros (`highbury-tennis#0#9`, not `#0#09`). Only `CourtDayHour.toString()` writes this format and `CourtDayHour.parse` reads it (`backend/src/domain/preferences/CourtDayHour.ts`). |
| Sort key | `userId` (S) |
| GSI | `SubscriptionsByUser`: PK `userId`, SK `courtDayHour`, projection **KEYS_ONLY** (AP-12 only needs keys) |
| Stream | off |
| TTL | off |
| PITR | off. It can be rebuilt from UserPreferences. |
| Removal policy | `RETAIN` (lives in StatefulStack, but losing it is recoverable) |
| Read by | stream-handler λ (AP-04), subscription-sync λ (AP-12) |
| Written by | subscription-sync λ only (AP-13) |

| Attribute | Type | Bytes | Source | Notes |
|---|---|---|---|---|
| `courtDayHour` | S | 25 | code | |
| `userId` | S | 36 | code | |
| **Total** | | **~80 B** with attribute names | | Each write costs 1 unit on the table plus 1 on the GSI |

Rows per user = courts × distinct (day, hour) pairs the windows cover. The example in 3.1 is 2 courts × 2 days ×
4 hours = **16 rows**, which the S07 dev deploy confirmed (§4, Keeping subscriptions in sync). The upper bound is
the validation cap in AP-10, 50 rows (§8 Q1). A paused user has no rows.

```json
{ "courtDayHour": "highbury-tennis#0#10", "userId": "8c1f2e9a-3b4d-4a6e-9f10-2d7c5b8e1a23" }
```

This is the row that the 10:00 slot on Sunday 2026-12-27 in the §3.3 example looks up.

The partition key is not the user ID. That would break the "partition by the authorization boundary" rule for a
user-facing table. It's acceptable here because this table has no client path at all (see §6).

### 3.3 CourtAvailability

The last known state of every slot, so the worker can detect changes and the notifier can list what's open.

| | |
|---|---|
| Partition key | `courtDate` (S): `{courtId}#{YYYY-MM-DD}` (venue local date) |
| Sort key | `startTime` (S): `HH:mm` |
| GSIs | none. Every read already knows the court and date. |
| Stream | `NEW_AND_OLD_IMAGES` → stream-handler λ |
| TTL | `ttl` = slot date + 7 days (code currently uses 30) |
| PITR | off. The next poll rebuilds it. |
| Removal policy | `RETAIN`. Recreating the table would change the stream ARN and orphan the event source mapping. |
| Read by | worker λ (AP-01), notifier λ (AP-06) |
| Written by | worker λ only (AP-02, AP-03) |

| Attribute | Type | Bytes | Source | Notes |
|---|---|---|---|---|
| `courtDate` | S | 30 | code | |
| `startTime` | S | 5 | code | |
| `courtId` | S | 20 | code | Also in the key. Kept because the stream handler and notifier read it without parsing. |
| `date` | S | 10 | code | Same reason |
| `available` | BOOL | 1 | code | |
| `spaces` | N | 3 | code | |
| `cost` | N | 4 | code | Pounds, for example `12.85` |
| `bookingUrl` | S | 120 | guess | Used in the email |
| `ttl` | N | 8 | code | Epoch seconds |
| `updatedAt` | S | 24 | code | |
| **Total** | | **~0.3 KB** with attribute names | | Legacy fields `endTime`, `costPence`, `lastSeen`, `checkRunId` are dropped (§7) |

A partition holds one court-day: about 15–30 items, about 9 KB at most. One Query reads the whole day for about 1–3 read units.

```json
{
  "courtDate": "highbury-tennis#2026-12-27",
  "startTime": "10:00",
  "courtId": "highbury-tennis",
  "date": "2026-12-27",
  "available": true,
  "spaces": 2,
  "cost": 12.85,
  "bookingUrl": "https://bookings.better.org.uk/location/islington-tennis-centre/highbury-tennis/2026-12-27/by-time",
  "ttl": 1798934400,
  "updatedAt": "2026-12-24T10:15:03.000Z"
}
```

### 3.4 NotificationHistory

A per-user log of sent emails, and since S13 of emails SES refused for good. It has two real read patterns: the
user's history page (AP-11), and the notifier's "did I already send this exact set?" check (AP-07). Since S13 the
notifier also reads AP-11 for its daily cap. Without a read pattern, a notification table wouldn't be worth its write cost.

| | |
|---|---|
| Partition key | `userId` (S) |
| Sort key | `sentAt` (S): ISO 8601 in exactly the `toISOString` form, so sorting by string sorts by time (see the range note below) |
| GSIs | none |
| Stream | off |
| TTL | `ttl` = ⌊`sentAt` in epoch seconds⌋ + 90 days |
| PITR | off. It's a 90-day log that expires anyway (§8 Q3). |
| Removal policy | `RETAIN` |
| Read by | list-notifications λ (AP-11), notifier λ (AP-07, and AP-11 since S13) |
| Written by | notifier λ only (AP-08) |

| Attribute | Type | Bytes | Source | Notes |
|---|---|---|---|---|
| `userId` | S | 36 | code | |
| `sentAt` | S | 24 | code | |
| `slotIds` | L of S | 350 | guess | Sorted `{courtId}#{date}#{startTime}` values, about 10 per email. Replaces `lastNotifiedSlots` on the user record. |
| `slotCount` | N | 2 | code | |
| `deliveryStatus` | S | 6 | code | `sent` \| `failed` \| `bounced`. The notifier writes `sent`, and since S13 `failed` for a permanent SES rejection (AP-08); nothing writes `bounced` yet. |
| `sesMessageId` | S | 60 | code | Absent on a `failed` item |
| `ttl` | N | 8 | code | |
| **Total** | | **~0.6 KB** with attribute names | | |

```json
{
  "userId": "8c1f2e9a-3b4d-4a6e-9f10-2d7c5b8e1a23",
  "sentAt": "2026-12-24T10:15:09.412Z",
  "slotIds": ["highbury-tennis#2026-12-27#10:00", "highbury-tennis#2026-12-27#11:00"],
  "slotCount": 2,
  "deliveryStatus": "sent",
  "sesMessageId": "0102018d-example",
  "ttl": 1805883309
}
```

**`sentAt` range.** String order matches time order only for years 1970 to 9999. From year 10000, `toISOString`
writes `+010000-…`, which sorts before `2026-…`, so AP-07 could return the wrong "latest" notification. Before about
October 1969, `ttl` is negative and the item schema rejects it on read. Nothing guards against either case, because
`sentAt` always comes from `clock.now()`, and a guard would change the port's documented behaviour and the fake for
dates that can't occur (S04 D18). The adapter's property tests draw `sentAt` from 1970 to 9999.

---

## 4. Query plans

The patterns follow the order the system runs them: polling, matching, notifying, then the API. The diagrams show
only the DynamoDB calls plus the step either side of them.

### Polling: worker λ

As built in S05 (`CheckCourtAvailability`). The worker handles one SQS message per court, `{ courtId }`. It first
skips a message SQS sent more than 15 minutes earlier (`court check skipped`), because the next run has already queued
that court again. It then checks 7 London dates, today and the next 6, worked out from one clock read, and runs all 7
at once: every date's fetch starts before any finishes, so a check takes about as long as its slowest date. Each date
runs its own steps in order: fetch the open slots from Better, run AP-01, diff stored against fetched
(`SlotChangeDetector`), then run AP-02 for each new or changed slot and AP-03 for each stored open slot that the fetch
no longer lists. A date's AP-02 and AP-03 calls run together.

One failed date doesn't stop the others. A date that fails at the fetch, at AP-01 or at the diff makes no write. A
date whose write fails still makes every other write its diff lists. Once every date has finished, the use case
throws `CourtCheckError`, which names each failed date with its first error and carries the counts of the work that
succeeded. The SQS record then fails and is retried, and after its 5th failed receive it moves to the court-check DLQ.
Retrying the whole court is safe: AP-02 rewrites the same state, and AP-03's guard turns a repeated close into a no-op.
When every date succeeds, the worker logs `court checked` with `slotsFetched`, `slotsWritten` and `slotsClosed`, summed
over the dates checked (6 before the 22:00 run, 7 from it, S19).

#### AP-01 Get stored slot state for a court and date

```
Query  CourtAvailability
  KeyConditionExpression  courtDate = :courtDate          :courtDate = "highbury-tennis#2026-12-27"
```
Bounded by design: one court-day, at most about 30 items, never more than one page. Each date reads after its own
fetch, so the diff compares against the freshest stored state.

```mermaid
sequenceDiagram
    participant Q as court-check queue
    participant W as worker λ
    participant API as Better API
    participant CA as CourtAvailability
    Q->>W: message { courtId }
    Note over W: skip if sent more than 15 min ago<br/>dates = today … today + 5, plus today + 6 from the 22:00 run (S19), from one clock read
    par each date checked (6, or 7 from 22:00; all fetches start together)
        W->>API: GET slots for court and date
        API-->>W: open slots (422 date error → none)
        W->>CA: Query courtDate = highbury-tennis#2026-12-27 (AP-01)
        CA-->>W: stored slots for that court-day
        Note over W: diff stored vs fetched<br/>new or changed → AP-02<br/>stored open, not fetched → AP-03<br/>unchanged → no write
        par every write the diff lists
            W->>CA: PutItem (AP-02)
            W->>CA: UpdateItem (AP-03)
        end
    end
    Note over W: every date succeeded → "court checked"<br/>any date failed → CourtCheckError, record retried
```

#### AP-02 Write a new or changed slot

```
PutItem  CourtAvailability
  Item  { courtDate, startTime, courtId, date, available: true, spaces, cost, bookingUrl, ttl, updatedAt }
```
Only called when the slot is new or `available`, `spaces` or `cost` differ from AP-01. Skipping unchanged slots matters:
an unchanged slot written with a fresh `updatedAt` still produces a stream record, so the current code invokes the
stream handler for every slot on every run. A new slot creates an INSERT record. A slot that reopens creates a MODIFY
from `false` to `true`. Both trigger AP-04.

```mermaid
sequenceDiagram
    participant W as worker λ
    participant CA as CourtAvailability
    participant S as CourtAvailability stream
    W->>CA: PutItem slot, available = true
    CA-->>W: OK
    CA--)S: INSERT (new slot) or MODIFY (changed)
    Note over S: delivered to stream-handler λ (AP-04)
```

#### AP-03 Mark a slot unavailable

```
UpdateItem  CourtAvailability
  Key                        { courtDate, startTime }                    from the slot's SlotId
  UpdateExpression           SET available = :false, updatedAt = :now
  ConditionExpression        attribute_exists(courtDate) AND available = :true
  ExpressionAttributeValues  { ":false": false, ":now": <at, ISO 8601>, ":true": true }
```
As built: S04's `DynamoSlotRepository.close(slotId, at)` sends this, and S05's worker calls it. Only `available` and
`updatedAt` change. The other attributes, `ttl` included, keep their values, just as `CourtSlot.close()` keeps a
slot's spaces, cost and booking URL, so the stored item and the domain value stay the same state (S03 D14). The condition
stops two things. Without `attribute_exists`, an update to a slot that TTL has just deleted would silently create a
new item. Without `available = :true`, a slot that's already closed would get a pointless write and a fresh
`updatedAt`. `DynamoTable.update` turns `ConditionalCheckFailedException` into a `false` result with nothing written,
because a failed guard is a result, not an exception (SOFTWARE_ARCHITECTURE.md §6.2 rule 4). Any other error rejects.
A failed condition still consumes a write unit.

The worker calls `close` once for each slot in the diff's `toClose` list: a stored open slot whose `SlotId` the
date's fetch doesn't include. `at` is the date's write time, one `clock.now()` read that the date's AP-02 calls share,
so all of a date's writes carry the same `updatedAt`. The closes run alongside the saves under `Promise.allSettled`.
`slotsClosed` counts the calls that resolved `true`. A call that resolves `false` found the slot already closed or
gone, for example because another check of the same court closed it first, and counts as neither a close nor an
error. A call that rejects fails its date.

An empty answer closes the whole date (S05 D20). Better's 422 date error arrives as no slots, the same as a date that
Better lists nothing for, so every stored open slot of that date is closed. Unreleased dates have no stored slots, so
in practice this happens only when Better genuinely lists nothing. If the slots reopen, AP-02 writes them back as a
MODIFY from `false` to `true`, which reaches AP-04, and S06's AP-07 check stops a repeat email for an unchanged set.

```mermaid
sequenceDiagram
    participant W as worker λ
    participant CA as CourtAvailability
    participant S as CourtAvailability stream
    W->>CA: UpdateItem SET available = false, updatedAt = at<br/>IF exists AND available = true
    alt slot was open
        CA-->>W: OK, close resolves true (counted in slotsClosed)
        CA--)S: MODIFY true → false, dropped by the source filter
    else already closed, or deleted by TTL
        CA-->>W: ConditionalCheckFailed, close resolves false, nothing written
    end
```

### Matching: stream-handler λ

#### AP-04 Find users subscribed to a court, day and hour

```
Query  CourtSubscription
  KeyConditionExpression  courtDayHour = :key             :key = "highbury-tennis#0#10"
  (paginate on LastEvaluatedKey)
```
The query reads whole items, with no `ProjectionExpression` (S04 D6). An item is two attributes of about 80 bytes,
and DynamoDB charges a read by the size of the items it reads, not the size of the projection, so projecting `userId`
would save nothing. Reading whole items lets the item schema check every row read (SOFTWARE_ARCHITECTURE.md §6.2
rule 3).

The key comes from the slot: `courtId`, the day of week of `date` (0 = Sunday), and the hour of `startTime`. A slot at
`10:30` maps to hour `10`. `CourtDayHour.fromSlot` builds it with the same day and hour rules the notifier matches
with (Conventions), so a user is queued exactly when the notifier would match the slot. One Query per distinct key in
the batch replaces today's full scan of the users table: a 10:00 and a 10:30 opening on the same court-day share one.
Its cost grows with the number of users who want that hour, not with the total number of users. The handler collects
unique user IDs across the batch and sends one SQS message per user.

As built in S06 (`createStreamHandler`, `FindSubscribersForOpenedSlots`). The handler decodes every record of the
batch with `decodeSlotChange` and logs `slot opened` for each opening: a new open slot, or a slot going from closed
to open (`SlotChange.opensSlot()`). An open slot whose `spaces` or cost changed isn't an opening. When at least one
record opens a slot, the use case runs once with every decoded change. It builds one key per distinct
`CourtDayHour.fromSlot`, runs the queries together under `Promise.all`, de-duplicates the user IDs by value, and
enqueues them through `SqsUserNotificationQueue`: one `{"userId":"…"}` message per user, built through the
`UserNotificationMessage` schema, in `SendMessageBatch` calls of at most 10. If no user comes back, nothing is sent.
The handler then logs `subscribers queued` with `slotsOpened`, `keysQueried` and `usersQueued`. A batch that opens
nothing makes no query and logs no `subscribers queued` line (S06 D14).

- **Failures.** A record that fails to decode is logged as `slot change undecodable` (event ID, sequence number, and
  the error's name and message) and reported in `batchItemFailures`, and the batch's other records still run. If a
  query fails, the use case rejects before the enqueue, so no user is queued from a partial result. If a query or
  the enqueue fails, the handler logs `subscribers lookup failed` and fails every decoded record, so the mapping
  retries and bisects the batch (§5, S06 D15). When SQS rejects some entries, the adapter still sends the remaining
  batches, then throws one error naming each rejected user. A retried batch can queue a user twice, and AP-07 drops
  the repeat.
- **One batch per run (S06 D4).** The mapping waits up to 30 s to fill a batch, and one run's writes usually land
  within that, so each subscriber is queued once per run. A court whose check finishes more than 30 s after the first
  write, a retried batch, or records on different stream shards can still split a run and queue a user twice. When
  the notifier handles the two messages one after the other, AP-07 drops the second. When two notifier invocations
  handle them at the same moment, both can read "no email yet" and both send, so expect an occasional second email
  (S06 design, Risks).
- **Permissions.** `dynamodb:Query` on the CourtSubscription table ARN only, with no `index/` resource, and
  `sqs:SendMessage` on the user-notification queue.

The S06 dev deploy confirmed this on 2026-12-28 (S06 task 15.8): a controlled reopening of `tennis-court-outdoor`
on Saturday 2027-01-02 at 14:00 logged one `slot opened` line and queued the one test user subscribed to
`tennis-court-outdoor#6#14`.

```mermaid
sequenceDiagram
    participant S as CourtAvailability stream
    participant H as stream-handler λ
    participant CS as CourtSubscription
    participant UQ as user-notification queue
    S->>H: batch of records, up to 100 or 30 s<br/>pre-filtered at source: INSERT/MODIFY with NewImage.available = true
    Note over H: keep records where the slot is new, or OldImage.available = false<br/>key = courtId # dayOfWeek(date) # hour(startTime)
    alt no record opens a slot
        Note over H: no query, no "subscribers queued" line
    else at least one opening
        par each distinct key in the batch
            H->>CS: Query courtDayHour = highbury-tennis#0#10
            CS-->>H: userIds subscribed to that hour
        end
        Note over H: de-duplicate userIds across the batch
        H->>UQ: SendMessageBatch { userId }, at most 10 per call
        Note over H: "subscribers queued" { slotsOpened, keysQueried, usersQueued }
    end
```

### Notifying: notifier λ

For each `{ userId }` message, the notifier runs AP-05, then AP-06 for each of the user's courts, then AP-07, and
since S13 AP-11 for the daily cap. It sends an email only if the set of matching slots differs from the last email
and the user is under the cap, and then runs AP-08. The notifier treats the
user's **current preferences** as the truth. If a subscription row is stale (see AP-12), the user gets queued but no
slots match, so no email goes out.

**The welcome (S14).** A message with `kind: "welcome"` runs `SendWelcomeEmail` instead of `NotifyUser`: AP-05 (skip
`no-preferences` or `inactive`), the dev recipient guard (`recipient-not-allowed`), then AP-07, skipping
`already-emailed` if the user has any notification at all, so it is sent once, before any alert. It then runs AP-06
for each court and date with the same matching as alerts, and drops slots on today's London date that start at or
before the current London time. The AP-11 daily cap isn't read, because a user with no notifications can't be over it.
**When it is and isn't recorded:** a welcome that lists courts is sent and then recorded with AP-08 as a normal `sent`
notification, so it shows in History and AP-07 won't email the same set again. A welcome with no courts is sent and
**not** recorded (`Notification` needs at least one slot, and History lists slots), so a rare repeat is possible
(S14 D11). A permanent rejection records a `failed` notification only when courts were listed. Log lines:
`welcome sent` (`userId`, `slotCount`, `sesMessageId`), `welcome skipped` (`reason`), `welcome rejected`.
**The saved email (S19).** A message with `kind: "saved"` runs `SendSavedEmail`: AP-05 (skip `no-preferences` or `inactive`), the
recipient guard (`recipient-not-allowed`), then AP-06 per court and date through the same `currentOpenSlots` step as the
welcome, and sends the courts free now or a "none free" form. It reads no NotificationHistory item (no AP-07, no AP-11 daily cap), and like the welcome it writes one (AP-08) after the send when
it lists courts: `sent`, or `failed` after a permanent rejection. The no-courts form writes none. So a saved email with courts shows in History and Home's
alert count and counts towards the cap, and AP-07 then skips an alert for the same slot set. Log lines: `saved email sent`
(`userId`, `slotCount`, `sesMessageId`), `saved email skipped` (`reason`), `saved email rejected`, and `notification not recorded` (warn) when a saved email with courts wasn't stored.
As built in S06 (`createNotifierHandler`, `NotifyUser`). The notifier reads the user-notification queue in batches
of up to 10, with at most 2 invocations at once. Within a batch it handles the records one after another (S06 D16),
so a second message for the same user sees the first one's AP-08 write. It parses each body with
`UserNotificationMessage` and `UserId.of`, then runs the use case. Each record ends in one log line:

| Outcome | Log line | Reads and writes |
|---|---|---|
| Sent | `user notified` (info): `userId`, `slotCount`, `sesMessageId` | AP-05, AP-06, AP-07, AP-11 (since S13), SES, AP-08 |
| No item | `notification skipped`, reason `no-preferences` | AP-05 |
| Paused | `notification skipped`, reason `inactive` | AP-05 |
| Nothing matches | `notification skipped`, reason `no-matching-slots` | AP-05, AP-06 |
| Same set as the last email | `notification skipped`, reason `already-notified`, with `slotCount` | AP-05, AP-06, AP-07 |
| Dev address not on the allow-list (S13) | `notification skipped`, reason `recipient-not-allowed`, `slotCount` 0 | AP-05 |
| 20 `sent` in the last 24 hours (S13) | `notification skipped`, reason `daily-cap`, with `slotCount` | AP-05, AP-06, AP-07, AP-11 |
| SES refused the email for good (S13) | `notification rejected` (warn): `userId`, `slotCount`, the redacted `error`; the record succeeds | AP-05, AP-06, AP-07, AP-11, SES, AP-08 (`failed`) |
| Any other error | `notification failed` (error): SQS `messageId`, `userId` once parsed, the error's name and message | the record fails |

A failed record comes back after the queue's 180 s visibility timeout, and after its 5th receive SQS moves it to the
user-notification DLQ. No log line holds an email address, a name or a message body. The notifier's role allows
`dynamodb:GetItem` on UserPreferences, `dynamodb:Query` on CourtAvailability, and `dynamodb:Query` and
`dynamodb:PutItem` on NotificationHistory, and nothing else on any table, so it can't write preferences or slots.
S13's AP-11 read is a `Query`, so it needed no new action.

The dev recipient guard (S13) runs straight after AP-05: when the notifier has an `ALLOWED_RECIPIENTS` list (dev only)
and the preferences' email, in lower case, isn't on it, the notifier skips with `recipient-not-allowed` before any
slot read, so a blocked user costs one read.

#### AP-05 Get one user's preferences

```
GetItem  UserPreferences
  Key  { userId }
```
Stop if the item is missing or `active = false`. Pausing also removes the user's subscription rows, so this is a second check.

As built: `DynamoPreferencesRepository.get`, eventually consistent, and always the first read, so a missing or paused
user costs one read and no slot query.

#### AP-06 Get available slots on a court for one date

```
Query  CourtAvailability                                  (one per court × next 7 dates, in parallel; alerts read 7 days of stored slots)
  KeyConditionExpression  courtDate = :courtDate
  FilterExpression        available = :true
```
Then the code drops slots outside the user's `dayTimeWindows`. A `FilterExpression` is still billed for every item it
reads. Here that's fine, because a partition is a single court-day of under 10 KB, so a GSI on `available` would cost
more in writes than it saves in reads (§6).

As built: `DynamoSlotRepository.listOpenForCourtDay`, which follows `LastEvaluatedKey`, though a court-day fits in
one page. The dates are London today and the next 6, worked out from one clock read
(`LondonDate.today(now).next(7)`), the same week the worker checks, so at 00:30 London in summer time the week
starts on the London date, not the UTC one (§7). Every court in the preferences is read, including one since removed
from the catalogue, because its stored slots are still real (S03 D6). All courts × dates queries run together under
`Promise.all`: at most 21 with today's 3 catalogue courts. `Preferences.wants` then keeps the slots on a wanted
court whose day and start hour fall in a window, the same rules AP-04's key uses (Conventions). If nothing matches,
the notifier stops there, with no AP-07 or AP-08 call.

```mermaid
sequenceDiagram
    participant UQ as user-notification queue
    participant N as notifier λ
    participant UP as UserPreferences
    participant CA as CourtAvailability
    UQ->>N: message { userId }
    N->>UP: GetItem userId (AP-05)
    UP-->>N: courts, dayTimeWindows, active, email, name
    alt missing or active = false
        Note over N: stop
    else active
        par each court × next 7 dates
            N->>CA: Query courtDate = court#date<br/>Filter available = true
            CA-->>N: open slots for that court-day
        end
        Note over N: keep slots inside dayTimeWindows<br/>→ AP-07
    end
```

#### AP-07 Get a user's most recent notification

```
Query  NotificationHistory
  KeyConditionExpression  userId = :userId
  ScanIndexForward        false
  Limit                   1
```
If the latest `slotIds` holds the same set of IDs as the slots found in AP-06, skip the email
(`Notification.coversSameSlotsAs`: set equality, ignoring order). This also covers SQS delivering the same message
twice. It replaces `lastNotifiedSlots` on UserPreferences, so the notifier never writes to that table. Known gap,
kept by S06: a slot that is emailed, then booked, then freed again isn't emailed a second time (§8 Q7).

As built: `DynamoNotificationRepository.latestFor`, one page of 1 item, eventually consistent. Only the latest
notification counts, so a set that matches an older email but not the latest one is sent. A skip logs
`notification skipped` with reason `already-notified` and the matching `slotCount`. The S06 dev deploy showed the
skip on 2026-12-28 (S06 task 15.9): repeating the controlled reopening from AP-04 two minutes after the email logged
`notification skipped` with reason `already-notified` and `slotCount` 1 at 22:00:15.806Z, no second email went out,
and NotificationHistory still held one item.

Since S13 a latest notification with `deliveryStatus` `failed` counts the same way: an address SES refused isn't
tried again until its matching set changes.

**The daily cap (S13).** Straight after AP-07 passes, and only then, the notifier reads AP-11 (below) with a page limit
of 20 (`DAILY_EMAIL_CAP`). If all 20 items are `sent` with `sentAt` inside the last 24 hours, it skips with
`daily-cap`, records nothing and sends nothing; the user gets the next set once the window allows. Users skipped
earlier cost no extra read. Only `sent` counts, so a `failed` item among the newest 20 lets a send through, and the
worst case is 39 emails in 24 hours (19 sent, a rejection, then 20 more; S13 D13).

#### AP-08 Record a sent notification

```
PutItem  NotificationHistory
  Item                 { userId, sentAt, slotIds, slotCount, deliveryStatus, sesMessageId, ttl }
  ConditionExpression  attribute_not_exists(sentAt)
```
Written after SES accepts the email, with `slotIds` sorted by string. If the Lambda crashes between `SendEmail` and
this write, a retry sends the email again. That's an accepted, rare duplicate, not worth a two-phase protocol. A
failed condition means the user already has a notification with that `sentAt`: `NotificationRepository.record`
returns `false` and writes nothing, rather than throwing (SOFTWARE_ARCHITECTURE.md §6.2 rule 4, S03 D12).

As built in S06. `NotifyUser` sends first, then builds the item with `Notification.create`: `sentAt` from the clock,
the matching slot IDs, `deliveryStatus` `sent` and the SES message ID. The S04 mapper, unchanged, sorts `slotIds`
and sets `slotCount` and a `ttl` 90 days after `sentAt` in whole seconds (§3.4). The email goes through
`PacedEmailSender`, which starts each send at least 150 ms after the previous one from the same container (S14 Q8,
amending S06 R6.12's 1,000 ms for the sandbox's 1 email a second), so that the notifier's 2 concurrent invocations
stay under the 14 a second granted with production access (2 × 1,000 / 150 ≈ 13.3), and then `SesEmailSender` (SESv2 `SendEmail` with the configuration set).

- **A failed send** makes no AP-08 call and fails the record, so SQS redelivers it and the retry sends again instead
  of skipping.
- **A false result** logs `notification not recorded` at warn level with the user ID and the SES message ID, and the
  record still succeeds, because the email has gone (S06 R6.9).
- **`deliveryStatus`** was always `sent` until S13. Bounces and complaints go from the configuration set to the ops
  topic (INFRASTRUCTURE.md §6.5), not back to this table, so nothing writes `bounced` yet.
- **A `failed` item (S13 D12)** is written when SES refuses the email for good: the SDK error is named
  `MessageRejected`, which the SES adapter turns into `PermanentEmailRejection`. The item has `sentAt` from the clock,
  the matched slot IDs, `deliveryStatus` `failed` and no `sesMessageId`, through the same `PutItem` and condition. The
  notifier logs `notification rejected` and the SQS record succeeds, so the email isn't retried; AP-07 then skips the
  same set. If this write throws, the record fails and SQS retries it, so the email is attempted again. Every other
  send error (throttling, a paused or suspended account, access denied) still writes nothing and fails the record, as
  above. An address on the account's suppression list isn't refused: SES accepts the email and reports a bounce, so
  the item is `sent`. `GET /me/notifications` returns `failed` items with their `deliveryStatus`. No `failed` item has
  been written in dev yet.

The S06 dev deploy wrote one item on 2026-12-28 (S06 task 15.8). After the sandbox-recipient grant was deployed, the
message's first receive failed with `AccessDenied`, because the IAM change hadn't propagated yet, and wrote no item.
SQS redelivered the message after the 180 s visibility timeout, and the notifier logged `user notified` at
21:58:15.806Z with `slotCount` 1.
NotificationHistory then held exactly one item for the test user: `sentAt` `2026-12-28T21:58:15.793Z`, `slotCount` 1,
`deliveryStatus` `sent`, and the SES message ID from the log line. The user received one email listing the 14:00
slot.

```mermaid
sequenceDiagram
    participant N as notifier λ
    participant NH as NotificationHistory
    participant SES as SES
    N->>NH: Query userId, newest first, Limit 1 (AP-07)
    NH-->>N: last notification (or none)
    alt same slotIds as last time
        Note over N: skip, "notification skipped" already-notified
    else slots changed
        N->>NH: Query userId, newest first, Limit 20 (AP-11, S13 daily cap)
        NH-->>N: up to 20 notifications
        opt all 20 sent within 24 hours
            Note over N: skip, "notification skipped" daily-cap, stop
        end
        Note over N: wait until ≥ 150 ms after the previous send started
        N->>SES: SendEmail
        alt MessageRejected (S13)
            SES-->>N: permanent rejection
            N->>NH: PutItem { ..., deliveryStatus failed, no sesMessageId } (AP-08)
            Note over N: "notification rejected", record succeeds
        else any other error
            SES-->>N: error → no AP-08, record fails, SQS retries
        else accepted
            SES-->>N: MessageId
            N->>NH: PutItem { userId, sentAt, slotIds, slotCount, deliveryStatus, sesMessageId, ttl }<br/>IF attribute_not_exists(sentAt) (AP-08)
            Note over N: "user notified"
        end
    end
```

### API: user-facing λs

Each API handler reads `userId` from `event.requestContext.authorizer.jwt.claims.sub` and uses it as the partition key.
No request parameter can name another user's partition.

As built in S07. Each route has its own Lambda with one IAM action on one table: `GetItem` on UserPreferences for
AP-09, `UpdateItem` on UserPreferences for AP-10, and `Query` on NotificationHistory for AP-11. The HTTP API's JWT
authorizer checks the token's signature, issuer, audience and expiry. A missing, expired or foreign token gets API
Gateway's own 401 `{"message":"Unauthorized"}` before any Lambda runs, and a request over the stage throttle
(2 requests a second, burst 10) gets 429. The handler then reads the claims in one place
(`entrypoints/shared/auth.ts`): the token must be an ID token (`token_use` = `id`), `sub` a lowercase UUID and
`email` a non-empty string, or the handler answers 401 with a fixed reason, for example
`{"message":"an ID token is required"}` for an access token. Errors map the same way on every route
(`entrypoints/shared/httpErrors.ts`): `ValidationError` → 400 `{ message, details }`, `NotFoundError` → 404
`{ message }`, and anything else → 500 `{"message":"Internal server error"}`. Every body is JSON, and every request
and response shape is a schema in `packages/api-contracts`.

| Route | Pattern | Success | Refusals from the handler |
|---|---|---|---|
| `GET /me/preferences` | AP-09 | 200 | 404 never saved; 401 |
| `PUT /me/preferences` | AP-10 | 200 | 400 body not JSON, schema failure or `Preferences.create` failure; 401; 403 `email_verified` not true |
| `GET /me/notifications` | AP-11 | 200, at most 20 items, newest first | 400 cursor length or invalid cursor; 401 |

Every route can also answer 500, and API Gateway's 401 and 429 as above.

#### AP-09 Get my preferences

```
GetItem  UserPreferences
  Key  { userId: <jwt sub> }
```
As built: `GetPreferences` returns the stored preferences, paused ones included, and the handler answers 200 with
the stored email, the name when there is one, the courts and windows in stored order, and `active`. A user who has
never saved gets 404 `{"message":"No preferences saved for user <sub>"}`, because the use case throws
`NotFoundError` rather than returning null.

```mermaid
sequenceDiagram
    participant B as Browser
    participant G as HTTP API (JWT authorizer)
    participant L as get-preferences λ
    participant UP as UserPreferences
    B->>G: GET /me/preferences + JWT
    G->>L: claims.sub
    L->>UP: GetItem userId = sub
    UP-->>L: item or nothing
    L-->>B: 200 preferences, or 404
```

#### AP-10 Save my preferences

```
UpdateItem  UserPreferences
  Key                       { userId: <jwt sub> }
  UpdateExpression          SET #email = :email, [#name = :name,]               #name only when name is set
                                #courts = :courts, #dayTimeWindows = :dayTimeWindows, #active = :active,
                                #createdAt = if_not_exists(#createdAt, :updatedAt), #updatedAt = :updatedAt
                            [REMOVE #name]                                      only when name is undefined
  ExpressionAttributeNames  { "#email": "email", "#name": "name", … }           every attribute except userId
```
This is an upsert, because the first save creates the item, so there's no condition at all. Three details of the
built expression (S04 D5, `DynamoPreferencesRepository.ts`):
- Every attribute goes through `ExpressionAttributeNames`, because `name` is a DynamoDB
  [reserved word](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/ReservedWords.html). Aliasing all
  of them means the code needs no reserved-word list.
- `createdAt` keeps the first save's time through `if_not_exists`. It reuses `:updatedAt`, which holds the same
  instant on every save, because DynamoDB rejects a value placeholder the expression doesn't use.
- When the user has no `name`, the update removes it. A `SET` alone would keep the previous save's `name`, and a save
  must replace every field, as the fake does.

`email` and `name` come from JWT claims, not the body. Validation happens before the write, since this is the trust boundary
(`Preferences.create`, which reports every problem at once): at least one court and one window; court IDs in the
catalogue (`backend/src/domain/courts/courts.ts`), with no repeats and at most `maxCourts`; integers with
`0 ≤ day ≤ 6` and `0 ≤ hourStart < hourEnd ≤ 24`; no two windows on the same day sharing an hour; and courts ×
distinct (day, hour) pairs no more than the row cap (`maxSubscriptionRows`). Saving the same body twice gives the same result, so this route needs no idempotency-key table (§6). The
subscription rows update asynchronously, a few seconds later, through the stream (AP-12 and AP-13).

As built (S07). `composition/savePreferences.ts` gives `SavePreferences` the catalogue `COURTS`, `maxCourts` 10
and `maxSubscriptionRows` 50, the values in `backend/src/config/preferencePolicy.ts` (§8 Q1). The handler checks, in
this order, and stops at the first failure without any repository call:
1. The identity, as for every route (401).
2. `email_verified` must be `true` or `"true"`, or the answer is 403 `{"message":"email address not verified"}`.
   The email is copied into the item the notifier sends to, so only a verified address is saved. Only this route
   checks it.
3. The body must parse as JSON, or the answer is 400 `Invalid request body` with the detail
   `body must be a JSON object`.
4. The body must pass the `PreferencesBody` schema (no unknown keys, and bounded lengths), or the answer is 400
   `Invalid request body` with one detail per failing field.
5. `Preferences.create` must accept it, or the answer is 400 `Invalid preferences for user <sub>` with every
   problem it found, for example `courts × hours gives 51 subscription rows, more than the cap of 50`.

A saved body gets 200 with the saved preferences: the courts in the order given and the windows sorted by `day`,
then `hourStart`. The handler logs `preferences saved` with the user ID, the number of courts and windows, and
`active`. No log line holds the email, the name or the body.

```mermaid
sequenceDiagram
    participant B as Browser
    participant G as HTTP API (JWT authorizer)
    participant L as put-preferences λ
    participant UP as UserPreferences
    participant S as UserPreferences stream
    B->>G: PUT /me/preferences + JWT
    G->>L: claims.sub, email, name, email_verified + body
    Note over L: ID token? email_verified?<br/>JSON, PreferencesBody schema<br/>Preferences.create: courts, windows, row cap 50
    alt not an ID token, or bad claims
        L-->>B: 401
    else email not verified
        L-->>B: 403
    else invalid body or preferences
        L-->>B: 400 with reasons
    else valid
        L->>UP: UpdateItem userId = sub SET ...
        UP-->>L: OK
        L-->>B: 200 saved preferences
        UP--)S: INSERT or MODIFY → subscription-sync λ
    end
```

#### AP-11 List my notifications, newest first

```
Query  NotificationHistory
  KeyConditionExpression  userId = :sub
  ScanIndexForward        false
  Limit                   20
  ExclusiveStartKey       <cursor from previous page, if any>
```
The API returns `LastEvaluatedKey` as an opaque cursor. The 90-day TTL keeps the partition small, but the query is
paged anyway, so a heavy user can't produce an unbounded response.

**Second reader: the notifier (S13).** The notifier runs the same `DynamoNotificationRepository.listFor` with
`{ limit: 20 }` and no cursor, for the daily cap (AP-07 above). It reads only the first page. The notifier's role
already had `dynamodb:Query` on the table for AP-07, so no permission changed.

The cursor is base64url of the JSON of the table's primary key, `{"userId":"<uuid>","sentAt":"<ISO 8601>"}`, which
is exactly `LastEvaluatedKey`. Before passing it back as `ExclusiveStartKey`, the repository checks that it decodes to
exactly those two strings, with `sentAt` in `toISOString` form, and that `userId` is the caller's. Anything else is a
`ValidationError` (400), so one user's cursor can't open another user's history (SOFTWARE_ARCHITECTURE.md §6.2
rule 6). S03's in-memory fake (`backend/test/fakes/InMemoryNotificationRepository.ts`) and S04's DynamoDB
repository use this format, with the same checks in the same order and the same messages
(`notification-history/notificationHistoryKeys.ts`). The repository accepts page
limits of 1 to 100; the API always asks for 20. A full page can carry a cursor to an empty next page, as DynamoDB
does.

As built (S07). The `cursor` query parameter is optional and passed to `ListNotifications` unchanged; other query
parameters are ignored. An empty cursor or one longer than 512 characters gets 400 `Invalid request` with the detail
`cursor must be 1-512 characters`, before any repository call. A cursor the repository refuses, malformed or issued
to another user, gets 400 `Invalid page request` with its reason, for example `cursor is not JSON`. A 200 body is
`{ "items": [...], "nextCursor": <string or null> }`, at most 20 items, newest first. Each item is
`{ sentAt, slots: [{ courtId, date, startTime }], slotCount, deliveryStatus }`, so the client doesn't parse slot ID
strings, and `sesMessageId` never leaves the backend. `nextCursor` is null on the last page.

```mermaid
sequenceDiagram
    participant B as Browser
    participant G as HTTP API (JWT authorizer)
    participant L as list-notifications λ
    participant NH as NotificationHistory
    B->>G: GET /me/notifications?cursor=... + JWT
    G->>L: claims.sub
    L->>NH: Query userId = sub, newest first, Limit 20
    NH-->>L: up to 20 items + LastEvaluatedKey
    L-->>B: 200 items + next cursor
```

### Keeping subscriptions in sync: subscription-sync λ

The sync reconciles. It doesn't replay diffs. For each changed user, it works out the rows that *should* exist from the
new image, reads the rows that *do* exist, and applies the difference. That makes it safe to retry, and it repairs
whatever an earlier failure left behind.

As built (S07: `createSubscriptionSyncHandler`, `SyncSubscriptions`). The function reads the UserPreferences stream
through the mapping in §5. For each record, `decodePreferencesChange` takes the user from the record's keys and, for
INSERT or MODIFY, decodes the new image with the repository's item schema; a REMOVE decodes to no preferences, without
reading an image. The desired keys are then courts × hours of each window (`Preferences.subscriptionKeys()`), or none
when the user is paused or the item was removed. The S07 dev deploy confirmed this on 2026-12-28: the example body in
§3.1 gave 16 rows, and pausing it removed all 16. The sync then runs AP-12 and compares. A record whose rows already
match makes no AP-13 call, so it writes nothing.

- **Order.** The records of a batch are processed one at a time, in stream order (`processInParallel: false`, S07
  D16). In parallel, an older image's AP-13 could finish last for a user with two records in one batch and leave the
  older rows. The mapping's parallelization factor 1 keeps the same order between batches.
- **Failures.** A record that fails to decode or sync is logged as `subscription sync failed` (event ID, sequence
  number, and the error's name and message) and reported in `batchItemFailures`, and the batch's other records still
  run. The mapping then retries and bisects (§5). A synced record logs `subscriptions synced` with the user ID, the
  event name and the numbers of rows added and removed. Neither line holds an email or a name.
- **Re-runs.** Running the same batch again leaves every user's rows as they were, but it may write. With two records
  for one user, the re-run re-applies the earlier record's keys and then the later record restores them (S07 R11.9).
- **Permissions.** `Query` on `index/SubscriptionsByUser` and `BatchWriteItem` on the CourtSubscription table, and
  nothing on the UserPreferences table itself, so the sync can't write a record back onto the stream it reads. Since
  S14 it also has `sqs:SendMessage` on `UserNotificationQueue`, for the welcome below.
- **The saved email (S19).** The same handler also queues `{ userId, kind: "saved" }` for a MODIFY record with alerts on,
  a readable OldImage, changed courts, windows or `active`, and age under 15 minutes. It adds no resource, grant or
  environment variable. A failure logs `saved email not queued` at warn and the record still succeeds.
- **The welcome (S14).** After a record is synced, the handler queues `{ userId, kind: "welcome" }` when the record is
  an INSERT (the user's first save: every later save writes `updatedAt`, so it's a MODIFY), the decoded preferences are
  active, and the record's `ApproximateCreationDateTime` is under 15 minutes old. A MODIFY, a REMOVE, an inactive
  INSERT, an old record, a record without a creation time, and a failed decode or sync queue nothing. The enqueue is
  best effort: a failure logs `welcome not queued` at warn and the record still succeeds. A queued welcome logs
  `welcome queued` with the user ID. This reads no table.

#### AP-12 List a user's subscription rows

```
Query  CourtSubscription  IndexName SubscriptionsByUser
  KeyConditionExpression  userId = :userId
  (paginate on LastEvaluatedKey)
```
GSI reads are always eventually consistent. If a user saves twice within a second, this read may miss rows the
previous sync just wrote, and a stale row can survive. The harm is limited, because the notifier checks current
preferences (see Notifying above), and the next save for that user cleans it up.

#### AP-13 Add or remove subscription rows

```
BatchWriteItem  CourtSubscription                         (chunks of 25)
  PutRequest     { courtDayHour, userId }   for desired − actual
  DeleteRequest  { courtDayHour, userId }   for actual − desired
  retry UnprocessedItems: at most 6 requests per chunk, full-jitter backoff
```
`BatchWriteItem` is not atomic. Partial success is normal, and the unprocessed items are returned for retry. Both
puts and deletes are idempotent, so a full re-run is also safe. The desired set is empty when the stream event is
REMOVE or when `active = false`.

As built (S04 D3 and D7). `DynamoSubscriptionRepository.apply` rejects a key that is in both lists before anything is
sent, and drops repeats within a list, because `BatchWriteItem` rejects two requests for one key in a batch.
`DynamoTable.batchWrite` then sends the puts, then the deletes, in chunks of 25, one chunk after another. A 200 reply
can still carry `UnprocessedItems`, which the SDK's own retries don't cover, so only those requests are resent, after
a wait of `random() × min(1000, 50 × 2^(attempt − 1))` ms. After the 6th request the chunk is given up and the call
rejects, naming the table and how many requests were left. The longest wait per chunk is
50 + 100 + 200 + 400 + 800 ms = 1.55 s. Earlier chunks stay written and later ones aren't sent. The stream record
then fails and is retried, and because the sync reconciles, the retry repairs whatever the failed attempt left.

Sizing as built (S07 D17). At the row cap of 50, the largest change is a full replacement: 50 puts and 50 deletes,
about 100 row writes in 4 chunks, or about 6 s at the worst-case backoff. The function's 60 s timeout was sized for
the earlier cap of 500 (1,000 requests in 40 chunks) and wasn't lowered. A normal save changes a few rows in one
chunk.

```mermaid
sequenceDiagram
    participant S as UserPreferences stream
    participant Y as subscription-sync λ
    participant GSI as CourtSubscription<br/>GSI SubscriptionsByUser
    participant CS as CourtSubscription
    S->>Y: INSERT / MODIFY / REMOVE for userId
    Note over Y: desired = active ? expand(courts × windows) : empty
    Y->>GSI: Query userId (AP-12)
    GSI-->>Y: actual courtDayHour keys
    Note over Y: toPut = desired − actual<br/>toDelete = actual − desired<br/>both empty → no AP-13 call
    loop chunks of 25
        Y->>CS: BatchWriteItem puts + deletes (AP-13)
        CS-->>Y: UnprocessedItems (retry with backoff)
    end
```

---

## 5. Stream fan-out

Each stream has exactly one consumer, so the two-consumer limit on DynamoDB Streams doesn't come into play. The default
event source mapping settings are dangerous: retries and record age default to unlimited, so a single bad record can
block a shard for 24 hours and then disappear. Both mappings set explicit limits and a failure destination.

| Source table | Consumer | Filter at source (`FilterCriteria`) | Start | Batch | Retries | Max record age | Bisect on error | On failure |
|---|---|---|---|---|---|---|---|---|
| CourtAvailability | stream-handler λ | `eventName` ∈ {INSERT, MODIFY} and `NewImage.available` = true | `LATEST` | 100 | 2 | 1 hour (a stale alert is useless) | yes | SQS DLQ + alarm |
| UserPreferences | subscription-sync λ | none (needs INSERT, MODIFY, REMOVE) | `TRIM_HORIZON` | 10 | 5 | 24 hours | yes | SQS DLQ + alarm (a lost sync means a user silently gets no alerts) |

S07 built the UserPreferences mapping as listed, with parallelization factor 1 and the `SyncFailures` queue as its
failure destination. The alarm on `SyncFailures` is handed to S08.

S06 kept the CourtAvailability mapping as S02 built it, with parallelization factor 1 and the
`StreamHandlerFailures` queue as its failure destination, and added a maximum batching window of 30 s, so one polling
run's openings usually reach the stream handler in one batch (§4 AP-04, S06 D4). The stream handler then queues
`{ userId }` messages on the user-notification queue (visibility 180 s, 5 receives, then `UserNotificationDlq`),
which the notifier reads in batches of 10 with at most 2 invocations at once. The alarm on `UserNotificationDlq` is
handed to S08.

The source filter for CourtAvailability:

```json
{ "eventName": ["INSERT", "MODIFY"], "dynamodb": { "NewImage": { "available": { "BOOL": [true] } } } }
```

The filter drops "slot closed" events before Lambda is invoked. It can't compare the old and new images, so the
handler still checks `OldImage.available === false` on MODIFY. That check is cheap once AP-02 stops rewriting unchanged slots.

Both handlers tolerate repeated delivery, because streams deliver at least once. The stream handler can queue the same
user twice, and the notifier's AP-07 check drops the duplicate. The sync reconciles, so running a batch twice leaves
the rows as they were, although the second run may still write (§4, Keeping subscriptions in sync).
TTL deletions appear as REMOVE events from the principal `dynamodb.amazonaws.com`. The CourtAvailability filter already drops them.

---

## 6. Decisions and deviations

| Decision | Why | Guidance it departs from |
|---|---|---|
| Four tables, not one | Each has a different stream consumer, PITR need and TTL. Table-level settings that differ are the main reason to split. | Single-table design is a tactic, not a default. No deviation. |
| `CourtSubscription` is keyed by `courtDayHour`, not by user | The hot read (AP-04) knows the slot, not the user. The table has **no client path**: only two Lambdas have IAM access, so no request can point it at another user's data. | "Partition key = authorization identifier". The guidance itself allows data that crosses users in a separate table with its own access rules. |
| Keep the `SubscriptionsByUser` GSI (KEYS_ONLY) | Lets the sync reconcile from real rows instead of replaying old-versus-new diffs. Diffs drift permanently after one failed sync, and reconciling self-heals. Costs one extra write unit per row change, a few a day. | none |
| No copies of email or name on subscription rows | The stream handler only needs user IDs. `name` can change, and copying mutable fields turns every edit into a fan-out. | none |
| Notification dedupe state lives in NotificationHistory | Keeps UserPreferences written only by the user, so its stream means "preferences changed" and nothing else. | none |
| `FilterExpression` on `available` in AP-06, no GSI | Partitions are one court-day (under 10 KB). A GSI would double slot writes, the most frequent write, to save a few read units. | "Avoid filtering more than ~50% of items". Accepted because the partitions are tiny. |
| No idempotency-key table on `PUT /me/preferences` | The route replaces the whole preferences object, so a retried request gives the same result. | "Wrap mutating routes in idempotency middleware". Not needed for full-replace semantics. |
| Eventually consistent reads everywhere | No path needs to read its own write immediately. Strong reads cost twice as much. | none |
| On-demand capacity | A few requests per second at peak, and bursty. Switch to provisioned only if measured traffic ever justifies it. | none |

---

## 7. Changes from current code

The current code is `legacy/lambda/src/*`, deployed by `legacy/infrastructure/lib/tennis-notifier-stack.ts`.

| Area | Today | Proposed |
|---|---|---|
| Finding users for a slot | `Scan` of the users table, filtered in memory | AP-04 `Query` on CourtSubscription |
| Stream-handler events | MODIFY only, so **new slots never notify** | INSERT and MODIFY, filtered at source |
| Worker writes | `PutItem` every slot every run, so every slot creates a stream record | AP-02 for new or changed slots only. AP-03 has a guard. |
| Dedupe state | `lastNotifiedSlots` and `lastNotifiedAt` on the user item | Latest NotificationHistory item (AP-07) |
| Notifier slot queries | Run one after another | Run in parallel |
| Notifier dates | `toISOString()` (UTC), which can be a day off around midnight in British Summer Time | Europe/London dates, matching slot dates |
| Slot TTL | Slot date + 30 days | Slot date + 7 days |
| Slot legacy fields | `endTime`, `costPence`, `lastSeen`, `checkRunId` | Dropped |
| `courts: []` means all courts | Supported | Rejected by validation (see §8) |
| `dayTimeWindows: []` | Matches nothing | Rejected by validation (see §8). Pausing is `active: false`. |
| `hourEnd` | Exclusive in `userStore.ts`, but two `userStore.test.ts` cases, a type comment and root SPEC.md say inclusive | Exclusive everywhere (S03 D3). The two legacy cases are ported with corrected expectations. |
| Users table name and key | `tennis-court-users`, `userId` = UUID | `UserPreferences`, `userId` = Cognito `sub`. A new table, since there are no users to migrate. |

---

## 8. Open questions

`S03 Dn` and `S03 Qn` refer to the Decisions and Open questions tables of the
[S03 design](../../.kiro/specs/03-domain-model/design.md).

1. **Row cap per user.** Courts × hours per week. A suggested cap is 10 courts and 500 rows. What do you want?
   **Handed to S07 (S03 D10).** Validation takes `maxCourts` and `maxSubscriptionRows` as parameters
   (`PreferencePolicy`), and the domain holds no values. S07 sets them from config at its design gate.
   **Answered (S07 D14): 10 courts and 50 rows.** `MAX_COURTS` = 10 and `MAX_SUBSCRIPTION_ROWS` = 50 are defined once
   in `backend/src/config/preferencePolicy.ts`, and `composition/savePreferences.ts` builds the policy from them. The
   row cap was 500 until 2026-12-28, when it was lowered to 50. Self sign-up is open, so a script can alternate its
   PUT between two maximal preference sets, and each save then makes the sync remove and add every row: about 100 row
   writes per save at 50, against about 1,000 at 500. 50 still covers all three catalogue courts for 16 hours a week.
   With 3 catalogue courts and no repeats allowed, `MAX_COURTS` can't bite yet. The remaining worst case is bounded
   only by the API's stage throttle and is still above £5. The user accepted it, with S08's budget alert as the
   backstop (S07 design, "Cost").
2. **"All courts".** Expanding it into rows means every user who picks it gets a row for every court, and the rows need
   rebuilding whenever a court is added. The proposal is to require an explicit list. OK?
   **Answered (S03 D8): yes.** Saving rejects an empty `courts` list and an empty `dayTimeWindows` list. Pausing is
   `active: false`.
3. **PITR on NotificationHistory.** Off is proposed, since it's a 90-day log. Do you want it recoverable?
   **Answered (S04 D10, Q2): no.** PITR is off on NotificationHistory, CourtSubscription and CourtAvailability, and on
   for UserPreferences in every stage. On the dev deploy of 2026-12-27, `describe-continuous-backups` showed PITR
   enabled on UserPreferences and disabled on CourtSubscription and NotificationHistory.
4. **Account deletion.** A manual runbook, `docs/development/ACCOUNT_DELETION.md` (S18); no in-app flow yet. When one exists, deleting the UserPreferences item removes the subscription rows
   through the stream (desired set = empty). History expires through TTL, or needs a delete job.
5. **Half-hour slots.** `10:30` is matched to hour `10`. If a window is 10:00–11:00, should a 10:30 slot that runs
   until 11:30 count?
   **Answered (S03 D4): yes.** A slot matches by its start hour (Conventions). It is the only rule under which the
   hour-level subscription key decides a match on its own, so AP-04 never queues a user the notifier then rejects.
6. **Cost estimate.** Not included yet. Once the open questions are settled, it can be calculated from the access-pattern table.
7. **Re-freed slots.** AP-07 compares the matching set with the last email's, so a slot that is emailed, then booked,
   then freed again isn't emailed a second time while the rest of the set is unchanged. Legacy behaves the same.
   **Handed to S06 (S03 Q9),** which owns the notifier. Options considered: carry the opened slot IDs and their
   opening time in the user-notification message and send when a slot opened after the latest email, or expire the
   dedupe after a set time.
   **Answered (S06 D2, Q2): set equality, as S03 built it.** AP-07 skips only when the matching set equals the
   latest email's set, ignoring order (`Notification.coversSameSlotsAs`), and the domain and use cases are unchanged.
   The gap stays open: after an email of {A, B}, if A is booked and freed again while B stays open, the set is
   {A, B} again and nothing is sent. Once an opening queues the user, any other difference sends, for example {A}
   when B was booked in the meantime. A set that only shrinks sends nothing, because only an opening queues the user
   (AP-04). The options not taken were (b) skip when every matching slot was in the last email, which has the same
   gap and changes `Notification` and two S03 test expectations, and (c) carry the opened slot IDs and their opening
   time in the message and send when one opened after the last email, which changes the message schema and re-sends
   every slot after a Better glitch that empties a date and refills it on the next run (S05 D20). Telling users
   about cancellations is left for a later spec. The S06 dev deploy showed the skip (AP-07).
