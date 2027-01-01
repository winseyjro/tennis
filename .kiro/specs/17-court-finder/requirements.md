# Requirements Document

## Introduction

S17 (`17-court-finder`) replaces the court picker with a search box and then adds seven Better courts. The finder takes a
postcode and sorts courts nearest first, or takes a park or borough name and filters by it. It shows the matches responsively (3 rows and a "Show N more" button on phones, a scroll window about 3 rows tall from `sm` up) and
keeps chosen courts as removable chips. It is built for a large catalogue and tested with 500 synthetic courts, though the
real catalogue is 10 courts after this spec.

The scope comes from [design.md](./design.md) (draft 2, 2026-12-31), with every gate 1 question written at its recommended
answer. Criterion IDs are written `R<n>.<m>`. S17 adds no table, key or access pattern. ClubSpark venues are out of scope,
including the five S12 left commented out on `main` while Cloudflare challenges requests from AWS.

## Glossary

- **User**: the project owner, who runs every command that uses the `tennis` aws-vault profile or calls a live provider.
- **Agent**: the Kiro task agent that implements this spec. It never runs `aws-vault exec`, never deploys and never calls a
  live provider.
- **Player**: a person using the web app.
- **Catalogue**: the `COURTS` list in `backend/src/domain/courts/courts.ts`, read through `CourtCatalogue`.
- **Existing_Courts**: the 3 active courts in `courts.ts` on `main`: `highbury-tennis`, `tennis-court-outdoor`,
  `tufnell-park-tennis`.
- **Withheld_Courts**: the 5 ClubSpark entries S12 left commented out: `brockwell-park-tennis`, `clapham-common-tennis`,
  `finsbury-park-tennis`, `victoria-park-tennis`, `wimbledon-park-tennis`.
- **New_Courts**: the 7 courts in design D5: `islington-indoor-tennis`, `lee-valley-indoor-tennis`,
  `rosemary-gardens-tennis`, `gunnersbury-park-tennis`, `lee-valley-outdoor-tennis`, `whitton-tennis`, `haggerston-tennis`.
- **Outward_Code**: the first part of a UK postcode, such as `SW4` or `E8`.
- **Outcode_Table**: `frontend/src/features/alerts/model/outcodes.ts`, mapping each London Outward_Code to a latitude and
  longitude.
- **Origin**: the point distances are measured from: an Outcode_Table entry, or the device's position.
- **Court_Finder**: the React component `CourtFinder`, which replaces `CourtPicker`.
- **Selected_Strip**: the row of removable chips for the courts the Player has chosen.
- **Result_List**: the list of courts the Court_Finder shows.
- **Scroll_Window**: the Result_List's container from the `sm` breakpoint (640 CSS px) up, tall enough for about 3 rows with the top of a 4th showing as a scroll hint, scrolling vertically for the rest. Below `sm` (phones) there is no Scroll_Window: the page scrolls.
- **Deploy_A**: the dev deploy of the finder (tasks 10 and 11). **Deploy_B**: the dev deploy of the New_Courts (task 14).
- **Verify_Command**: `npm run verify`.

## Requirements

### Requirement 1: Where a court is

**User Story:** As a Player, I want to see how far each court is, so that I can choose one I'll go to.

#### Acceptance Criteria

1. EVERY `Court` SHALL have `location` with numeric `lat` and `lng`, `area` as a non-empty string, and `courtCount` as an
   integer from 0 to 100.
2. THE unit tests SHALL fail IF a court's `location` lies outside lat 51.28 to 51.70 or lng -0.52 to 0.34, or its `area`
   isn't one of the 32 London boroughs or the City of London.
3. THE Existing_Courts SHALL have their `id`, `displayName`, `venue` and `daysAhead` unchanged, and SHALL gain the values in
   design D5.
4. `courtCount` SHALL be informational: no matching, polling or notification code SHALL read it.
5. THE Withheld_Courts SHALL stay commented out and unchanged, except that each commented entry SHALL gain `location`, `area` and
   `courtCount` lines with the values in design D5, so that uncommenting it later compiles.

### Requirement 2: The courts API

**User Story:** As the owner, I want the API to give the app everything the finder needs, so the app copies no court data.

#### Acceptance Criteria

1. `GET /courts` SHALL return `lat`, `lng`, `area` and `courtCount` for each court beside the existing fields, in the
   Catalogue's order.
2. `CourtView` SHALL require those four fields, with `lat` and `lng` numbers, `area` 1 to 50 characters and `courtCount` an
   integer from 0 to 100.
3. `CourtsResponse.courts` SHALL still accept 1 to 50 courts, `PreferencesBody.courts` at most 50, and
   `limits.maxCourts` and `limits.maxSubscriptionRows` SHALL still be 10 and 50.

### Requirement 3: The New_Courts

**User Story:** As a Player, I want the busiest Better courts available to watch, so I can get alerts for courts that sell
out.

#### Acceptance Criteria

1. THE Catalogue SHALL hold the Existing_Courts first, in their current order, followed by the New_Courts in the order of
   design D5: 10 courts in all, none of them ClubSpark.
2. EACH New_Court SHALL be a Better court with `daysAhead` 6, and the `id`, `displayName`, `venueSlug`, `activitySlug`, `area`,
   `courtCount` and `location` in design D5, subject to task 2's map check for `location`.
3. THE unit tests SHALL fail IF two courts share an `id`, or a Better court's `venueSlug` and `activitySlug` together.
4. THE Catalogue SHALL NOT contain Hampton, Teddington, Burnt Oak, Queensmead, New Barnet, Waltham Forest, Charlton, Britannia
   or Sutton courts.
5. THE Better client, provider, fixtures and matching SHALL be unchanged, and the existing booking-link tests SHALL cover
   each New_Court's `bookingUrlTemplate` (`https://bookings.better.org.uk/location/{venueSlug}/{activitySlug}/{date}/by-time`).
6. EACH New_Court's `courtCount` and window SHALL match what Better returns (R14.3).

### Requirement 4: Typing a postcode

**User Story:** As a Player, I want to type my postcode and see the nearest courts.

#### Acceptance Criteria

1. THE `parseOutcode` function SHALL accept a full UK postcode with or without a space, in any case, or an Outward_Code alone,
   and SHALL return the upper-case Outward_Code (`"sw49an"`, `"SW4 9AN"` and `"sw4"` all give `"SW4"`).
2. THE function SHALL return `undefined` for input that isn't a postcode or Outward_Code shape, including a word such as
   `"park"` and any input over 8 characters.
3. WHEN the Outward_Code is in the Outcode_Table, THE Court_Finder SHALL use its position as the Origin.
4. WHEN the input is a well-formed Outward_Code that isn't in the Outcode_Table, THE Court_Finder SHALL show "We only know
   London postcodes. Try a park or area name." and no results.
5. THE Outcode_Table SHALL hold every Outward_Code of the London boroughs' postcode districts that postcodes.io returns, and
   SHALL contain the Outward_Code of every Catalogue court's venue postcode (`N7`, `E20`, `W3`, `TW2`, `E2`).
6. THE `scripts/build-outcodes.ts` script SHALL write the table deterministically, sorted by code, with five-decimal numbers,
   and the table SHALL be committed so the app makes no request to postcodes.io.
7. THE table SHALL be at most 8,000 bytes gzipped.

### Requirement 5: Distance

#### Acceptance Criteria

1. THE `haversineMiles` function SHALL return the great-circle distance in miles between two points, with an Earth radius of
   3,958.8 miles, 0 for equal points and the same value in either direction (property tests check both).
2. THE distance between Trafalgar Square (51.5080, -0.1281) and Brixton Station (51.4627, -0.1145) SHALL be within 0.1 mile of
   3.2 miles.
3. A row in distance mode SHALL show the distance rounded to one decimal place as `0.4 mi`, and under 0.1 mile `< 0.1 mi`.
4. IN distance mode THE Result_List SHALL order every court by ascending distance, breaking ties by `displayName`.

### Requirement 6: Searching by name

#### Acceptance Criteria

1. WHEN the query isn't a postcode and has at least 2 characters after trimming, THE Court_Finder SHALL show courts whose
   `displayName` and `area` together contain every query word as the start of a word, ignoring case, accents and punctuation.
2. THE order SHALL be: courts whose `displayName` contains every word, then courts whose name starts with the query, then
   ascending name length, then `displayName`.
3. WHEN nothing matches, THE Court_Finder SHALL show "No courts match '<query>'." with the query escaped.
4. THE `searchCourts` function SHALL be pure, and a property test SHALL check that every returned court matches every query
   word.

### Requirement 7: The Court_Finder

**User Story:** As a Player, I want a short, searchable list instead of a wall of courts.

#### Acceptance Criteria

1. THE Court_Finder SHALL show one text input labelled "Find courts" with the placeholder "Postcode, park or area".
2. FROM the `sm` breakpoint up, THE Result_List SHALL render every matching row (at most the 50-court contract cap) inside a
   Scroll_Window about 3 rows tall with the top of a 4th showing, with an accessible name "Matching courts", scrollable by
   pointer and keyboard without smooth scrolling, and SHALL scroll back to the top when the query or Origin changes. There
   SHALL be no "Show more" button.
3. BELOW `sm`, THE Result_List SHALL have no inner scroll box, SHALL render only the first 3 matching rows, and, WHEN more match,
   SHALL show a button "Show N more" where N is the number of matches not yet shown. WHEN pressed, it SHALL render the remaining
   rows inline, move keyboard focus to the first newly shown row and disappear. The list SHALL collapse to 3 rows again WHEN the
   query or Origin changes. Rows not shown SHALL NOT be in the DOM. WHILE the input is empty and no Origin is set, THE
   Result_List SHALL show the Catalogue in its order in whichever layout applies.
4. EACH row SHALL show the court's name, `area`, `courtCount` as "6 courts" (or "1 court"), the provider's name and, in
   distance mode, the distance.
5. WHEN a row is pressed, THE court SHALL toggle in the Player's selection, and the row SHALL show its state with a
   checkbox role and `aria-checked`.
6. THE Selected_Strip SHALL show one chip per chosen court under the heading "Your courts (n of 10)", where 10 is
   `limits.maxCourts`, and SHALL be absent when none are chosen.
7. EACH chip SHALL be a button named "Remove <court name>", and WHEN pressed SHALL remove the court and keep keyboard focus
   inside the Selected_Strip, on the next chip or the heading when none is left.
8. WHEN the selection equals `limits.maxCourts`, THE unselected rows SHALL be disabled and a line SHALL say "You can watch up
   to 10 courts. Remove one to add another."
9. THE count of results SHALL be announced in a polite live region: "7 courts near N7", "3 courts matching 'park'", "No courts
   match 'xyz'."
10. WHERE the browser has `navigator.geolocation`, THE Court_Finder SHALL show a "Use my location" button that requests the
    position once, with a 10 second timeout, and uses it as the Origin; the heading SHALL read "n courts near you".
11. IF the position request is denied, fails or times out, THEN THE Court_Finder SHALL show "Couldn't get your location. Type
    a postcode instead." and leave the text input working.
12. WHERE the user has saved a court the Catalogue no longer lists, THE Court_Finder SHALL keep S10's warning and its "Remove
    it" / "Remove them" button, with the same wording.
13. THE Court_Finder SHALL show the `noCourts` and `tooManyCourts` problems beside the Selected_Strip as S10 R16 does.
14. IF the Outcode_Table chunk fails to load, THEN a typed postcode SHALL fall back to name search and show "Postcode search
    isn't available. Try a park or area name."

### Requirement 8: Where the Court_Finder is used

#### Acceptance Criteria

1. THE Court_Finder SHALL replace `CourtPicker` in the Alerts screen and in the Setup flow's courts step with the same props,
   and `CourtPicker.tsx` SHALL be deleted.
2. THE Court_Hours_Meter, `courtHours`, `validate`, `toBody` and `fromResponse` SHALL be unchanged.
3. THE Setup flow SHALL still not let the Player continue with no court chosen (S10 R14).
4. A saved preference with courts SHALL show them as chips on load, with no search needed.

### Requirement 9: Accessibility and small screens

#### Acceptance Criteria

1. EVERY control SHALL be reachable and operable by keyboard: the input, "Use my location", each row shown (and, on phones, the
   "Show N more" button) and each chip, in reading order, with a visible focus ring.
2. EVERY row and button SHALL be at least 44 by 44 CSS pixels.
3. THE finder SHALL have no horizontal scroll at 320 CSS pixels wide, and long names SHALL wrap.
4. THE axe-core checks SHALL report no violation in each state: idle, distance, name, no results, at the cap, location error,
   postcode not found.
5. THE finder SHALL NOT move focus on its own when results change, and SHALL NOT animate when `prefers-reduced-motion` is set.
6. NO information SHALL be conveyed by colour alone: a chosen row shows a tick and "Selected" to assistive technology.

### Requirement 10: Performance and size

#### Acceptance Criteria

1. THE Court_Finder SHALL bound the list's height whatever the Catalogue's size: on phones by rendering only 3 rows until "Show N more" is pressed, from `sm` up by rendering every row in one Scroll_Window of about 3 rows.
2. THE Outcode_Table SHALL load as its own lazy chunk, fetched when the Court_Finder first mounts, and SHALL NOT be in the Home
   route's or the Landing_Page's initial JS.
3. THE size budgets (`homeRouteJs` 210 kB, `landingJs` 130 kB, `css` 30 kB gzip) SHALL still pass without being raised.
4. A test with 500 synthetic courts SHALL show filtering and sorting complete in under 100 ms (the average of 20 runs on the
   test machine), to catch an accidental quadratic and nothing finer.

### Requirement 11: Privacy

#### Acceptance Criteria

1. THE typed postcode and any device coordinates SHALL stay in component state, and SHALL NOT be written to `localStorage`,
   `sessionStorage`, a cookie or the URL.
2. THE Court_Finder SHALL make no network request of its own, apart from loading the Outcode_Table chunk from the app's own
   origin.
3. THE CSP SHALL be unchanged, and the build test that checks it SHALL pass.
4. THE feature SHALL add no third-party script, font, image or API call.
5. THE Outcode_Table's source (ONS Open Postcode Directory, Open Government Licence v3.0) SHALL be credited in FRONTEND.md.

### Requirement 12: Polling and cost

#### Acceptance Criteria

1. THE orchestrator, worker, schedules and queues SHALL be unchanged: every Catalogue court is still queued on every run.
2. INFRASTRUCTURE.md §6.4 SHALL show the worker estimate for 10 courts at 5 seconds and at the 30 second timeout, and say it
   fits the free tier or what it costs, and flag anything above £5 a month.
3. INFRASTRUCTURE.md SHALL record the new request rate to Better (about 4,800 a day) and that ClubSpark receives none while
   its courts are withheld.

### Requirement 13: Boundaries

#### Acceptance Criteria

1. THE ClubSpark and Better clients and providers, their fixtures, the matching rules, the notifier and the alert emails SHALL
   be unchanged.
2. DATA_MODEL.md's table keys, indexes and access patterns SHALL be unchanged.
3. THE CSP, the CloudFront function, the API's routes, authorizers and throttling SHALL be unchanged.
4. THE `TennisProd-*` stacks and `legacy/` SHALL be unchanged.
5. THE `cdk diff` for `TennisDev-App` at each deploy SHALL show only changed code hashes and web content, and no changed IAM,
   table or schedule, and the other stacks' diffs SHALL be empty.
6. THE cdk-nag checks SHALL pass, and a suppression SHALL give its reason.

### Requirement 14: Deploys and evidence (gate 5)

#### Acceptance Criteria

1. BEFORE each deploy, THE Verify_Command SHALL pass and the build SHALL run first.
2. AFTER Deploy_A, a test user SHALL find a court by postcode, by name and with "Use my location", save it, and see it as a
   chip on a reload, at a phone width and a desktop width.
3. BEFORE Deploy_B, THE User SHALL run the commands task 12 prepares against Better's `v2/times` endpoint, one request a second,
   for each New_Court, and paste the results: each returns HTTP 200 with at least one `BOOK` slot within today to today + 5
   (Haggerston may show none on some days; one day with slots in the week is enough), and the largest `spaces` seen is at
   most the court's `courtCount`.
4. AFTER Deploy_B, a scheduled run's logs SHALL show slots written for at least five of the seven New_Courts, and
   `GET /courts` SHALL return 10 courts.
5. AFTER Deploy_B, a test user SHALL choose a New_Court by name and by postcode, and each court's "Book" link SHALL open
   Better's page for that activity.
6. THE evidence SHALL include `GET /courts`'s transfer size from the browser's network panel.

### Requirement 15: Docs and close-out

#### Acceptance Criteria

1. SPEC.md SHALL describe the court finder and the 10-court catalogue under FR1.
2. FRONTEND.md SHALL describe the Court_Finder, the Outcode_Table and its source, and its privacy rule.
3. INFRASTRUCTURE.md SHALL carry R12's estimate and rates.
4. THE hand-off in `docs/reference/LONDON_COURT_COVERAGE.md` SHALL say S17 built the finder and added seven Better courts, and that the remaining
   Better activities and every ClubSpark venue wait for a later spec (ClubSpark also waits for its Cloudflare rule).
5. SPEC_IMPLEMENTATION_PLAN.md SHALL have an S17 entry marked done, with its scope changes.
6. THE Verify_Command summary SHALL be pasted into the last task.
