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
import { SlotId } from "../../src/domain/slots/SlotId";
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
// (D20: at least 25 on DynamoDB Local), all on this one table, each run on fresh court IDs. Every access pattern
// runs, AP-03 and AP-06 included (S04 R16.2, D14).
slotRepositoryContract("DynamoSlotRepository on DynamoDB Local", repository, { propertyRuns: 25 });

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

const CLOSE_AT: Date = new Date("2026-12-27T10:30:00.000Z");

function close(courtId: string, startTime: string = "10:00", at: Date = CLOSE_AT): Promise<boolean> {
  return repository().close(SlotId.of(CourtId.of(courtId), LondonDate.parse("2026-12-27"), startTime), at);
}

describe("S04 R5.1, R5.4 / AP-03 close on an open slot", () => {
  it("sets available false and updatedAt, and leaves every other attribute as stored", async () => {
    await repository().save(buildSlot({ courtId: "dynamo-close-open", spaces: 3 }), EXAMPLE_WRITE_TIME);
    const before: Record<string, unknown> | undefined = await rawItem("dynamo-close-open#2026-12-27", "10:00");

    expect(await close("dynamo-close-open")).toBe(true);

    expect(await rawItem("dynamo-close-open#2026-12-27", "10:00")).toStrictEqual({
      ...before,
      available: false,
      updatedAt: "2026-12-27T10:30:00.000Z",
    });
    // Spaces, cost, URL and ttl as saved; a plain literal so the check doesn't rest on the spread above alone.
    expect(await rawItem("dynamo-close-open#2026-12-27", "10:00")).toMatchObject({
      spaces: 3,
      cost: 12.85,
      ttl: 1798934400,
    });
  });
});

describe("S04 R5.2 / AP-03 close on a closed slot", () => {
  it("returns false and leaves the raw item identical, updatedAt included", async () => {
    await repository().save(buildSlot({ courtId: "dynamo-close-closed", isOpen: false, spaces: 0 }), EXAMPLE_WRITE_TIME);
    const before: Record<string, unknown> | undefined = await rawItem("dynamo-close-closed#2026-12-27", "10:00");

    expect(await close("dynamo-close-closed")).toBe(false);

    expect(before).toMatchObject({ available: false, updatedAt: "2026-12-24T10:15:03.000Z" });
    expect(await rawItem("dynamo-close-closed#2026-12-27", "10:00")).toStrictEqual(before);
  });

  it("returns false for a second close and keeps the first close's updatedAt", async () => {
    await repository().save(buildSlot({ courtId: "dynamo-close-twice" }), EXAMPLE_WRITE_TIME);
    expect(await close("dynamo-close-twice")).toBe(true);
    const afterFirst: Record<string, unknown> | undefined = await rawItem("dynamo-close-twice#2026-12-27", "10:00");

    expect(await close("dynamo-close-twice", "10:00", new Date("2026-12-27T11:00:00.000Z"))).toBe(false);

    expect(await rawItem("dynamo-close-twice#2026-12-27", "10:00")).toStrictEqual(afterFirst);
  });
});

describe("S04 R5.3 / AP-03 close on a missing slot", () => {
  it("returns false and creates no item", async () => {
    expect(await close("dynamo-close-missing")).toBe(false);

    expect(await rawItem("dynamo-close-missing#2026-12-27", "10:00")).toBeUndefined();
    expect(await listDay("dynamo-close-missing", "2026-12-27")).toEqual([]);
  });
});

describe("S04 R6.1 / AP-06 listOpenForCourtDay reads only open slots of its own partition", () => {
  it("ignores closed slots and items in neighbouring partitions", async () => {
    await repository().save(buildSlot({ courtId: "dynamo-open", startTime: "13:00" }), EXAMPLE_WRITE_TIME);
    await repository().save(buildSlot({ courtId: "dynamo-open", startTime: "10:00", isOpen: false, spaces: 0 }), EXAMPLE_WRITE_TIME);
    await repository().save(buildSlot({ courtId: "dynamo-open", startTime: "18:00" }), EXAMPLE_WRITE_TIME);
    await close("dynamo-open", "18:00");
    // Open slots whose keys sort right next to "dynamo-open#2026-12-27", so a begins_with or range read would catch
    // them.
    await repository().save(buildSlot({ courtId: "dynamo-open", date: "2026-12-28" }), EXAMPLE_WRITE_TIME);
    await repository().save(buildSlot({ courtId: "dynamo-open-2" }), EXAMPLE_WRITE_TIME);

    const listed: readonly CourtSlot[] = await repository().listOpenForCourtDay(
      CourtId.of("dynamo-open"),
      LondonDate.parse("2026-12-27"),
    );

    expect(listed.map((slot: CourtSlot) => slot.id.toString())).toEqual(["dynamo-open#2026-12-27#13:00"]);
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
