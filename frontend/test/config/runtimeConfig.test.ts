// The Runtime_Config schema (S10 R7.1, R7.3): the strict shape of /config.json, which S09's WebHosting writes as
// exactly { apiUrl, userPoolId, userPoolClientId, region } (S09 D13). The values are S09's documented dev example;
// all four are public by design.
import { RuntimeConfig } from "../../src/config/runtimeConfig";

const CONFIG = {
  apiUrl: "https://pxdmgzhg42.execute-api.eu-west-2.amazonaws.com",
  userPoolId: "eu-west-2_hHAKjxxDr",
  userPoolClientId: "1leqn50rieaqguluotski84j2a",
  region: "eu-west-2",
} as const;

const FIELDS = ["apiUrl", "userPoolId", "userPoolClientId", "region"] as const;

function accepts(value: unknown): boolean {
  return RuntimeConfig.safeParse(value).success;
}

/** CONFIG without one of its fields. */
function without(field: (typeof FIELDS)[number]): Record<string, string> {
  const copy: Record<string, string> = { ...CONFIG };
  delete copy[field];
  return copy;
}

describe("R7.1 the Runtime_Config schema accepts a valid config", () => {
  it("accepts the config S09 writes and returns the same values", () => {
    const parsed = RuntimeConfig.safeParse(CONFIG);
    expect(parsed.success).toBe(true);
    expect(parsed.data).toEqual(CONFIG);
  });

  it.each(["http://localhost", "http://localhost:3000", "https://localhost:8443", "https://api.courtping.net"])(
    "R7.3 accepts the apiUrl %s",
    (apiUrl: string) => {
      expect(accepts({ ...CONFIG, apiUrl })).toBe(true);
    },
  );
});

describe("R7.1 the Runtime_Config schema is strict", () => {
  it("rejects an unknown key", () => {
    expect(accepts({ ...CONFIG, identityPoolId: "eu-west-2:1234" })).toBe(false);
  });

  it.each(FIELDS)("rejects a config with no %s", (field) => {
    expect(accepts(without(field))).toBe(false);
  });

  it.each(FIELDS)("rejects an empty %s", (field) => {
    expect(accepts({ ...CONFIG, [field]: "" })).toBe(false);
  });

  it.each(FIELDS)("rejects a %s that isn't a string", (field) => {
    expect(accepts({ ...CONFIG, [field]: 42 })).toBe(false);
  });

  it.each([null, [], "config", 1])("rejects %p, which isn't an object", (value: unknown) => {
    expect(accepts(value)).toBe(false);
  });
});

describe("R7.3 apiUrl needs https, or http on localhost", () => {
  it.each([
    // Plain http anywhere but localhost would send the ID token in the clear.
    "http://pxdmgzhg42.execute-api.eu-west-2.amazonaws.com",
    "http://127.0.0.1:3000",
    // Each starts with "http://localhost" but its host isn't localhost.
    "http://localhost.example.com",
    "http://localhost@example.com",
    "ftp://pxdmgzhg42.execute-api.eu-west-2.amazonaws.com",
    "javascript:alert(1)",
    "//pxdmgzhg42.execute-api.eu-west-2.amazonaws.com",
    "not a url",
    "https://",
  ])("rejects the apiUrl %s", (apiUrl: string) => {
    expect(accepts({ ...CONFIG, apiUrl })).toBe(false);
  });
});
