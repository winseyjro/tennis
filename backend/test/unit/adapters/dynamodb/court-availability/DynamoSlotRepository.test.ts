// S04 R5.1 and R6.1, R6.2: the requests DynamoSlotRepository sends for AP-03 (close) and AP-06
// (listOpenForCourtDay), checked with the Recording_Client against DATA_MODEL.md §4. DynamoDB Local checks what the
// table does with them (backend/test/integration/dynamoSlotRepository.test.ts).
import { ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import { DynamoSlotRepository } from "../../../../../src/adapters/dynamodb/court-availability/DynamoSlotRepository";
import { DynamoTable } from "../../../../../src/adapters/dynamodb/DynamoTable";
import type { SlotRepository } from "../../../../../src/application/ports/SlotRepository";
import { CourtId } from "../../../../../src/domain/courts/CourtId";
import { ValidationError } from "../../../../../src/domain/shared/errors";
import { LondonDate } from "../../../../../src/domain/shared/LondonDate";
import type { CourtSlot } from "../../../../../src/domain/slots/CourtSlot";
import { slotId } from "../../../domain/slots/buildSlot";
import { recordingClient, type RecordingClient, type Reply } from "../recordingClient";
import { EXAMPLE_ITEM } from "./exampleItem";

const TABLE: string = "court-availability-test";
const AT: Date = new Date("2026-12-27T10:15:00.000Z");

function repositoryWith(replies: readonly Reply[]): RecordingClient & { repository: SlotRepository } {
  const recording: RecordingClient = recordingClient(replies);
  // Typed as the port, so this file also checks that the adapter implements the whole of it (R6.3).
  const repository: SlotRepository = new DynamoSlotRepository(new DynamoTable(recording.client, TABLE));
  return { ...recording, repository };
}

function conditionFailed(): ConditionalCheckFailedException {
  return new ConditionalCheckFailedException({ message: "The conditional request failed", $metadata: {} });
}

function listOpen(repository: SlotRepository): Promise<readonly CourtSlot[]> {
  return repository.listOpenForCourtDay(CourtId.of("highbury-tennis"), LondonDate.parse("2026-12-27"));
}

describe("S04 R5.1 / AP-03 close sends one guarded UpdateItem", () => {
  it("sets available false and updatedAt on the slot's key, guarded by attribute_exists and available = :true", async () => {
    const { repository, sent } = repositoryWith([{}]);

    expect(await repository.close(slotId("10:00"), AT)).toBe(true);

    expect(sent).toEqual([
      {
        kind: "Update",
        input: {
          TableName: TABLE,
          Key: { courtDate: "highbury-tennis#2026-12-27", startTime: "10:00" },
          UpdateExpression: "SET available = :false, updatedAt = :now",
          ConditionExpression: "attribute_exists(courtDate) AND available = :true",
          ExpressionAttributeValues: { ":false": false, ":now": "2026-12-27T10:15:00.000Z", ":true": true },
        },
      },
    ]);
  });
});

describe("S04 R5.2, R5.3 / AP-03 close on a closed or missing slot", () => {
  it("returns false when the condition fails, with no second request", async () => {
    const { repository, sent } = repositoryWith([conditionFailed()]);

    expect(await repository.close(slotId("10:00"), AT)).toBe(false);

    expect(sent).toHaveLength(1);
  });

  it("rejects with any other error unchanged", async () => {
    const failure: Error = new Error("ProvisionedThroughputExceededException");
    const { repository } = repositoryWith([failure]);

    await expect(repository.close(slotId("10:00"), AT)).rejects.toBe(failure);
  });
});

describe("S04 R6.1 / AP-06 listOpenForCourtDay queries one partition with an available filter", () => {
  it("sends a key-condition Query on courtDate with FilterExpression available = :true", async () => {
    const { repository, sent } = repositoryWith([{ Items: [] }]);

    expect(await listOpen(repository)).toEqual([]);

    expect(sent).toEqual([
      {
        kind: "Query",
        input: {
          TableName: TABLE,
          KeyConditionExpression: "courtDate = :courtDate",
          FilterExpression: "available = :true",
          ExpressionAttributeValues: { ":courtDate": "highbury-tennis#2026-12-27", ":true": true },
        },
      },
    ]);
  });

  it("returns every item of every page as a CourtSlot", async () => {
    const second: Record<string, unknown> = { ...EXAMPLE_ITEM, startTime: "11:00" };
    const { repository, sent } = repositoryWith([
      { Items: [EXAMPLE_ITEM], LastEvaluatedKey: { courtDate: "highbury-tennis#2026-12-27", startTime: "10:00" } },
      { Items: [second] },
    ]);

    const listed: readonly CourtSlot[] = await listOpen(repository);

    expect(sent).toHaveLength(2);
    expect(listed.map((slot: CourtSlot) => slot.id.toString())).toEqual([
      "highbury-tennis#2026-12-27#10:00",
      "highbury-tennis#2026-12-27#11:00",
    ]);
    expect(listed.map((slot: CourtSlot) => slot.isOpen)).toEqual([true, true]);
  });
});

describe("S04 R6.2 / AP-06 listOpenForCourtDay parses every item (rule 3)", () => {
  it("rejects with a ValidationError naming the item key", async () => {
    const { repository } = repositoryWith([{ Items: [{ ...EXAMPLE_ITEM, spaces: -1 }] }]);

    const read: Promise<readonly CourtSlot[]> = listOpen(repository);

    await expect(read).rejects.toBeInstanceOf(ValidationError);
    await expect(read).rejects.toThrow(/courtDate="highbury-tennis#2026-12-27" startTime="10:00".*spaces/);
  });
});
