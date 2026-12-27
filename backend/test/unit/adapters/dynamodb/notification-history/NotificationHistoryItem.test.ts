import { NotificationHistoryItem } from "../../../../../src/adapters/dynamodb/notification-history/NotificationHistoryItem";
import { EXAMPLE_ITEM, exampleWithout } from "./exampleItem";

function accepts(item: unknown): boolean {
  return NotificationHistoryItem.safeParse(item).success;
}

describe("R11.1 NotificationHistoryItem accepts the DATA_MODEL.md §3.4 shape", () => {
  it("accepts the §3.4 example item unchanged", () => {
    expect(NotificationHistoryItem.parse(EXAMPLE_ITEM)).toStrictEqual(EXAMPLE_ITEM);
  });

  it.each([
    ["no sesMessageId (a failed send)", exampleWithout("sesMessageId")],
    ["one slot", { ...EXAMPLE_ITEM, slotIds: ["highbury-tennis#2026-12-27#10:00"], slotCount: 1 }],
    ["deliveryStatus failed", { ...EXAMPLE_ITEM, deliveryStatus: "failed" }],
    ["deliveryStatus bounced", { ...EXAMPLE_ITEM, deliveryStatus: "bounced" }],
    ["ttl 0", { ...EXAMPLE_ITEM, ttl: 0 }],
  ])("accepts %s", (_: string, item: Record<string, unknown>) => {
    expect(accepts(item)).toBe(true);
  });
});

describe("R11.1 NotificationHistoryItem rejects anything toItem can't have written (rule 3)", () => {
  // strict(): an attribute from the legacy model or a hand edit must fail loudly, not be dropped.
  it.each(["lastNotifiedSlots", "messageId", "somethingNew"])("rejects an unknown attribute %s", (attribute: string) => {
    expect(accepts({ ...EXAMPLE_ITEM, [attribute]: "x" })).toBe(false);
  });

  it.each(["userId", "sentAt", "slotIds", "slotCount", "deliveryStatus", "ttl"])(
    "rejects an item without %s",
    (attribute: string) => {
      expect(accepts(exampleWithout(attribute))).toBe(false);
    },
  );

  it.each([
    ["an empty slotIds", { slotIds: [], slotCount: 0 }],
    ["a non-string slot ID", { slotIds: [1, 2] }],
    ["slotCount above the slotIds length", { slotCount: 3 }],
    ["slotCount below the slotIds length", { slotCount: 1 }],
    ["an unknown deliveryStatus", { deliveryStatus: "queued" }],
    ["sentAt without milliseconds", { sentAt: "2026-12-24T10:15:09Z" }],
    ["sentAt with an offset instead of Z", { sentAt: "2026-12-24T10:15:09.412+00:00" }],
    ["sentAt as a date only", { sentAt: "2026-12-24" }],
    ["sentAt that isn't a timestamp", { sentAt: "yesterday" }],
    ["a negative ttl", { ttl: -1 }],
    ["a fractional ttl", { ttl: 1805883309.5 }],
    ["ttl as a string", { ttl: "1805883309" }],
    ["userId as a number", { userId: 1 }],
    ["sesMessageId as a number", { sesMessageId: 1 }],
  ])("rejects %s", (_: string, overrides: Record<string, unknown>) => {
    expect(accepts({ ...EXAMPLE_ITEM, ...overrides })).toBe(false);
  });

  it.each([
    ["null", null],
    ["a string", "8c1f2e9a-3b4d-4a6e-9f10-2d7c5b8e1a23"],
    ["an array", [EXAMPLE_ITEM]],
  ])("rejects %s", (_: string, value: unknown) => {
    expect(accepts(value)).toBe(false);
  });
});
