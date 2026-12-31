import { BetterProvider } from "../../../src/adapters/booking-providers/better/BetterProvider";
import { ClubSparkProvider } from "../../../src/adapters/booking-providers/clubspark/ClubSparkProvider";
import { systemClock } from "../../../src/adapters/clock/systemClock";
import { DynamoSlotRepository } from "../../../src/adapters/dynamodb/court-availability/DynamoSlotRepository";
import type { BookingProvider } from "../../../src/application/ports/BookingProvider";
import type { BookingProviders } from "../../../src/application/ports/BookingProviders";
import {
  CheckCourtAvailability,
  type CheckCourtAvailabilityResult,
} from "../../../src/application/use-cases/CheckCourtAvailability";
import { buildCheckCourtAvailability, workerClock } from "../../../src/composition/checkCourtAvailability";
import type { Court } from "../../../src/domain/courts/Court";
import { CourtCatalogue } from "../../../src/domain/courts/CourtCatalogue";
import { CourtId } from "../../../src/domain/courts/CourtId";
import { COURTS } from "../../../src/domain/courts/courts";
import { ValidationError } from "../../../src/domain/shared/errors";
import { LondonDate } from "../../../src/domain/shared/LondonDate";
import { InMemorySlotRepository } from "../../fakes/InMemorySlotRepository";
import { forbidLiveFetch } from "../adapters/booking-providers/better/betterFixtures";
import {
  BROCKWELL,
  forbidLiveHttps,
  loadClubSparkFixture,
  rangeOf,
  replyWithRange,
  startLocalServer,
  type LocalServer,
} from "../adapters/booking-providers/clubspark/clubsparkFixtures";

// Building wires adapters and SDK clients but sends nothing. The one execute call below is for a court outside the
// catalogue, which the use case rejects before any call to Better or DynamoDB (R6.8), so no case makes a request
// (R15.1). A fetch spy makes a stray Better call fail the test instead of reaching the live API, and the https.request
// spy does the same for ClubSpark, whose default transport is node:https (S12 D15).
const liveHttps = forbidLiveHttps();

const TABLE_NAME: string = "TennisDev-Stateful-CourtAvailability-ABC123";

describe("R10.2 buildCheckCourtAvailability", () => {
  let fetchSpy: jest.SpyInstance;

  beforeEach(() => {
    fetchSpy = jest.spyOn(globalThis, "fetch").mockRejectedValue(new Error("no test may call the network"));
  });

  afterEach(() => {
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("builds a CheckCourtAvailability from an explicit env, without COURT_AVAILABILITY_TABLE in process.env", () => {
    expect(process.env["COURT_AVAILABILITY_TABLE"]).toBeUndefined();
    expect(buildCheckCourtAvailability({ COURT_AVAILABILITY_TABLE: TABLE_NAME })).toBeInstanceOf(CheckCourtAvailability);
  });

  // Shows the builder wires the production catalogue: a court outside COURTS is rejected, and before any I/O.
  it("wires the production catalogue, so an unknown court is rejected before any request", async () => {
    const useCase: CheckCourtAvailability = buildCheckCourtAvailability({ COURT_AVAILABILITY_TABLE: TABLE_NAME });
    const result: Promise<unknown> = useCase.execute(CourtId.of("not-in-the-catalogue"));
    await expect(result).rejects.toThrow(ValidationError);
    await expect(result).rejects.toThrow(/not-in-the-catalogue/);
  });

  // AP-03 runs only if the use case's slot dependency is the adapter that implements close in DynamoDB (S05 R5.4).
  // Bracket access reads the private constructor field without widening the class's public surface.
  it("S05 R5.4 passes a DynamoSlotRepository as the use case's slot dependency", () => {
    const useCase: CheckCourtAvailability = buildCheckCourtAvailability({ COURT_AVAILABILITY_TABLE: TABLE_NAME });
    expect(useCase["slots"]).toBeInstanceOf(DynamoSlotRepository);
  });

  it("throws a ValidationError naming COURT_AVAILABILITY_TABLE when built from an environment without it", () => {
    expect(process.env["COURT_AVAILABILITY_TABLE"]).toBeUndefined();
    expect(() => buildCheckCourtAvailability()).toThrow(ValidationError);
    expect(() => buildCheckCourtAvailability()).toThrow(/COURT_AVAILABILITY_TABLE/);
  });
});

// worker.ts may import only its factory, its composition module and the logger, so the handler's clock comes from
// here; the use case and the handler then read one source for write times and message ages (S05 D15).
// The registry the builder wires must give each booking system its own provider (S12 R12.1). Bracket access reads
// the use case's private registry and the provider's private clock without widening either public surface.
describe("S12 R12.1 buildCheckCourtAvailability wires a provider per booking system", () => {
  forbidLiveFetch();

  const providers = (): BookingProviders =>
    buildCheckCourtAvailability({ COURT_AVAILABILITY_TABLE: TABLE_NAME })["providers"];

  it("returns a ClubSparkProvider for a ClubSpark court, reading the use case's clock", () => {
    const provider: BookingProvider = providers().forCourt(BROCKWELL);
    expect(provider).toBeInstanceOf(ClubSparkProvider);
    expect((provider as ClubSparkProvider)["clock"]).toBe(workerClock);
  });

  it("returns a BetterProvider for a Better court", () => {
    const better: Court | undefined = COURTS.find((court: Court) => court.venue.system === "better");
    if (better === undefined) throw new Error("the catalogue has no Better court");
    expect(providers().forCourt(better)).toBeInstanceOf(BetterProvider);
  });
});

// One check of a ClubSpark court makes one GetVenueSessions request, whatever its number of dates (S12 R7.4, D6).
// The composition has no transport seam: ClubSparkApiClient's default transport reads https.request at call time
// (R5.4 as amended, D15), so the guard's spy forwards the request to a local server on 127.0.0.1 that serves the
// Brockwell recording for whatever range is asked. The built use case's registry is reused, with a catalogue of
// Brockwell alone (withheld from COURTS) and an in-memory slot repository, so the check reaches no DynamoDB table.
describe("S12 R7.4 one check of a ClubSpark court calls fetch once", () => {
  const liveFetch = forbidLiveFetch();

  it("execute('brockwell-park-tennis') makes exactly one request, for Today to Today + daysAhead", async () => {
    const server: LocalServer = await startLocalServer(
      replyWithRange(loadClubSparkFixture("sessions-brockwellpark-2026-12-30")),
    );
    try {
      liveHttps.allowCalls(1);
      liveHttps.spy().mockImplementation(server.request);

      const built: CheckCourtAvailability = buildCheckCourtAvailability({ COURT_AVAILABILITY_TABLE: TABLE_NAME });
      const useCase: CheckCourtAvailability = new CheckCourtAvailability(
        new CourtCatalogue([BROCKWELL]),
        built["providers"],
        new InMemorySlotRepository(),
        workerClock,
      );
      const today: LondonDate = LondonDate.today(workerClock.now());

      const result: CheckCourtAvailabilityResult = await useCase.execute(CourtId.of("brockwell-park-tennis"));

      expect(result.dates).toHaveLength(BROCKWELL.daysAhead + 1);
      expect(server.received).toHaveLength(1);
      const { from, to } = rangeOf(String(liveHttps.spy().mock.calls[0]?.[0]));
      expect([from.toString(), to.toString()]).toEqual([
        today.toString(),
        today.plusDays(BROCKWELL.daysAhead).toString(),
      ]);
      expect(liveFetch.spy()).not.toHaveBeenCalled();
    } finally {
      await server.close();
    }
  });
});

describe("S05 R8.4 workerClock", () => {
  it("is systemClock", () => {
    expect(workerClock).toBe(systemClock);
  });

  it("is the clock the built use case reads", () => {
    const useCase: CheckCourtAvailability = buildCheckCourtAvailability({ COURT_AVAILABILITY_TABLE: TABLE_NAME });
    expect(useCase["clock"]).toBe(workerClock);
  });
});
