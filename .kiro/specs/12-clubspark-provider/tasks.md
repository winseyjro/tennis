6# Implementation Plan: 12-clubspark-provider

## Overview

S12 is built in TypeScript (strict), from the inside out:
1. The domain types and the eight-court catalogue, with `COURT_LIMIT` removed (task 1).
2. Per-court check dates in `CheckCourtAvailability` (task 2).
3. The ClubSpark schema and client (task 3), then the provider (task 4).
4. The composition wiring (task 5), then a checkpoint (task 6).
5. The optional venue check script (task 7).
6. The dev deploy (task 8, USER-RUN).
7. The S10 hand-off and docs close-out (task 9).

Conventions:
- **Test first.** Each implementation sub-task follows a sub-task that writes or updates the failing tests for it. An
  implementation sub-task edits no test, except where its own text says so.
- **Test names.** New files use S12 numbers, for example `describe("R10.1 ClubSparkProvider returns nothing for a date
  past the booking window", ...)`. A new block in an older test file is prefixed `S12`. Existing cases change only
  where R14.6 allows, and each change is listed in its sub-task.
- **Property tests** use fast-check 5.0.1 with `import * as fc from "fast-check"`, `numRuns: 100`, one test per
  property, and a comment tag `Feature: 12-clubspark-provider, Property N: <title>`. Oracles are plain loops over the
  generated data, not the provider's own helpers.
- **Fixtures** are the recorded files in `backend/test/fixtures/clubspark/` (investigation §7). They aren't edited.
  ClubSpark test files import `forbidLiveFetch` from `../better/betterFixtures`, so the Better test folder doesn't
  change beyond R14.1.
- **Snapshots.** Sub-tasks that change code the Lambda bundles import (1.2, 2.2, 3.2, 4.2, 5.2) regenerate them with
  `npm test -w infrastructure -- -u`. The App entries may then differ from `main` only in `S3Key` lines, and the
  Stateful entries never change (R14.4).
- **No live calls.** No task calls ClubSpark or `lta.org.uk`, except the optional script in task 7, which only you run.
- **USER-RUN** steps need the `tennis` aws-vault profile. You run them and paste the output; the agent prepares each
  command and checks the evidence. The agent never runs `aws-vault exec` and never deploys `TennisProd-*`.
- **Never stage or commit.** Changes are left uncommitted for you to review. Never stage any `tasks.meta.json`.

## Tasks

- [x] 1. Domain types, the eight-court catalogue, and no court limit
  - [x] 1.1 Write failing tests for the catalogue and the removed limit
    - `backend/test/unit/domain/courts/courts.test.ts`: the three-court block becomes an eight-court block (R14.6
      allows this) with the R2.1 order, the Better entries unchanged apart from `daysAhead: 6` (R2.2), and the five
      ClubSpark entries exactly as in design.md "Catalogue entries (D10)" (R2.3)
    - Same file, new blocks: `R2.4` (`daysAhead` matches `advancedBookingDays`, `releaseMinute` is 0–1439,
      `bookingPageUrl` has the LTA Play prefix and ends with the venue's GUID path), `R2.5` (`daysAhead` an integer
      0–14), `R2.6` (no Battersea or Hyde Park identifier)
    - Delete `backend/test/unit/config/courtLimit.test.ts` (R3.1)
    - `backend/test/unit/application/use-cases/QueueCourtChecks.test.ts`: the production-catalogue case expects the
      eight IDs in catalogue order and `{ courtsQueued: 8 }`, and its name says eight (R14.6)
    - `backend/test/unit/composition/savePreferences.test.ts`: the row-cap case expects `COURTS` to have length 8 and
      uses 7 hours (8 × 7 = 56 rows, over 50); its comment and name follow (R14.6)
    - Add `daysAhead: 6` to every `Court` literal in the tests: `backend/test/unit/application/courts.ts`
      (`testCourt`), the EmailComposer fixtures and tests, the preferences tests and arbitraries, `CourtCatalogue.test.ts`,
      and the three Better test literals R14.1 names
    - Run `npx jest --selectProjects unit backend/test/unit/domain/courts backend/test/unit/application/use-cases/QueueCourtChecks.test.ts backend/test/unit/composition/savePreferences.test.ts`:
      only the new and changed cases fail, and `npm run build` fails only on `daysAhead` and the ClubSpark venue type
    - _Requirements: 2.1–2.6, 3.1, 14.1, 14.6_
  - [x] 1.2 Widen the types, add the five venues, delete `courtLimit.ts`
    - `Court.ts`: `BookingSystem`, `ClubSparkVenue`, `Court.venue` union, `Court.daysAhead` (design "Domain:
      `Court.ts`")
    - `courts.ts`: `daysAhead: 6` on the Better courts, the five ClubSpark courts, and a doc comment that cites D10 and
      the investigation instead of `COURT_LIMIT`
    - Delete `backend/src/config/courtLimit.ts`. Update the comments that mention it (`courts.ts`,
      `SOFTWARE_ARCHITECTURE.md` is task 9) and the `preferencePolicy.ts` comment about "3 catalogue courts" (`MAX_COURTS`
      stays 10)
    - `BookingProviderRegistry` doesn't compile until composition supplies `clubspark` (task 5). Until then
      `composition/checkCourtAvailability.ts` passes a temporary provider that throws
      `ValidationError("ClubSpark provider not wired yet")`, replaced in 5.2
    - Regenerate the snapshots. Run `npm run build`, `npm run lint`, `npm run test:unit`, `npm test -w infrastructure`
    - _Requirements: 1.1–1.5, 2.1–2.6, 3.1, 3.2_

- [x] 2. Each court checks its own booking window
  - [x] 2.1 Write failing tests for per-court check dates
    - `CheckCourtAvailability.test.ts`, new block `S12 R4.1, R4.3`: a test court with `daysAhead: 8` gets 9 fetches,
      Today to Today + 8, all started before any completes; one with `daysAhead: 0` gets one fetch for Today
    - The existing 7-date cases and the two property files' `DAYS = 7` stay as they are, now with `daysAhead: 6` on
      their test courts (R4.2, R14.6)
    - _Requirements: 4.1–4.4_
  - [x] 2.2 Replace `DAYS_CHECKED` with `court.daysAhead + 1`
    - The comment cites S12 D5. No other line of the use case changes (R4.4)
    - Regenerate the snapshots; run the unit tests
    - _Requirements: 4.1–4.4_

- [x] 3. ClubSpark schema and client
  - [x] 3.1 Write failing tests for `clubsparkApi.ts` and `ClubSparkApiClient`
    - New `backend/test/unit/adapters/booking-providers/clubspark/clubsparkFixtures.ts`: loads the Fixtures, a
      `servingFixture(body, status)` fetch, a `BROCKWELL` court, and `spanRange(body, from, to)`. `spanRange` builds,
      in memory, a response for a whole range: the recorded day stays on its own date, and every other date gets one
      `Category` 8000 "Closed" session per resource, so the provider's range requests can be served from single-day
      fixtures without editing them
    - New `ClubSparkApiClient.test.ts`, with `forbidLiveFetch()`:
      - R5.1: the exact URL for Brockwell for 2026-12-30 to 2027-01-06
      - R5.2: exactly `Accept` and `User-Agent`, and no browser headers or `_`
      - R5.3: a `fetch` that never resolves → `ClubSparkApiError` after 10 s, using fake timers
      - R5.4: an injected `fetch` is used, and the global is read at call time
      - R5.5: a 500 is called once, not retried
      - R6.1, R6.2: schema failures: a missing `MinimumInterval`, a non-integer `StartTime`, `EndTime` ≤ `StartTime`,
        a length that isn't a multiple of `Interval`
      - R6.3: `Days` that don't match the range
      - R6.4, R13.5: `sessions-unknown-venue-500.json` → status 500
      - R6.5: an HTML body, and a network error
      - R6.6: the error's name and message
      - R6.1: `Restrictions` is kept
    - Same file, `R7.2`, `R7.3` and Property 5: 8 parallel calls for the same venue and range → one `fetch`; a call
      61 s later with a `FixedClock` → a second `fetch`; after a rejection the next call fetches again
    - Every fixture in `backend/test/fixtures/clubspark/sessions-*.json` (except the 500) parses (R5, R6), and none
      contains a personal name: no session with `Category` 2000 (R13.8)
    - _Requirements: 5.1–5.5, 6.1–6.6, 7.2, 7.3, 13.1, 13.5, 13.8_
  - [x] 3.2 Implement `clubsparkApi.ts` and `ClubSparkApiClient.ts`
    - Follow `BetterApiClient`'s `Fetch` type, timeout and error patterns (design "`ClubSparkApiClient`"). The
      coalescing cache is a `Map` keyed by `venueIdentifier|from|to`, using the injected clock (default
      `systemClock`)
    - Regenerate the snapshots; run the unit tests
    - _Requirements: 5.1–5.5, 6.1–6.6, 7.2, 7.3_

- [x] 4. ClubSpark provider
  - [x] 4.1 Write failing tests for `ClubSparkProvider`
    - New `ClubSparkProvider.test.ts`, with `forbidLiveFetch()` and a `FixedClock`:
      - R13.2: Wimbledon Park 2026-12-30 → `spaces` counts courts (20 courts free at 08:00), not `Capacity` 4
      - R13.3: the Battersea week fixture → no slots on 2027-01-01, and £11.60 and £15.00 slots on 2027-01-04
      - R10.1, R13.4: the out-of-window fixture → `[]`
      - R10.1: a past date → `[]`
      - R10.1, R10.2: newest day at Wimbledon (Day_Offset 8) at 21:59 → `[]`, at 22:00 → slots
      - R10.3: `advancedBookingDays` 0 → no upper limit
      - R9.2: Today at 12:00 → no start before 12:00; a 12:00 start is kept
      - R9.1: a 120-minute free session with `Interval` 60 → two starts; a 30-minute gap with `MinimumInterval` 60 →
        none
      - R8.1: a non-tennis resource is ignored
      - R8.2: a session with `Restrictions` is ignored; a `Category` 0 session with `Capacity` 0 is ignored
      - R8.3: a free session without `Cost` → `ValidationError`
      - R11.2: mixed prices at one start → the lowest
      - R11.3, R11.4: `bookingUrl` is `bookingPageUrl` and `isOpen` is true
      - R9.3: unique, ascending `HH:mm`
      - R11.5: a Better court → `ValidationError`
      - R7.1: the provider asks for Today to Today + `daysAhead`
      - R7.5: the provider asks for one date when the date is outside that range
    - New `ClubSparkProvider.property.test.ts`: Properties 1–4 over generated responses (resources with mixed
      `Category`, sessions tiling a day with random `Capacity`, `Interval`, `Cost`, `Restrictions`; random clock and
      window)
    - New `clubsparkArbitraries.ts` for those generators
    - _Requirements: 7.1, 7.5, 8.1–8.3, 9.1–9.3, 10.1–10.3, 11.1–11.5, 13.1–13.4, 13.6_
  - [x] 4.2 Implement `ClubSparkProvider.ts` and `bookingUrl`
    - Per design "Key Algorithms". London minute-of-day via `Intl.DateTimeFormat("en-GB", { timeZone:
      "Europe/London", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })`, in one helper
    - Regenerate the snapshots; run the unit tests
    - _Requirements: 7.1, 7.5, 8.1–8.3, 9.1–9.3, 10.1–10.3, 11.1–11.5_

- [x] 5. Wire the ClubSpark provider into the worker
  - [x] 5.1 Write failing tests for the composition
    - `backend/test/unit/composition/checkCourtAvailability.test.ts`, new block `S12 R12.1`: the registry returns a
      `ClubSparkProvider` for a ClubSpark court and a `BetterProvider` for a Better court
    - New block `S12 R7.4`: building the use case with an injected `fetch` serving the Brockwell fixture, one
      `execute("brockwell-park-tennis")` calls `fetch` once
    - _Requirements: 7.4, 12.1, 12.2_
  - [x] 5.2 Replace the temporary provider with `new ClubSparkProvider(new ClubSparkApiClient(), workerClock)`
    - Regenerate the snapshots; confirm the App entries differ from `main` only in `S3Key` lines (R12.3)
    - _Requirements: 7.4, 12.1–12.3_

- [x] 6. Checkpoint: verify passes and nothing outside scope changed
  - Run `npm run verify` and paste the summary
  - Check R14:
    - `git diff --stat` for `backend/src/adapters/booking-providers/better`, `backend/test/fixtures/better`,
      `backend/src/application/ports`, `legacy/`, the DynamoDB adapters and every `package.json`
    - the Better test folder diff is only the three `daysAhead` lines
    - the Stateful snapshot entries are unchanged
  - _Requirements: 13.7, 14.1–14.7_

- [ ] 7. Optional: venue window check script
  - [ ] 7.1 `scripts/check-clubspark-venues.ts` (`npm run check:clubspark`): for each ClubSpark court, one
    `GetSettings` call 10 s apart, with the R5.2 headers. It prints each venue's catalogue and live
    `AdvancedBookingPeriod`, `NewDayBookingAvailabilityTime` and `VenueID`, and exits 1 on any difference. It's not
    part of `verify`, and only you run it
  - [ ] 7.2 Unit test for its comparison function, with the settings fixtures; no live call
  - _Requirements: none (design Q2 answer)_

- [ ] 8. Dev deploy and evidence (USER-RUN)
  - [x] 8.1 The agent runs `npm run build` and `npm run verify` immediately before
  - [x] 8.2 You run `aws-vault exec tennis -- npx cdk diff TennisDev-Stateful TennisDev-App` from `infrastructure/`
    and paste it. The agent checks there's no Stateful change and only code assets in App (R15.1)
  - [x] 8.3 You run `aws-vault exec tennis -- npx cdk deploy TennisDev-App` and paste the result (R15.2)
  - [ ] 8.4 After the next scheduled run, the agent prepares the log and DynamoDB query commands. You run them; the
    agent records:
    - the five ClubSpark `court checked` lines and no `court check failed` for them (R15.3)
    - one CourtAvailability item with its `bookingUrl` (R15.4)
  - [ ] 8.5 A dev test user with a ClubSpark court in their preferences receives an alert. Record the subject, the
    court name and the link (R15.5)
  - _Requirements: 15.1–15.5_

- [ ] 9. S10 hand-off, docs and close-out
  - [ ] 9.1 R17: if S10's courts route exists on the branch, add `providerName` and the ClubSpark
    `bookingUrlTemplate`, and relax the `{date}` rule in `api-contracts`, with tests first. Otherwise, record R17.1
    and R17.2 as an S10 hand-off in SPEC_IMPLEMENTATION_PLAN.md
  - [ ] 9.2 Docs per R16:
    - `SPEC.md`
    - SOFTWARE_ARCHITECTURE.md §5 and §8
    - INFRASTRUCTURE.md §6.4: the cost for 8 courts, the 325 calls a day, and the `COURT_LIMIT` gate removed
    - `README.md` and `ARCHITECTURE.md`
    - `CLUBSPARK_VENUES.md`
    - the S12 plan entry, marked done with its scope changes
  - [ ] 9.3 Run `npm run verify` and paste the summary
  - _Requirements: 16.1–16.6, 17.1–17.3_

- [x] 10. Get ClubSpark requests past Cloudflare's challenge (dev deploy got HTTP 403)
  - [x] 10.1 Restore the five ClubSpark courts to `COURTS` (undo the partial withholding: no `CLUBSPARK_COURTS`
    export), so the catalogue is the eight courts of R2.1 again and the tests' eight-court expectations hold
  - [x] 10.2 Tests first, then give `ClubSparkApiClient` a default transport built on `node:https` instead of global
    `fetch`, and put the Cloudflare details of a non-2xx reply on `ClubSparkApiError` (`cf-mitigated`, `cf-ray`,
    `content-type`, the first 300 characters of the body). Node's `fetch` (undici) offers ALPN `http/1.1`, and
    Cloudflare challenges that ClientHello with a 403; `node:https` offers no ALPN and gets 200 (probes on
    2026-12-30, cf-ray `a724b845bc01ca24-LHR`). Record the finding in the investigation doc. Run `npm run build` and
    `npm run verify`
  - _Requirements: 5.1–5.5, 6.4–6.6, 15.3_

- [x] 11. Withhold the ClubSpark courts in the most minimal way (AWS IPs still get Cloudflare's challenge)
  - [x] 11.1 Comment out the five ClubSpark entries in `courts.ts`, with a one-line reason, and amend only the tests
    that then fail. Change nothing else. Run `npm run build` and `npm run verify`
  - _Requirements: 15.3_
