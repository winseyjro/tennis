// R4.1, R4.3, R4.5: the table-agnostic cursor codec (design D4). The NotificationHistory rules on top of it are in
// notification-history/notificationHistoryKeys.test.ts.
import { readFileSync } from "node:fs";
import path from "node:path";

import { decodeCursor, encodeCursor } from "../../../../src/adapters/dynamodb/cursor";

function base64url(text: string): string {
  return Buffer.from(text, "utf8").toString("base64url");
}

describe("R4.1 encodeCursor", () => {
  it("is base64url of the JSON object with the fields in the given order", () => {
    expect(encodeCursor([["userId", "u"], ["sentAt", "s"]])).toBe(base64url('{"userId":"u","sentAt":"s"}'));
    expect(encodeCursor([["sentAt", "s"], ["userId", "u"]])).toBe(base64url('{"sentAt":"s","userId":"u"}'));
  });

  it("uses only base64url characters, with no padding", () => {
    // Values chosen so plain base64 would need "+", "/" and "=".
    const cursor: string = encodeCursor([["k", "\u00fb\u00ff?>"]]);
    expect(cursor).toMatch(/^[A-Za-z0-9_-]+$/);
  });
});

describe("R4.3 decodeCursor", () => {
  it("round trips what encodeCursor wrote", () => {
    const cursor: string = encodeCursor([["userId", "8c1f2e9a-3b4d-4a6e-9f10-2d7c5b8e1a23"], ["sentAt", "x"]]);
    expect(decodeCursor(cursor)).toEqual({ userId: "8c1f2e9a-3b4d-4a6e-9f10-2d7c5b8e1a23", sentAt: "x" });
  });

  it.each([
    ["empty", ""],
    ["characters outside base64url", "%%%%"],
    ["padding", `${base64url("{}")}==`],
    ["a character Node's decoder would skip", `${base64url('{"a":"b"}')}*`],
  ])("rejects a string that isn't base64url (%s)", (_label: string, cursor: string) => {
    expect(decodeCursor(cursor)).toBe("cursor is not base64url");
  });

  it.each([
    ["plain text", "not-a-cursor"],
    ["base64url of text", base64url("not json")],
  ])("rejects base64url that isn't JSON (%s)", (_label: string, cursor: string) => {
    expect(decodeCursor(cursor)).toBe("cursor is not JSON");
  });

  it.each([
    ["an array", "[]"],
    ["a string", '"x"'],
    ["null", "null"],
    ["a number", "1"],
  ])("rejects JSON that isn't an object (%s)", (_label: string, json: string) => {
    expect(decodeCursor(base64url(json))).toBe("cursor is not a JSON object");
  });

  it("accepts any JSON object, leaving field checks to the table's keys module", () => {
    expect(decodeCursor(base64url("{}"))).toEqual({});
    expect(decodeCursor(base64url('{"a":1}'))).toEqual({ a: 1 });
  });
});

describe("R4.5 the codec knows no table", () => {
  it("names no attribute of any table", () => {
    const source: string = readFileSync(
      path.join(__dirname, "../../../../src/adapters/dynamodb/cursor.ts"),
      "utf8",
    );
    for (const attribute of ["userId", "sentAt", "courtDate", "startTime", "courtDayHour"]) {
      expect(source).not.toContain(attribute);
    }
  });
});
