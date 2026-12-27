// ValidationError is the one error type the domain throws for bad input. The worker logs an error's name and message
// (R8.3), so the name must survive as "ValidationError" rather than the default "Error".
import { ValidationError } from "../../../../src/domain/shared/errors";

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
