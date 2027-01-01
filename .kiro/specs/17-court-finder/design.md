# Design Document: 17-court-finder

> **Status:** draft 2 (2026-12-31), gate 1 open. Draft 1 also generated about 260 ClubSpark venues; you narrowed S17 to
> the finder first, then ten Better courts, with "the LTA ones later". Draft 1's material for that later spec is
> parked in [`CLUBSPARK_EXPANSION_NOTES.md`](../../../docs/reference/CLUBSPARK_EXPANSION_NOTES.md). Every question below
> has a recommended answer, and `requirements.md` (R1–R15) and `tasks.md` (16 tasks) use them.
> **Depends on:** S12 (`12-clubspark-provider`), merged to `main` on 2026-12-31. S12 left its five ClubSpark courts
> commented out ("Withheld 2026-12-31: Cloudflare challenges requests from AWS IPs", 403 with `cf-mitigated: challenge`), so
> `main`'s catalogue is 3 active Better courts. S17 doesn't change that.

## Overview

The picker is a list of checkboxes, one per court. It works for a handful of courts and doesn't for 100. S17 builds the replacement
first, then uses it for seven more courts:

1. **A court finder.** One search box. Type a postcode and courts sort nearest first with distances. Type a park or
   borough and matching courts appear. Chosen courts sit above as removable chips. The list is responsive: on phones 3 rows and a "Show N more" button, from `sm` up a scroll window about 3 rows tall. It is
   built to handle a catalogue of hundreds, and tested with 500 synthetic courts, although the real catalogue is 10 after
   this spec.
2. **Seven more Better courts**, chosen from live data on 2026-12-31 for how often they sell out
   ([`better-verified.json`](../../../docs/reference/london-court-coverage/better-verified.json), the chat's busyness
   ranking). They are data only: the Better client and provider already handle them.

The finder is built and deployed first (design Q4). It starts with only the 3 active courts, and 10 after the new ones.

## Gate 1 answers

Drafted with every recommended answer.

| Q | Question | Recommended answer | What the design does |
|---|---|---|---|
| Q1 | How does a postcode become a location? | (a) A table of London outward codes (`SW4`, `E8`, about 250) shipped in the app. | `SW4 9AN` or `sw4` picks the centre of that district, accurate to about 1 to 2 km. Nothing leaves the browser, no third party, CSP unchanged (D3). Rejected: (b) `api.postcodes.io` from the browser (exact, but sends users' postcodes to a third party and widens `connect-src`); (c) a lookup route in our API (a function, a route and a cost for the same data). |
| Q2 | What shows before the user types? | (a) The catalogue in its order: 3 rows and "Show N more" on phones, a scroll window about 3 rows tall from `sm` up. | With 10 courts a blank box with a hint is worse than the courts. The new courts are ordered busiest first, so the top of the list is useful. When the catalogue is big, a later spec can replace this with a hint (D8). Rejected: (b) a hint only. |
| Q3 | A "Use my location" button? | (a) Yes. | Coordinates stay in memory (D4). About 25 lines. |
| Q4 | One deploy or two? | (b) Two: the finder, then the courts. | The second deploy changes the catalogue and nothing else. Trade-off: with 3 courts, all in Islington, Deploy_A can't show distance ordering in a meaningful way, so that evidence really comes after Deploy_B. If you'd rather deploy once, tasks 10 and 11 fold into 14. |
| Q5 | Which courts? | (a) The seven you named: Islington indoor, Rosemary Gardens, Lee Valley indoor and outdoor, Gunnersbury, Whitton and Haggerston. | Hackney Haggerston stays in despite a sample of 8 slots (your call). Hampton, Teddington, Burnt Oak, Queensmead, New Barnet, Waltham Forest, Charlton, Britannia and Sutton stay out: no bookings seen, or no slots. |
| Q6 | Change polling? | (a) No. | 10 courts is far inside the free tier (D6). Watched-court polling and a larger contract cap are for the ClubSpark spec. |
| Q7 | Branch and order | (a) On `spec/17-court-finder`, branched from `main` (S12 is merged). | You're on `spec/14-welcome-email` now; task 1 starts once that's committed. |

## Scope

- **Domain** (D2): `Court` gains `location: { lat, lng }`, `area` (borough) and `courtCount`. The 3 active courts and the 7 new ones get values by hand, and the 5 withheld ClubSpark entries get them inside their
  comment blocks so uncommenting them later compiles (D5).
- **Contract** (D7): `CourtView` gains `lat`, `lng`, `area` and `courtCount`. Caps and limits are unchanged.
- **Frontend** (D3, D4, D8 to D11): `CourtFinder` replaces `CourtPicker` in the Alerts screen and the Setup flow. New
  pure modules do the geography and the search. The outward-code table is a lazy chunk.
- **Catalogue** (D5): seven new Better entries appended to `courts.ts`.
- **Docs:** SPEC.md FR1, FRONTEND.md, INFRASTRUCTURE.md §6.4's estimate, the coverage doc, and
  SPEC_IMPLEMENTATION_PLAN.md.

## Out of scope

- Enabling S12's five withheld ClubSpark courts (blocked by Cloudflare, not by us), any other ClubSpark venue, a catalogue generator, a verifier script and watched-court polling. They
  go in a later spec, with the cost case in the parked notes.
- Raising `CourtsResponse`'s 50-court cap, and `maxCourts` (10) or `maxSubscriptionRows` (50).
- A map, directions, a saved home postcode, full-postcode precision.
- Any change to the Better client, provider, fixtures, matching or alert emails.
- The prod deploy, which stays with S11.

## Must not change

- The Better and ClubSpark clients, providers and fixtures.
- Court IDs of the 3 active courts (users have them saved), and S12's withheld ClubSpark entries apart from the three values added in their comments.
- `maxCourts`, `maxSubscriptionRows`, the court-hours meter and the validation rules.
- The CSP, the CloudFront function, the API's routes and authorizer, every table key and access pattern.
- `legacy/` and every `TennisProd-*` stack.

## References

- [`LONDON_COURT_COVERAGE.md`](../../../docs/reference/LONDON_COURT_COVERAGE.md) and `better-verified.json`.
- S12 design D10, D13 (catalogue entries, `bookingPageUrl`), I16 (windows).
- S10 R14, R16 and `frontend/src/features/alerts/components/CourtPicker.tsx`.
- `packages/api-contracts/src/courts.ts`, `backend/src/adapters/booking-providers/better/BetterProvider.ts`
  (`bookingUrlTemplate`).
- ONS Open Postcode Directory, Open Government Licence v3.0 (the outward-code centres, via postcodes.io).

## Confirmed facts

Checked on 2026-12-31, mostly with live calls to Better's `v2/times` endpoint:

- All seven new activities return priced, bookable slots (`action_to_show.status` `BOOK`, `FULL` when sold out), 60 minute
  slots, `spaces` up to the activity's court count.
- All ten Better activities (the 3 in the catalogue and the 7 new) release 6 days ahead at 22:00 (`first_bookable_at`),
  so each new court has `daysAhead` 6, the same as the existing Better courts.
- Venue and activity slugs: `islington-tennis-centre` with `tennis-court-indoor` and `rosemary-gardens-tennis`;
  `lee-valley-hockey-and-tennis-centre` with `tennis-court-indoor` and `tennis-court-outdoor`;
  `gunnersbury-park-sports-hub`, `whitton-sports-and-fitness-centre` and `hackney-parks`, each with
  `tennis-court-outdoor`.
- Sell-out rates in the sample (3 days, 7 days): Islington indoor 94% sold, Lee Valley indoor 94%, Rosemary Gardens 77%,
  Gunnersbury 26%, Lee Valley outdoor 17%, Whitton 33%, Haggerston 1 of 8 slots `FULL`. The window was a New Year
  weekend, so summer outdoor demand may differ.
- `MAX_COURTS` is 10 and `MAX_SUBSCRIPTION_ROWS` is 50. `CourtsResponse.courts` is `.max(50)`.
- `main`'s `courts.ts` has 3 active courts (`highbury-tennis`, `tennis-court-outdoor`, `tufnell-park-tennis`) and the five ClubSpark
  courts commented out. `LTA_PLAY_COURTS` is commented out with them.
- The CSP is `connect-src 'self' <API origin> <Cognito origin>`. The frontend uses `react-aria-components` 1.23.0 and
  Tailwind 4; size budgets are Home-route JS 210 kB, Landing JS 130 kB, CSS 30 kB (gzip).

**To confirm in task 1:** that `main` still has 3 active courts and the ClubSpark five commented out, and the court list
matches the plan below.

## Decisions

### D1: Order of work

The finder is built and deployed against the 3 active courts (with location data added by hand). Only then are the seven
courts added. The finder tests use a synthetic catalogue of 500 courts as well as the real one, so it is ready for a
catalogue that large without that being part of this spec's data.

### D2: Location, area and court count on `Court`

```ts
interface Court {
  readonly id: CourtId;
  readonly displayName: string;
  readonly venue: BetterVenue | ClubSparkVenue;
  readonly daysAhead: number;
  readonly location: { readonly lat: number; readonly lng: number }; // WGS84, 5 decimal places
  readonly area: string;       // London borough, "Islington"
  readonly courtCount: number; // courts at the court's venue, shown as "6 courts"; informational only
}
```

`courtCount` never drives matching or polling. Domain tests check `location` lies inside Greater London's bounding box
(lat 51.28 to 51.70, lng -0.52 to 0.34) and `area` is one of the 32 London boroughs or the City of London.

### D3: Postcode to location with a shipped table (Q1)

`model/outcode.ts` accepts a full UK postcode with or without a space, or an outward code alone, in any case, and
returns the upper-case outward code (`SW4 9AN`, `sw49an` and `sw4` give `SW4`). It looks the code up in `outcodes.ts`, a
`Record<string, readonly [lat, lng]>` of about 250 London districts.

- `scripts/build-outcodes.ts` builds the table once from `https://api.postcodes.io/outcodes/{code}` (public, no key, OGL
  data) for the London district list. It is committed, so the app never calls postcodes.io.
- The table is its own lazy chunk, loaded when the finder first mounts. It should be about 4 kB gzipped.
- A well-formed outward code that isn't in the table gets "We only know London postcodes. Try a park or area name."
- Accuracy is the district's centre, so "nearest" can be wrong by a kilometre or two near a boundary. The heading says
  "near E8", not "from your door".

### D4: "Use my location" (Q3)

`navigator.geolocation.getCurrentPosition`, 10 second timeout, `maximumAge` 5 minutes. Coordinates live in component
state only: not stored, logged or sent. Denied or unavailable shows "Couldn't get your location. Type a postcode
instead." The button is hidden when the API is missing.

### D5: The courts

Seven entries appended to `courts.ts`, after the 3 active courts and before the withheld block, busiest first. All are `system: "better"`, `daysAhead: 6`.

| ID | Display name | venueSlug / activitySlug | Area | Courts | Position (to check on a map) |
|---|---|---|---|---|---|
| `islington-indoor-tennis` | Islington Indoor Tennis | `islington-tennis-centre` / `tennis-court-indoor` | Islington | 6 | 51.54624, -0.12111 (Better's venue point) |
| `lee-valley-indoor-tennis` | Lee Valley Indoor Tennis | `lee-valley-hockey-and-tennis-centre` / `tennis-court-indoor` | Waltham Forest | 4 | 51.55325, -0.01615 (Better's venue point) |
| `rosemary-gardens-tennis` | Rosemary Gardens Tennis | `islington-tennis-centre` / `rosemary-gardens-tennis` | Islington | 2 | about 51.5400, -0.0870 (estimate) |
| `gunnersbury-park-tennis` | Gunnersbury Park Tennis | `gunnersbury-park-sports-hub` / `tennis-court-outdoor` | Hounslow | 8 | 51.50048, -0.28953 (Better's venue point) |
| `lee-valley-outdoor-tennis` | Lee Valley Outdoor Tennis | `lee-valley-hockey-and-tennis-centre` / `tennis-court-outdoor` | Waltham Forest | 6 | 51.55325, -0.01615 |
| `whitton-tennis` | Whitton Tennis | `whitton-sports-and-fitness-centre` / `tennis-court-outdoor` | Richmond upon Thames | 3 | 51.44600, -0.35400 (Better's venue point) |
| `haggerston-tennis` | Haggerston Tennis | `hackney-parks` / `tennis-court-outdoor` | Hackney | 3 | 51.53165, -0.06857 (postcode E2 8NH; Better's own point, 51.5524 -0.0228, looks wrong) |

The 3 active courts get location, area and count the same way, and so do the 5 withheld ClubSpark entries (in their
comments). From the coverage study and Better:

| Court | Area | Courts | Position (to check) |
|---|---|---|---|
| `highbury-tennis` | Islington | 11 | about 51.5475, -0.0990 (estimate) |
| `tennis-court-outdoor` | Islington | 2 | 51.54624, -0.12111 |
| `tufnell-park-tennis` | Islington | 2 | about 51.5590, -0.1370 (estimate) |
| `brockwell-park-tennis` | Lambeth | 6 | 51.44639, -0.10605 |
| `clapham-common-tennis` | Wandsworth | 8 | 51.45452, -0.15275 |
| `finsbury-park-tennis` | Haringey | 10 | 51.57013, -0.10366 (only an outward-code point) |
| `victoria-park-tennis` | Tower Hamlets | 3 | 51.54353, -0.03356 (LTA lists the park twice, Tower Hamlets with 3 courts and Hackney with 0) |
| `wimbledon-park-tennis` | Merton | 20 | 51.43519, -0.20147 (the LTA page says 21; S12's `GetSettings` count is 20) |

Positions marked "estimate" and "only an outward-code point" are not surveyed. Task 2 checks every position on a map and
records any correction. A wrong position moves a court by up to a few hundred metres in the distance list, nothing worse.

New court IDs avoid the activity slugs that repeat across venues (`tennis-court-outdoor` is used at four), so none of them
clashes with Islington's existing `tennis-court-outdoor` ID.

### D6: Cost and load (Q6)

The worker still queues every catalogue court every run: 10 courts. From INFRASTRUCTURE.md §6.4's own model (256 MB,
69 runs a day, 2,070 invocations a court a month): 10 courts at 5 seconds is about 26,000 GB-seconds a month, and at the
30 second timeout about 155,000. Both fit inside the 400,000 free GB-seconds. Task 13 repeats this in INFRASTRUCTURE.md.

Better receives 10 courts × 7 dates × 69 runs, about 4,800 requests a day, up from about 1,450. ClubSpark gets none while
its courts stay withheld. Better's terms have no prohibition on checking availability
([`BETTER_TOS_ANALYSIS.md`](../../../docs/reference/BETTER_TOS_ANALYSIS.md)); the threefold increase is the number to be
aware of.

The worker runs 2 checks at a time, so 10 courts at 5 seconds drain in under a minute.

### D7: Contract

`CourtView` adds `lat`, `lng` (numbers), `area` (1 to 50 characters) and `courtCount` (integer 0 to 100). Nothing else in
`courts.ts` changes: 10 courts is far under `.max(50)`. The frontend and API deploy together in `TennisDev-App`, so the
stricter schema never meets an old API.

### D8: One search box, two modes, and an idle list

| Input | Mode | Results |
|---|---|---|
| Parses as a postcode or outward code | Distance | Every court, nearest first, each with its distance |
| Anything else, 2 or more characters | Name | Courts whose name or area matches, best match first |
| Empty, no location | Idle | The catalogue in its order, 8 at a time (Q2) |
| "Use my location" pressed | Distance | As above, from the device position |

Name matching (`courtSearch.ts`): lower-case, strip accents and punctuation, split into words. Every query word must start
a word in `name + " " + area`. Rank: all words in the name, then the name starts with the query, then the shorter name.
Pure, with property tests.

### D9: Layout

```
Your courts (3 of 10)                       <- hidden when none are chosen
 [Islington Indoor ×] [Brockwell Park ×] [Lee Valley Indoor ×]

Find courts
 [ Postcode, park or area            ]  (Use my location)

 7 courts near N7                       <- aria-live
 ┌────────────────────────────────────┐
 │ ☐ Islington Indoor Tennis  0.1 mi  │
 │   Islington · 6 courts · Better    │
 ├────────────────────────────────────┤
 │ ☑ Highbury Fields Tennis   0.9 mi  │
 │ ...                                │
 └────────────────────────────────────┘
```

- Each row toggles its court. The whole row is the control, at least 44 px high. A chosen row stays in the list ticked
  and also appears as a chip.
- A `role="group"` named "Matching courts", responsive by a `useIsSmUp` hook (`matchMedia("(min-width: 640px)")` through `useSyncExternalStore`; true when `matchMedia` is missing, so jsdom and old browsers get the roomy layout). From `sm` up it holds every matching row with `max-h-[19rem]` and `overflow-y-auto` (3 rows and the top of a 4th as a hint, no smooth scroll, no `overscroll-behavior`) and scrolls back to the top when the query changes. Below `sm` it has no scroll box and holds only the first 3 rows, then a secondary "Show N more" button (N = matches minus 3) that renders the rest inline and moves focus to the first new row; the expansion resets when the query or origin changes. Rows are rendered or not, never hidden with CSS, so no hidden row can take focus and axe has nothing to flag. The rows are focusable, so Tab scrolls them into view and the window adds no tab stop of its own. The search box, chips and messages sit outside it.
- At the cap, unticked rows are disabled with "You can watch up to 10 courts. Remove one to add another."
- Chips are buttons labelled "Remove <name>". Removing one keeps focus inside the strip.
- A saved court the catalogue no longer lists keeps S10's warning and "Remove it" button, unchanged.
- The result count is announced politely.

### D10: Where it's used

`CourtFinder` takes `CourtPicker`'s props (`courts`, `value`, `onChange`, `problems`), so `AlertsScreen`, `SetupScreen` and
`editorState` change only the import. `noCourts` and `tooManyCourts` messages still render beside the chips.

### D11: Privacy

The typed postcode and any device coordinates stay in component state. Nothing goes to `localStorage`, `sessionStorage`, a
URL, a log or the API. The finder adds no request except loading its own lazy chunk.

### D12: Failure

If the outward-code chunk fails to load, postcode input falls back to name search with "Postcode search isn't available.
Try a park or area name." While it loads, a typed postcode shows "Loading postcodes…".

## Module layout

```
backend/src/domain/courts/Court.ts                       (+ location, area, courtCount)
backend/src/domain/courts/courts.ts                      (10 active courts)
packages/api-contracts/src/courts.ts                     (+ four fields)
backend/src/entrypoints/api/mappers.ts                   (maps them)
scripts/build-outcodes.ts
frontend/src/features/alerts/components/CourtFinder.tsx  (replaces CourtPicker.tsx)
frontend/src/features/alerts/components/CourtFinderRow.tsx
frontend/src/features/alerts/components/SelectedCourts.tsx
frontend/src/features/alerts/model/geo.ts
frontend/src/features/alerts/model/outcode.ts
frontend/src/features/alerts/model/outcodes.ts           (generated table, lazy)
frontend/src/features/alerts/model/courtSearch.ts
```

## Error handling

| Case | Behaviour |
|---|---|
| Postcode not in the table | Message under the box, results empty |
| Geolocation denied, times out or missing | Message, box still works |
| Outward-code chunk fails | Name search only, message |
| No name match | "No courts match 'xyz'." |
| `GET /courts` fails | Unchanged: `CourtsUnavailable` |
| A new Better court returns no slots | Normal: the worker writes nothing; no alert fires. Evidence checks (R14) |

## Testing strategy

- **Backend unit:** catalogue invariants for the 10 active courts (unique IDs and provider keys, location inside Greater London,
  `area` a London borough, `courtCount` 0 to 100, `daysAhead` 6 for Better courts); the mapper's four new
  fields; the contract.
- **Frontend unit and property (fast-check):** `parseOutcode`; `haversineMiles`; `searchCourts` (every result matches every
  word); nearest-first ordering; 500 synthetic courts filter and sort under 100 ms.
- **Component tests:** the finder in idle, distance, name, empty and capped states; chips; the scroll window; the unknown-court
  warning; the live region; keyboard operation; fake `navigator.geolocation`.
- **Accessibility:** axe-core on each state (S10's pattern).
- **Dev evidence (USER-RUN):** the finder on a phone and a desktop width after deploy A; each new court's live slots and a
  scheduled run writing them after deploy B.

## Existing tests that change

- `courts.test.ts` (S12): its list of catalogue IDs (3 active courts on `main`). It now checks the first 3 are unchanged and
  the next 7 are the new ones.
- Contract fixtures for `CourtView`, and every test that builds a `Court` or `CourtView` by hand.
- `AlertsScreen.test.tsx` and `SetupScreen.test.tsx`: queries for one checkbox card per court become finder interactions.

## Risks

| Risk | Impact | Mitigation |
|---|---|---|
| Outward-code centres are coarse | Low | "near E8" wording; text search covers the rest. |
| Estimated court positions are off | Low | Checked on a map in task 2; a few hundred metres at worst. |
| New courts rarely open (the quiet ones, or winter data) | Low | They only fire alerts when a slot opens; no extra cost beyond 10 courts' polling. |
| Better request volume triples | Low | About 4,800 requests a day; Better's terms don't forbid availability checks. |
| MUGA counts (Whitton, Haggerston) overstate tennis courts | Low | `courtCount` is informational. |
| The finder is overbuilt for 10 courts | Low | It is the stated priority, and the ClubSpark spec depends on it. |
| ClubSpark stays blocked by Cloudflare | Medium | Outside S17. The LTA-venue expansion can't ship until ClubSpark allows CourtPing's requests (S12's withheld note). |

## Follow-up: landing page "Courts we watch"

The Landing_Page's court list is compact, with no card borders or padding and no inner scroll box. Each court is a list item with its name and a smaller area line, in one list of two columns at `sm` and three at `lg`. On phones (`useIsSmUp` false) the first 3 show and the other courts sit in a native `<details>` whose `<summary>` reads "Show all N courts". The prerendered HTML uses the wide layout, so all courts are in it for search engines. Court names are list items, not `<h3>` headings.
