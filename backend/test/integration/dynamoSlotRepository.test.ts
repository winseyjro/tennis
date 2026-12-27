// R7.7 / D18: DynamoSlotRepository on DynamoDB Local passes the same contract as InMemorySlotRepository, plus the
// checks only a real table can make: the stored item's exact shape and updatedAt, partition isolation, and parsing
// on read (rule 3). One table per file (D17); every case uses court IDs no other case uses.
import { GetCommand, type GetCommandOutput, type DynamoDBDocumentClient, PutCommand } from "@aws-sdk/lib-dynamodb";
import { DynamoSlotRepository } from "../../src/adapters/dynamodb/court-availability/DynamoSlotRepository";
import { DynamoTable } from "../../src/adapters/dynamodb/DynamoTable";
import { CourtId } from "../../src/domain/courts/CourtId";
import { ValidationError } from "../../src/domain/shared/errors";
import { LondonDate } from "../../src/domain/shared/LondonDate";
import type { CourtSlot } from "../../src/domain/slots/CourtSlot";
import { slotRepositoryContract } from "../contract/slotRepository.contract";
import { EXAMPLE_ITEM, EXAMPLE_WRITE_TIME } from "../unit/adapters/dynamodb/court-availability/exampleItem";
import { buildSlot } from "../unit/domain/slots/buildSlot";
import {
  COURT_AVAILABILITY_FIXTURE,
  createTable,
  deleteTable,
  localDocumentClient,
  readTableFixture,
} from "./dynamoLocal";

let client: DynamoDBDocumentClient;
let tableName: string;

beforeAll(async () => {
  client = localDocumentClient();
  tableName = await createTable(client, "slot-repository", readTableFixture(COURT_AVAILABILITY_FIXTURE));
});

afterAll(async () => {
  await deleteTable(client, tableName);
  client.destroy();
});

function repository(): DynamoSlotRepository {
  return new DynamoSlotRepository(new DynamoTable(client, tableName));
}

// The factory runs in the contract's beforeEach, after beforeAll has created the table. Property 7 runs 25 times here
// (D20: at least 25 on DynamoDB Local), all on this one table, each run on fresh court IDs. Only the AP-01/AP-02
// cases run until S04 adds close (AP-03) and listOpenForCourtDay (AP-06) to the adapter (S03 D13, R12.6).
slotRepositoryContract("DynamoSlotRepository on DynamoDB Local", repository, {
  propertyRuns: 25,
  patterns: ["AP-01", "AP-02"],
});

async function rawItem(courtDate: string, startTime: string): Promise<Record<string, unknown> | undefined> {
  const { Item: item }: GetCommandOutput = await client.send(
    new GetCommand({ TableName: tableName, Key: { courtDate, startTime } }),
  );
  return item;
}

async function putRaw(item: Record<string, unknown>): Promise<void> {
  await client.send(new PutCommand({ TableName: tableName, Item: item }));
}

function listDay(courtId: string, date: string): Promise<readonly CourtSlot[]> {
  return repository().listForCourtDay(CourtId.of(courtId), LondonDate.parse(date));
}

describe("R7.1, R7.2 / AP-02 the stored item", () => {
  it("is exactly the DATA_MODEL.md §3.3 item, updatedAt included", async () => {
    // buildSlot() with its defaults is the §3.3 example slot (highbury-tennis, which no other case here uses).
    await repository().save(buildSlot(), EXAMPLE_WRITE_TIME);
    expect(await rawItem("highbury-tennis#2026-12-27", "10:00")).toStrictEqual(EXAMPLE_ITEM);
  });

  it("R7.4 takes the new state and updatedAt from the second save", async () => {
    const first: Date = new Date("2026-12-27T10:00:00.000Z");
    const second: Date = new Date("2026-12-27T10:15:00.000Z");
    await repository().save(buildSlot({ courtId: "dynamo-replace", spaces: 3 }), first);
    await repository().save(buildSlot({ courtId: "dynamo-replace", isOpen: false, spaces: 0 }), second);
    expect(await rawItem("dynamo-replace#2026-12-27", "10:00")).toMatchObject({
      available: false,
      spaces: 0,
      updatedAt: "2026-12-27T10:15:00.000Z",
    });
  });
});

describe("R7.3 / AP-01 listForCourtDay reads only its own partition", () => {
  it("ignores items in neighbouring partitions", async () => {
    await repository().save(buildSlot({ courtId: "dynamo-partition", startTime: "13:00" }), EXAMPLE_WRITE_TIME);
    // Keys that sort right next to "dynamo-partition#2026-12-27", so a begins_with or range read would catch them.
    await repository().save(buildSlot({ courtId: "dynamo-partition", date: "2026-12-28" }), EXAMPLE_WRITE_TIME);
    await repository().save(buildSlot({ courtId: "dynamo-partition-2" }), EXAMPLE_WRITE_TIME);
    const listed: readonly CourtSlot[] = await listDay("dynamo-partition", "2026-12-27");
    expect(listed.map((slot: CourtSlot) => slot.id.toString())).toEqual(["dynamo-partition#2026-12-27#13:00"]);
  });
});

describe("R7.6 / AP-01 parses every stored item (rule 3)", () => {
  const key: { courtDate: string; startTime: string } = { courtDate: "dynamo-invalid#2026-12-27", startTime: "10:00" };
  const valid: Record<string, unknown> = { ...EXAMPLE_ITEM, ...key, courtId: "dynamo-invalid" };

  it("throws a ValidationError naming the key and an unknown attribute", async () => {
    await putRaw({ ...valid, endTime: "11:00" });
    const read: Promise<readonly CourtSlot[]> = listDay("dynamo-invalid", "2026-12-27");
    await expect(read).rejects.toBeInstanceOf(ValidationError);
    await expect(read).rejects.toThrow(/courtDate="dynamo-invalid#2026-12-27" startTime="10:00".*endTime/);
  });

  it("throws a ValidationError naming a failing field", async () => {
    await putRaw({ ...valid, spaces: -1 });
    const read: Promise<readonly CourtSlot[]> = listDay("dynamo-invalid", "2026-12-27");
    await expect(read).rejects.toBeInstanceOf(ValidationError);
    await expect(read).rejects.toThrow(/courtDate="dynamo-invalid#2026-12-27".*spaces/);
  });
});
