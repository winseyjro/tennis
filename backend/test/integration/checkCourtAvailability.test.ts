// R5.1, R4.3 / AP-03 in the worker's own sequence: the real CheckCourtAvailability with DynamoSlotRepository on
// DynamoDB Local, so the close goes through AP-03's real condition expression and the reopen through AP-02. Only the
// booking provider is a fake, so no test reaches Better (R11.3). One table per file (S04 D17).
import { type DynamoDBDocumentClient, GetCommand, type GetCommandOutput } from "@aws-sdk/lib-dynamodb";
import { DynamoSlotRepository } from "../../src/adapters/dynamodb/court-availability/DynamoSlotRepository";
import { DynamoTable } from "../../src/adapters/dynamodb/DynamoTable";
import type { BookingProviders } from "../../src/application/ports/BookingProviders";
import { CheckCourtAvailability } from "../../src/application/use-cases/CheckCourtAvailability";
import type { Court } from "../../src/domain/courts/Court";
import { CourtCatalogue } from "../../src/domain/courts/CourtCatalogue";
import type { CourtSlot } from "../../src/domain/slots/CourtSlot";
import { FakeBookingProvider } from "../fakes/FakeBookingProvider";
import { FixedClock } from "../fakes/FixedClock";
import { testCourt } from "../unit/application/courts";
import { buildSlot } from "../unit/domain/slots/buildSlot";
import {
  COURT_AVAILABILITY_FIXTURE,
  createTable,
  deleteTable,
  localDocumentClient,
  readTableFixture,
} from "./dynamoLocal";

const COURT: Court = testCourt("check-integration");
// 10:00 UTC on 27 December is 10:00 in London (GMT), so the week starts on 2026-12-27.
const DATE: string = "2026-12-27";
const RUN_1: Date = new Date("2026-12-27T10:00:00.000Z");
const RUN_2: Date = new Date("2026-12-27T10:15:00.000Z");
const RUN_3: Date = new Date("2026-12-27T10:30:00.000Z");

let client: DynamoDBDocumentClient;
let tableName: string;

beforeAll(async () => {
  client = localDocumentClient();
  tableName = await createTable(client, "check-court-availability", readTableFixture(COURT_AVAILABILITY_FIXTURE));
});

afterAll(async () => {
  await deleteTable(client, tableName);
  client.destroy();
});

function slot(startTime: string): CourtSlot {
  return buildSlot({ courtId: COURT.id.value, date: DATE, startTime, spaces: 2 });
}

/** One scheduled run: a fresh use case at `at` whose provider returns `fetched` on DATE and nothing on other dates. */
async function runCheck(at: Date, fetched: readonly CourtSlot[]): Promise<unknown> {
  const provider: FakeBookingProvider = new FakeBookingProvider();
  provider.respond(DATE, fetched);
  const providers: BookingProviders = { forCourt: () => provider };
  const useCase: CheckCourtAvailability = new CheckCourtAvailability(
    new CourtCatalogue([COURT]),
    providers,
    new DynamoSlotRepository(new DynamoTable(client, tableName)),
    new FixedClock(at),
  );
  return useCase.execute(COURT.id);
}

async function rawItem(startTime: string): Promise<Record<string, unknown> | undefined> {
  const { Item: item }: GetCommandOutput = await client.send(
    new GetCommand({ TableName: tableName, Key: { courtDate: `${COURT.id.value}#${DATE}`, startTime } }),
  );
  return item;
}

describe("R5.1, R4.3 / AP-02, AP-03 CheckCourtAvailability on DynamoDB Local", () => {
  it("stores two open slots, closes the one that vanishes, and reopens it when it returns", async () => {
    // Run 1: both slots are new. The counts are checked last, so a failure shows the stored items first.
    const run1: unknown = await runCheck(RUN_1, [slot("10:00"), slot("11:00")]);
    const kept: Record<string, unknown> | undefined = await rawItem("10:00");
    const vanishing: Record<string, unknown> | undefined = await rawItem("11:00");
    expect(kept).toMatchObject({ available: true, updatedAt: RUN_1.toISOString() });
    expect(vanishing).toMatchObject({ available: true, updatedAt: RUN_1.toISOString() });

    // Run 2: 11:00 is gone, so AP-03 changes only available and updatedAt; 10:00 is unchanged and not rewritten.
    const run2: unknown = await runCheck(RUN_2, [slot("10:00")]);
    expect(await rawItem("11:00")).toStrictEqual({ ...vanishing, available: false, updatedAt: RUN_2.toISOString() });
    expect(await rawItem("10:00")).toStrictEqual(kept);

    // Run 3: 11:00 is back, so AP-02 rewrites it open with run 3's time.
    const run3: unknown = await runCheck(RUN_3, [slot("10:00"), slot("11:00")]);
    expect(await rawItem("11:00")).toStrictEqual({ ...vanishing, available: true, updatedAt: RUN_3.toISOString() });
    expect(await rawItem("10:00")).toStrictEqual(kept);

    expect([run1, run2, run3]).toMatchObject([
      { slotsWritten: 2, slotsClosed: 0 },
      { slotsWritten: 0, slotsClosed: 1 },
      { slotsWritten: 1, slotsClosed: 0 },
    ]);
  });
});
