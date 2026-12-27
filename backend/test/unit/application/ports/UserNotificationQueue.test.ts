import { UserNotificationMessage } from "../../../../src/application/ports/UserNotificationQueue";

// The schema is the user-notification queue's contract for both the producer (S06's SQS adapter, fed by
// FindSubscribersForOpenedSlots) and the consumer (S06's notifier entrypoint), so it is tested once here, next to the
// port it belongs to (D22, S02 D7). It checks only that userId is a non-empty string: the consumer turns it into a
// UserId, which is where the UUID format is enforced.
describe("R16.2 UserNotificationMessage accepts only { userId } with a non-empty user ID", () => {
  it("accepts a body with a user ID and returns it unchanged", () => {
    const parsed = UserNotificationMessage.safeParse({ userId: "1b4e28ba-2fa1-11d2-883f-0016d3cca427" });
    expect(parsed.success).toBe(true);
    expect(parsed.data).toEqual({ userId: "1b4e28ba-2fa1-11d2-883f-0016d3cca427" });
  });

  it.each<[string, unknown]>([
    ["an empty userId", { userId: "" }],
    ["no userId", {}],
    ["a non-string userId", { userId: 7 }],
    ["a field other than userId", { userId: "1b4e28ba-2fa1-11d2-883f-0016d3cca427", slotIds: [] }],
    ["null", null],
    ["a bare string", "1b4e28ba-2fa1-11d2-883f-0016d3cca427"],
  ])("rejects %s", (_label: string, body: unknown) => {
    expect(UserNotificationMessage.safeParse(body).success).toBe(false);
  });
});
