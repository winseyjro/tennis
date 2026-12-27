import { systemClock } from "../../../src/adapters/clock/systemClock";
import { DynamoSlotRepository } from "../../../src/adapters/dynamodb/court-availability/DynamoSlotRepository";
import { CheckCourtAvailability } from "../../../src/application/use-cases/CheckCourtAvailability";
import { buildCheckCourtAvailability, workerClock } from "../../../src/composition/checkCourtAvailability";
import { CourtId } from "../../../src/domain/courts/CourtId";
import { ValidationError } from "../../../src/domain/shared/errors";

// Building wires adapters and SDK clients but sends nothing. The one execute call below is for a court outside the
// catalogue, which the use case rejects before any call to Better or DynamoDB (R6.8), so no case makes a request
// (R15.1). A fetch spy makes a stray Better call fail the test instead of reaching the live API.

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
describe("S05 R8.4 workerClock", () => {
  it("is systemClock", () => {
    expect(workerClock).toBe(systemClock);
  });

  it("is the clock the built use case reads", () => {
    const useCase: CheckCourtAvailability = buildCheckCourtAvailability({ COURT_AVAILABILITY_TABLE: TABLE_NAME });
    expect(useCase["clock"]).toBe(workerClock);
  });
});
