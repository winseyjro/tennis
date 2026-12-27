// ValidationError is the one error type the domain throws for bad input. The worker logs an error's name and message
// (R8.3), so the name must survive as "ValidationError" rather than the default "Error".
import { NotFoundError, ValidationError } from "../../../../src/domain/shared/errors";

describe("ValidationError (design: domain/shared/errors.ts)", () => {
  it("is an Error with its own name and the given message", () => {
    const error: ValidationError = new ValidationError("Unknown court nowhere");
    expect(error).toBeInstanceOf(Error);
    expect(error).toBeInstanceOf(ValidationError);
    expect(error.name).toBe("ValidationError");
    expect(error.message).toBe("Unknown court nowhere");
  });

  it("defaults details to an empty list", () => {
    expect(new ValidationError("bad").details).toEqual([]);
  });

  it("keeps the details it is given", () => {
    const details: readonly string[] = ["spaces: must be an integer", "cost: must be >= 0"];
    expect(new ValidationError("bad item", details).details).toEqual(details);
  });
});

// S03 criteria are prefixed "S03" because the S02 cases above use S02's requirement numbers.
// S07 maps NotFoundError to 404 by its name, as the worker logs ValidationError by its name.
describe("S03 R2.5 NotFoundError is an Error with its own name that keeps its message", () => {
  it("is an Error named NotFoundError with the given message", () => {
    const error: NotFoundError = new NotFoundError("No preferences for user");
    expect(error).toBeInstanceOf(Error);
    expect(error).toBeInstanceOf(NotFoundError);
    expect(error.name).toBe("NotFoundError");
    expect(error.message).toBe("No preferences for user");
  });

  // The two error types must stay distinguishable, or a 404 could be reported as a 400.
  it("is not a ValidationError", () => {
    expect(new NotFoundError("missing")).not.toBeInstanceOf(ValidationError);
  });
});
