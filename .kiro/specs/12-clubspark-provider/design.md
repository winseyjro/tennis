# Design Document: 12-clubspark-provider

> **Status:** draft 2, gate 1 answered (2026-12-29). Every proposal was accepted; see [Gate 1 answers](#gate-1-answers).
> One new question came out of the answers (Q8). Requirements were approved on 2026-12-29 with Q8 as option 1.

## Overview

S12 adds LTA ClubSpark as a second booking provider beside Better. After S12:

1. **ClubSpark venues are courts.** Each ClubSpark venue (for example Brockwell Park) is one catalogue `Court`, with
   `spaces` = the number of its tennis courts free at a start time. Users pick it like any Better court, and the
   S10 courts route lists it with no frontend change beyond the booking-link label.
2. **The worker polls them.** `CheckCourtAvailability` checks each court over its own booking window, and a new
   `ClubSparkProvider` turns `GetVenueSessions` responses into open `CourtSlot`s. Everything after that (the slot
   diff, the stream, matching, emails) is unchanged.
3. **Emails link to the venue's booking page.** Public bookings at these venues go through LTA Play, so a slot's
   `bookingUrl` is the venue's LTA Play page (D13).
4. **The worker has no court limit.** `COURT_LIMIT` and its test are removed (your decision, December 2026).

This is the proof of concept Clubspark authorised in writing: an app that uses its availability data to send users
to ClubSpark to book, built in full so it can be demonstrated to Clubspark.

## Gate 1 answers

| Q | Question | Your answer | What the design does |
|---|---|---|---|
| Q1 | One call per date, or one call per check? | "Yes, good idea" | One `GetVenueSessions` call per check, shared by the parallel date calls (D6). For 5 venues: 325 calls a day instead of about 2,700. |
| Q2 | Booking window from static values or `GetSettings` at run time? | Yes | Static values in `courts.ts`, copied from `GetSettings` on 2026-12-29 (D4). An optional script compares them with the live settings. |
| Q3 | Which role's window, given Battersea? | Fine for the moment | The `Guest` values. Battersea stays out of the first catalogue (D10). |
| Q4 | Days checked per court? | Yes | `Court.daysAhead`; the use case checks today to today + `daysAhead` (D5). Better courts keep 6. |
| Q5 | First venues? | Sounds good | Brockwell Park, Clapham Common, Finsbury Park, Victoria Park, Wimbledon Park (D10). |
| Q6 | S10's "Book on Better ›" label? | Yes | S10's `CourtView` gains `providerName`; the link reads "Book on {providerName} ›". Whichever of S10 and S12 is built second adds its value (D14). |
| Q7 | Extra release-time polls? | Sounds good | None. 20:00 releases are seen within 15 minutes, 22:00 by `ReleaseWindow`, 00:00 at the 07:00 run. |
| — | Sign-in check for the booking link | You have no sign-in and don't plan one | Checked from the pages instead (investigation I15): signed-out users are sent to an "LTA Play" page, because public bookings at all five venues now go through LTA Play. Links go to the venue's LTA Play page (D13). |

### Q8 (new, for you)

**The S10 courts contract requires `{date}` in `bookingUrlTemplate`, but the LTA Play venue page has no known date
parameter (I15).** Options:

1. **Relax the contract** so a template may omit `{date}`. S10 isn't built yet, so this is a one-line change to its
   design, and S10's Property 9 still holds. *(Proposed.)*
2. Append an unused `?date={date}` to the LTA Play URL to satisfy the contract. It works only if LTA ignores unknown
   parameters, and it puts a meaningless parameter in every email.

Separately, you may want to confirm with Clubspark that linking to LTA Play counts as sending traffic back to them:
it's the booking route these venues now use, but it's the LTA's website rather than ClubSpark's.

## Scope

- **Domain:** `BookingSystem` becomes `"better" | "clubspark"`. `Court.venue` becomes `BetterVenue | ClubSparkVenue`.
  `Court` gains `daysAhead` (D5).
- **Domain data:** the first ClubSpark venues in `courts.ts`, with their booking windows (D4, D10). `daysAhead: 6` on
  the three Better courts.
- **Config:** delete `backend/src/config/courtLimit.ts` and its test.
- **Application:** `CheckCourtAvailability` checks `court.daysAhead + 1` dates instead of a fixed 7 (D5). Nothing
  else in it changes.
- **Adapters:** new `adapters/booking-providers/clubspark/`: `clubsparkApi.ts` (Zod schema), `ClubSparkApiClient.ts`,
  `ClubSparkProvider.ts` (D6–D9). `BookingProviderRegistry` gets the ClubSpark provider in composition.
- **Composition:** `checkCourtAvailability.ts` builds the ClubSpark provider with `workerClock`.
- **Test support:** fixtures already recorded in `backend/test/fixtures/clubspark/`; a `clubsparkFixtures.ts` loader
  and arbitraries for property tests.
- **Scripts (optional):** `scripts/check-clubspark-venues.ts`, run by hand, compares each catalogue venue's window
  with its live `GetSettings`.
- **Docs:** `SPEC.md` (FR1, Non-Goals, Design Decisions), `README.md`, `ARCHITECTURE.md`,
  SOFTWARE_ARCHITECTURE.md §5 and §8, INFRASTRUCTURE.md §6.4 (cost, the `COURT_LIMIT` gate removed, ClubSpark load),
  `docs/reference/CLUBSPARK_VENUES.md` (verified identifiers), SPEC_IMPLEMENTATION_PLAN.md.

## Out of scope

- **Signed-in calls, member roles and prices** (`roleId`). The PoC uses the signed-out view.
- **Booking** of any kind (SPEC.md non-goal).
- **Battersea Park**, until Q3 is settled.
- **New schedules, queues, alarms or IAM.** The worker already makes outbound HTTPS calls.
- **The legacy stack.** It may still poll ClubSpark with its own code; S11 retires it.
- **ClubSpark venues on other hosts** (`clubspark.net`, custom domains).

## Must not change

| Item | Rule | How it's checked |
|---|---|---|
| Stateful stacks | No resource, output, property or metadata change. The `AwsSolutions-DDB3` reason in `DataTables.ts` still says "Better" and stays as it is. | `cdk diff` shows no `TennisDev-Stateful` change |
| Better provider | Client, provider, schema, fixtures and tests unchanged | `git diff -- backend/src/adapters/booking-providers/better backend/test/fixtures/better` is empty |
| Better checks | The three Better courts check the same 7 dates as now | Existing `CheckCourtAvailability` tests pass unchanged, with `daysAhead: 6` on their test courts |
| Ports | `BookingProvider`, `BookingProviders`, `SlotRepository` unchanged | `git diff -- backend/src/application/ports` is empty |
| Data model | Table keys, item shapes and access patterns unchanged | DATA_MODEL.md unchanged except prose; mapper tests unchanged |
| API contracts | Unchanged, except the S10 additions in D14 and Q8 if S12 is built after S10 | `packages/api-contracts` diff |
| Dependencies | None added | `package.json` diffs |
| Live calls in tests | None. `forbidLiveFetch()` and `forbidLiveHttps()` are on in every ClubSpark test file and the worker composition test (D15). | Tests fail if `globalThis.fetch` or `https.request` is reached |

## References

- [CLUBSPARK_PROVIDER_INVESTIGATION.md](../../../docs/reference/CLUBSPARK_PROVIDER_INVESTIGATION.md): the
  authorisation, findings I1–I20 and the live calls. This design cites them by ID.
- [SOFTWARE_ARCHITECTURE.md](../../../docs/architecture/SOFTWARE_ARCHITECTURE.md): §5 (ports, `CheckCourtAvailability`),
  §8 (folder layout, `booking-providers/clubspark/`), §9 (adapter tests with fixtures), §10 (legacy mapping).
- [INFRASTRUCTURE.md](../../../docs/architecture/INFRASTRUCTURE.md): §6.4 (worker cost estimate and the `COURT_LIMIT`
  gate this spec removes).
- [05-court-polling design](../05-court-polling/design.md): D1 (30 s worker timeout), D2 (per-date failure), D5
  (`COURT_LIMIT`), D7 (parallel dates), "ClubSpark review (D4)".
- [03-domain-model design](../03-domain-model/design.md): D4 (`SlotId.hour`).
- [10-frontend-app design](../10-frontend-app/design.md): D7 and D8 (`GET /courts`, `bookingUrlTemplate`), Property 9.

## Confirmed facts

From the investigation (live calls on 2026-12-29 unless stated):

- `GET https://clubspark.lta.org.uk/v0/VenueBooking/{venue}/GetVenueSessions?resourceID=&startDate={d}&endDate={d}&roleId=`
  returns JSON with no authentication, cookie, `Origin` or `Referer`. Cloudflare is in front (I4, I5).
- A range of 7 dates in one call returns 7 `Days` per resource, 137 KB at Battersea; one date is about 23 KB (I8).
- An unknown venue returns HTTP 500 `{"Message":"An error has occurred."}` (I7).
- The server returns sessions, free ones included, for dates outside the booking window and for past dates. The
  booking window is applied in the browser (I7, I16).
- The booking page treats a session as available when `Capacity !== 0`, it's inside the window, and it has no
  `Restrictions`. Every free session seen was `Category` 0. `Capacity` was 1 or 4 on a free court, so it isn't a
  court count (I6).
- Resources carry `Category` (1 = Tennis), `Location`, `Surface`, `Size` and `Lighting` codes (I9).
- `Cost` appears only on free sessions. At each start time, every free court had the same price (I14).
- Free sessions can span several bookable intervals (for example 120 minutes with `Interval` 60) (I6, I13).
- Signed-out visitors to a venue's ClubSpark booking sheet are redirected to a page that sends members and guests to
  LTA Play. Each venue's LTA Play page is `https://www.lta.org.uk/play/book-a-tennis-court/courts/{name}_{VenueID}/`
  and needs no sign-in to view (I15).

## Architecture

### Polling path after S12

```mermaid
flowchart LR
    O[orchestrator] -->|one message per court| Q[court-check queue]
    Q --> W[worker: CheckCourtAvailability]
    W -->|court.venue.system| R{BookingProviderRegistry}
    R -->|better| BP[BetterProvider] --> BA[Better /v2/times<br/>one call per date]
    R -->|clubspark| CP[ClubSparkProvider] --> CC[ClubSparkApiClient<br/>one call per check, shared by its dates] --> CS[ClubSpark GetVenueSessions]
    W --> T[(CourtAvailability)]
```

### One ClubSpark court check

1. The orchestrator queues the court as it does any court. The worker runs `CheckCourtAvailability`.
2. The use case reads the clock once and builds `today … today + court.daysAhead` (D5). It calls
   `fetchAvailability(court, date)` for every date in parallel, as now (S05 D7).
3. `ClubSparkProvider.fetchAvailability` asks the client for `[date]` inside the window `today … today + daysAhead`.
   The first of the parallel calls starts one `GetVenueSessions` request for the whole window; the others await the
   same promise (D6). If `date` falls outside the provider's window (a check that runs across midnight, when the
   provider's clock read gives a different today), the provider asks for that one date instead.
4. The provider takes that date's `Days` entries across the tennis resources, applies the booking-window rule (D8),
   splits free windows into start times (D7), and returns one `CourtSlot` per start time with `spaces` and
   `costPence`.
5. The use case diffs, saves and closes, as now. A failed request fails every date of the check, so the record is
   retried and eventually reaches the DLQ, as for Better (S05 D2).

## Components and Interfaces

### Domain: `Court.ts`

```typescript
export type BookingSystem = "better" | "clubspark";

export interface ClubSparkVenue {
  readonly system: "clubspark";
  /** The path segment on clubspark.lta.org.uk, case as ClubSpark spells it: "brockwellpark", "WimbledonPark". */
  readonly venueIdentifier: string;
  /** The Guest role's AdvancedBookingPeriod, in days (I16). 0 means no limit. */
  readonly advancedBookingDays: number;
  /** NewDayBookingAvailabilityTime: minutes after midnight, London time, when the newest day opens (I16). */
  readonly releaseMinute: number;
  /** The venue's LTA Play page, where the public books (I15, D13). https://www.lta.org.uk/play/book-a-tennis-court/courts/… */
  readonly bookingPageUrl: string;
}

export interface Court {
  readonly id: CourtId;
  readonly displayName: string;
  readonly venue: BetterVenue | ClubSparkVenue;
  /** The last date checked is today + daysAhead (D5). */
  readonly daysAhead: number;
}
```

`courts.test.ts` checks that every ClubSpark court has `daysAhead === advancedBookingDays` (or 7 when it's 0), that
`releaseMinute` is 0–1439, and that `bookingPageUrl` starts with `https://www.lta.org.uk/play/book-a-tennis-court/courts/`.

### `ClubSparkApiClient`

```typescript
export class ClubSparkApiClient {
  constructor(options?: { fetchImpl?: Fetch; baseUrl?: string; timeoutMs?: number; clock?: Clock });
  /** Sessions for every resource, for each date from `from` to `to` inclusive. Throws ClubSparkApiError. */
  fetchSessions(venue: ClubSparkVenue, from: LondonDate, to: LondonDate): Promise<ClubSparkSessionsResponse>;
}
```

- Base URL `https://clubspark.lta.org.uk/v0/VenueBooking`, timeout 10 s, the same `Fetch` type and timeout pattern
  as `BetterApiClient` (one `AbortSignal` for the request and the body).
- Default transport: `httpsFetch` (`httpsFetch.ts`), a `Fetch` built on `node:https` that looks up `https.request`
  at call time, not global `fetch` (D15).
- Headers: `Accept: application/json` and `User-Agent: CourtPing/1.0 (+https://courtping.net)`. No browser headers
  and no `_` cache-buster (I4, I11).
- **Request coalescing (D6):** an in-flight and recently completed request is kept per
  `(venueIdentifier, from, to)` for 60 seconds, so the parallel per-date calls of one check share one request. A
  rejected promise is dropped at once, so a retry makes a new request.
- `ClubSparkApiError` (`name` `"ClubSparkApiError"`) for a non-2xx status (the unknown-venue 500 included), a network
  error, a timeout, a body that fails the schema, or `Days` dates that don't match the requested range.
- For a non-2xx reply the error also carries `cfMitigated`, `cfRay` and `contentType` from the headers and
  `bodyStart` (the body's first 300 characters, read with a bounded read), and the message reads, for example,
  `HTTP 403 (cf-mitigated: challenge, cf-ray: …, text/html)`. A 200 whose body isn't JSON carries `contentType` and
  `bodyStart` (task 10.2).

### `clubsparkApi.ts` (Zod)

Only the fields the provider reads. Unknown fields are stripped, as in `betterApi.ts`.

```typescript
Session  = { StartTime: int 0–1440, EndTime: int 0–1440, Interval: int > 0, Capacity: int ≥ 0,
             Category: int, Cost?: number ≥ 0, Restrictions?: unknown }
Day      = { Date: "YYYY-MM-DDT00:00:00", Sessions: Session[] }
Resource = { ID: string, Name: string, Category: int, Days: Day[] }
Response = { TimeZone: "Europe/London", MinimumInterval: int > 0, Resources: Resource[] }
```

A refinement requires `EndTime > StartTime` and `(EndTime − StartTime)` to be a multiple of `Interval`, which held
for every session recorded.

### `ClubSparkProvider`

```typescript
export class ClubSparkProvider implements BookingProvider {
  constructor(client: ClubSparkApiClient, clock: Clock);
  fetchAvailability(court: Court, date: LondonDate): Promise<readonly CourtSlot[]>;
}
export function bookingUrl(venue: ClubSparkVenue, date: LondonDate): string;
// venue.bookingPageUrl. `date` is unused until LTA Play is known to take one (I15, Q8).
```

It throws `ValidationError` if `court.venue.system` isn't `"clubspark"`, so a wiring mistake fails loudly.

### `CheckCourtAvailability`

`DAYS_CHECKED` is removed. The dates become `LondonDate.today(now).next(court.daysAhead + 1)`. The log line and
result already list the dates, so they need no change.

## Key Algorithms

### Bookable start times for one date (D7, D8, D9)

```
input: response, date, now (London), venue window (advancedBookingDays, releaseMinute)
d = days from today to date
if d < 0                                                   → []
if advancedBookingDays > 0 and d > advancedBookingDays      → []
if advancedBookingDays > 0 and d = advancedBookingDays
   and minutes(now) < releaseMinute                         → []
minLength = max(response.MinimumInterval, session.Interval)
for each resource with Category = 1 (Tennis):
  for each session on date with Capacity > 0 and no Restrictions:
    for t = StartTime; t + minLength ≤ EndTime; t += Interval:
      if d = 0 and t < minutes(now): skip
      starts[t].courts += resource.ID
      starts[t].prices += Cost            (Cost missing → ValidationError naming venue, date, court)
for each t in ascending order:
  CourtSlot { id: SlotId(court, date, HH:mm(t)), isOpen: true, spaces: |courts|,
              costPence: round(min(prices) × 100), bookingUrl }
```

The window rule is the booking page's own rule from `comp-booking.js` (I16), so an alert never points to a slot the
booking sheet shows as unavailable.

## Data Models

### Catalogue entries (D10)

| `id` | `displayName` | `venueIdentifier` | `advancedBookingDays` | `releaseMinute` | `daysAhead` | `bookingPageUrl` path after `/courts/` |
|---|---|---|---|---|---|---|
| `brockwell-park-tennis` | Brockwell Park Tennis | `brockwellpark` | 7 | 1200 (20:00) | 7 | `brockwell-park_03a2d315-2b9a-411d-8891-1bfde4cb4cf3/` |
| `clapham-common-tennis` | Clapham Common Tennis | `ClaphamCommon` | 7 | 1200 (20:00) | 7 | `clapham-common_2fb20762-62d1-4fc7-961c-f4404d4d1ae8/` |
| `finsbury-park-tennis` | Finsbury Park Tennis | `FinsburyPark` | 7 | 0 (00:00) | 7 | `finsbury-park_422ffc17-2283-483d-8ec3-65f7fda31a05/` |
| `victoria-park-tennis` | Victoria Park Tennis | `VictoriaParkTennis` | 7 | 0 (00:00) | 7 | `victoria-park-tennis-courts_ad10232d-557e-49d8-a9fe-33cfa275be15/` |
| `wimbledon-park-tennis` | Wimbledon Park Tennis | `WimbledonPark` | 8 | 1320 (22:00) | 8 | `wimbledon-park_b1a2dc34-d3b5-4b01-930e-bbd9c40b2464/` |

The GUID in each path is the venue's `VenueID` from `GetSettings`. `courts.test.ts` checks that the path ends with it.

The IDs are the legacy IDs (`legacy/lambda/types/court-ids.ts`), so nothing new is coined. The three Better courts
get `daysAhead: 6`.

### Fixtures

Already recorded (investigation §7): Battersea, Wimbledon Park and Brockwell Park for 2026-12-30; Battersea for
2026-12-29 to 2027-01-04 in one call; Battersea out of window; the unknown-venue 500; three `GetSettings` bodies.
Battersea's are used for parser and algorithm tests even though Battersea isn't in the first catalogue.

## Decisions

| ID | Decision | Why |
|---|---|---|
| D1 | One catalogue `Court` per ClubSpark venue | Matches Better's activity-with-`spaces` model, keeps the port, and keeps one row per venue in the court picker (I12) |
| D2 | Count only `Category` 1 (Tennis) resources | Mixed venues list padel, netball and other courts in the same response (I9, I12) |
| D3 | `spaces` = number of tennis courts free at a start, never `Capacity` | `Capacity` was 4 per court at Wimbledon Park (I6) |
| D4 | **(Q2)** Booking windows are static catalogue values | Halves the request count, keeps checks deterministic and testable. The optional script catches drift. |
| D5 | **(Q4)** `Court.daysAhead`; dates are today to today + `daysAhead` | Without it, 7-day venues never show their newest day (I16). Better courts keep 6, so their checks are unchanged. |
| D6 | **(Q1)** One `GetVenueSessions` call per check, shared by the parallel date calls through a 60 s coalescing cache in the client | About 7 times fewer requests (I8, I17). Keeps the port and per-date flow. 60 s is longer than a check (30 s worker timeout) and far shorter than the 5 minutes between the closest runs (22:00 and 22:05). |
| D7 | A start is bookable when a free window covers `max(MinimumInterval, Interval)` minutes from it, stepping by `Interval` | Free windows can span several intervals, and some venues have a minimum length longer than one interval (I6, I13) |
| D8 | Apply the booking page's window rule in the provider, and drop today's starts earlier than the current minute | The server returns slots outside the window (I7, I16) |
| D9 | `costPence` = `round(min(Cost) × 100)` across the free courts at a start. A free session without `Cost` is a `ValidationError`. | Prices were uniform per start (I14). Taking the minimum keeps the value stable if they ever differ. A missing price is a contract change, so it fails loudly, as Better's unrecognised price does. |
| D10 | **(Q3, Q5)** First venues: Brockwell Park, Clapham Common, Finsbury Park, Victoria Park, Wimbledon Park | All verified (I19). Battersea's Guest window doesn't match what its users get (I16). Hyde Park's identifier is wrong. |
| D11 | Honest `User-Agent`, no browser headers | Clubspark authorised the app, so the requests say what they are (Authorisation) |
| D12 | Remove `COURT_LIMIT` and its test | Your decision: the catalogue is edited by hand, so its size is already controlled. INFRASTRUCTURE.md §6.4 keeps the cost table. |
| D13 | `bookingUrl` is the venue's LTA Play page, stored as `bookingPageUrl` | Signed-out users can't book on the ClubSpark sheet; these venues send members and guests to LTA Play (I15). No date is added until LTA Play is known to take one (Q8). |
| D14 | **(Q6)** `providerName` in S10's `CourtView`: "Better" or "ClubSpark" | Lets the link label name the right system. Whichever spec is built second adds its value. |
| D15 | *(Added 2026-12-30, task 10.2.)* The ClubSpark client's default transport is `node:https` (`httpsFetch.ts`), not global `fetch`. It reads `https.request` at call time, so tests guard it with `forbidLiveHttps()`. | The dev deploy got HTTP 403 for every request. Probes showed Cloudflare challenges the TLS ClientHello Node's `fetch` (undici) sends, which offers ALPN `http/1.1`; `node:https` offers no ALPN and got 200 with the same headers (investigation I4 follow-up). The requests still identify the app (D11). Whether AWS source IPs are challenged too is untested. |

## Error Handling

| Case | Behaviour |
|---|---|
| Non-2xx, including the unknown-venue 500 | `ClubSparkApiError` with the status. Every date of the check fails; SQS retries; after 5 receives the message reaches the DLQ (S05 D2). |
| Timeout (10 s), network error | `ClubSparkApiError`. Same path. |
| Body fails the schema, or `Days` don't match the range | `ClubSparkApiError` naming the venue and range |
| Free session without `Cost` | `ValidationError` for that date only (the use case isolates it, S05 D2) |
| A fully closed day | `[]`. Stored open slots for that date are closed, as for Better (S05 D20). |
| Cloudflare challenge (HTML instead of JSON) | A 200 challenge page fails the JSON parse → `ClubSparkApiError` with `contentType` and `bodyStart`. A 403 challenge → `ClubSparkApiError` with the status, `cfMitigated`, `cfRay`, `contentType` and `bodyStart`. No retry inside the client. |

## Testing Strategy

| Level | What | Tool |
|---|---|---|
| Client unit | URL and headers, timeout, 500 body, schema failures, range mismatch, coalescing (one request for 8 parallel calls; a rejected call isn't cached) | Jest, injected `fetch` serving the fixtures, `forbidLiveFetch()` |
| Provider unit | Each fixture → expected slots (spaces, prices, start times); window cases (past, beyond window, newest day before and after release, today's passed starts); a closed day; non-tennis resources ignored | Jest, `FixedClock` |
| Provider properties | Properties 1–5 below over generated responses | fast-check |
| Use case | `daysAhead` sets the dates; Better courts unchanged | Jest with fakes |
| Catalogue | IDs unique, windows valid, `daysAhead` consistent with the window | Jest |
| Dev deploy | A scheduled run writes ClubSpark slots; one notification for a test user with a ClubSpark court links to ClubSpark | Evidence in tasks.md (gate 5) |

## Correctness Properties

### Property 1: Every slot is backed by free tennis courts

For every returned slot at start `t` with `spaces = n`, exactly `n` tennis resources have a free session (Capacity
> 0, no Restrictions) covering `[t, t + minLength)`.

### Property 2: Nothing outside the booking window

No slot is returned for a date before today, after today + `advancedBookingDays` (when it's not 0), on today +
`advancedBookingDays` before `releaseMinute`, or for a start on today before the current minute (the booking page's own rule).

### Property 3: The price is the cheapest free court's

`costPence` equals `round(min Cost × 100)` over the tennis resources counted in `spaces`.

### Property 4: Start times are unique and ascending

Within one date's result, `SlotId`s are unique and in ascending start order.

### Property 5: Coalescing makes one request per check

For any number of parallel `fetchAvailability` calls for one court within 60 s, the injected `fetch` is called once;
after a rejection, the next call makes a new request.

## Cost

No new AWS resources. INFRASTRUCTURE.md §6.4 puts about 150 courts inside the Lambda free tier at 5 s a check, and
the catalogue becomes 8. DynamoDB writes grow with the slots that change, not with the polls. **The estimate stays
under £5 a month.**

Load on ClubSpark with D6: 65 runs a day × 5 venues = 325 calls a day, each about 25 KB × the days in the window.

## Deploy and evidence (gate 5)

`npm run build` and `npm run verify`, then `cdk diff` (no `TennisDev-Stateful` change), then a dev deploy of
`TennisDev-App` after your approval. Evidence: one scheduled run's worker log lines for the five ClubSpark courts,
`CourtAvailability` items for one of them, and one test email whose link opens the venue's LTA Play page.
