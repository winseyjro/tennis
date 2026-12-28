import { ErrorResponse } from "@tennis/api-contracts";
import { NotFoundError, ValidationError } from "../../../../src/domain/shared/errors";
import { errorResponse, jsonResponse, toErrorResponse } from "../../../../src/entrypoints/shared/httpErrors";

const INTERNAL_ERROR_BODY: Readonly<Record<string, unknown>> = { message: "Internal server error" };

/** The parsed body, after checking the R9.2 rules every error response follows: JSON, and an Error_Response. */
async function errorBody(response: Response): Promise<unknown> {
  expect(response.headers.get("content-type")).toBe("application/json");
  const body: unknown = await response.json();
  expect(ErrorResponse.safeParse(body).success).toBe(true);
  return body;
}

describe("R9.2 toErrorResponse maps the domain's errors to 4xx Error_Responses", () => {
  it("a ValidationError with details gives 400 with its message and every detail", async () => {
    const error: ValidationError = new ValidationError("Invalid preferences for user 8c1f2e9a", [
      'courts[0]: unknown court "nowhere-tennis"',
      "windows: 2 overlap",
    ]);

    const { status, response } = toErrorResponse(error);

    expect(status).toBe(400);
    expect(response.status).toBe(400);
    expect(await errorBody(response)).toStrictEqual({
      message: "Invalid preferences for user 8c1f2e9a",
      details: ['courts[0]: unknown court "nowhere-tennis"', "windows: 2 overlap"],
    });
  });

  it("a ValidationError without details gives 400 with its message and no details key", async () => {
    const { status, response } = toErrorResponse(new ValidationError("Invalid page request"));

    expect(status).toBe(400);
    expect(response.status).toBe(400);
    expect(await errorBody(response)).toStrictEqual({ message: "Invalid page request" });
  });

  it("a NotFoundError gives 404 with its message", async () => {
    const { status, response } = toErrorResponse(new NotFoundError("No preferences saved for user 8c1f2e9a"));

    expect(status).toBe(404);
    expect(response.status).toBe(404);
    expect(await errorBody(response)).toStrictEqual({ message: "No preferences saved for user 8c1f2e9a" });
  });
});

describe("R9.1 anything else gives 500 with only `Internal server error`", () => {
  it("a plain Error gives 500, and its message stays out of the body", async () => {
    const { status, response } = toErrorResponse(new Error("connect ECONNREFUSED 10.0.0.1:443"));

    expect(status).toBe(500);
    expect(response.status).toBe(500);
    expect(await errorBody(response)).toStrictEqual(INTERNAL_ERROR_BODY);
  });

  it("a thrown string gives 500 with the same body", async () => {
    const { status, response } = toErrorResponse("table not found");

    expect(status).toBe(500);
    expect(response.status).toBe(500);
    expect(await errorBody(response)).toStrictEqual(INTERNAL_ERROR_BODY);
  });
});

describe("R9.2 jsonResponse and errorResponse send JSON", () => {
  it("jsonResponse gives the status and the body as JSON", async () => {
    const response: Response = jsonResponse(200, { items: [], nextCursor: null });

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/json");
    expect(await response.json()).toStrictEqual({ items: [], nextCursor: null });
  });

  it("errorResponse without details gives an Error_Response with no details key", async () => {
    const response: Response = errorResponse(403, "email address not verified");

    expect(response.status).toBe(403);
    expect(await errorBody(response)).toStrictEqual({ message: "email address not verified" });
  });

  it("errorResponse with details gives an Error_Response holding them", async () => {
    const response: Response = errorResponse(400, "Invalid request body", ["body must be a JSON object"]);

    expect(response.status).toBe(400);
    expect(await errorBody(response)).toStrictEqual({
      message: "Invalid request body",
      details: ["body must be a JSON object"],
    });
  });
});
