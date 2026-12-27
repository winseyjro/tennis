import { ValidationError } from "../../../../src/domain/shared/errors";
import { UserId } from "../../../../src/domain/shared/UserId";

const SUB: string = "3f2a9c1e-8b7d-4e6f-a5c4-1b2d3e4f5a6b";

/** Runs `fn` and returns the ValidationError it throws, so a test can inspect the message. */
function validationErrorFrom(fn: () => unknown): ValidationError {
  try {
    fn();
  } catch (error: unknown) {
    if (error instanceof ValidationError) {
      return error;
    }
    throw error;
  }
  throw new Error("expected a ValidationError, but nothing was thrown");
}

describe("R2.1 UserId.of accepts only lowercase UUIDs (a Cognito sub, D11)", () => {
  const valid: readonly string[] = [
    SUB,
    "00000000-0000-0000-0000-000000000000",
    "ffffffff-ffff-ffff-ffff-ffffffffffff",
    "0123abcd-4567-89ef-0a1b-2c3d4e5f6789",
  ];
  it.each(valid)("accepts %j and keeps it as the value", (value: string) => {
    expect(UserId.of(value).value).toBe(value);
  });

  // A strict format makes a malformed SQS message or cursor fail at the edge rather than reach a repository.
  const invalid: readonly (readonly [string, string])[] = [
    ["uppercase hex", "3F2A9C1E-8B7D-4E6F-A5C4-1B2D3E4F5A6B"],
    ["one uppercase digit", "3f2a9c1e-8b7d-4e6f-a5c4-1b2d3e4f5a6B"],
    ["no hyphens", "3f2a9c1e8b7d4e6fa5c41b2d3e4f5a6b"],
    ["a missing hyphen", "3f2a9c1e-8b7d4e6f-a5c4-1b2d3e4f5a6b"],
    ["a short first group", "3f2a9c1-8b7d-4e6f-a5c4-1b2d3e4f5a6b"],
    ["a long last group", "3f2a9c1e-8b7d-4e6f-a5c4-1b2d3e4f5a6b0"],
    ["a short middle group", "3f2a9c1e-8b7-4e6f-a5c4-1b2d3e4f5a6b"],
    ["a non-hex digit", "3f2a9c1e-8b7d-4e6f-a5c4-1b2d3e4f5a6g"],
    ["a leading space", ` ${SUB}`],
    ["a trailing space", `${SUB} `],
    ["braces", `{${SUB}}`],
    ["a trailing newline", `${SUB}\n`],
  ];
  it.each(invalid)("rejects %s with a ValidationError naming the value", (_label: string, value: string) => {
    const error: ValidationError = validationErrorFrom(() => UserId.of(value));
    expect(error.message).toContain(value);
  });

  it("rejects the empty string", () => {
    expect(() => UserId.of("")).toThrow(ValidationError);
  });
});

describe("R2.1 UserId equality and formatting", () => {
  it("is equal to a distinct instance with the same value", () => {
    expect(UserId.of(SUB).equals(UserId.of(SUB))).toBe(true);
  });

  it("differs from another user ID", () => {
    expect(UserId.of(SUB).equals(UserId.of("00000000-0000-0000-0000-000000000000"))).toBe(false);
  });

  it("formats as its value", () => {
    expect(UserId.of(SUB).toString()).toBe(SUB);
  });
});
