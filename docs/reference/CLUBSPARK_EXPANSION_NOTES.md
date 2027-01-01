# ClubSpark expansion: notes carried over from the first S17 draft

> **Status:** parked notes, not a spec (2026-12-31). The first S17 draft covered the finder and about 260 generated
> ClubSpark and Better venues. You narrowed S17 to the finder and ten Better courts, with "the LTA ones later". This is
> that first draft's design, kept unedited below, as the starting point for the later spec (it would be S18). The
> pieces that only matter at scale are the generator, the verifier, the contract cap of 500, and watched-court
> polling. [`LONDON_COURT_COVERAGE.md`](./LONDON_COURT_COVERAGE.md) and its caveats (unverified identifiers, probable
> duplicates, many venues nobody books) apply before any of it is built.
>
> **Blocker (S12, 2026-12-31):** the five S12 ClubSpark courts are commented out in `courts.ts` because "Cloudflare
> challenges requests from AWS IPs (403, `cf-mitigated: challenge`); uncomment once Clubspark allows CourtPing's requests."
> Nothing in this file can ship until that is resolved, however many venues are verified.
>
> Numbers in the draft assumed about 265 courts. The cost analysis for that case, from the 2026-12-31 chat: about
> $5 to $8 a month at 5 seconds a check with the free tier, over £5 at 10 seconds, and 141,000 ClubSpark requests a day
> if every court is polled on every run. That is why watched-court polling is in the draft.

---

# Design Document: 17-court-finder

> **Status:** draft 1 (2026-12-31), gate 1 open. Every question below has a recommended answer, and
> `requirements.md` (R1–R16) and `tasks.md` (18 tasks) are written with those answers so you can react to a whole
> spec. Change an answer and the affected criteria change with it.
> **Depends on:** S12 (`12-clubspark-provider`) merged. S17 adds no provider; it adds courts and a way to choose among
> them.

## Overview

The catalogue holds 8 courts and the picker shows them as a list of checkboxes. S17 grows the catalogue to every
public London venue ClubSpark and Better list (about 270, from
[`LONDON_COURT_COVERAGE.md`](../../../docs/reference/LONDON_COURT_COVERAGE.md)), and replaces the list with a finder
so nobody scrolls 270 cards.

Three parts:

1. **Catalogue.** A generator turns a committed venue list into typed catalogue entries, using ClubSpark's
   `GetSettings` for each venue's booking window. Each court gains a location, a borough and a court count. A
   verifier checks every entry against the live provider before it ships.
2. **Polling.** Today the orchestrator queues every catalogue court on every run. At 270 courts that is about 17,500
   checks a day, nearly all for courts nobody wants. The orchestrator will queue only courts with at least one
   subscriber (Q3).
3. **Court finder.** The picker becomes one search box. Type a postcode and the nearest courts appear first, with
   distances. Type a park or borough and matching courts appear. The user's choices sit above as removable chips. The
   list never shows more than 8 rows at a time. (As built in S17, phones show 3 rows and "Show N more", and from `sm` up
   the list scrolls in a window about 3 rows tall; see FRONTEND.md §8.1.)

## Finding from S17 task 2.3: S12's Victoria Park is the wrong park
`VictoriaParkTennis` and GUID `ad10232d-557e-…` are **Victoria Park Tennis Courts in Glasgow** (Glasgow Life): its
`GetSettings` and `LTAPlayLogin` page name Glasgow Life, and LTA's page is `victoria-park-tennis-courtsglasgow-city_ad10232d-…`.
So S12's `victoria-park-tennis` entry (7-day window, 00:00 release) took its booking window from Glasgow. The London
park is `VictoriaParkLONDON`, GUID `329bba54-4dbc-402e-a87e-0ecfeeabb0b5`, LTA slug `victoria-park`, E9 5DU, Tower
Hamlets. The other London listing (`tennis-courts-at-victoria-park`, E9 5DY, Hackney) shows 0 courts and isn't it.
Before the entry is uncommented: call `GetSettings` for `VictoriaParkLONDON` for its booking window, release minute and
court count (LTA data says 3, its ClubSpark page and OSM say 4), then fix `venueIdentifier` and `bookingPageUrl`. This
changes an S12 entry, so S12's spec needs a note. The generator's verifier should check that a venue's `GetSettings`
name and postcode match the LTA listing, so a same-name venue elsewhere in the UK is caught.
## Gate 1 answers

Drafted with every recommended answer. Say which you want changed.

| Q | Question | Recommended answer | What the design does |
|---|---|---|---|
| Q1 | How does a postcode become a location? | (a) A table of London outward codes shipped in the app (`SW4`, `E8`, about 250 entries). | A user can type `SW4 9AN` or `sw4`; the part before the space picks the centre of that district, accurate to about 1 to 2 km. Nothing leaves the browser, there is no third party and the CSP doesn't change (D3). Rejected: (b) `api.postcodes.io` from the browser, which is exact but sends every user's postcode to a third party and needs `connect-src` widened; (c) a lookup route in our API, which adds a function, a route and a cost for the same data. |
| Q2 | Which venues go in? | (a) Every non-club venue in the coverage study that the verifier passes, about 260. | Clubs (27 ClubSpark entries named like "… Lawn Tennis Club") stay out until someone checks they take public bookings. Venues are added by the generator, so 260 entries cost no more review time than 60 (D1). Rejected: (b) the top 74 only, which reaches 50% and leaves a long tail for a later spec; (c) clubs included. |
| Q3 | Which courts does the worker poll? | (b) Only courts with at least one subscriber, found by a `Scan` of CourtSubscription's keys. | Unwatched courts cost nothing, which matters for ClubSpark's "reasonable usage" and the £5 limit. A court gets its first poll on the next run after someone subscribes, so up to 15 minutes later (D5). Rejected: (a) poll all, simple but several times the load for no benefit; (c) a maintained watcher-count item, which adds a write path to subscription-sync for a saving that only matters past tens of thousands of users. |
| Q4 | A "Use my location" button? | (a) Yes. | The browser asks permission and returns coordinates that stay in memory (D4). About 25 lines. If refused, the postcode box still works. |
| Q5 | Selection caps | (a) Unchanged: 10 courts and 50 court-hours. | The caps exist for subscription-row cost (S07). The finder shows how many are left. Raising them is a separate decision. |
| Q6 | Order and branch | (a) After S12 merges, on `spec/17-court-finder` from `main`. | S17 needs S12's `ClubSparkVenue` and provider. |

## Scope

- **Domain** (D2): `Court` gains `location: { lat, lng }`, `area` (borough) and `courtCount`. The 8 existing courts get
  them by hand.
- **Contract** (D6): `CourtView` gains `lat`, `lng`, `area` and `courtCount`. `CourtsResponse.courts` goes from at most
  50 to at most 500. `PreferencesBody.courts` stays at 50 (the domain's `maxCourts` of 10 is the real limit).
- **Catalogue** (D1): `scripts/court-sources/venues.json` (committed input, built from the coverage study's
  `venues-ranked.csv`), `scripts/build-court-catalogue.ts`, and the generated
  `backend/src/domain/courts/courts.generated.ts`. `courts.ts` keeps the 8 hand-written entries and appends the
  generated ones.
- **Verifier** (D7): `scripts/verify-courts.ts`, run by the user. It checks every ClubSpark and Better entry against
  the live provider and reports drift.
- **Polling** (D5): a `WatchedCourts` port with a DynamoDB adapter, and `QueueCourtChecks` reads it. The orchestrator
  gains `dynamodb:Scan` on the CourtSubscription table only.
- **Frontend** (D8 to D12): `CourtFinder` replaces `CourtPicker` in the Alerts screen and the Setup flow. New pure
  modules do the geography and the search (`model/geo.ts`, `model/outcode.ts`, `model/courtSearch.ts`). The outward-code
  table is a lazily loaded chunk.
- **Docs:** SPEC.md (FR1 and a new FR for finding courts), FRONTEND.md, INFRASTRUCTURE.md §6.4's cost estimate,
  DATA_MODEL.md (a new use of the existing table, no new access pattern), the coverage doc's hand-off line, and
  SPEC_IMPLEMENTATION_PLAN.md.

## Out of scope

- A new provider. The coverage study found no third booking system worth building yet. Westminster, Hounslow, Bromley
  and Merton have mapped courts no provider matched; finding who books them is a follow-up (coverage doc, section 3).
- Members' clubs, padel and pickleball.
- Full-postcode precision, a map, directions, and saving a home postcode to the account.
- Changing the caps (Q5), the 15-minute schedule, alert email copy or the History screen.
- Automatic booking. Unchanged from SPEC.md.
- The prod deploy, which stays with S11.

## Must not change

- The ClubSpark and Better clients, providers and fixtures (S12, S02).
- Table keys, GSIs and the access patterns in DATA_MODEL.md. The `Scan` in D5 reads existing attributes.
- Court IDs of the 8 existing courts (users have them saved).
- `maxCourts`, `maxSubscriptionRows` and the court-hours meter's behaviour.
- The CSP, the CloudFront function, the API's routes and authorizer.
- `legacy/` and every `TennisProd-*` stack.

## References

- [`LONDON_COURT_COVERAGE.md`](../../../docs/reference/LONDON_COURT_COVERAGE.md) and its CSVs: the venue list this spec
  turns into entries.
- S12 design D4, D5, D10, D13 and I16, I17 (booking windows, request volume, `bookingPageUrl`).
- S10 R14, R16 (Setup flow courts step, Alerts court picker), and `frontend/src/features/alerts/components/CourtPicker.tsx`.
- `packages/api-contracts/src/courts.ts`, `backend/src/application/use-cases/QueueCourtChecks.ts`.
- DATA_MODEL.md §3.2 (CourtSubscription), INFRASTRUCTURE.md §6.4.
- ONS Open Postcode Directory, Open Government Licence v3.0 (source of outward-code centres via postcodes.io).

## Confirmed facts

Checked on 2026-12-31:

- `MAX_COURTS` is 10 and `MAX_SUBSCRIPTION_ROWS` is 50 (`backend/src/config/preferencePolicy.ts`).
- `CourtsResponse.courts` is `.max(50)` and `PreferencesBody.courts` is `.max(50)`.
- `QueueCourtChecks.execute` enqueues `catalogue.all()`: every court, every run.
- CourtSubscription's partition key is `{courtId}#{day}#{hour}`. No access pattern reads by court alone, which is why
  watched courts need a `Scan` (D5).
- The CSP is `connect-src 'self' <API origin> <Cognito origin>` (`infrastructure/lib/constructs/webContent.ts`).
- The frontend uses `react-aria-components` 1.23.0 and Tailwind 4. Size budgets: Home-route JS 210 kB, Landing JS 130 kB,
  CSS 30 kB, gzip (`frontend/scripts/checks/sizeBudget.ts`).
- The coverage study found 274 non-club venue entries (255 ClubSpark, 19 Better rows), 940 courts. Fifteen show 0
  courts because their pages weren't fetched, and 40 ClubSpark entries lack an identifier, so the verifier will drop
  or fix some (D7). The 19 Better rows are 16 centres plus 3 Islington park anchors that are already in the catalogue.

**To confirm in task 1:** that S12 is merged; the live count of CourtSubscription rows in dev, to size the `Scan`; and
that `GET /courts` gains no `Content-Encoding` today (it decides D6's payload check).

## Decisions

### D1: A generator writes the catalogue, from a committed input

S12 settled that you edit the catalogue by hand. At 260 entries that is error-prone: each ClubSpark entry needs an
identifier, a `VenueID` URL, a booking window and a release minute (S12 D10, D13). So:

- `scripts/court-sources/venues.json` is the input and is edited by hand. Each row: `provider`, `identifier`, `name`,
  `area` (one borough; the CSV's `borough` column holds several for a venue on a boundary, such as Finsbury Park, and
  names non-London districts such as Elmbridge, so the conversion task picks one by hand), `postcode`, `lat`, `lng`,
  `courtCount`, and for ClubSpark the LTA `slug` and `guid`; for Better the `venueSlug` and `activitySlug`. The task
  that creates it converts `venues-ranked.csv` (it has these columns) and drops clubs.
- `scripts/build-court-catalogue.ts` reads it, calls `GetSettings` for each ClubSpark venue (the Guest role's
  `AdvancedBookingPeriod` and `NewDayBookingAvailabilityTime`, S12 I16), and writes `courts.generated.ts`: a sorted
  array of `Court` literals under a header saying it's generated and which command rebuilds it.
- Better entries are one per bookable activity, from `docs/reference/london-court-coverage/better-tennis-activities.json`
  (`tennis-court-outdoor`, `tennis-court-indoor`, `tennis-court-dome`; the coaching, drop-in and "additional player"
  categories are left out). The Verifier proves each `activitySlug` exists at its venue. Checked live on 2026-12-31
  (`better-verified.json`): the 19 court-hire activities all return priced, bookable slots, including Islington's
  `tennis-court-indoor` and `rosemary-gardens-tennis`, which the catalogue lacks today.
- The output is committed and reviewed as a diff. The script runs by you, not in CI, because it makes live calls
  (S12's authorisation covers them at this volume: about 260 calls, one a second, with the `CourtPing/1.0`
  User-Agent).
- `COURTS = [...HAND_WRITTEN, ...GENERATED]`. A generated entry whose provider key matches a hand-written one is
  skipped, so the 8 existing courts keep their IDs.
- IDs: `slug(name)`, lower-case, hyphens, at most 64 characters, with the area appended on a clash. A test fails on a
  duplicate ID or a duplicate provider key.

### D2: Location, area and court count on `Court`

```ts
interface Court {
  readonly id: CourtId;
  readonly displayName: string;
  readonly venue: BetterVenue | ClubSparkVenue;
  readonly daysAhead: number;
  readonly location: { readonly lat: number; readonly lng: number }; // WGS84, 5 decimal places
  readonly area: string;      // London borough, "Merton"
  readonly courtCount: number; // courts at the venue, shown as "6 courts"; informational only
}
```

`courtCount` is the provider's count when the catalogue was built. It never drives matching. Domain tests check the
location lies inside Greater London's bounding box (lat 51.28 to 51.70, lng -0.52 to 0.34) and that `area` isn't empty.

### D3: Postcode to location with a shipped outward-code table (Q1)

`frontend/src/features/alerts/model/outcode.ts` parses what the user typed. It accepts a full postcode, with or
without a space (`SW4 9AN`, `sw49an`), or an outward code alone (`SW4`, `e8`). It extracts the outward part with the
UK format rule `^[A-Z]{1,2}\d[A-Z\d]?` after removing spaces and, when the input has a 3-character inward tail
(`\d[A-Z]{2}`), cutting that. It then looks the code up in `outcodes.ts`, a `Record<string, [lat, lng]>` of about 250
London districts.

- The table is built once by `scripts/build-outcodes.ts` from `https://api.postcodes.io/outcodes/{code}` (public, no
  key, OGL data), for the London district list plus every outward code in the catalogue. It's committed, so the app
  never calls postcodes.io.
- The table is a separate lazy chunk, imported when the finder first mounts. It's about 4 kB gzipped.
- A well-formed outward code that isn't in the table gets "We only know London postcodes. Try a park or area name."
- Accuracy is the district's centre, so "nearest" can be off by a kilometre or two near a boundary. The row shows
  distance rounded to 0.1 mile and the heading says "near E8", not "from your door".

### D4: "Use my location" (Q4)

A button calls `navigator.geolocation.getCurrentPosition` with a 10 second timeout and `maximumAge` of 5 minutes. The
coordinates live in component state only. They aren't stored, logged or sent anywhere. Denied or unavailable shows "Couldn't get your
location. Type a postcode instead." The button is hidden when the API is missing.

### D5: Poll only watched courts (Q3)

`QueueCourtChecks` gains a `WatchedCourts` port: `list(): Promise<ReadonlySet<CourtId>>`. The adapter,
`DynamoWatchedCourts`, runs a paginated `Scan` on the CourtSubscription table with `ProjectionExpression: courtDayHour`
(a key attribute, so each item is about 25 bytes), takes the text before the first `#`, and returns the distinct IDs.
The use case queues `catalogue.all()` filtered to that set.

- An ID that isn't in the catalogue is ignored and logged once per run (a court was removed after someone saved it).
- If the `Scan` fails, the run throws. Falling back to "poll everything" would be the very load D5 exists to avoid, and
  the orchestrator's heartbeat alarm already covers a run that doesn't finish.
- IAM: the orchestrator's role gains `dynamodb:Scan` on the CourtSubscription table ARN only, not its index.
- Cost: a scan reads about 80 bytes of key per row. At 1,000 users with 30 rows each that is 2.4 MB, about 300 read
  units a scan (eventually consistent), 65 scans a day: under £0.10 a month. It grows with users, so §6.4 notes the point
  to revisit (about 100,000 rows, where Q3 (c) is the next step).
- Consequence: a court nobody watched has no stored availability until its first poll. S14's welcome email, sent when a
  user first saves, can therefore say "none free right now" for a court that is. The delay is at most 15 minutes and the
  next poll will alert normally. Recorded as a hand-off, not fixed here.

### D6: Contract and payload

`CourtView` adds `lat`, `lng` (numbers, 5 decimals), `area` (1 to 50 characters) and `courtCount` (integer 0 to 100).
`CourtsResponse.courts` becomes `.max(500)`. At about 270 entries the JSON is roughly 75 kB, mostly `bookingUrlTemplate`
(about 110 characters each). The cost is paid once per session (react-query keeps it), and a test fails above 120 kB so
growth is noticed. If it ever hurts, the template can move to the client because it is derivable from provider and ID.

The frontend and API deploy together in `TennisDev-App` (web content and API are the same stack), so the stricter
schema never meets an old API in dev.

### D7: The verifier

`scripts/verify-courts.ts` (user-run, one request a second):

- ClubSpark: `GetSettings` returns 200, the Guest window equals the entry's, and a `GetVenueSessions` for today lists at
  least one Tennis_Resource (`Category` 1). It flags `courtCount` that differs from the resource count by more than 2.
- Better: `activities/venue/{venueSlug}/categories/{activitySlug}` returns 200 with at least one location.
- Output: one line per entry (`ok`, `drift` or `fail`, with the reason) and a summary. Exit code 1 on any `fail`.
- A `fail` entry is removed from `venues.json` (not from the generated file), the generator is rerun, and the reason
  goes in the task. This is how the 40 entries without an identifier and the 15 zero-court pages get resolved.

### D8: One search box, two modes

The finder has one text input. What the user types decides the mode:

| Input | Mode | Results |
|---|---|---|
| Parses as a postcode or outward code | Distance | Every court, nearest first, each with its distance |
| Anything else (2+ characters) | Name | Courts whose name or area matches, best match first |
| Empty | Idle | No results. A hint shows examples |
| "Use my location" pressed | Distance | As above, from the device position |

Name matching (`courtSearch.ts`): lower-case, strip accents and punctuation, split into words. Every query word must
start a word in `name + " " + area`. Rank: all words in the name, then the name starts with the query, then the
shorter name. It's a pure function with property tests. Typing `mer` finds Merton and Mere Park; `park` finds many, so
the list is still paged (D9).

### D9: Layout

```
Your courts (3 of 10)                       <- hidden when none are chosen
 [Brockwell Park ×] [Clapham Common ×] [Finsbury Park ×]

Find courts
 [ Postcode, park or area            ]  (Use my location)

 12 courts near SW4                     <- aria-live
 ┌────────────────────────────────────┐
 │ ☐ Clapham Common        0.4 mi     │
 │   Wandsworth · 8 courts · ClubSpark│
 ├────────────────────────────────────┤
 │ ☑ Brockwell Park        1.9 mi     │
 │ ...                                │
 └────────────────────────────────────┘
            Show 8 more
```

- Each row is a toggle: the whole row is the control, 44 px high at least. A chosen row stays in the list with its
  box ticked, and also appears as a chip.
- The list shows 8 rows, then "Show 8 more". It resets to 8 whenever the query changes. (Superseded in S17: 3 rows and
  "Show N more" on phones, a scroll window about 3 rows tall from `sm` up.)
- At the cap, unticked rows are disabled and a line says "You can watch up to 10 courts. Remove one to add another."
- The chips are buttons labelled "Remove Brockwell Park". Removing one doesn't move focus off the strip.
- Courts the user saved that the catalogue no longer lists keep S10's warning with its "Remove" button, unchanged.
- The result count is announced politely ("12 courts near SW4", "No courts match 'xyz'").

### D10: Where it's used

`CourtFinder` replaces `CourtPicker` with the same props (`courts`, `value`, `onChange`, `problems`), so
`AlertsScreen`, `SetupScreen` and `editorState` change only the import. The `problems` messages for `noCourts` and
`tooManyCourts` still render beside the chips.

### D11: Privacy

The typed postcode and any device coordinates stay in component state. Nothing is written to `localStorage` or
`sessionStorage`, put in a URL, logged, or sent to the API. The finder adds no request.

### D12: Loading and failure

`GET /courts` is unchanged in how it's fetched. While the outward-code chunk loads (first mount only), the box works
for names and shows "Loading postcodes…" if a postcode is typed. If the chunk fails to load, postcode input falls back
to name search and shows "Postcode search isn't available. Try a park or area name."

## Module layout

```
scripts/court-sources/venues.json
scripts/build-court-catalogue.ts
scripts/build-outcodes.ts
scripts/verify-courts.ts
backend/src/domain/courts/Court.ts                     (+ location, area, courtCount)
backend/src/domain/courts/courts.ts                    (hand-written 8 + generated)
backend/src/domain/courts/courts.generated.ts          (generated)
backend/src/application/ports/WatchedCourts.ts
backend/src/application/use-cases/QueueCourtChecks.ts  (uses WatchedCourts)
backend/src/adapters/dynamodb/court-subscription/DynamoWatchedCourts.ts
backend/src/composition/queueCourtChecks.ts
packages/api-contracts/src/courts.ts
frontend/src/features/alerts/components/CourtFinder.tsx      (replaces CourtPicker.tsx)
frontend/src/features/alerts/components/CourtFinderRow.tsx
frontend/src/features/alerts/components/SelectedCourts.tsx
frontend/src/features/alerts/model/geo.ts
frontend/src/features/alerts/model/outcode.ts
frontend/src/features/alerts/model/outcodes.ts          (generated table, lazy)
frontend/src/features/alerts/model/courtSearch.ts
```

## Error handling

| Case | Behaviour |
|---|---|
| Postcode not in the table | Message under the box (D3), results stay empty |
| Geolocation denied, times out or missing | Message (D4), box still works |
| Outward-code chunk fails to load | Name search only, message (D12) |
| No name match | "No courts match 'xyz'." |
| `GET /courts` fails | Unchanged: `CourtsUnavailable` |
| `Scan` fails in the orchestrator | The run throws (D5) |
| A subscribed court ID isn't in the catalogue | Ignored by the orchestrator, logged once per run |
| Verifier finds a `fail` | Entry removed from `venues.json` and the reason recorded (D7) |

## Testing strategy

- **Backend unit:** catalogue invariants (unique IDs and provider keys, ID format and length, windows and release
  minutes in range, location inside Greater London, `area` set, `daysAhead` rule from S12 R2.4); `QueueCourtChecks`
  with a fake `WatchedCourts` (queues the intersection, ignores unknown IDs, empty set queues nothing); the adapter
  against DynamoDB Local (pagination, ID extraction); the mapper for new `CourtView` fields.
- **Contract:** `CourtsResponse` accepts 500 courts and rejects 501; the full real catalogue's JSON is under 120 kB.
- **Generator:** pure functions (ID slugging with clashes, sorting, window mapping) with fixtures from
  `backend/test/fixtures/clubspark/`, `forbidLiveFetch()` on.
- **Frontend unit and property (fast-check):** `parseOutcode` over valid and invalid shapes; `haversineMiles` (zero
  distance, symmetry, known London pair within 0.1 mile); `searchCourts` (every result matches every query word;
  ordering is stable); nearest-first ordering.
- **Component tests:** the finder in idle, distance, name, empty and capped states; chips add and remove; show more;
  the saved-but-unknown warning; the live region text; keyboard operation.
- **Accessibility:** axe-core on each state (S10's existing pattern).
- **Infrastructure:** the orchestrator's policy gains exactly one `dynamodb:Scan` statement on one table ARN.
- **Dev evidence (USER-RUN):** verifier summary; a scheduled run that polled only watched courts; the finder on a
  phone and a desktop width.

## Existing tests that change

- `CourtCatalogue`/`courts.test.ts`: the S12 test that listed exactly the 8 court IDs in order now checks the 8 are the
  first 8 and the rest are generated.
- `QueueCourtChecks` unit and integration tests: they assume every court is queued. They get a fake or seeded
  `WatchedCourts`.
- `packages/api-contracts` courts tests: the `.max(50)` case becomes `.max(500)`; fixtures gain the four fields.
- `AlertsScreen.test.tsx` and `SetupScreen.test.tsx`: queries for one checkbox card per court become finder
  interactions (type, pick).
- Infrastructure snapshot for the orchestrator's role policy.

## Risks

| Risk | Impact | Mitigation |
|---|---|---|
| ClubSpark volume at higher watched counts | Medium | Watched-only polling (D5). Agree a limit with ClubSpark before prod; their letter states none (S12 §6). |
| Outward-code centroids are coarse | Low | Say "near E8"; text search covers the rest. |
| Wrong or stale venue identifiers in 260 entries | Medium | The verifier (D7) and the S12 contract's loud failures (S12 R6). |
| A venue's page lists courts that aren't bookable by the public | Low | `courtCount` is informational; the provider reports open slots only. |
| Welcome email on a first-watched court (D5) | Low | Up to 15 minutes; hand-off to S14. |
| `GET /courts` payload grows with the catalogue | Low | 120 kB test (D6). |
