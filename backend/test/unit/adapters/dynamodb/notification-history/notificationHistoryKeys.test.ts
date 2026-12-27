// R4.1-R4.4: NotificationHistory cursors are the fake's cursors (design D4), checked against the caller
// (SOFTWARE_ARCHITECTURE.md §6.2 rule 6). Reasons and their order follow backend/test/fakes/InMemoryNotificationRepository.ts.
import { cursorFor, startKeyFor } from "../../../../../src/adapters/dynamodb/notification-history/notificationHistoryKeys";
import { ValidationError } from "../../../../../src/domain/shared/errors";
import { UserId } from "../../../../../src/domain/shared/UserId";

const ALICE: UserId = UserId.of("8c1f2e9a-3b4d-4a6e-9f10-2d7c5b8e1a23");
const BOB: UserId = UserId.of("0b9d3c1e-5f6a-4b7c-8d9e-0f1a2b3c4d5e");
const SENT_AT: string = "2026-12-24T10:15:09.412Z";

function base64url(text: string): string {
  return Buffer.from(text, "utf8").toString("base64url");
}

function rejection(cursor: string, caller: UserId = ALICE): ValidationError {
  try {
    startKeyFor(cursor, caller);
  } catch (error: unknown) {
    if (error instanceof ValidationError) return error;
    throw error;
  }
  throw new Error("expected a ValidationError");
}

describe("R4.1 cursorFor", () => {
  it("writes the fake's cursor for the same key: base64url of {userId, sentAt}, in that order", () => {
    // The literal is the fake's encodeCursor output for this key.
    expect(cursorFor({ userId: ALICE.value, sentAt: SENT_AT })).toBe(
      "eyJ1c2VySWQiOiI4YzFmMmU5YS0zYjRkLTRhNmUtOWYxMC0yZDdjNWI4ZTFhMjMiLCJzZW50QXQiOiIyMDI2LTEyLTI0VDEwOjE1OjA5LjQxMloifQ",
    );
  });
});

describe("R4.2 startKeyFor", () => {
  it("returns the key of a cursor issued for the caller", () => {
    const key = startKeyFor(cursorFor({ userId: ALICE.value, sentAt: SENT_AT }), ALICE);
    expect(key).toEqual({ userId: ALICE.value, sentAt: SENT_AT });
  });

  it("accepts the fields in either order", () => {
    const cursor: string = base64url(JSON.stringify({ sentAt: SENT_AT, userId: ALICE.value }));
    expect(startKeyFor(cursor, ALICE)).toEqual({ userId: ALICE.value, sentAt: SENT_AT });
  });

  it("returns a key with exactly userId and sentAt", () => {
    const key = startKeyFor(cursorFor({ userId: ALICE.value, sentAt: SENT_AT }), ALICE);
    expect(Object.keys(key).sort()).toEqual(["sentAt", "userId"]);
  });
});

describe("R4.3 startKeyFor rejects anything it didn't issue, with the fake's reason", () => {
  it.each([
    ["empty", "", "cursor is not base64url"],
    ["characters outside base64url", "%%%%", "cursor is not base64url"],
    ["plain text", "not-a-cursor", "cursor is not JSON"],
    ["a JSON array", base64url("[]"), "cursor is not a JSON object"],
    ["an empty JSON object", base64url("{}"), "cursor must hold exactly userId and sentAt"],
    ["an extra field", base64url(JSON.stringify({ userId: ALICE.value, sentAt: SENT_AT, x: "y" })), "cursor must hold exactly userId and sentAt"],
    ["only userId", base64url(JSON.stringify({ userId: ALICE.value })), "cursor must hold exactly userId and sentAt"],
    ["a number sentAt", base64url(JSON.stringify({ userId: ALICE.value, sentAt: 1 })), "cursor userId and sentAt must be strings"],
    ["a null userId", base64url(JSON.stringify({ userId: null, sentAt: SENT_AT })), "cursor userId and sentAt must be strings"],
    ["a date-only sentAt", base64url(JSON.stringify({ userId: ALICE.value, sentAt: "2026-12-24" })), "cursor sentAt is not an ISO 8601 instant"],
    ["a sentAt with an offset", base64url(JSON.stringify({ userId: ALICE.value, sentAt: "2026-12-24T10:15:09.412+00:00" })), "cursor sentAt is not an ISO 8601 instant"],
    ["a non-date sentAt", base64url(JSON.stringify({ userId: ALICE.value, sentAt: "later" })), "cursor sentAt is not an ISO 8601 instant"],
  ])("%s", (_label: string, cursor: string, reason: string) => {
    const error: ValidationError = rejection(cursor);
    expect(error.message).toBe("Invalid page request");
    expect(error.details).toEqual([reason]);
  });
});

describe("R4.4 startKeyFor rejects another user's cursor", () => {
  it("rejects Bob's cursor for Alice, and still accepts it for Bob", () => {
    const cursor: string = cursorFor({ userId: BOB.value, sentAt: SENT_AT });
    const error: ValidationError = rejection(cursor, ALICE);
    expect(error.message).toBe("Invalid page request");
    expect(error.details).toEqual(["cursor was not issued for this user"]);
    expect(startKeyFor(cursor, BOB)).toEqual({ userId: BOB.value, sentAt: SENT_AT });
  });

  it("rejects a cursor whose userId differs from the caller's only in case", () => {
    const cursor: string = cursorFor({ userId: ALICE.value.toUpperCase(), sentAt: SENT_AT });
    expect(rejection(cursor, ALICE).details).toEqual(["cursor was not issued for this user"]);
  });
});
