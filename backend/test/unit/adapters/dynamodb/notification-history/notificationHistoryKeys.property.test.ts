// Feature: 04-persistence-adapters, Property 2: Cursors round trip and only open the caller's history
// **Validates: Requirements 4.1, 4.2, 4.3, 4.4**
//
// For any NotificationHistory key, startKeyFor(cursorFor(key), owner) returns the key, and any other caller is
// rejected with "cursor was not issued for this user". For any other string, startKeyFor either rejects with
// ValidationError("Invalid page request", [one Fake_Cursor_Rules reason]) or, when the string happens to decode to a
// well-formed key of the caller's (fields in another order, a mutation that lands on another valid instant), returns
// exactly that key. It never throws anything else and never returns another user's key.
// fast-check 5 has no default export once Jest transpiles it to CommonJS (jest.config.mjs), so import the namespace.
import * as fc from "fast-check";

import {
  cursorFor,
  type NotificationHistoryKey,
  startKeyFor,
} from "../../../../../src/adapters/dynamodb/notification-history/notificationHistoryKeys";
import { ValidationError } from "../../../../../src/domain/shared/errors";
import { UserId } from "../../../../../src/domain/shared/UserId";
import { uuidArb } from "../../../domain/arbitraries";

const RUNS: number = 100;

/** The reasons of InMemoryNotificationRepository's cursor checks; any rejection must give exactly one of them. */
const REASONS: readonly string[] = [
  "cursor is not base64url",
  "cursor is not JSON",
  "cursor is not a JSON object",
  "cursor must hold exactly userId and sentAt",
  "cursor userId and sentAt must be strings",
  "cursor sentAt is not an ISO 8601 instant",
  "cursor was not issued for this user",
];

// 1970 to 9999: the range where toISOString gives the four-digit form the table stores (design D18).
const sentAtArb: fc.Arbitrary<string> = fc
  .date({
    min: new Date(Date.UTC(1970, 0, 1)),
    max: new Date(Date.UTC(9999, 11, 31, 23, 59, 59, 999)),
    noInvalidDate: true,
  })
  .map((at: Date): string => at.toISOString());

const keyArb: fc.Arbitrary<NotificationHistoryKey> = fc
  .tuple(uuidArb, sentAtArb)
  .map(([userId, sentAt]: [string, string]): NotificationHistoryKey => ({ userId, sentAt }));

function base64url(text: string): string {
  return Buffer.from(text, "utf8").toString("base64url");
}

const BASE64URL_CHARS: readonly string[] = [
  ..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_",
];
const charArb: fc.Arbitrary<string> = fc.oneof(
  { arbitrary: fc.constantFrom(...BASE64URL_CHARS), weight: 3 },
  { arbitrary: fc.string({ minLength: 1, maxLength: 1, unit: "binary" }), weight: 1 },
);

type Mutation =
  | { readonly kind: "replace"; readonly at: number; readonly char: string }
  | { readonly kind: "insert"; readonly at: number; readonly char: string }
  | { readonly kind: "delete"; readonly at: number }
  | { readonly kind: "truncate"; readonly at: number };

const mutationArb: fc.Arbitrary<Mutation> = fc.oneof(
  fc.record({ kind: fc.constant("replace" as const), at: fc.nat(), char: charArb }),
  fc.record({ kind: fc.constant("insert" as const), at: fc.nat(), char: charArb }),
  fc.record({ kind: fc.constant("delete" as const), at: fc.nat() }),
  fc.record({ kind: fc.constant("truncate" as const), at: fc.nat() }),
);

function mutate(cursor: string, mutation: Mutation): string {
  const at: number = cursor.length === 0 ? 0 : mutation.at % cursor.length;
  switch (mutation.kind) {
    case "replace":
      return cursor.slice(0, at) + mutation.char + cursor.slice(at + 1);
    case "insert":
      return cursor.slice(0, at) + mutation.char + cursor.slice(at);
    case "delete":
      return cursor.slice(0, at) + cursor.slice(at + 1);
    case "truncate":
      return cursor.slice(0, at);
  }
}

/** Values a hand-made cursor might hold in place of a userId or sentAt. */
function fieldValueArb(caller: string): fc.Arbitrary<unknown> {
  return fc.oneof(
    fc.constant(caller),
    uuidArb,
    sentAtArb,
    sentAtArb.map((sentAt: string): string => sentAt.slice(0, 10)),
    sentAtArb.map((sentAt: string): string => sentAt.replace("Z", "+00:00")),
    fc.string(),
    fc.jsonValue(),
  );
}

/**
 * Strings that aren't cursorFor's output for the caller: arbitrary text, mutated valid cursors (the caller's and
 * other users'), base64url of arbitrary JSON, and base64url of objects built from userId, sentAt and an extra field,
 * so every rule in the chain is reached.
 */
function candidateArb(caller: string): fc.Arbitrary<string> {
  return fc.oneof(
    fc.string({ unit: "binary" }),
    fc.string({ unit: fc.constantFrom(...BASE64URL_CHARS) }),
    fc
      .tuple(fc.oneof(fc.constant(caller), uuidArb), sentAtArb, fc.array(mutationArb, { minLength: 1, maxLength: 3 }))
      .map(([userId, sentAt, mutations]: [string, string, Mutation[]]): string =>
        mutations.reduce(mutate, cursorFor({ userId, sentAt })),
      ),
    fc.jsonValue().map((value: unknown): string => base64url(JSON.stringify(value) ?? "")),
    fc
      .record(
        { userId: fieldValueArb(caller), sentAt: fieldValueArb(caller), extra: fc.jsonValue() },
        { requiredKeys: [] },
      )
      .map((fields: Partial<Record<string, unknown>>): string => base64url(JSON.stringify(fields))),
  );
}

/** Whatever startKeyFor gives back: a key, or the ValidationError it threw. Anything else it throws propagates. */
function attempt(cursor: string, caller: UserId): NotificationHistoryKey | ValidationError {
  try {
    return startKeyFor(cursor, caller);
  } catch (error: unknown) {
    if (error instanceof ValidationError) return error;
    throw error;
  }
}

describe("Property 2: Cursors round trip and only open the caller's history", () => {
  it("R4.1 / R4.2 returns the key of a cursor issued for its owner", async () => {
    await fc.assert(
      fc.property(keyArb, (key: NotificationHistoryKey) => {
        expect(startKeyFor(cursorFor(key), UserId.of(key.userId))).toEqual({
          userId: key.userId,
          sentAt: key.sentAt,
        });
      }),
      { numRuns: RUNS },
    );
  });

  it("R4.4 rejects a cursor issued for another user", async () => {
    await fc.assert(
      fc.property(
        fc.uniqueArray(uuidArb, { minLength: 2, maxLength: 2 }),
        sentAtArb,
        ([owner, caller]: string[], sentAt: string) => {
          const result = attempt(cursorFor({ userId: owner!, sentAt }), UserId.of(caller!));
          expect(result).toBeInstanceOf(ValidationError);
          const error = result as ValidationError;
          expect(error.message).toBe("Invalid page request");
          expect(error.details).toEqual(["cursor was not issued for this user"]);
        },
      ),
      { numRuns: RUNS },
    );
  });

  it("R4.3 / R4.4 any other string is rejected with one cursor reason, or opens only the caller's own key", async () => {
    await fc.assert(
      fc.property(
        uuidArb.chain((caller: string) => fc.tuple(fc.constant(caller), candidateArb(caller))),
        ([caller, cursor]: [string, string]) => {
          const result = attempt(cursor, UserId.of(caller));
          if (result instanceof ValidationError) {
            expect(result.message).toBe("Invalid page request");
            expect(result.details).toHaveLength(1);
            expect(REASONS).toContain(result.details[0]);
            return;
          }
          // Accepted: it must be a well-formed key of the caller's, the same position cursorFor would encode.
          expect(Object.keys(result).sort()).toEqual(["sentAt", "userId"]);
          expect(result.userId).toBe(caller);
          expect(new Date(result.sentAt).toISOString()).toBe(result.sentAt);
          expect(startKeyFor(cursorFor(result), UserId.of(caller))).toEqual(result);
        },
      ),
      { numRuns: RUNS },
    );
  });
});
