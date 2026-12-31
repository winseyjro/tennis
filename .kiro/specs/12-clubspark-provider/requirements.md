1# Requirements Document

## Introduction

S12 (`12-clubspark-provider`) adds LTA ClubSpark as a second booking provider. Five ClubSpark venues join the court
catalogue. The worker checks each court over its own booking window. A new ClubSpark client and provider turn
`GetVenueSessions` responses into open `CourtSlot`s, and slots link to each venue's LTA Play page. `COURT_LIMIT` is
removed.

The scope comes from [design.md](./design.md) (draft 2, gate 1 answered on 2026-12-29) and from
`docs/reference/CLUBSPARK_PROVIDER_INVESTIGATION.md`, whose findings are cited as I1 to I20. Clubspark authorised this
proof of concept in writing (investigation §6, "Authorisation").

Criterion IDs are written `R<n>.<m>`. Every value the criteria state is a settled decision, except R17, which depends
on your answer to design Q8 and is written with the proposed answer. S12 adds no access pattern and changes none:
it uses AP-01, AP-02 and AP-03 through the existing `CheckCourtAvailability`.

## Glossary

- **Repository**: the git repository at the workspace root, on branch `spec/12-clubspark-provider`.
- **User**: the project owner, who runs every command that uses the `tennis` aws-vault profile.
- **Agent**: the Kiro task agent that implements this spec.
- **Worker**: the `engine/worker` Lambda and its handler.
- **Check_Court_Availability**: the use case `backend/src/application/use-cases/CheckCourtAvailability.ts`.
- **Court_Catalogue**: the `COURTS` list in `backend/src/domain/courts/courts.ts`, read through `CourtCatalogue`.
- **ClubSpark_Court**: a Court_Catalogue court whose `venue.system` is `"clubspark"`. **Better_Court**: one whose
  `venue.system` is `"better"`.
- **Booking_Provider**: the `BookingProvider` port. **Booking_Provider_Registry**: `BookingProviderRegistry`.
- **ClubSpark_Client**: `ClubSparkApiClient` in `backend/src/adapters/booking-providers/clubspark/`.
- **ClubSpark_Provider**: `ClubSparkProvider` in the same folder.
- **Sessions_Endpoint**: `GET https://clubspark.lta.org.uk/v0/VenueBooking/{venueIdentifier}/GetVenueSessions` with
  query `resourceID=`, `startDate`, `endDate` and `roleId=`, in that order.
- **Today**: `LondonDate.today(clock.now())`. **Now_Minute**: the London time of `clock.now()` as minutes after
  midnight, 0–1439.
- **Check_Dates**: for one check, the `court.daysAhead + 1` London dates from Today, in date order.
- **Day_Offset**: for a date, the number of days from Today to that date.
- **Tennis_Resource**: an element of the response's `Resources` with `Category` 1.
- **Free_Session**: a session of a Tennis_Resource with `Capacity` greater than 0 and `Restrictions` absent, null or
  empty.
- **Min_Length**: for a Free_Session, the larger of the response's `MinimumInterval` and the session's `Interval`, in
  minutes.
- **Bookable_Start**: a minute `t` such that `t = StartTime + k × Interval` for an integer `k ≥ 0` and
  `t + Min_Length ≤ EndTime`, for some Free_Session.
- **Window_Open**: a date is Window_Open for a ClubSpark_Court when its Day_Offset is at least 0; and, when the venue's
  `advancedBookingDays` isn't 0, the Day_Offset is at most `advancedBookingDays`; and, when the Day_Offset equals a
  non-zero `advancedBookingDays`, Now_Minute is at least the venue's `releaseMinute`.
- **Fixtures**: the recorded responses in `backend/test/fixtures/clubspark/` (investigation §7).
- **Verify_Command**: `npm run verify`, with its eight steps.
- **Legacy_Stack**: `TennisNotifierStack`, deployed from `legacy/infrastructure/`.

## Requirements

### Requirement 1: Domain types for a second booking system

**User Story:** As a developer, I want the court model to describe ClubSpark venues explicitly, so that the compiler
makes every part of the system handle both booking systems.

#### Acceptance Criteria

1. THE `BookingSystem` type SHALL be `"better" | "clubspark"`.
2. THE `Court.venue` type SHALL be `BetterVenue | ClubSparkVenue`, where `ClubSparkVenue` has `system: "clubspark"`, `venueIdentifier: string`, `advancedBookingDays: number`, `releaseMinute: number` and `bookingPageUrl: string`.
3. THE `Court` type SHALL have `daysAhead: number`.
4. THE `BetterVenue` type SHALL be unchanged.
5. THE files under `backend/src/domain/` SHALL import nothing from `adapters/`, `composition/`, `entrypoints/` or any SDK, as the layer rules already require.

### Requirement 2: Court catalogue

**User Story:** As a tennis player, I want five ClubSpark venues I can choose, so that I get alerts for public courts
beyond Islington.

#### Acceptance Criteria

1. THE Court_Catalogue SHALL hold, in this order, `highbury-tennis`, `tennis-court-outdoor`, `tufnell-park-tennis`, `brockwell-park-tennis`, `clapham-common-tennis`, `finsbury-park-tennis`, `victoria-park-tennis` and `wimbledon-park-tennis`.
2. THE three Better_Courts SHALL have `daysAhead` 6, and their other fields SHALL be unchanged.
3. THE ClubSpark_Courts SHALL have the display names, venue identifiers, `advancedBookingDays`, `releaseMinute`, `daysAhead` and `bookingPageUrl` values in design.md "Catalogue entries (D10)".
4. THE unit tests SHALL fail IF a ClubSpark_Court's `daysAhead` differs from its `advancedBookingDays` (or from 7 when `advancedBookingDays` is 0), IF its `releaseMinute` is outside 0–1439, or IF its `bookingPageUrl` doesn't start with `https://www.lta.org.uk/play/book-a-tennis-court/courts/`.
5. THE unit tests SHALL fail IF any court's `daysAhead` isn't an integer from 0 to 14.
6. THE Court_Catalogue SHALL NOT contain Battersea Park or Hyde Park.

### Requirement 3: No court limit

**User Story:** As the owner, I want no hard cap on catalogue size, because I edit the catalogue by hand and control its
size directly.

#### Acceptance Criteria

1. THE Repository SHALL NOT contain `backend/src/config/courtLimit.ts` or `backend/test/unit/config/courtLimit.test.ts`.
2. THE Repository's TypeScript and Markdown files under `backend/`, `infrastructure/` and `docs/architecture/` SHALL NOT mention `COURT_LIMIT`, except in history notes that say it was removed in S12.

### Requirement 4: Each court checks its own booking window

**User Story:** As a tennis player, I want the newest bookable day of each venue checked, so that I hear about slots
as soon as they're released.

#### Acceptance Criteria

1. WHEN Check_Court_Availability runs for a court, THE use case SHALL fetch exactly the Check_Dates of that court.
2. WHEN Check_Court_Availability runs for a Better_Court, THE Check_Dates SHALL be the same 7 dates as before S12.
3. WHEN Check_Court_Availability runs for `wimbledon-park-tennis`, THE Check_Dates SHALL be Today to Today + 8 (9 dates).
4. THE use case SHALL keep starting every Check_Date's fetch before any of them completes, and SHALL keep its per-date failure handling, unchanged from S05.

### Requirement 5: ClubSpark requests

**User Story:** As the owner, I want the app's requests to ClubSpark to be identifiable and light, so that the
authorised proof of concept stays within reasonable usage.

#### Acceptance Criteria

1. WHEN the ClubSpark_Client fetches sessions, THE ClubSpark_Client SHALL send one `GET` to the Sessions_Endpoint with `startDate` and `endDate` as `YYYY-MM-DD` London dates and the venue identifier URL-encoded.
2. THE ClubSpark_Client SHALL send the headers `Accept: application/json` and `User-Agent: CourtPing/1.0 (+https://courtping.net)`, and SHALL NOT send `Origin`, `Referer`, `X-Requested-With` or a cache-busting `_` parameter.
3. IF no complete response arrives within 10 seconds of the request starting, THEN THE ClubSpark_Client SHALL abort the request and throw `ClubSparkApiError`.
4. THE ClubSpark_Client SHALL use an injected `fetch` when given one, and `globalThis.fetch`, read at call time, otherwise.
   *Amended 2026-12-30 (task 10.2, design D15):* when no `fetch` is injected, THE ClubSpark_Client SHALL use a `node:https` transport that looks up `https.request` at call time, instead of `globalThis.fetch`. Cloudflare challenges the TLS handshake of Node's `fetch`.
5. THE ClubSpark_Client SHALL NOT retry a failed request itself.

### Requirement 6: Response validation and errors

**User Story:** As the owner, I want any unexpected ClubSpark response to fail loudly, so that a contract change shows
up as a failed check instead of wrong alerts.

#### Acceptance Criteria

1. THE ClubSpark_Client SHALL parse every 2xx body with a Zod schema that requires `MinimumInterval` (a positive integer) and `Resources`; for each resource `ID`, `Name`, `Category` and `Days`; for each day `Date`; and for each session `StartTime`, `EndTime`, `Interval`, `Capacity` and `Category` as integers, with `Cost` (a number of at least 0) and `Restrictions` optional. `Restrictions` SHALL be kept, not stripped, so R8.2 can read it.
2. IF a session's `EndTime` isn't greater than its `StartTime`, or `EndTime − StartTime` isn't a multiple of its `Interval`, or `Interval` isn't positive, THEN THE ClubSpark_Client SHALL throw `ClubSparkApiError`.
3. IF any resource's `Days` dates differ from the requested range, THEN THE ClubSpark_Client SHALL throw `ClubSparkApiError` naming the venue and the range.
4. IF the response status isn't 2xx, THEN THE ClubSpark_Client SHALL throw `ClubSparkApiError` with that status. This includes the HTTP 500 that ClubSpark returns for an unknown venue (I7).
5. IF the request fails with a network error, or the body isn't JSON (for example a Cloudflare challenge page), THEN THE ClubSpark_Client SHALL throw `ClubSparkApiError`.
6. THE `ClubSparkApiError` SHALL have `name` `"ClubSparkApiError"`, and its message SHALL name the venue identifier and the requested range.

### Requirement 7: One request per check

**User Story:** As the owner, I want one request per venue per check, so that the load on ClubSpark is about 7 times
lower than one request per date.

#### Acceptance Criteria

1. WHEN the ClubSpark_Provider is asked for a date inside Today to Today + `daysAhead`, THE ClubSpark_Provider SHALL request the whole range Today to Today + `daysAhead` from the ClubSpark_Client.
2. WHEN the ClubSpark_Client receives a request for a venue and range that matches an in-flight request, or one that succeeded less than 60 seconds earlier, THE ClubSpark_Client SHALL return that request's result without calling `fetch` again.
3. WHEN a request fails, THE ClubSpark_Client SHALL forget it, so the next call for the same venue and range calls `fetch` again.
4. WHEN Check_Court_Availability checks one ClubSpark_Court, THE injected `fetch` SHALL be called exactly once.
5. WHEN the ClubSpark_Provider is asked for a date outside Today to Today + `daysAhead`, THE ClubSpark_Provider SHALL request that single date.

### Requirement 8: Which sessions count as free

**User Story:** As a tennis player, I want alerts only for tennis courts the booking sheet shows as free, so that every
alert leads to a court I can book.

#### Acceptance Criteria

1. THE ClubSpark_Provider SHALL consider only Tennis_Resources.
2. THE ClubSpark_Provider SHALL treat a session as free only if it is a Free_Session, whatever its `Category` or `Name`.
3. IF a Free_Session has no `Cost`, THEN THE ClubSpark_Provider SHALL throw `ValidationError` naming the venue, the date and the resource.

### Requirement 9: Start times

**User Story:** As a tennis player, I want one alert entry per bookable start time, so that a long free window shows
every hour I could book.

#### Acceptance Criteria

1. THE ClubSpark_Provider SHALL return a slot at start `t` for a Window_Open date if and only if `t` is a Bookable_Start of at least one Free_Session on that date, subject to R9.2.
2. WHEN the date is Today, THE ClubSpark_Provider SHALL NOT return a slot whose start is earlier than Now_Minute.
3. THE ClubSpark_Provider SHALL return each start time at most once per date, in ascending order, with a `SlotId` whose start time is `t` as zero-padded `HH:mm`.

### Requirement 10: Booking window

**User Story:** As a tennis player, I don't want alerts for days the venue hasn't released yet, because I can't book
them.

#### Acceptance Criteria

1. IF a date isn't Window_Open, THEN THE ClubSpark_Provider SHALL return no slots for it, even when the response lists free sessions for it (I7).
2. WHEN a date's Day_Offset equals a non-zero `advancedBookingDays` and Now_Minute is at least `releaseMinute`, THE ClubSpark_Provider SHALL return that date's slots.
3. WHERE `advancedBookingDays` is 0, THE ClubSpark_Provider SHALL apply no upper limit on Day_Offset.

### Requirement 11: Slot values

**User Story:** As a tennis player, I want each alert to show how many courts are free, the price and where to book.

#### Acceptance Criteria

1. THE `spaces` of a slot at start `t` SHALL be the number of distinct Tennis_Resources with a Free_Session for which `t` is a Bookable_Start.
2. THE `costPence` of that slot SHALL be `Math.round(c × 100)`, where `c` is the lowest `Cost` among those Free_Sessions.
3. THE `bookingUrl` of every slot SHALL be the court's `bookingPageUrl`.
4. THE `isOpen` of every returned slot SHALL be true.
5. IF the ClubSpark_Provider is given a court whose `venue.system` isn't `"clubspark"`, THEN THE ClubSpark_Provider SHALL throw `ValidationError`.

### Requirement 12: Wiring

**User Story:** As the owner, I want ClubSpark courts polled by the same worker as Better courts, with no new
infrastructure.

#### Acceptance Criteria

1. THE worker composition SHALL build the Booking_Provider_Registry with a `BetterProvider` for `better` and a ClubSpark_Provider for `clubspark`, the ClubSpark_Provider using the same clock as the use case.
2. WHEN the orchestrator queues court checks, THE orchestrator SHALL queue one message for every Court_Catalogue court, ClubSpark_Courts included, with no change to its code.
3. THE CDK app SHALL add no resource, permission or schedule.

### Requirement 13: Tests and fixtures

**User Story:** As a developer, I want the ClubSpark adapter tested against recorded responses only, so that tests
never reach ClubSpark.

#### Acceptance Criteria

1. THE ClubSpark_Client and ClubSpark_Provider tests SHALL read responses from the Fixtures through the injected `fetch`, and SHALL call `forbidLiveFetch()`.
2. THE provider tests SHALL check, for `sessions-wimbledonpark-2026-12-30.json`, that `spaces` counts courts and not `Capacity` (I6).
3. THE provider tests SHALL check, for `sessions-battersea-2026-12-29-to-2027-01-04.json`, that 2027-01-01 gives no slots and that 2027-01-04 gives £11.60 and £15.00 slots.
4. THE provider tests SHALL check, for `sessions-battersea-2027-01-12-out-of-window.json`, that a date past the window gives no slots.
5. THE client tests SHALL check `sessions-unknown-venue-500.json` gives `ClubSparkApiError` with status 500.
6. THE property tests SHALL cover design Properties 1 to 5 over generated responses.
7. THE Verify_Command SHALL make no request to `clubspark.lta.org.uk` or `lta.org.uk`.
8. THE Fixtures SHALL contain no personal names.

### Requirement 14: What must not change

**User Story:** As the owner, I want Better polling and the stored data untouched, so that adding ClubSpark can't break
what already works.

#### Acceptance Criteria

1. THE files under `backend/src/adapters/booking-providers/better/` and `backend/test/fixtures/better/` SHALL be unchanged, and the files under `backend/test/unit/adapters/booking-providers/better/` SHALL change only by adding `daysAhead: 6` to their three `Court` literals (in `betterFixtures.ts`, `BetterProvider.property.test.ts` and `BetterProvider.nullStatus.property.test.ts`).
2. THE files under `backend/src/application/ports/` SHALL be unchanged.
3. THE DynamoDB table keys, item shapes and mappers SHALL be unchanged.
4. WHEN the User runs `cdk diff`, THE diff SHALL show no change to `TennisDev-Stateful`.
5. THE root `package.json` and every workspace `package.json` SHALL list no new dependency.
6. THE existing tests SHALL pass with no change to their expectations, except: `Court` literals gain `daysAhead: 6` (or `daysAhead` and the ClubSpark fields where a test needs a ClubSpark court); `courts.test.ts` expects the eight-court catalogue (R2.1); `QueueCourtChecks.test.ts`'s production-catalogue case expects eight courts; `savePreferences.test.ts`'s row-cap case uses the eight catalogue courts with enough hours to exceed 50 rows; and `courtLimit.test.ts` is deleted (R3.1). Each such change is listed in its task.
7. THE Legacy_Stack and `legacy/` SHALL be unchanged.

### Requirement 15: Dev deploy and evidence (user-run)

**User Story:** As the owner, I want S12 proven in dev before it's merged.

#### Acceptance Criteria

1. WHEN the User runs `aws-vault exec tennis -- npx cdk diff TennisDev-Stateful TennisDev-App` from `infrastructure/` after the Agent's `npm run build` and Verify_Command pass, THE diff SHALL show no `TennisDev-Stateful` change and, in `TennisDev-App`, only Lambda code asset changes.
2. WHEN the User runs `aws-vault exec tennis -- npx cdk deploy TennisDev-App`, THE stack SHALL reach `UPDATE_COMPLETE` in eu-west-2.
3. WHEN the first scheduled run after the deploy has finished, THE Worker log group SHALL hold one `court checked` line for each of the five ClubSpark_Courts, each listing its Check_Dates, and no `court check failed` line for them.
4. WHEN that run has written slots for a ClubSpark_Court, THE deploy evidence SHALL record one CourtAvailability item for it, with a `bookingUrl` equal to its `bookingPageUrl`.
5. WHEN a test user whose preferences include a ClubSpark_Court receives an alert in dev, THE deploy evidence SHALL record that the email names the ClubSpark court and links to its LTA Play page.

### Requirement 16: Documentation close-out

**User Story:** As a developer, I want the docs to match what S12 built.

#### Acceptance Criteria

1. THE `SPEC.md` SHALL list the ClubSpark venues in FR1, SHALL no longer list multi-venue support as a non-goal, and SHALL record the ClubSpark authorisation in Design Decisions.
2. THE SOFTWARE_ARCHITECTURE.md SHALL describe the ClubSpark adapter in §5 and §8 and per-court Check_Dates in §5.
3. THE INFRASTRUCTURE.md §6.4 SHALL give the worker cost for the 8-court catalogue and the ClubSpark request load, and SHALL no longer describe `COURT_LIMIT` as a review gate.
4. THE `README.md` and `ARCHITECTURE.md` SHALL list the eight polled courts.
5. THE `docs/reference/CLUBSPARK_VENUES.md` SHALL mark the five catalogue venues as verified on 2026-12-29, Hyde Park's identifier as returning 500, and SHALL point to the new adapter instead of `lambda/`.
6. THE SPEC_IMPLEMENTATION_PLAN.md SHALL mark S12 done, with its scope changes and the S10 hand-off of R17.

### Requirement 17: Booking-link contract with S10 (depends on Q8)

**User Story:** As a tennis player using the web app, I want each court's booking link labelled with the right booking
system and pointing to a page that works.

#### Acceptance Criteria

1. WHERE S10's courts route exists on the branch S12 starts from, THE `CourtView` SHALL include `providerName`, `"ClubSpark"` for ClubSpark_Courts and `"Better"` for Better_Courts, and the ClubSpark `bookingUrlTemplate` SHALL be the court's `bookingPageUrl`.
2. WHERE S10's courts route exists on that branch, THE `bookingUrlTemplate` contract SHALL accept a template without `{date}` (Q8 option 1).
3. WHERE S10's courts route doesn't exist on that branch, THE SPEC_IMPLEMENTATION_PLAN.md SHALL record R17.1 and R17.2 as a hand-off to S10.
