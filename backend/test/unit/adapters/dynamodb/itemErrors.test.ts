// R15.1: the shared item-error module (design D16). The CourtAvailability mapper's existing tests check its
// messages didn't change when it moved to this module (R15.2).
import { z } from "zod";

import { describeItemKey, invalidItem, parseItem } from "../../../../src/adapters/dynamodb/itemErrors";
import { ValidationError } from "../../../../src/domain/shared/errors";

const Item = z.object({ pk: z.string(), sk: z.string(), n: z.number().int() }).strict();
type Item = z.infer<typeof Item>;
const KEYS: readonly string[] = ["pk", "sk"];

function caught(run: () => unknown): ValidationError {
  try {
    run();
  } catch (error: unknown) {
    if (error instanceof ValidationError) return error;
    throw error;
  }
  throw new Error("expected a ValidationError");
}

describe("R15.1 parseItem", () => {
  it("returns the parsed item when it passes the schema", () => {
    const parsed: Item = parseItem(Item, { pk: "a", sk: "b", n: 1 }, "Test", KEYS);
    expect(parsed).toEqual({ pk: "a", sk: "b", n: 1 });
  });

  it("names the table, the key and an unknown attribute", () => {
    const error: ValidationError = caught(() => parseItem(Item, { pk: "a", sk: "b", n: 1, extra: 2 }, "Test", KEYS));
    expect(error.message).toBe('Invalid Test item pk="a" sk="b": unknown attribute(s) extra');
    expect(error.details).toEqual(["unknown attribute(s) extra"]);
  });

  it("names every failing field as <path>: <message>, joined with '; '", () => {
    const error: ValidationError = caught(() => parseItem(Item, { pk: "a", sk: 2, n: 1.5 }, "Test", KEYS));
    expect(error.details).toHaveLength(2);
    expect(error.details[0]).toMatch(/^sk: /);
    expect(error.details[1]).toMatch(/^n: /);
    expect(error.message).toBe(`Invalid Test item pk="a" sk=2: ${error.details.join("; ")}`);
  });

  it("names the item itself for an issue with an empty path", () => {
    const error: ValidationError = caught(() => parseItem(Item, "not an item", "Test", KEYS));
    expect(error.message).toMatch(/^Invalid Test item \(not an object\): item: /);
    expect(error.details[0]).toMatch(/^item: /);
  });
});

describe("R15.1 describeItemKey", () => {
  it("lists each key attribute as name=JSON, undefined when missing", () => {
    expect(describeItemKey({ pk: "a" }, KEYS)).toBe('pk="a" sk=undefined');
  });

  it("says when the item isn't an object", () => {
    expect(describeItemKey(null, KEYS)).toBe("(not an object)");
    expect(describeItemKey(3, KEYS)).toBe("(not an object)");
  });
});

describe("R15.1 invalidItem", () => {
  it("builds the same message shape for a domain factory's details", () => {
    const error: ValidationError = invalidItem("Test", { pk: "a", sk: "b" }, KEYS, ["courts: empty", "email: bad"]);
    expect(error).toBeInstanceOf(ValidationError);
    expect(error.message).toBe('Invalid Test item pk="a" sk="b": courts: empty; email: bad');
    expect(error.details).toEqual(["courts: empty", "email: bad"]);
  });
});
