# Implementation Plan: 05-court-polling

## Overview

S05 is built in TypeScript (strict), from the inside out. The catalogue and court limit come first (task 1), with
the Tufnell fixture capture next to them (task 2, which waits for your approval of the Better GETs). Then the
use case is rewritten for parallel dates, AP-03 and per-date failure isolation (task 3), the worker handler gains
the stale check and the new log fields (task 4), and the dev trigger learns the new lines (task 5). A backend
checkpoint follows (task 6). The infrastructure changes come after it (task 7), then a full checkpoint (task 8), the
dev deploy and its evidence (task 9, USER-RUN), and the documentation close-out with the final verify (task 10).

Conventions:

- **Test first.** Each implementation sub-task is preceded by a sub-task that writes or updates the failing tests
  for it. The normal task agent does both (S00's `test-author` agent is still deferred). An implementation sub-task
  edits no test, except where its own text says so.
- **Test names.** The S02 test files use S02's requirement numbers. Every new block in them is prefixed `S05`, for
  example `describe("S05 R5.1 / AP-03 CheckCourtAvailability closes a vanished open slot", ...)`. New files use S05
  numbers without a prefix. Existing S02, S03 and S04 cases change only where R13.9 allows, and each such change is
  listed in its sub-task's note.
- **Property tests** use fast-check 5.0.1 with `import * as fc from "fast-check"`, `numRuns: 100`, one test per
  property, and a comment tag `Feature: 05-court-polling, Property N: <title>`. `fc.record` builds null-prototype
  objects, so expected values are written as plain literals. Oracles use plain loops over the generated data, not
  `SlotChangeDetector` or `hasSameStateAs`. Every property test sub-task is required, as in S04: the new ones
  (3.6–3.9 and 4.3) and the update of the existing S02 Property 5 (3.4), which fails otherwise.
- **Snapshots.** Four sub-tasks change files that the Lambda bundles import (1.2, 3.5, 4.2) or the App stack itself
  (7.2). Each regenerates the snapshots with `npm test -w infrastructure -- -u`. After 1.2, 3.5 and 4.2, the App
  entries may differ from `main` only in `S3Key` lines; after 7.2, only in the R13.10 items. The Stateful entries
  never change (R13.2). These sub-tasks sit in different dependency waves, so the snapshot file is never written by
  two tasks at once.
- **USER-RUN** steps need the `tennis` aws-vault profile. The user runs them, from `infrastructure/` unless stated,
  and pastes the output; the agent prepares each command with its placeholders filled in and checks the evidence.
  The agent never runs `aws-vault exec`, never deploys `TennisProd-*`, `TennisAccount` or the legacy stack, and runs
  `npm run build` and `npm run verify` immediately before the deploy.
- **APPROVAL-GATED** steps make a request outside the repository. The agent asks first, waits for a yes, and makes
  only the requests approved. The only such step is the Tufnell capture (2.1): at most 3 GETs to Better's public
  times endpoint from the agent's machine, never through AWS (D8, D25).
- **Never stage or commit.** Changes are left uncommitted for the user to review. In particular, never stage
  `better-d7.json` or any `tasks.meta.json`.

## Tasks

- [x] 1. Add the third court and the court limit
  - [x] 1.1 Write failing tests for the catalogue, the court limit and the orchestrator's court count
    - `backend/test/unit/domain/courts/courts.test.ts`: the block `R3.1 COURTS holds exactly the highbury-tennis and tennis-court-outdoor Better courts` becomes a three-court block (R13.9 allows the rename): `highbury-tennis`, `tennis-court-outdoor`, `tufnell-park-tennis` in that order, with `tufnell-park-tennis` displayed as `Tufnell Park Tennis` at `{ system: "better", venueSlug: "islington-tennis-centre", activitySlug: "tufnell-park-tennis" }`
    - New `backend/test/unit/config/courtLimit.test.ts`: `COURT_LIMIT` is 8; `COURTS.length <= COURT_LIMIT`, failing through `courtLimitProblem(size, limit)` (a helper in the test file) with `"COURTS holds <size> courts, more than COURT_LIMIT <limit>: redo the worker cost estimate (INFRASTRUCTURE.md §6.4) before raising the limit"`; a second case calls the helper with 9 and 8 and checks the message names both numbers, and that it returns `undefined` for 8 and 8
    - `backend/test/unit/entrypoints/engine/createOrchestratorHandler.test.ts`: the case `queues each catalogue court once and returns { courtsQueued: 2 } for the schedule fixture` expects `{ courtsQueued: 3 }` and the three IDs in catalogue order, and its name says 3 (R13.9 court-count case)
    - Run `npx jest --selectProjects unit backend/test/unit/domain/courts backend/test/unit/config backend/test/unit/entrypoints/engine/createOrchestratorHandler.test.ts`: only these cases fail, `courtLimit.test.ts` with "Cannot find module"
    - **Missed, fixed in 1.2 (user-approved):** `backend/test/unit/application/use-cases/QueueCourtChecks.test.ts` also runs the real `COURTS`. Its case `enqueues both S02 catalogue courts once each, in order, and reports two courts queued (D33)` became `enqueues the three catalogue courts once each, in order, and reports three courts queued (D33, S05 D3)`, expecting the three IDs in catalogue order and `{ courtsQueued: 3 }` (R13.9 court-count case, added there)
    - _Requirements: 1.5, 2.1, 2.2, 2.3, 2.4_
  - [x] 1.2 Add `tufnell-park-tennis` to `courts.ts` and create `backend/src/config/courtLimit.ts`
    - Per the design's "Court catalogue and limit"; `COURT_LIMIT` is the only export of `courtLimit.ts` and nothing in `backend/src` imports it (D5)
    - Regenerate the snapshots; confirm the App entries differ from `main` only in `S3Key` lines and the Stateful entries not at all
    - No test edited. Run `npm run build`, `npm run lint`, `npm run test:unit`, `npm test -w infrastructure`
    - _Requirements: 1.5, 2.1, 2.2, 2.3, 2.4, 13.4_

- [ ] 2. Record the Tufnell Park response
  - [ ] 2.1 Capture the fixture (APPROVAL-GATED, at most 3 GETs, no AWS)
    - Ask the user to approve up to 3 GETs to `https://better-admin.org.uk/api/activities/venue/islington-tennis-centre/activity/tufnell-park-tennis/v2/times`, for the London dates today + 1, + 2 and + 3, named in the question. Make no request before the yes
    - For each date in that order, until one response holds a bookable entry: `curl -sS --max-time 10 -o /tmp/tufnell-<YYYY-MM-DD>.json -w '%{http_code}\n' -H 'Accept: application/json' -H 'Origin: https://bookings.better.org.uk' -H 'Referer: https://bookings.better.org.uk/' -H 'User-Agent: Mozilla/5.0 (compatible; TennisCourtNotifier/1.0)' 'https://better-admin.org.uk/api/activities/venue/islington-tennis-centre/activity/tufnell-park-tennis/v2/times?date=<YYYY-MM-DD>'` (the Better client's headers)
    - Count bookable entries with `node -e 'const d=require("/tmp/tufnell-<YYYY-MM-DD>.json").data;console.log(d.filter(e=>e.action_to_show&&e.action_to_show.status==="BOOK"&&e.spaces>0).length)'`. A non-200 status or a count of 0 moves to the next date; stop sending at the first count ≥ 1 (D25)
    - Keep that body, unchanged, as `backend/test/fixtures/better/times-tufnell-park-tennis-<YYYY-MM-DD>.json` (the requested date); delete the other `/tmp/tufnell-*.json` files. Check that the body's only top-level key is `data` and that no entry names a booking or a user, as for the S02 fixture
    - If none of the 3 responses has a bookable entry, stop and ask the user; send no fourth request
    - Record here: the dates requested, each HTTP status and bookable count, the file kept and the capture date
    - **Attempt 1, 2026-12-27 (London), NOT DONE.** Approved and sent 3 GETs from the agent's machine:
      2026-12-28 → 200, 0 bookable; 2026-12-29 → 200, 0 bookable; 2026-12-30 → 200, 0 bookable. Each body was
      `{"data": []}` (no entries at all, likely a holiday or winter closure). No file kept; the `/tmp` bodies were
      deleted. The user chose to leave the task open and retry on a later date with a new approval
    - **Attempt 2, 2026-12-27 18:42 (London), NOT DONE.** Purpose: tell a holiday closure apart from a wrong slug.
      Offline: the slugs come only from the legacy config (`legacy/lambda/src/config.ts`, repeated in
      `docs/reference/COURT_CONFIGURATION.md`). The S02 Highbury fixture came from the browser HAR, not from curl.
      The S02 dev Worker sends the curl's headers and got 13–14 bookable `tennis-court-outdoor` slots at this venue
      on 26–27 Dec, so the headers aren't the cause. The user approved these 5 GETs, sent in order from the agent's
      machine with the curl headers above, not through AWS:
      1. `…/activity/highbury-tennis/v2/times?date=2026-12-28` (control) → 200, `{"data": []}`, 0 entries, 0 bookable
      2. `https://better-admin.org.uk/api/activities/venue/islington-tennis-centre/categories/tufnell-park-tennis`
         (HAR path pattern) → 200: name `Tufnell Park Tennis`, `v2_slug` `tufnell-park-tennis`, `v2_type`
         `resources`, parent `tufnell-park`, locations Tufnell Park Court 1 and 2 at `islington-tennis-centre`
      3. `https://better-admin.org.uk/api/activities/venue/islington-tennis-centre/activity-category/tufnell-park-tennis/dates`
         (HAR path pattern) → 200: 2026-12-27 (today) to 2027-01-01
      4. `…/activity/tufnell-park-tennis/v2/times?date=2026-12-31` → 200, 0 entries, 0 bookable
      5. `…/activity/tufnell-park-tennis/v2/times?date=2027-01-01` → 200, 0 entries, 0 bookable

      **Diagnosis: holiday closure, not a slug problem.** Better knows the slug (GET 2) and lists dates for it
      (GET 3), and the known-good Highbury court returns the same empty list on 2026-12-28 (GET 1). Better's
      window is today to today + 5 before the 22:00 release (GET 3, D32), so a date in the week of Monday 2027-01-04
      can't be fetched before 22:00 on Tuesday 2026-12-29. No file kept; all `/tmp` bodies were deleted. **Accepted
      deviations:** 5 requests beyond D25's 3 (8 in total over both attempts), GETs 4–5 for today + 4 and + 5 instead
      of + 1 to + 3, and GETs 1–3 to a court or endpoint other than the Tufnell times endpoint
    - **Attempt 3, 2026-12-27 18:49 (London), NOT DONE.** Purpose: the user disputed attempt 2's closure diagnosis
      and asked for the whole week ("just send requests for next 7 days and figure out what's going on for tufnell
      park"). Offline first: the HAR (`har/bookings.better.org.uk.har`, 2026-11-12) has one times request, for
      Highbury, and the website sent it to the same path as ours, `…/activity/highbury-tennis/v2/times`, with the only
      query parameter `date=YYYY-MM-DD`. It got 8 entries, 6 bookable. Only the headers differ: the browser sends a
      Chrome `user-agent`, `accept-language`, `sec-ch-*`/`sec-fetch-*`, `priority`, and a `referer` of the page URL
      (`…/location/islington-tennis-centre/highbury-tennis/<date>/by-time`). Legacy (`legacy/lambda/src/betterClient.ts`)
      and `BetterApiClient.ts` build the same path and parameter as our curl. The HAR has no Tufnell request. Sent from
      the agent's machine, not through AWS, 18:49:09–18:49:38:
      1. Tufnell `v2/times`, task 2.1's curl and headers exactly, one GET per date:

         | Date | Status | Entries | Bookable |
         | --- | --- | --- | --- |
         | 2026-12-27 (today) | 200 | 0 | 0 |
         | 2026-12-28 | 200 | 0 | 0 |
         | 2026-12-29 | 200 | 0 | 0 |
         | 2026-12-30 | 200 | 0 | 0 |
         | 2026-12-31 | 200 | 0 | 0 |
         | 2027-01-01 | 200 | 0 | 0 |
         | 2027-01-02 (today + 6) | 422 | `errors.date` "within the valid days" (D32) | – |

      2. Diagnostics (4 of the 6 approved):
         - D1, control: `…/activity/tennis-court-outdoor/v2/times?date=2026-12-28`, our curl → 200, 8 entries, 5 bookable
         - D2, header difference: Tufnell `v2/times?date=2026-12-28` with the HAR's browser headers, `referer`
           `…/location/islington-tennis-centre/tufnell-park-tennis/2026-12-28/by-time` → 200, `{"data":[]}`
         - D3: `…/categories/tennis-court-outdoor` (HAR path pattern) → 200, `v2_type` `resources`, parent `tennis`,
           Outdoor Court 1 and 2 at `islington-tennis-centre`; the same type as Tufnell (attempt 2, GET 2)
         - D4: `…/categories/tufnell-park` (the `parent_slug` from attempt 2, GET 2) → 404 `Not Found`; a parent
           group isn't served by the categories endpoint, so this tells nothing about Tufnell's sessions

      **Diagnosis: not a request problem.** Our request has the website's path and query parameter (HAR), uses a
      slug Better knows (attempt 2, GET 2), returns slots for a sibling `resources` category at the same venue on the
      same date (D1), and gives the same empty list with the browser's headers (D2). So Better's API lists no Tufnell
      sessions for 27 Dec–1 Jan. It does the same for Highbury, which S02's dev Worker saw empty on all 7 dates from
      26 Dec. The two park sites are empty while the centre's own outdoor courts have slots. Why Better lists nothing
      can't be seen from the API: a holiday or winter closure of the park courts fits, but isn't proven.
      **Corrections to attempt 2:** its window claim holds (today + 6 answered 422 at 18:49, before the 22:00
      release). Its "holiday closure" diagnosis was stated as a fact without proof; the evidence shows only that Better
      lists no sessions. If the user sees Tufnell sessions on the website, a HAR of that page would show which request
      it makes; none of ours could. No file kept; all `/tmp` bodies were deleted. `courts.ts`, the adapter and the spec
      are unchanged. **Accepted deviations (user-approved in chat):** 11 requests beyond D25's 3 (19 over three
      attempts): the 7 dates today to today + 6 instead of + 1 to + 3, all sent rather than stopping at the first
      bookable one, and 4 diagnostics to another court or endpoint
    - **DEFERRED, 2026-12-27:** not run; the user chose to defer it and move on. Marked done in the task tracker only
      to unblock later tasks.
    - _Requirements: 11.1, 11.3_
  - [ ] 2.2 Write the `BetterProvider` tests for the Tufnell fixture
    - `backend/test/unit/adapters/booking-providers/better/betterFixtures.ts`: add the fixture name to `BetterFixture`, a `tufnell-park-tennis` `Court` built like the existing Highbury one, and the capture date in the doc comment
    - `BetterProvider.test.ts`, new block `S05 R11 BetterProvider on the recorded tufnell-park-tennis fixture`, through an injected fetch: the oracle (`action_to_show.status === "BOOK"` and `spaces > 0`, read straight from the JSON) finds at least one entry; the provider returns exactly one open `CourtSlot` per oracle entry, in response order, with `id` `tufnell-park-tennis#<date>#<start>`, the entry's `spaces`, and the booking URL `https://bookings.better.org.uk/location/islington-tennis-centre/tufnell-park-tennis/<date>/by-time`, and nothing else; the request path names the Tufnell activity
    - `forbidLiveFetch()` stays in the file, so the test can't reach Better (R11.3)
    - The adapter doesn't change (R13.5), so these tests should pass at once. If one fails, stop and report it as a defect (R11.4); don't change the adapter
    - Run `npx jest --selectProjects unit backend/test/unit/adapters/booking-providers/better`, `npm run lint`
    - **DEFERRED, 2026-12-27:** not run; the user chose to defer it and move on. Marked done in the task tracker only
      to unblock later tasks.
    - _Requirements: 11.1, 11.2, 11.3, 11.4, 13.5_

- [x] 3. Rewrite `CheckCourtAvailability` for parallel dates, AP-03 and per-date failures
  - [x] 3.1 Write failing tests for held fetches in `FakeBookingProvider`
    - `backend/test/unit/fakes/recordingFakes.test.ts`, new block `S05 FakeBookingProvider hold`: with `hold: true` a fetch stays pending and is recorded (and journalled) at call time; `release(date)` settles that date with its `respond` value or its `failOn` error; `releaseAll()` settles every pending fetch; releasing a date with no pending fetch throws; without `hold` every existing case passes unchanged
    - Run `npx jest --selectProjects unit backend/test/unit/fakes`: only the new cases fail
    - _Requirements: 3.1, 3.4, 13.8_
  - [x] 3.2 Implement `hold`, `release` and `releaseAll` in `backend/test/fakes/FakeBookingProvider.ts`
    - Per the design's `FakeBookingProviderOptions` (D21); the options object keeps `journal`
    - No test edited. Run `npm run build`, `npm run lint`, `npm run test:unit`
    - _Requirements: 3.1, 3.4, 13.8_
  - [x] 3.3 Write failing example tests for the rewritten use case
    - `backend/test/unit/application/use-cases/CheckCourtAvailability.test.ts`, changes R13.9 allows: S02 R6.2 becomes "computes the week once and starts all 7 fetches before any completes" (held fake); S02 R6.3 `for every date: fetches, then reads that court-day, then writes its changes, before the next date` checks the order within each date only; S02 R6.7 is replaced by the S05 R6 blocks below; S02 R6.9 `returns the court ID, the 7 dates in order, all open slots fetched and the number of saves` expects `slotsClosed: 0`; the block `S03 R24.2 CheckCourtAvailability ignores toClose until S05` is deleted
    - New `S05` blocks: R3.4 (fetches released in reverse order, `dates` still in date order); R3.5 (a 422-as-empty or empty date with stored open slots closes them and doesn't throw, D20); R4.3 (a stored closed slot fetched open is saved); R5.1 (a vanished open slot is closed once at `clock.now()`); R5.2 (stored closed slots and fetched slots aren't closed); R5.3 (a close resolving `false` is neither an error nor counted); R6.1–R6.4 (a provider failure on date 3, an AP-01 failure on date 2, a save failure and a close failure on one date with the date's other writes still made, two failing dates failing in reverse order; `CourtCheckError` name, `courtId`, `failedDates` in date order with each date's first error, and counts); R6.4 "after every date" (a held healthy date keeps `execute` pending after another date has failed); R6.5 stays as the S02 R6.8 case; R5.6 (a second run with the same responses and clock after a run that closed a slot makes no save and no close); R6.6 (with date 3 failing at fetch, the saves and closes for the other 6 dates equal those of the same scenario with no failure)
    - New `backend/test/integration/checkCourtAvailability.test.ts`: the real use case with `DynamoSlotRepository` on a table from `court-availability.json` and a `FakeBookingProvider`; run 1 stores two open slots; run 2 omits one, and its raw item has `available: false`, `updatedAt` = run 2's time and every other attribute unchanged; run 3 returns it again and the item is open with run 3's time
    - `backend/test/unit/composition/checkCourtAvailability.test.ts`: the built use case's slot dependency is a `DynamoSlotRepository` (R5.4)
    - Run `npx jest --selectProjects unit backend/test/unit/application/use-cases/CheckCourtAvailability.test.ts` and `npm run test:integration`: the new and changed cases fail; the type check fails on `slotsClosed` and `CourtCheckError`
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 4.1, 4.2, 4.3, 5.1, 5.2, 5.3, 5.4, 5.6, 5.7, 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 7.1_
  - [x] 3.4 Update S02 Property 5 for per-date order and `slotsClosed`
    - `backend/test/unit/application/use-cases/CheckCourtAvailability.property.test.ts`, the test `Property 5 / R6.2, R6.3, R6.5, R6.9 a check covers the London week and matches the provider` keeps its name and oracles (R13.9): the journal check becomes per date (fetch, then read, then that date's saves and closes, with dates in any interleaving), and the expected result gains `slotsClosed` equal to the closes the fake recorded as `true`
    - Run it: it fails only on `slotsClosed` until 3.5
    - _Requirements: 3.2, 4.1, 4.2, 7.1, 13.9_
  - [x] 3.5 Implement the rewritten `CheckCourtAvailability.ts`
    - Per the design's interfaces and Key Algorithms: `CourtCheckCounts`, `CheckCourtAvailabilityResult` with `slotsClosed`, `FailedDate`, `CourtCheckError` (name `"CourtCheckError"`, message naming the court, the failed count and each date's error), the `Pick` with `close`, all 7 fetches started before the first `await`, `Promise.allSettled` for each date's saves and closes, non-`Error` values wrapped (D12–D14, D20)
    - `backend/src/application/ports/SlotRepository.ts`: replace only the "Until S04 implements AP-03 and AP-06 …" doc sentence, saying `CheckCourtAvailability` takes AP-01, AP-02 and AP-03 and `NotifyUser` takes AP-06 (R5.8)
    - `backend/src/adapters/booking-providers/better/BetterApiClient.ts`: the timeout comment says 30 s with parallel dates; no code changes (D23)
    - Regenerate the snapshots; confirm the App entries differ from `main` only in `S3Key` lines
    - No test edited. Run `npm run build`, `npm run lint`, `npm run test:unit`, `npm run test:integration`, `npm test -w infrastructure`
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 4.1, 4.2, 4.3, 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.8, 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 7.1, 13.3, 13.5_
  - [x] 3.6 Write the property test for fetch scheduling and date order
    - New `backend/test/unit/application/use-cases/CheckCourtAvailability.polling.property.test.ts`: instants from the S02 Property 5 generator (clock changes, London midnight), release orders from `fc.shuffledSubarray` of the 7 indices; the week oracle is independent of `LondonDate`
    - **Property 1: All fetches start together and each date keeps its order**
    - **Validates: Requirements 3.1, 3.2, 3.3, 3.4**
  - [x] 3.7 Write the property test for the repository after a successful check
    - Same file: per-date entries of kinds new, same, other-state, stored-only and stored-closed, a second court's slots on the same dates and times, stored slots outside the week; save, close and final-state oracles
    - **Property 2: A successful check leaves the repository matching the provider**
    - **Validates: Requirements 4.1, 4.2, 4.3, 5.1, 5.2, 5.5, 7.1**
  - [x] 3.8 Write the property test for a repeated check
    - Same file, reusing 3.7's generator: a second run with the same responses and clock makes no save or close and returns `slotsWritten` 0 and `slotsClosed` 0
    - **Property 3: A repeated check changes nothing**
    - **Validates: Requirements 5.6, 4.2**
  - [x] 3.9 Write the property test for failure isolation
    - Same file: failure plans as records of date index, step (fetch, AP-01, diff through a repeated fetched `SlotId`, or a non-empty subset of writes) and closes resolving `false`; the no-failure run is the oracle for the other dates
    - **Property 4: A failing date doesn't change what happens on the other dates**
    - **Validates: Requirements 5.3, 6.1, 6.2, 6.3, 6.4, 6.6**

- [x] 4. Add the stale check and the new log fields to the worker
  - [x] 4.1 Write failing tests for the worker handler and its clock
    - `backend/test/unit/entrypoints/engine/createWorkerHandler.test.ts`, setup changes R13.9 allows: every handler gets `clock: new FixedClock(<fixture SentTimestamp + 1 s>)` (the fixture's `SentTimestamp` is `1798365600000`), and `resultFor` gains `slotsClosed`; no existing name or expectation changes
    - New `S05` blocks: R7.2 (`court checked` carries `slotsClosed`); R7.3 (a `CourtCheckError` gives an error line with `messageId`, the error's name and message, and `failedDates` as `[{ date, error: { name, message } }]` in date order, and the record in `batchItemFailures`); R7.5 (with two records, the second `execute` isn't called before the first resolves); R8.1 (ages 900,001 ms and one hour: one warn `court check skipped` line with `messageId`, `sentTimestamp` and `messageAgeSeconds`, no `execute`, no failure; a stale record with a bad body is skipped, D17); R8.2 (ages exactly 900,000 ms and −60,000 ms run the check); R8.3 (attribute missing, `"abc"`, `""`, `"-1"`, `"1.5"`: error line naming `SentTimestamp`, no `execute`, record failed); R8.4 is shown by the `FixedClock` cases
    - `backend/test/unit/composition/checkCourtAvailability.test.ts`: `workerClock` is `systemClock`
    - `backend/test/unit/architecture/entrypoint-layout.test.ts` stays unchanged and must still pass after 4.2
    - Run `npx jest --selectProjects unit backend/test/unit/entrypoints backend/test/unit/composition`: only the new cases fail; the type check fails on `clock` and `workerClock`
    - _Requirements: 7.2, 7.3, 7.4, 7.5, 8.1, 8.2, 8.3, 8.4_
  - [x] 4.2 Implement the handler, composition and entry changes
    - `backend/src/entrypoints/engine/createWorkerHandler.ts`: `STALE_AGE_MS = 900_000`, `clock` in `WorkerHandlerDeps`, then per record the `SentTimestamp` check, the age check, the body parse, the use case, and the log lines of the design's Data Models; `processInParallel: false` and the per-invocation `BatchProcessor` stay (D6, D16–D18)
    - `backend/src/composition/checkCourtAvailability.ts` exports `workerClock = systemClock` and passes it to the use case; `backend/src/entrypoints/engine/worker.ts` passes `clock: workerClock` (D15)
    - Regenerate the snapshots; confirm the App entries differ from `main` only in `S3Key` lines
    - No test edited. Run `npm run build`, `npm run lint`, `npm run test:unit`, `npm test -w infrastructure`, `npx depcruise backend/src --config .dependency-cruiser.cjs`
    - _Requirements: 7.2, 7.3, 7.4, 7.5, 8.1, 8.2, 8.3, 8.4, 13.6_
  - [x] 4.3 Write the property test for the worker's stale rule
    - New `backend/test/unit/entrypoints/engine/createWorkerHandler.property.test.ts`: `SentTimestamp` absent, any `fc.string()`, digit strings, and digit strings at `now − 900,000 + δ` for small δ; any clock instant; records built from the fixture with a valid body
    - **Property 5: The worker's outcome for a record follows its `SentTimestamp`**
    - **Validates: Requirements 8.1, 8.2, 8.3**

- [x] 5. Show closes and skips in the dev trigger
  - [x] 5.1 Write failing tests for the trigger output
    - `scripts/test/trigger-dev.test.ts`, changes R13.9 allows: `WORKER_PATTERN` gains `|| $.message = "court check skipped"`, so the R19.13 case `filters each log group from 5 s before the invoke with its exact pattern` expects the new pattern; the `courtChecked` helper gains a `slotsClosed` argument
    - New `S05 R12` cases: a `court checked` line prints `slotsClosed N` after `slotsWritten`; a `court check skipped` line prints `Worker        court check skipped  messageId <id>  messageAge <n> s`, counts as a worker line against `courtsQueued`, and leaves the exit code at 0; a run with a skipped line and a `court check failed` line still exits 1
    - Run `npx jest --selectProjects unit scripts/test/trigger-dev.test.ts`: only the new and changed cases fail
    - _Requirements: 12.1, 12.2, 12.3_
  - [x] 5.2 Implement the output changes in `scripts/trigger-dev.ts`
    - Per the design's "Dev trigger"; exit codes, the account and region checks, the resource table and every other line stay as they are
    - No test edited. Run `npm run build`, `npm run lint`, `npm run test:unit`
    - _Requirements: 12.1, 12.2, 12.3_

- [x] 6. Checkpoint: the backend passes verify
  - Run `npm run verify` and paste the summary, the suite counts and the coverage line here
  - Check `git diff --stat main -- backend/src/domain` lists only `courts/courts.ts`, and `git diff main -- backend/src/application/ports` changes only the `SlotRepository` doc comment
  - Check `git diff --stat main -- legacy/ har/ docs/reference/ SPEC.md ARCHITECTURE.md backend/src/entrypoints/engine/createStreamHandler.ts backend/src/entrypoints/engine/stream-handler.ts backend/src/adapters/dynamodb/streams backend/test/unit/adapters/booking-providers/better/BetterApiClient.test.ts` is empty, and that no `package.json` or `package-lock.json` differs from `main`
  - Check `git diff main -- backend/src/adapters/booking-providers/better/BetterApiClient.ts` changes only the timeout comment
  - Ensure all tests pass, ask the user if questions arise.
  - **Evidence, 2026-12-27 20:33 (London), branch `spec/05-court-polling`, changes uncommitted.** `npm run verify`
    exited 0:

    ```text
    Verify summary:
      PASS  typecheck                5.7s
      PASS  lint                     9.6s
      PASS  layer-rules              0.8s
      PASS  unit                     7.4s
      PASS  integration             10.0s
      PASS  infrastructure-tests    15.9s
      PASS  synth                    6.2s
      PASS  audit                    2.0s
    All 8 steps passed.
    ```

    | Step | Test Suites | Tests | Snapshots |
    | --- | --- | --- | --- |
    | unit | 106 passed, 106 total | 1829 passed, 1829 total | 0 total |
    | integration | 6 passed, 6 total | 113 passed, 113 total | 0 total |
    | infrastructure-tests | 10 passed, 10 total | 885 passed, 885 total | 5 passed, 5 total |

    Coverage (unit): `All files | 100 | 99.55 | 100 | 100` (statements, branches, functions, lines). The only file
    below 100 is `application/use-cases/CheckCourtAvailability.ts`, branches 90.9, uncovered line 169: the
    non-`Error` arm of `asError` (no test throws a non-`Error` value). The threshold covers only
    `backend/src/domain/`, which is at 100, so the step passes. `layer-rules`: no violations, 85 modules, 280
    dependencies. `audit`: 18 moderate advisories (jest/babel-plugin-istanbul and minimatch chains), none at the
    `high` level.
    - `git diff --stat main -- backend/src/domain`: only `backend/src/domain/courts/courts.ts` (10 insertions,
      1 deletion: the doc comment and the `tufnell-park-tennis` entry). `BookingSystem` is still `"better"`
    - `git diff main -- backend/src/application/ports`: only `SlotRepository.ts`, the doc comment sentence of R5.8
    - `git diff --stat main -- legacy/ har/ docs/reference/ SPEC.md ARCHITECTURE.md …createStreamHandler.ts
      …stream-handler.ts backend/src/adapters/dynamodb/streams …BetterApiClient.test.ts`: empty
    - No `package.json` or `package-lock.json` differs from `main`, and none is untracked
    - `git diff main -- …/better/BetterApiClient.ts`: only the comment above `DEFAULT_TIMEOUT_MS` (1 line becomes
      2); the constant stays `10_000`
    - Snapshots (R13.2): 4 changed lines, all `S3Key`, 2 in `TennisDev-App` and 2 in `TennisProd-App`; the
      Stateful and Account entries are unchanged
    - Not checked here, as expected: no Tufnell fixture exists, because tasks 2.1 and 2.2 are deferred (Better lists
      no Tufnell sessions). `backend/src/config/courtLimit.ts` is new and lies outside `backend/src/domain`
  - _Requirements: 13.1, 13.3, 13.4, 13.5, 13.6, 13.7, 13.8_

- [x] 7. Add `ReleaseWindow` and the new worker and queue settings to `NotificationEngine`
  - [x] 7.1 Write failing infrastructure tests
    - `infrastructure/test/NotificationEngine.test.ts`, changes R13.9 allows: the `FUNCTIONS` worker timeout becomes 30 (S02 R12.1); in the block `R1.1–R1.3 Every15Minutes schedule`, the `beforeAll` finds the schedule by its construct ID and the case `is the Every15Minutes schedule` expects the two schedule IDs; the `CourtCheckQueue` exact properties expect visibility 180 (S02 R12.2, R12.3); the worker's DynamoDB statement expects `PutItem`, `Query` and `UpdateItem` (S02 R12.6); the SQS3 reason case expects `ScheduleDlq`'s reason to name both schedules
    - New `S05` blocks: R1.2 and R1.3 (`ReleaseWindow`'s exact properties, its target, the same role ARN as `Every15Minutes`, schedule count 2); R1.4 (a small cron-field matcher for `*`, `n`, `a-b`, `a/b` and lists evaluates both synthesised expressions over all 1,440 minutes: the union is the 69 expected times and the intersection is empty); R1.6; R9.1–R9.5 (6 × worker timeout ≤ visibility; (maxReceiveCount − 1) × visibility < `STALE_AGE_MS` read from `createWorkerHandler.ts` with the TypeScript parser, D16; retention > maxReceiveCount × visibility; DLQ 14 days); R10.3 (exactly three worker statements, no `index/` resource); R10.5 (no new function, queue, table, mapping or role); the scheduler role keeps exactly two statements
    - `infrastructure/test/app.test.ts`: the App resource-type list gains one `AWS::Scheduler::Schedule`
    - The mapping (R10.2), environment (R10.4), cdk-nag, RequireRetention and synth cases (R10.6) stay unchanged
    - Run `npm test -w infrastructure`: only the new and changed cases fail
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.6, 9.1, 9.2, 9.3, 9.4, 9.5, 10.1, 10.2, 10.3, 10.4, 10.5, 10.6_
  - [x] 7.2 Implement the changes in `infrastructure/lib/constructs/NotificationEngine.ts`
    - Per the design's "`NotificationEngine` changes": worker timeout 30 s, `CourtCheckQueue` visibility 180 s, `UpdateItem` in the worker grant, `orchestratorTarget()` shared by both schedules, `ReleaseWindow` with `cron(0,5,15,30,45 22 * * ? *)` in `Europe/London`, the SQS3 reason naming both schedules, the scheduler-role acknowledgement still after the last schedule (D19). If synth shows duplicate scheduler-role statements, use one shared `LambdaInvoke` instead
    - Regenerate the snapshots; review the diff: the Stateful entries are unchanged, and the App entries change only in the `ReleaseWindow` schedule, the worker `Timeout`, the `CourtCheckQueue` `VisibilityTimeout`, the worker policy, the `ScheduleDlq` acknowledgement reason and `S3Key` lines. Record the diff summary here
    - No test edited. Run `npm run build`, `npm run lint`, `npm test -w infrastructure`, `npm run synth -- --quiet`
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.6, 9.1, 9.2, 9.3, 9.4, 9.5, 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 13.2, 13.10_
    - Diff summary (`git diff main -- infrastructure/test/__snapshots__/`): every hunk lies in `TennisDev-App` or
      `TennisProd-App`; `TennisAccount`, `TennisDev-Stateful` and `TennisProd-Stateful` are unchanged. Each App entry
      changes in the same places: `+` `NotificationEngineReleaseWindowB28FDEA5` (`AWS::Scheduler::Schedule`,
      `cron(0,5,15,30,45 22 * * ? *)`, `Europe/London`, `OFF`, `ENABLED`, orchestrator ARN, `ScheduleDlq`, retry
      2 / 600 s, `SchedulerRole` ARN, `{ scheduledTime }` input); worker `Timeout` 180 → 30; `CourtCheckQueue`
      `VisibilityTimeout` 1080 → 180; the worker policy's DynamoDB statement gains `dynamodb:UpdateItem` (same table
      ARN, no `index/`); and the `S3Key` of the orchestrator and worker functions (from 1.2, 3.5 and 4.2; 7.2 itself
      changed no `S3Key`). The `ScheduleDlq` reason isn't in the snapshots (they hold the template only); it changes
      in `cdk.out/TennisDev-App.metadata.json` and `TennisProd-App.metadata.json`. The synthesised scheduler role
      keeps exactly two statements (`lambda:InvokeFunction` on the ARN and `<ARN>:*`, `sqs:SendMessage` on
      `ScheduleDlq`), so the shared-`LambdaInvoke` fallback wasn't needed
    - Results: `npm run build` and `npm run lint` clean; `npm test -w infrastructure` 10 suites, 904 tests passed,
      2 snapshots updated; `npm run synth -- --quiet` exit 0, all five stacks synthesised, no cdk-nag or
      RequireRetention error

- [x] 8. Checkpoint: verify passes and nothing outside scope changed
  - Run `npm run verify` and `npm run synth -- --quiet` (credential-free); record that all five stacks synthesise with no cdk-nag or RequireRetention error
  - Repeat task 6's scope checks, and check `git diff --stat main -- infrastructure/lib/stacks infrastructure/lib/constructs/DataTables.ts infrastructure/lib/constructs/TennisFunction.ts infrastructure/lib/config.ts infrastructure/cdk.json infrastructure/bin .dependency-cruiser.cjs eslint.config.mjs jest.config.mjs` is empty
  - Check `git diff main -- infrastructure/test/__snapshots__/`: no change in `TennisDev-Stateful` or `TennisProd-Stateful`, and only the R13.10 items in `TennisDev-App` and `TennisProd-App`
  - List every changed S02, S03 or S04 test file with its change, and confirm each is one R13.9 allows
  - Ensure all tests pass, ask the user if questions arise.
  - **Evidence, 2026-12-27 20:50 (London), branch `spec/05-court-polling` (HEAD = `main` = `e6de957`), changes
    uncommitted.** `npm run verify` exited 0:

    ```text
    Verify summary:
      PASS  typecheck                7.1s
      PASS  lint                     9.9s
      PASS  layer-rules              0.9s
      PASS  unit                     6.0s
      PASS  integration              7.6s
      PASS  infrastructure-tests    15.3s
      PASS  synth                    6.1s
      PASS  audit                    0.7s
    All 8 steps passed.
    ```

    | Step | Test Suites | Tests | Snapshots |
    | --- | --- | --- | --- |
    | unit | 106 passed, 106 total | 1829 passed, 1829 total | 0 total |
    | integration | 6 passed, 6 total | 113 passed, 113 total | 0 total |
    | infrastructure-tests | 10 passed, 10 total | 904 passed, 904 total | 5 passed, 5 total |

    Coverage (unit): `All files | 100 | 99.55 | 100 | 100`, as in task 6: the only file below 100 is
    `CheckCourtAvailability.ts`, branches 90.9, line 169 (the non-`Error` arm of `asError`, untested; the threshold
    covers only `backend/src/domain/`). `layer-rules`: no violations, 85 modules, 280 dependencies. `audit`: the same
    18 moderate advisories, none `high`. The `console.error` stack traces in the infrastructure log come from
    `RequireRetention.test.ts`'s own negative cases on a `TestStack` (file unchanged from `main`).
    - `npm run synth -- --quiet` (credential-free, `cdk synth --strict`): exit 0, "Successfully synthesized",
      templates for all five stacks (`TennisAccount`, `TennisDev-Stateful`, `TennisDev-App`, `TennisProd-Stateful`,
      `TennisProd-App`); no cdk-nag, RequireRetention, error or warning line in the output (R10.6). In both App
      templates: schedules `Every15Minutes` `cron(0/15 7-21,23 * * ? *)` and `ReleaseWindow`
      `cron(0,5,15,30,45 22 * * ? *)`; the scheduler role policy has 2 statements; the worker mapping keeps batch 1,
      `ReportBatchItemFailures` and `MaximumConcurrency` 2, and the stream-handler mapping is unchanged (R10.2,
      R13.6). The new `ScheduleDlq` SQS3 reason appears once in each App `metadata.json`
    - Task 6's checks, repeated, same results: `backend/src/domain` diff is only `courts/courts.ts` (10+, 1−) and
      `BookingSystem` is still `"better"`; `backend/src/application/ports` diff is only the `SlotRepository` doc
      comment; `legacy/`, `har/`, `docs/reference/`, `SPEC.md`, `ARCHITECTURE.md`, `createStreamHandler.ts`,
      `stream-handler.ts`, `adapters/dynamodb/streams` and `BetterApiClient.test.ts` have an empty diff and no
      untracked file; no `package.json` or `package-lock.json` differs or is untracked; `BetterApiClient.ts` changes
      only the comment above `DEFAULT_TIMEOUT_MS` (still `10_000`) (R13.1, R13.3–R13.7)
    - `git diff --stat main -- infrastructure/lib/stacks …/DataTables.ts …/TennisFunction.ts infrastructure/lib/config.ts
      infrastructure/cdk.json infrastructure/bin .dependency-cruiser.cjs eslint.config.mjs jest.config.mjs`: empty.
      The only changed infrastructure source is `infrastructure/lib/constructs/NotificationEngine.ts`
    - Snapshots (`git diff main -- infrastructure/test/__snapshots__/`, 86+, 8−): 12 hunks, 6 in `TennisDev-App` and
      6 in `TennisProd-App`; none in `TennisAccount`, `TennisDev-Stateful` or `TennisProd-Stateful` (R13.2). Each App
      entry: `CourtCheckQueue` `VisibilityTimeout` 1080 → 180; `+` `NotificationEngineReleaseWindowB28FDEA5`; worker
      `Timeout` 180 → 30; worker policy `+ dynamodb:UpdateItem`; `S3Key` of the orchestrator and the worker (the
      stream handler's is unchanged). The Dev and Prod changed lines are identical once account IDs and hashes are
      masked. Every change is an R13.10 item; the SQS3 reason isn't in the snapshots (R13.10)
    - Changed S02, S03 and S04 test files (12 tracked files; the 5 new S05 files are untracked and not listed):

      | File | Change | R13.9 / R13.8 item |
      | --- | --- | --- |
      | `backend/test/fakes/FakeBookingProvider.ts` | `hold` option, `release`, `releaseAll` added (50+, 0−); default `hold: false` keeps the old path | R13.8 |
      | `…/fakes/recordingFakes.test.ts` | new block `S05 FakeBookingProvider hold` only (126+, 0−) | none needed |
      | `…/domain/courts/courts.test.ts` | block `R3.1 COURTS holds exactly …` renamed to three courts, its case `has two courts …` → `has three courts …` with the Tufnell entry; new display-name case | catalogue block |
      | `…/use-cases/QueueCourtChecks.test.ts` | case `enqueues both S02 catalogue courts …` → `enqueues the three catalogue courts … (D33, S05 D3)`, 3 IDs, `courtsQueued: 3` | court-count case (user-approved, 1.2) |
      | `…/engine/createOrchestratorHandler.test.ts` | case `… { courtsQueued: 2 } …` → `… 3 …`, 3 IDs | court-count case |
      | `…/use-cases/CheckCourtAvailability.test.ts` | harness gains `clock`, `hold`, `makeRepository` (defaults unchanged); R6.2 block gains case `computes the week once and starts all 7 fetches before any completes`; R6.3 case checks order per date; R6.7 block deleted (replaced by S05 R6 blocks); R6.9 expects `slotsClosed: 0`; `S03 R24.2` block deleted; R6.8 and the R6.2/R6.4/R6.5 cases unchanged | R6.2, R6.3, R6.7, R6.9, S03 R24.2 |
      | `…/use-cases/CheckCourtAvailability.property.test.ts` | Property 5 keeps its name; journal checked per court-day; result gains `slotsClosed` | Property 5 |
      | `…/composition/checkCourtAvailability.test.ts` | new cases only (`S05 R5.4`, block `S05 R8.4 workerClock`) | none needed |
      | `…/engine/createWorkerHandler.test.ts` | every handler gets `clock: FRESH_CLOCK`; `resultFor` gains `slotsClosed: 0`; no name or expectation changed | setup of every case |
      | `infrastructure/test/NotificationEngine.test.ts` | `FUNCTIONS` worker timeout 30; `Every15Minutes` `beforeAll` finds the schedule by construct ID, `is the Every15Minutes schedule` expects both IDs; `CourtCheckQueue` case renamed `visibility 1,080 s` → `180 s` and expects 180; worker-statement case renamed `X-Ray, Query and PutItem …` → `X-Ray, Query, PutItem and UpdateItem …` and expects `UpdateItem`; S02 SQS3 cases unchanged | R12.1, R12.2/R12.3, R12.6, Every15Minutes block |
      | `infrastructure/test/app.test.ts` | App list `…Schedule` → `times(2, …)` | resource-type lists |
      | `scripts/test/trigger-dev.test.ts` | `WORKER_PATTERN` gains `court check skipped`; `courtChecked` gains `slotsClosed` and every call passes it | R19.13 pattern, `courtChecked` helper |

    - **For the user to decide (not changed here):** (a) two case renames in `NotificationEngine.test.ts` change the
      name only because the name states the value: the `CourtCheckQueue` case (`1,080 s` → `180 s`, R12.2/R12.3) and
      the worker-statement case (`… Query and PutItem …` → `… Query, PutItem and UpdateItem …`, R12.6). R13.9 lists
      both cases as exceptions; it doesn't say whether the exception covers the name. (b) The S02 block name
      `R12.2 / R12.3 queues (D29: §6.4 values kept)` is unchanged, as R13.9 asks, but now reads wrong: S05 fixes D29.
      Renaming it needs an R13.9 change. (c) In `CheckCourtAvailability.test.ts`, the R6.2 case `computes the week
      once …` is new (no such case on `main`), as task 3.3 planned, but has no `S05` prefix and its comment says it
      "changes this S02 case"; on `main` the sequential order was asserted by the R6.3 and R6.7 cases
    - Known, not defects: tasks 2.1 and 2.2 are deferred (no Tufnell fixture; Better lists no Tufnell sessions), so
      R11.1, R11.2 and R11.4 are open; the `QueueCourtChecks.test.ts` change and the R13.9 / RI5 edits are
      user-approved (1.2); `asError`'s non-`Error` branch is untested. R13.11: no legacy file changed and synth
      produces no legacy stack
  - _Requirements: 10.6, 13.1, 13.2, 13.3, 13.4, 13.5, 13.6, 13.7, 13.8, 13.9, 13.10, 13.11_

- [ ] 9. Dev deploy and evidence (USER-RUN)
  - [x] 9.1 Review the dev diff
    - **USER-RUN** from `infrastructure/`: `aws-vault exec tennis -- npx cdk diff TennisDev-Stateful TennisDev-App`
    - Agent checks: no change at all to `TennisDev-Stateful` (any change is a stop, D10); in `TennisDev-App`, only `[+] AWS::Scheduler::Schedule` for `ReleaseWindow`, the worker `Timeout`, the `CourtCheckQueue` `VisibilityTimeout`, the worker policy gaining `dynamodb:UpdateItem`, the `ScheduleDlq` metadata reason, and `Code.S3Key` on each function whose bundle imports a changed file; nothing "requires replacement". Stop and ask if anything else appears
    - **Evidence, 2026-12-27 ~20:54 (London), branch `spec/05-court-polling`, changes uncommitted.** The user ran the
      command from `infrastructure/` (account `711801599713`, `eu-west-2`, change-set diff method, so replacement
      information is accurate). Every item matches; nothing unexpected:
      - `TennisDev-Stateful`: "There were no differences" (D10 holds)
      - `TennisDev-App` resources, the whole list:
        - `[+] AWS::Scheduler::Schedule` `NotificationEngineReleaseWindowB28FDEA5`
        - `[~] AWS::SQS::Queue` `NotificationEngineCourtCheckQueue2DD4A8C0`: `VisibilityTimeout` 1080 → 180
        - `[~] AWS::Lambda::Function` orchestrator (`…OrchestratorFunction83206A75`): `Code.S3Key` `43c0d1ab…228a.zip`
          → `3be02930…7316.zip`
        - `[~] AWS::IAM::Policy` `NotificationEngineWorkerFunctionServiceRoleDefaultPolicyA78E775E`: the DynamoDB
          statement's actions `PutItem`, `Query` gain `dynamodb:UpdateItem`, same resource (the CourtAvailability ARN
          from the `TennisDev-Stateful` output); the "IAM Statement Changes" table shows the same statement as `-`
          and `+`, and nothing else
        - `[~] AWS::Lambda::Function` `NotificationEngineWorkerFunction868CD230`: `Code.S3Key` `359b4a57…e57b.zip` →
          `820e0a3a…5748.zip`; `Timeout` 180 → 30
      - `S3Key` changes only on the orchestrator and the worker, as task 8 expected; the stream handler isn't listed
      - No resource is marked "requires replacement" or "may be replaced"; no `[-]` resource
      - The `ScheduleDlq` SQS3 reason doesn't appear, as expected: it is a `Validations.of(queue).acknowledge` entry
        (`NotificationEngine.ts` line 63), stored in `cdk.out/TennisDev-App.metadata.json`, not in the template,
        and `cdk diff` compares templates (task 7.2's note)
      - "Number of stacks with differences: 1". The "Bundling asset TennisProd-App/…" lines come from synthesising the
        whole app; the command named only `TennisDev-Stateful` and `TennisDev-App` (R14.9)
    - _Requirements: 14.1, 14.9_
  - [x] 9.2 Deploy both dev stacks
    - Agent runs `npm run build` and `npm run verify` immediately before (both must pass) and pastes the summary
    - **USER-RUN** from `infrastructure/`: `aws-vault exec tennis -- npx cdk deploy TennisDev-Stateful TennisDev-App`. Agent checks that the IAM approval prompt's only broadened permission is the worker's DynamoDB statement gaining `dynamodb:UpdateItem`, before the user approves
    - **USER-RUN:** `aws-vault exec tennis -- aws cloudformation describe-stacks --stack-name TennisDev-Stateful --region eu-west-2 --query "Stacks[0].[StackStatus,LastUpdatedTime]"` and the same for `TennisDev-App`. Agent checks both are `UPDATE_COMPLETE` (`TennisDev-Stateful` keeps its S04 `LastUpdatedTime`, because it has no change)
    - **USER-RUN** for the physical names used below: `aws-vault exec tennis -- aws cloudformation describe-stack-resources --stack-name TennisDev-App --region eu-west-2 --query "StackResources[?contains(['NotificationEngineOrchestratorLogs5A80596A','NotificationEngineWorkerLogs6E10BD93','NotificationEngineWorkerFunction868CD230','NotificationEngineCourtCheckQueue2DD4A8C0','NotificationEngineCourtCheckDlqC4171974','NotificationEngineScheduleDlqA011E84D','NotificationEngineStreamHandlerFailures9A0F4E99'], LogicalResourceId)].[LogicalResourceId,PhysicalResourceId]" --output table`, and the same for `TennisDev-Stateful` with `DataTablesCourtAvailabilityDAB38167`
    - **Evidence, 2026-12-27 (London, GMT = UTC), branch `spec/05-court-polling` (HEAD = `main` = `e6de957`),
      changes uncommitted.**
      - Pre-deploy, 20:56 London: `npm run build` exit 0 (four `tsc --noEmit` projects). `npm run verify` exit 0:

        ```text
        Verify summary:
          PASS  typecheck                5.9s
          PASS  lint                     8.8s
          PASS  layer-rules              0.9s
          PASS  unit                     7.9s
          PASS  integration              9.0s
          PASS  infrastructure-tests    16.0s
          PASS  synth                    6.0s
          PASS  audit                    1.4s
        All 8 steps passed.
        ```

        Suites and tests as in task 8: unit 106 / 1829, integration 6 / 113, infrastructure-tests 10 / 904 with
        5 snapshots; coverage `All files | 100 | 99.55 | 100 | 100`
      - Deploy: the user ran `aws-vault exec tennis -- npx cdk deploy TennisDev-Stateful TennisDev-App` from
        `infrastructure/` straight after (account `711801599713`, `eu-west-2`). `TennisDev-Stateful (no changes)`,
        0 s; its three outputs are unchanged (table `TennisDev-Stateful-DataTablesCourtAvailabilityDAB38167-1CWB5H68PYLM3`,
        stream label `2026-12-26T20:53:54.894`, so the table wasn't replaced). Only the orchestrator and worker
        assets were built and published (the stream handler's asset is unchanged). `TennisDev-App` deployed in
        102.93 s; total 134.87 s. The `TennisProd-App` bundling lines come from synthesising the whole app; only the
        two dev stacks were named or deployed (R14.9)
      - IAM prompt (`--require-approval broadening`), for `TennisDev-App` only: one statement shown as `-` and `+`,
        Allow, principal the worker role (`NotificationEngine/Worker/Function/ServiceRole`, defined in its
        `DefaultPolicy`), resource the `Fn::GetStackOutput` of `TennisDev-Stateful`'s
        `PublishOutputFnGetAttDataTablesCourtAvailabilityDAB38167Arn9E701D33`, no condition; actions
        `dynamodb:PutItem`, `dynamodb:Query` → `dynamodb:PutItem`, `dynamodb:Query`, `dynamodb:UpdateItem`. No other
        statement and no IAM Policy Changes table. So the only broadened permission is the worker's `UpdateItem`
        (R14.2), as 9.1's diff showed. **Deviation:** the user answered `y` before the agent had checked the prompt;
        the agent checked the pasted prompt afterwards and it matches, so no harm resulted
      - `describe-stacks`: `TennisDev-Stateful` `UPDATE_COMPLETE`, `LastUpdatedTime` `2026-12-27T16:54:52.733000+00:00`,
        the same as S04's deploy (S04 task evidence), so this deploy didn't touch it. `TennisDev-App`
        `UPDATE_COMPLETE`, `LastUpdatedTime` `2026-12-27T20:57:36.743000+00:00` (this deploy). Both meet R14.2 as the
        task intends: App updated, Stateful unchanged and still `UPDATE_COMPLETE`
      - Physical names (for 9.3–9.6), from `describe-stack-resources`:

        | Logical ID | Physical ID |
        | --- | --- |
        | `NotificationEngineOrchestratorLogs5A80596A` | `TennisDev-App-NotificationEngineOrchestratorLogs5A80596A-QbDf8kyiGXSa` |
        | `NotificationEngineWorkerLogs6E10BD93` | `TennisDev-App-NotificationEngineWorkerLogs6E10BD93-2TXXxyHFBeo6` |
        | `NotificationEngineWorkerFunction868CD230` | `TennisDev-App-NotificationEngineWorkerFunction868C-41ZsZIv9w3qE` |
        | `NotificationEngineCourtCheckQueue2DD4A8C0` | `https://sqs.eu-west-2.amazonaws.com/711801599713/TennisDev-App-NotificationEngineCourtCheckQueue2DD4A8C0-zVOI7KlXDZvs` |
        | `NotificationEngineCourtCheckDlqC4171974` | `https://sqs.eu-west-2.amazonaws.com/711801599713/TennisDev-App-NotificationEngineCourtCheckDlqC4171974-qUwAMZDtfkP9` |
        | `NotificationEngineScheduleDlqA011E84D` | `https://sqs.eu-west-2.amazonaws.com/711801599713/TennisDev-App-NotificationEngineScheduleDlqA011E84D-13BFvZtftSbY` |
        | `NotificationEngineStreamHandlerFailures9A0F4E99` | `https://sqs.eu-west-2.amazonaws.com/711801599713/TennisDev-App-NotificationEngineStreamHandlerFailures9A0F4E99-tYqj6q9H31FA` |
        | `DataTablesCourtAvailabilityDAB38167` (`TennisDev-Stateful`) | `TennisDev-Stateful-DataTablesCourtAvailabilityDAB38167-1CWB5H68PYLM3` |

      - For 9.3: the deploy finished at about 20:59 London on 2026-12-27, so the first release window after it is
        22:00–22:45 London (= UTC) that same evening
    - _Requirements: 14.2, 14.9_
  - [ ] 9.3 Record the release-window runs
    - After 22:45 London on the first evening after the deploy. The agent fills in `<start>` and `<end>` as epoch milliseconds for 21:59 and 23:00 London that evening (London is UTC in winter, UTC+1 in summer)
    - **USER-RUN:** `aws-vault exec tennis -- aws logs filter-log-events --region eu-west-2 --log-group-name <orchestrator log group> --start-time <start> --end-time <end> --filter-pattern '{ $.message = "court checks queued" }' --query "events[].message" --output text`
    - Agent checks: one line each for 22:00, 22:05, 22:15, 22:30 and 22:45 London by `scheduledTime`, each with `courtsQueued` 3, and none for 22:10, 22:20, 22:25, 22:35, 22:40, 22:50 or 22:55
    - **DEFERRED, 2026-12-27:** not run; the user chose to defer it and move on. Marked done in the task tracker only
      to unblock later tasks.
    - _Requirements: 1.4, 1.5, 14.3_
  - [ ] 9.4 Record the release window's worker lines, durations and a closed slot
    - On the 9.3 evening, after 22:55 London. For the 22:00 London run, `<start>` and `<end>` are 22:00 and 22:05 London that evening in epoch milliseconds:
    - **USER-RUN:** `aws-vault exec tennis -- aws logs filter-log-events --region eu-west-2 --log-group-name <worker log group> --start-time <start> --end-time <end> --filter-pattern '{ $.message = "court checked" || $.message = "court check skipped" || $.message = "court check failed" }' --query "events[].message" --output text`. Agent checks one `court checked` line per catalogue court, each with all 7 dates and a `slotsClosed` field, and no failed or skipped line
    - **USER-RUN** for the worker durations over the release window (D27): `aws-vault exec tennis -- aws cloudwatch get-metric-statistics --namespace AWS/Lambda --metric-name Duration --dimensions Name=FunctionName,Value=<worker physical name> --statistics Maximum --period 60 --start-time <22:00 London> --end-time <22:50 London> --region eu-west-2`. The worker physical name is `NotificationEngineWorkerFunction868CD230`'s `PhysicalResourceId` from 9.2. The agent fills in the times as ISO 8601 UTC for the 9.3 evening: in winter London is UTC, for example `--start-time 2026-12-28T22:00:00Z --end-time 2026-12-28T22:50:00Z`; in summer (BST, UTC+1) use `21:00:00Z` and `21:50:00Z` on that date
    - Agent checks: `Unit` is `Milliseconds`; there is a datapoint in the minute of each of the 22:00, 22:05, 22:15, 22:30 and 22:45 runs, or the minute after it; and every datapoint's `Maximum` is at most 20,000 ms, which is 10 s below the worker's 30 s timeout (R14.4). Agent records each datapoint's `Timestamp` and `Maximum` here for the 10.1 cost flag. A `Maximum` above 20,000 ms, or a run with no datapoint, fails R14.4: report it with that run's worker lines
    - **USER-RUN** over the evidence window so far: the worker filter with `--filter-pattern '{ $.message = "court checked" && $.slotsClosed >= 1 }'`. If there is none yet, wait for later runs and repeat
    - **USER-RUN** for that line's court and one of its dates: `aws-vault exec tennis -- aws dynamodb query --region eu-west-2 --table-name <CourtAvailability table> --key-condition-expression "courtDate = :cd" --filter-expression "available = :closed" --expression-attribute-values '{":cd":{"S":"<courtId>#<YYYY-MM-DD>"},":closed":{"BOOL":false}}'`. Agent checks one item with `available` false and an `updatedAt` inside that run (between its scheduled time and the `court checked` line's timestamp)
    - **DEFERRED, 2026-12-27:** not run; the user chose to defer it and move on. Marked done in the task tracker only
      to unblock later tasks.
    - _Requirements: 3.1, 5.1, 7.2, 14.4, 14.5_
  - [ ] 9.5 Send a bad court-check message and follow it to the DLQ
    - **USER-RUN:** `aws-vault exec tennis -- aws sqs send-message --region eu-west-2 --queue-url <CourtCheckQueue URL> --message-body '{"courtId":"no-such-court"}'`; record the `MessageId` and the send time
    - About 20 minutes later, **USER-RUN:** `aws-vault exec tennis -- aws sqs get-queue-attributes --region eu-west-2 --queue-url <CourtCheckDlq URL> --attribute-names ApproximateNumberOfMessages` (expect 1), and `aws-vault exec tennis -- aws logs filter-log-events --region eu-west-2 --log-group-name <worker log group> --start-time <send time ms> --filter-pattern '{ $.message = "court check failed" && $.messageId = "<MessageId>" }' --query "events[].[timestamp,message]" --output text`
    - Agent checks exactly 5 `court check failed` lines for that ID, about 3 minutes apart, each a `ValidationError` for the unknown court, and the message in the DLQ within 20 minutes of the send
    - Then **USER-RUN:** `aws-vault exec tennis -- aws sqs purge-queue --region eu-west-2 --queue-url <CourtCheckDlq URL>`. This deletes every message in the dev DLQ; the agent confirms first that the DLQ count was exactly 1
    - **Evidence, 2026-12-27 (London, GMT = UTC), branch `spec/05-court-polling`, changes uncommitted.**
      - Send: the user ran the `send-message` command from `infrastructure/` at 21:03 London. `MessageId`
        `c75b1f3b-27f6-46ff-b0b3-96e378ad7021`; `MD5OfMessageBody` `312684200911f70f3ca6d996529d02de`, which matches
        the agent's local MD5 of `{"courtId":"no-such-court"}`
      - Send time: the agent bracketed it with local `date +%s000` runs, one just before asking the user
        (`1798405404000`, 21:03:24) and one straight after the user's reply (`1798405458000`, 21:04:18). The lower
        bound, `1798405404000`, is the `--start-time`, because the worker receives the message within seconds of the
        send and a timestamp taken after the reply could miss the first failure line. The 20-minute deadline is
        counted from the upper bound: 21:24:18 London
    - **DEFERRED, 2026-12-27:** not run; the user chose to defer it and move on. Marked done in the task tracker only
      to unblock later tasks. The dispatch was cancelled before any send was confirmed, so if a `no-such-court`
      message was sent, the CourtCheckDlq may hold 1 message to check and purge. Note that the Send bullet above
      records a `MessageId` and a matching `MD5OfMessageBody` from 21:03 London, which suggests the message was
      sent: check the CourtCheckDlq count (expect 1) and the worker's `court check failed` lines for
      `c75b1f3b-27f6-46ff-b0b3-96e378ad7021` before purging, and expect no lines if no message was sent
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 14.6_
  - [ ] 9.6 Check the failure queues and run the dev trigger
    - After the purge and after the evidence window's scheduled runs, **USER-RUN** for each of the CourtCheckDlq, ScheduleDlq and StreamHandlerFailures URLs: `aws-vault exec tennis -- aws sqs get-queue-attributes --region eu-west-2 --queue-url <queue URL> --attribute-names ApproximateNumberOfMessages`. Agent checks each is 0
    - **USER-RUN** from the repo root: `aws-vault exec tennis -- npm run trigger:dev`. Agent checks `courtsQueued` 3, one `court checked` line per court with `slotsClosed`, empty failure queues and exit 0
    - **DEFERRED, 2026-12-27:** not run; the user chose to defer it and move on. Marked done in the task tracker only
      to unblock later tasks.
    - _Requirements: 12.1, 14.7, 14.8_

- [x] 10. Update docs and close out
  - [x] 10.1 Update INFRASTRUCTURE.md
    - §5 worker timeout; §6.4 schedules as built, the queue table, D29 marked resolved, the worker cost flag recomputed from the 9.4 `Duration` Maximums for parallel dates and 3 courts, the Better load per run (21 requests, up to 14 at once); §7 worker `UpdateItem`; §10 S05 deploy notes from task 9, including that worker durations come from the `AWS/Lambda` `Duration` metric (Maximum, 60 s period) and the 9.4 command; §11 cost and Better load
    - §10 correction (D27): the bullet saying Lambda writes each invocation's report as a JSON `platform.report` record is wrong for these functions. Reword it to say that at `systemLogLevelV2: WARN` Lambda writes a `platform.report` record only for an invocation whose report status isn't success (an error or timeout), so a `platform.report` filter finds nothing for healthy runs; use the `AWS/Lambda` `Duration` and `Invocations` metrics instead. Keep the rest of the bullet (no text `REPORT` line, quoted or JSON filter patterns)
    - _Requirements: 15.1_
  - [x] 10.2 Update SOFTWARE_ARCHITECTURE.md
    - §5.1 and §6.4: `CheckCourtAvailability` as built (parallel dates, AP-03, `CourtCheckError`, `slotsClosed`); §5.2: remove the `Pick` without `close` and the ignored `toClose`; §7: the stale-message rule, `workerClock` and the new log fields
    - _Requirements: 15.2_
  - [x] 10.3 Update DATA_MODEL.md
    - AP-03 as built, the polling sequence with dates in parallel, and the status line naming S05
    - _Requirements: 15.3_
  - [x] 10.4 Update README.md
    - The three polled courts, 21 Better requests per run, and the dev trigger's `slotsClosed` and `court check skipped` output
    - _Requirements: 15.4_
  - [x] 10.5 Mark S05 done in SPEC_IMPLEMENTATION_PLAN.md
    - Status and evidence (tasks 6, 8 and 9); scope changes: the R13.9 test changes, D20, D25 and the capture record from 2.1, the ClubSpark review (D4), the `SlotRepository` comment that S04 left; hand-offs to S06 (notifier, AP-07 against reopened slots, D20) and S08 (alarms on the three failure queues, Better burst load)
    - _Requirements: 15.5_
  - [x] 10.6 Run the final verify
    - Run `npm run verify` and paste the summary here
    - _Requirements: 15.6_
    - **Evidence, 2026-12-27 21:15 (London), branch `spec/05-court-polling` (HEAD = `main` = `e6de957`), changes
      uncommitted, after the 10.1–10.5 doc updates.** `npm run verify` exited 0:

      ```text
      Verify summary:
        PASS  typecheck                5.5s
        PASS  lint                     8.3s
        PASS  layer-rules              0.8s
        PASS  unit                     6.6s
        PASS  integration              9.4s
        PASS  infrastructure-tests    15.0s
        PASS  synth                    5.9s
        PASS  audit                    2.9s
      All 8 steps passed.
      ```

      | Step | Test Suites | Tests | Snapshots |
      | --- | --- | --- | --- |
      | unit | 106 passed, 106 total | 1829 passed, 1829 total | 0 total |
      | integration | 6 passed, 6 total | 113 passed, 113 total | 0 total |
      | infrastructure-tests | 10 passed, 10 total | 904 passed, 904 total | 5 passed, 5 total |

      The same counts as task 8. Coverage (unit): `All files | 100 | 99.55 | 100 | 100`; the only file below 100 is
      still `CheckCourtAvailability.ts`, branches 90.9, line 169 (the non-`Error` arm of `asError`; the threshold
      covers only `backend/src/domain/`). `layer-rules`: no violations, 85 modules, 280 dependencies. `synth`:
      "Successfully synthesized". `audit`: the same 18 moderate advisories, none `high`. Tasks 2.1, 2.2 and 9.3–9.6
      are deferred by the user and are not covered by this run.

## Notes

- No sub-task is optional. The property tests 3.6–3.9 and 4.3 (design Correctness Properties 1–5) are required, as
  in S04. Every other test sub-task is required too, because it is the test-first step for the sub-task after it or
  keeps an existing test passing.
- No test calls AWS or the live Better API. DynamoDB Local runs only in the integration project. The only live calls
  are the 2.1 GETs (APPROVAL-GATED, at most 3) and the USER-RUN steps in task 9.
- Keep each sub-task's diff reviewable in a few minutes; split anything above about 300 changed lines, not counting
  snapshots and fixtures.
- Task 9 spans at least one evening: 9.3 needs the release window after the deploy, and 9.4 may need several runs
  before a slot closes.
- Cost: 69 runs a day for 3 courts, about 6,200 worker invocations a month, inside the free tiers; a few cents a
  month at most, well under £5 (design Cost section).

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "2.1", "3.1", "5.1"] },
    { "id": 1, "tasks": ["1.2", "2.2", "3.2", "5.2"] },
    { "id": 2, "tasks": ["3.3", "3.4"] },
    { "id": 3, "tasks": ["3.5"] },
    { "id": 4, "tasks": ["3.6", "4.1"] },
    { "id": 5, "tasks": ["3.7", "4.2"] },
    { "id": 6, "tasks": ["3.8", "4.3"] },
    { "id": 7, "tasks": ["3.9"] },
    { "id": 8, "tasks": ["6"] },
    { "id": 9, "tasks": ["7.1"] },
    { "id": 10, "tasks": ["7.2"] },
    { "id": 11, "tasks": ["8"] },
    { "id": 12, "tasks": ["9.1"] },
    { "id": 13, "tasks": ["9.2"] },
    { "id": 14, "tasks": ["9.3", "9.4", "9.5"] },
    { "id": 15, "tasks": ["9.6"] },
    { "id": 16, "tasks": ["10.1", "10.2", "10.3", "10.4", "10.5"] },
    { "id": 17, "tasks": ["10.6"] }
  ]
}
```
