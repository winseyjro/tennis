# Implementation Plan: 17-court-finder

## Overview

S17 is built in TypeScript (strict), finder first: the starting point (task 1), location data and the contract (tasks 2–3),
the finder from the inside out (tasks 4–8), a checkpoint (task 9), **Deploy_A** and its evidence (tasks 10–11), then the
seven courts (tasks 12–14), docs (task 15) and close-out (task 16).

Conventions:

- **Test first.** Each implementation sub-task follows a sub-task that writes the failing tests for it. An implementation
  sub-task edits no test, apart from the existing tests listed in design "Existing tests that change".
- **Test names.** New blocks are prefixed `S17` and name the requirement, for example
  `describe("S17 R4.1 parseOutcode", ...)`.
- **Property tests** use fast-check, and every `fc.assert` is awaited (`scripts/test/fcAssert.test.ts`).
- **USER-RUN** steps need the `tennis` aws-vault profile or call a live provider. You run them and paste the output; the
  agent prepares each command and checks the evidence. The agent never runs `aws-vault exec`, never deploys and never
  calls Better or ClubSpark live. The one script the agent may run is `scripts/build-outcodes.ts` (task 5), which calls
  the public postcodes.io API.
- **Cost.** Task 15 records the estimate. Flag anything that could take the monthly bill past £5.
- **Branch.** `spec/17-court-finder`, made from `main` once S12 is merged (design Q7). Never stage any `tasks.meta.json`.
- **Temporary change after Deploy_A.** The "Use my location" button is disabled (R7.10, R7.11): its code in `CourtFinder.tsx` is
  commented out under `LOCATION` markers and its tests are skipped with a note, so restore them together. The search
  input placeholder is now "Postcode, park or court name" (was "Postcode, park or area").

## Tasks

- [x] 1. Starting point
  - Confirm S12 is merged to `main` (it is: PR #11), that your `spec/14-welcome-email` work is committed, and that
    `spec/17-court-finder` is branched from `main` with `.kiro/specs/17-court-finder/` carried over
  - Check design "Confirmed facts" and D5's court tables against the code (3 active courts, 5 ClubSpark commented out) and record any difference here. If one changes the
    design, stop and ask before task 2
  - Add an S17 entry to SPEC_IMPLEMENTATION_PLAN.md §3 and §4 if S12's merge dropped it, status "in progress"
  - Run `npm run verify` and paste its summary as the baseline
  - _Requirements: 3.1, 15.5_
- [x] 2. `Court` gains location, area and court count
  - [x] 2.1 Write failing tests
    - `backend/test/unit/domain/courts/courts.test.ts`: `S17 R1.1`, `R1.2` (inside Greater London, a London borough),
      `R1.3` (the 3 Existing_Courts' `id`, `displayName`, `venue` and `daysAhead` are unchanged)
  - [x] 2.2 Implement
    - `Court.ts`: add `location`, `area`, `courtCount` (design D2)
    - `courts.ts`: give the 3 Existing_Courts the values in design D5's second table, and add `location`, `area` and
      `courtCount` lines inside the 5 commented Withheld_Courts entries (`R1.5`); leave them commented
    - Fix every type error the new required fields cause in test fixtures and fakes
  - [x] 2.3 Check every position on a map (the Agent lists them, the User confirms, or the Agent checks them against the
    sources in design D5). Replace the "estimate" and "outward-code point" values with checked ones, and record each
    change here. Settle `wimbledon-park-tennis`'s `courtCount` (20 or 21) and which of LTA's two Victoria Park listings is
    the court S12 intends (both are in comments, so they only need to be right before uncommenting)
    - **Method (2026-12-31):** OpenStreetMap tennis pitches (`leisure=pitch`, `sport=tennis`, Overpass API), centre of the
      venue's pitches; full postcodes via postcodes.io. Positions moved in `courts.ts`:
      `highbury-tennis` 51.5475,-0.0990 → 51.5512,-0.0990 (8 pitches; 400 m);
      `tennis-court-outdoor` 51.54624,-0.12111 → 51.54568,-0.12249 (2 pitches; 110 m);
      `tufnell-park-tennis` 51.5590,-0.1370 → 51.55849,-0.13291 (2 pitches; 300 m);
      commented: `brockwell-park-tennis` → 51.45094,-0.10859 (6 pitches; 550 m), `finsbury-park-tennis` →
      51.56796,-0.10454 (8 numbered courts; 270 m), `victoria-park-tennis` → 51.54036,-0.03392 (4 pitches; 330 m),
      `wimbledon-park-tennis` → 51.43619,-0.20290 (19 pitches; 130 m). `clapham-common-tennis` kept (SW4 9AN; OSM's 6-pitch
      cluster is 120 m away, 2 more pitches are 800 m off, so it is not clear-cut).
    - **For task 12 (not in `courts.ts` yet):** `rosemary-gardens-tennis` 51.5400,-0.0870 → **51.53864,-0.08846** (2
      pitches; 150 m). `gunnersbury-park-tennis` 51.50048,-0.28953 → **51.49967,-0.29296** (8 pitches, matches the count; 250 m).
      `whitton-tennis` 51.446,-0.354 → **51.44674,-0.35016** (one OSM pitch, `access=customers`; 270 m; medium confidence).
      `lee-valley-*` 51.55325,-0.01615 is within 100 m of OSM's 6 pitches (51.5530,-0.0148): keep. `haggerston-tennis`
      51.53165,-0.06857 is E2 8NH confirmed by postcodes.io: keep. `islington-indoor-tennis`: Better's point 51.54624,-0.12111
      is 110 m from the centre's outdoor pitches; use 51.54568,-0.12249 too, or keep it (indoor courts are in the centre).
    - **`wimbledon-park-tennis` `courtCount` is 20.** Its `GetSettings` lists 20 resources, all `Category` 1 (tennis),
      `Court 1` to `Court 20` (`har/clubspark-capture-2026-12-29/L5-settings-wimbledonpark.body`), and `courtCount` is the
      ceiling for `spaces`, which counts bookable resources. LTA's 21 is not bookable here. OSM maps 19 pitches.
    - **Victoria Park: S12's entry is the wrong park.** `VictoriaParkTennis` and GUID `ad10232d-557e-…` are Victoria Park
      Tennis Courts (Glasgow City) (its `GetSettings` and `LTAPlayLogin` page name Glasgow Life; LTA's page is
      `victoria-park-tennis-courtsglasgow-city_ad10232d-…`). The London one is `VictoriaParkLONDON`, GUID
      `329bba54-4dbc-402e-a87e-0ecfeeabb0b5`, LTA slug `victoria-park`, E9 5DU, Tower Hamlets. The other London listing
      (`tennis-courts-at-victoria-park`, E9 5DY, Hackney, 0 courts) is not it. A warning is in the `courts.ts` comment.
    - **Left for the User:** before uncommenting Victoria Park, a `GetSettings` call for `VictoriaParkLONDON` for its
      window and release minute (the 7 and 00:00 now in the comment came from Glasgow) and its court count (LTA data 3; its
      ClubSpark page and OSM say 4), then fix `venueIdentifier` and `bookingPageUrl`. This touches S12's entry, which "Must
      not change" apart from the added values, so S12's spec needs a note too. Whitton's position is the weakest.
  - _Requirements: 1.1–1.5_
- [x] 3. The courts contract and API mapper
  - [x] 3.1 Write failing tests
    - `packages/api-contracts` courts tests: `S17 R2.2` (four fields required and bounded), `R2.3` (still 1 to 50 courts, and
      the limits 10 and 50)
    - `backend/test/unit/entrypoints/api/mappers.test.ts`: `S17 R2.1` (fields mapped, Catalogue order)
  - [x] 3.2 Implement `packages/api-contracts/src/courts.ts` and `backend/src/entrypoints/api/mappers.ts`; update the contract
    fixtures
  - _Requirements: 2.1–2.3_
- [x] 4. Geography and search (pure frontend modules)
  - [x] 4.1 Write failing tests
    - `frontend/test/features/alerts/model/geo.test.ts`: `S17 R5.1` (zero distance, symmetry as a property), `R5.2` (Trafalgar
      Square to Brixton), `R5.3` (rounding, `< 0.1 mi`), `R5.4` (ordering and the tie-break)
    - `frontend/test/features/alerts/model/outcode.test.ts`: `S17 R4.1`, `R4.2` (properties over generated postcodes in every
      case and spacing; rejects words and over-long input)
    - `frontend/test/features/alerts/model/courtSearch.test.ts`: `S17 R6.1`, `R6.2`, `R6.4` (every result matches every word, a
      property), accents and punctuation, and `R10.4` (500 synthetic courts under 100 ms, the average of 20 runs)
  - [x] 4.2 Implement `geo.ts`, `outcode.ts` (the parser only; the table arrives in task 5) and `courtSearch.ts`
  - _Requirements: 4.1, 4.2, 5.1–5.4, 6.1, 6.2, 6.4, 10.4_
- [x] 5. The Outcode_Table
  - [x] 5.1 Write failing tests
    - `scripts/test/buildOutcodes.test.ts`: `S17 R4.6` (sorted, deterministic, five-decimal numbers), with a fake postcodes.io
      response
    - `frontend/test/features/alerts/model/outcodes.test.ts`: `S17 R4.5` (the Outward_Code of every Catalogue court's venue
      postcode is present, from a list in the test of the 10 courts' postcodes) and `R4.7` (at most 8,000 bytes gzipped)
  - [x] 5.2 Implement `scripts/build-outcodes.ts` (npm script `outcodes:build`), run it (the Agent may run this one script),
    and commit `frontend/src/features/alerts/model/outcodes.ts`
  - [x] 5.3 Add the lazy loader `loadOutcodes()` (a dynamic `import()`) and `originFor(input)` combining `parseOutcode` and the
    table (R4.3, R4.4)
  - _Requirements: 4.3–4.7, 10.2_
- [x] 6. The Court_Finder components
  - [x] 6.1 Write failing tests
    - `frontend/test/features/alerts/components/CourtFinder.test.tsx`: `S17 R7.1` to `R7.4` (label and placeholder, the phone list (3 rows, "Show N more") and the sm+ scroll window, reset on query change, idle list in Catalogue order, row contents including "1 court"), `R7.5`
      (toggle and `aria-checked`), `R7.8` (cap), `R7.9` (live region text for each case), `R7.10`/`R7.11` (geolocation
      granted, denied, timing out, absent, with a fake `navigator.geolocation`), `R7.12` (the unknown-court warning
      unchanged), `R7.13` (`noCourts`, `tooManyCourts`), `R4.4` (postcode not found), `R6.3` (no match, query escaped),
      `R7.14` (the chunk failing falls back to names)
    - `SelectedCourts.test.tsx`: `S17 R7.6`, `R7.7` (focus moves to the next chip, then the heading)
    - `S17 R11.1`, `R11.2`: nothing is written to `localStorage`, `sessionStorage` or the URL, and the finder makes no `fetch`
    - A 500-court synthetic catalogue renders every row in one bounded scroll window from `sm` up, and only 3 rows plus "Show 497 more" on phones (`R10.1`)
  - [x] 6.2 Implement `SelectedCourts.tsx`, `CourtFinderRow.tsx` and `CourtFinder.tsx` from `react-aria-components` and the
    existing `ui/` components (`CheckboxCard`, `Button`, `Alert`, `TextField`), following S10's styling. Keep each file under
    200 lines
  - _Requirements: 4.3, 4.4, 6.3, 7.1–7.14, 10.1, 11.1, 11.2_
- [x] 7. Use the finder
  - [x] 7.1 Write failing tests
    - Update `AlertsScreen.test.tsx` and `SetupScreen.test.tsx` as design "Existing tests that change" says; add `S17 R8.1` to
      `R8.4` (a saved preference shows chips on load; Setup can't continue with none chosen)
  - [x] 7.2 Replace `CourtPicker` with `CourtFinder` in the Alerts screen and the Setup flow; delete `CourtPicker.tsx` and its
    tests; check `CourtHoursMeter`, `courtHours`, `validate`, `toBody` and `fromResponse` have no diff (`R8.2`)
  - _Requirements: 8.1–8.4_
- [x] 8. Accessibility, size and privacy checks
  - [x] 8.1 Write failing tests
    - `S17 R9.4`: axe-core on the finder in its seven states
    - `S17 R9.1`: keyboard walk-through (Tab order, Enter and Space on rows and chips)
    - `S17 R9.5`: no animation under `prefers-reduced-motion`
    - `S17 R11.3`, `R11.4`: the CSP build test passes unedited, and the built `dist/` has no new third-party host
  - [x] 8.2 Fix what they find. Don't weaken a test to pass it
  - [x] 8.3 `npm run build -w frontend` passes the size budgets unchanged (`R10.3`), and `dist/` shows the Outcode_Table as its
    own chunk absent from the Home route's and Landing_Page's initial files (`R10.2`). Paste the report
  - [x] 8.4 Check `R9.2` and `R9.3` by hand at 320 and 390 CSS pixels in the browser's device mode, and record what you saw
    - **Method (automated, not by hand):** Playwright 1.66.1's Chromium (headless, `isMobile`, touch, DPR 2) against the
      Vite dev server, with a temporary harness page (deleted afterwards) that rendered the real `CourtFinder` with 15
      mocked courts inside `<main class="mx-auto max-w-content px-4 py-6">`. One court name was 113 characters with no
      spaces, one id was unknown (warning Alert), and a run with `maxCourts=3` hit the cap. Geolocation was granted.
    - **States at both 320 and 390:** idle plus "Show 8 more" (15 rows, 3 chips), name search, postcode `N5`, "Use my
      location", at cap, and the unknown-court Alert.
    - **R9.2:** every `button`, `input` and `a` was at least 44x44 CSS px in every state (smallest height 44.0, smallest
      width 109.97; no element under 44 in either dimension).
    - **R9.3:** `scrollWidth == clientWidth` (320 and 390) in every state, and no element's box extended past the viewport.
      The 113-character name wrapped inside both the chip and the row.
    - **Not checked:** the harness is not the real shell (no header, tab bar or Alerts screen siblings, so no check of the
      full page's width), only Chromium (no iOS Safari or Android), no browser zoom or larger system text, and the dark
      scheme was not run. Visual only: the long-name chip is `rounded-full`, so when its text wraps to 5 lines the first
      and last lines touch or cross the curved border (seen in the screenshot). It breaks neither R9.2 nor R9.3. Consider
      `rounded-2xl` for chips, or leave it, since real court names are far shorter.
    - **The user should still check by hand:** the Alerts screen and Setup flow at 320 and 390 in device mode, ideally on
      a real iPhone.
  - _Requirements: 9.1–9.6, 10.2, 10.3, 11.3, 11.4_
- [x] 9. Checkpoint
  - Run `npm run verify` (all steps) and paste the summary
  - Run `npx cdk synth --strict` and the audit, and paste the result
  - Ask the User if there are open questions before Deploy_A
- [x] 10. USER-RUN: Deploy_A (gate 5)
  - USER-RUN: build first (`npm run build`), then `aws-vault exec tennis -- npx cdk diff TennisDev-App`. The Agent checks the
    diff is only R13.5's (code hashes and web content) and that every other stack's diff is empty
  - USER-RUN: `aws-vault exec tennis -- npx cdk deploy TennisDev-App`
  - Check `https://dev.courtping.net/` loads
  - _Requirements: 13.5, 14.1_
- [x] 11. Evidence for Deploy_A
  - USER-RUN: with a dev test user, find a court by postcode, by name and with "Use my location", save, reload and see the
    chips, at a phone width and a desktop width; paste what you saw (`R14.2`)
  - Paste `GET /courts`'s transfer size from the network panel (`R14.6`)
  - Note anything awkward about the finder with only 3 courts, for the later spec
  - _Requirements: 14.2, 14.6_
- [x] 12. The seven courts
  - [x] 12.1 Write failing tests
    - `courts.test.ts`: `S17 R3.1` (10 courts: the 3 Existing_Courts first, then the 7 in D5's order, none ClubSpark), `R3.2` (each entry's
      fields, `daysAhead` 6), `R3.3` (unique `id` and unique venue and activity pair), `R3.4` (none of the excluded venues)
    - A booking-link test: each New_Court's `bookingUrlTemplate` matches `R3.5`'s pattern
    - The S12 test that lists the catalogue's IDs becomes the "first 3" check
  - [x] 12.2 Implement the seven entries in `courts.ts`, with the positions task 2.3 settled for any shared venue
  - [x] 12.3 Prepare the User's commands (one `curl` per New_Court, with the app's headers and `Accept: application/json`) for
    `https://better-admin.org.uk/api/activities/venue/{venueSlug}/activity/{activitySlug}/v2/times?date=<day>`, for
    today to today + 5
    - Written to `.kiro/specs/17-court-finder/task-13-commands.md` (a `bt` shell function holding the curl, called once per court, with what to check)
  - _Requirements: 3.1–3.5_
- [x] 13. USER-RUN: check the seven courts live
  - USER-RUN: run the commands from 12.3 one request a second. Paste the status, the number of `BOOK` slots and the largest
    `spaces` for each court
  - The Agent checks `R14.3`: 200, at least one `BOOK` slot in the week, `spaces` at most `courtCount`. If a court fails,
    leave it out of the Catalogue and record why. If a `courtCount` is lower than `spaces`, correct it
  - Open one booking link per New_Court in a browser (the Agent builds them from `bookingUrlTemplate`, with a date that has slots) and confirm each lands on the right Better page
  - _Requirements: 3.6, 14.3_
- [x] 14. USER-RUN: Deploy_B (gate 5) and evidence
  - USER-RUN: build, `cdk diff TennisDev-App` (only code hashes, R13.5), then `cdk deploy TennisDev-App`
  - After the next scheduled run, paste the worker's logs showing slots written for the New_Courts (`R14.4`: at least five of
    seven) and `GET /courts` returning 10 courts
  - USER-RUN: choose a New_Court by name and by postcode, and open its "Book" link (`R14.5`)
  - **Outcome:** the user confirmed Deploy_B and that the pages looked right. The R14.4 worker-log paste was not captured.
  - _Requirements: 13.5, 14.1, 14.4, 14.5_
- [x] 15. Docs
  - SPEC.md and FRONTEND.md including the OGL credit (R11.5, R15.1, R15.2)
  - INFRASTRUCTURE.md §6.4: the 10-court worker estimate at 5 seconds and at 30 seconds, and the Better request rate (R12.2, R12.3)
  - README.md and ARCHITECTURE.md if they list the court count
  - `docs/reference/LONDON_COURT_COVERAGE.md` hand-off (R15.4)
  - _Requirements: 11.5, 12.2, 12.3, 15.1–15.4_
- [x] 16. Close-out
  - SPEC_IMPLEMENTATION_PLAN.md: S17 done with its scope changes; note the later ClubSpark spec and that
    `docs/reference/CLUBSPARK_EXPANSION_NOTES.md` holds its starting point (R15.5)
  - Run `npm run verify` and paste the summary (R15.6)
  - List what remains: the other Better activities that sell out less (Hampton, Teddington, Burnt Oak, Queensmead, Britannia,
    Charlton, New Barnet, Waltham Forest, Sutton), and every ClubSpark venue, including S12's five, which wait for ClubSpark's Cloudflare rule
  - **Remaining after S17:** other Better activities (Hampton, Teddington, Burnt Oak, Queensmead, Britannia, Charlton, New Barnet,
    Waltham Forest, Sutton); every ClubSpark venue, including S12's five waiting on ClubSpark's Cloudflare rule; the Victoria Park
    London fix (`VictoriaParkLONDON`, see 2.3); restoring "Use my location" (`LOCATION` markers in `CourtFinder.tsx`, plus its
    skipped tests).
  - _Requirements: 15.5, 15.6_

> **Follow-up (scroll window):** the "8 rows then Show 8 more" paging (R7.2, R10.1) was replaced by a scroll window about 5 rows
> tall in `CourtFinder.tsx`, and the landing page's "Courts we watch" now uses the same window (`LandingPage.tsx`). Tests updated to match.
>
> **Follow-up (phones):** the inner scroll window trapped swipes and took too much room on phones. `CourtFinder.tsx` is now responsive
> through `ui/useIsSmUp.ts`: below `sm` it shows 3 rows and "Show N more" (N is the true remainder, no inner scroll), from `sm` up a
> scroll window about 3 rows tall. The landing "Courts we watch" is a compact borderless list (2 columns at `sm`, 3 at `lg`), with the
> first 3 and a native `<details>` "Show all N courts" on phones; court names are list items, not `<h3>`. R7.2, R7.3, R9.1 and R10.1,
> design.md and the tests (CourtFinder, a11y Tab order, 500-court, LandingPage, prerender) were updated; both layouts are axe-clean.
>
> **Follow-up (hero court orientation):** the chalk court lines in the landing `Hero()` now follow the screen, swapped after the user
> saw the first attempt on real devices. Below `sm` (phones) the court is landscape (tramlines horizontal at `inset-y-[12%]`, net
> vertical at `left-1/2`); from `sm` up (laptops) it is portrait (tramlines vertical at `inset-x-[12%]`, centre line horizontal at
> `top-1/2`), using Tailwind responsive utilities only. Same colour and 25% opacity, still `aria-hidden` and `pointer-events-none`.
> No test asserted the class names. Checked in headless Chromium at 390 and 1024 px.

> **Follow-up (Alerts discard and fixed chrome):** on `/alerts` the Save_Bar's "Unsaved changes" text is now a "Discard changes"
> secondary button (shown only with unsaved changes; resets to the last saved preferences, no confirm, focus to the `<h1>`).
> Setup is unchanged. The banner (`AppShell`, `PublicLayout`) is `sticky top-0 z-40`; the tablet top bar and the laptop sidebar are
> sticky below it (`top-chrome` utility in `base.css`), and `html` has `scroll-padding-top` so anchors clear it. The document still
> scrolls, so the tab bar and Save_Bar are unchanged. Checked in headless Chromium at 390, 900 and 1280 px.
