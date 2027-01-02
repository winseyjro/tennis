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

describe("S19 R2.1 UserNotificationMessage accepts kind \"saved\" and rejects every other kind and extra field", () => {
  const USER_ID: string = "1b4e28ba-2fa1-11d2-883f-0016d3cca427";

  it("accepts a Saved_Email message and returns it unchanged", () => {
    const parsed = UserNotificationMessage.safeParse({ userId: USER_ID, kind: "saved" });
    expect(parsed.success).toBe(true);
    expect(parsed.data).toEqual({ userId: USER_ID, kind: "saved" });
  });

  it.each<[string, unknown]>([
    ["kind \"Saved\"", { userId: USER_ID, kind: "Saved" }],
    ["kind \"saved \"", { userId: USER_ID, kind: "saved " }],
    ["kind \"welcome-back\"", { userId: USER_ID, kind: "welcome-back" }],
    ["kind null", { userId: USER_ID, kind: null }],
    ["an extra field alongside kind \"saved\"", { userId: USER_ID, kind: "saved", slotIds: [] }],
  ])("rejects %s", (_label: string, body: unknown) => {
    expect(UserNotificationMessage.safeParse(body).success).toBe(false);
  });
});

describe("S14 R2.1 UserNotificationMessage accepts { userId } and { userId, kind: \"welcome\" } only", () => {
  const USER_ID: string = "1b4e28ba-2fa1-11d2-883f-0016d3cca427";

  it("accepts a Welcome_Message and returns it unchanged", () => {
    const parsed = UserNotificationMessage.safeParse({ userId: USER_ID, kind: "welcome" });
    expect(parsed.success).toBe(true);
    expect(parsed.data).toEqual({ userId: USER_ID, kind: "welcome" });
  });

  it("still accepts an Alert_Message with no kind", () => {
    const parsed = UserNotificationMessage.safeParse({ userId: USER_ID });
    expect(parsed.success).toBe(true);
    expect(parsed.data).toEqual({ userId: USER_ID });
  });

  it.each<[string, unknown]>([
    ["kind \"alert\"", { userId: USER_ID, kind: "alert" }],
    ["kind \"\"", { userId: USER_ID, kind: "" }],
    ["a non-string kind", { userId: USER_ID, kind: 1 }],
    ["an extra field alongside kind", { userId: USER_ID, kind: "welcome", slotIds: [] }],
    ["an extra field with no kind", { userId: USER_ID, extra: true }],
  ])("rejects %s", (_label: string, body: unknown) => {
    expect(UserNotificationMessage.safeParse(body).success).toBe(false);
  });
});
