import { CourtCheckMessage } from "../../../../src/application/ports/CourtCheckQueue";

// The schema is the court-check queue's contract for both the producer (SqsCourtCheckQueue) and the consumer (the
// worker), so it is tested once here, next to the port it belongs to (D7).
describe("R2.6 CourtCheckMessage accepts only { courtId } with a non-empty court ID", () => {
  it("accepts a body with a court ID and returns it unchanged", () => {
    const parsed = CourtCheckMessage.safeParse({ courtId: "highbury-tennis" });
    expect(parsed.success).toBe(true);
    expect(parsed.data).toEqual({ courtId: "highbury-tennis" });
  });

  it.each<[string, unknown]>([
    ["an empty courtId", { courtId: "" }],
    ["a field other than courtId", { courtId: "highbury-tennis", priority: 1 }],
    ["no courtId", {}],
    ["a non-string courtId", { courtId: 7 }],
    ["null", null],
    ["a bare string", "highbury-tennis"],
  ])("rejects %s", (_label: string, body: unknown) => {
    expect(CourtCheckMessage.safeParse(body).success).toBe(false);
  });
});
