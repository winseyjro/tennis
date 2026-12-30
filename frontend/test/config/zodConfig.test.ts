// Zod's JIT stays off in the Spa (S10 R24.8, D43; R24.4 is the smoke suite's no-violation check). Zod 4 compiles object parsers with `new Function` and, unless
// `jitless` is set before the first object schema is built, probes `Function("")` once to see whether eval works.
// The probe is caught, but the browser still reports it as a `script-src` violation, which fails the smoke suite
// (task 20.4's first run). Each case loads the modules into a fresh registry with Zod's global config cleared, so
// it sees only what that module's own imports set up, and spies on the global `Function` that Zod calls.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { COURTS_RESPONSE, NOTIFICATIONS_PAGE, PREFERENCES_BODY, PREFERENCES_RESPONSE } from "../fixtures/api";

/** Where Zod keeps its global config, shared by every copy of zod 4 loaded in the realm. */
const ZOD_GLOBAL_CONFIG = "__zod_globalConfig";

const RUNTIME_CONFIG = {
  apiUrl: "https://pxdmgzhg42.execute-api.eu-west-2.amazonaws.com",
  userPoolId: "eu-west-2_hHAKjxxDr",
  userPoolClientId: "1leqn50rieaqguluotski84j2a",
  region: "eu-west-2",
} as const;

const SRC_DIR: string = join(__dirname, "..", "..", "src");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? sourceFiles(join(dir, entry.name))
      : /\.tsx?$/.test(entry.name)
        ? [join(dir, entry.name)]
        : [],
  );
}

/** The module specifiers of a file's import declarations that bring in values, in order (`import type` left out). */
function valueImports(source: string): string[] {
  return [...source.matchAll(/^import\s+(?!type\b)(?:[^"';]*?\s+from\s+)?["']([^"']+)["']/gm)].map(
    (match: RegExpMatchArray) => match[1] ?? "",
  );
}

/**
 * The spied calls that aren't Jest's coverage instrumentation: under `--coverage` (verify's `unit` step) each
 * instrumented module finds the global object with `new Function("return this")`, which never reaches the browser.
 */
function nonCoverageCalls(calls: jest.SpiedFunction<FunctionConstructor>): unknown[][] {
  return calls.mock.calls.filter((args: unknown[]) => !(args.length === 1 && args[0] === "return this"));
}

beforeEach(() => {
  jest.resetModules();
  delete (globalThis as Record<string, unknown>)[ZOD_GLOBAL_CONFIG];
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe("R24.8 Zod runs jitless, so no schema calls eval", () => {
  it("config/zodConfig turns jitless on in the zod instance @tennis/api-contracts uses", async () => {
    await import("../../src/config/zodConfig");
    const { z } = await import("zod");
    expect(z.config().jitless).toBe(true);
  });

  it("loading config/runtimeConfig and parsing a Runtime_Config never calls Function", async () => {
    const calls = jest.spyOn(globalThis, "Function");
    const { RuntimeConfig } = await import("../../src/config/runtimeConfig");
    expect(RuntimeConfig.parse(RUNTIME_CONFIG)).toEqual(RUNTIME_CONFIG);
    expect(nonCoverageCalls(calls)).toEqual([]);
  });

  it("loading lib/api/HttpApi and parsing every body it checks never calls Function", async () => {
    const calls = jest.spyOn(globalThis, "Function");
    await import("../../src/lib/api/HttpApi");
    const contracts = await import("@tennis/api-contracts");
    expect(contracts.CourtsResponse.safeParse(COURTS_RESPONSE).success).toBe(true);
    expect(contracts.PreferencesResponse.safeParse(PREFERENCES_RESPONSE).success).toBe(true);
    expect(contracts.PreferencesBody.safeParse(PREFERENCES_BODY).success).toBe(true);
    expect(contracts.NotificationsResponse.safeParse(NOTIFICATIONS_PAGE).success).toBe(true);
    expect(contracts.ErrorResponse.safeParse({ message: "Unauthorized" }).success).toBe(true);
    expect(nonCoverageCalls(calls)).toEqual([]);
  });

  it("every src file that imports zod or @tennis/api-contracts as a value imports config/zodConfig first", () => {
    const late: string[] = [];
    for (const file of sourceFiles(SRC_DIR)) {
      const imports: string[] = valueImports(readFileSync(file, "utf8"));
      const schemas: number = imports.findIndex((spec: string) => spec === "zod" || spec === "@tennis/api-contracts");
      if (schemas === -1 || file.endsWith(join("config", "zodConfig.ts"))) continue;
      const config: number = imports.findIndex((spec: string) => spec.endsWith("/zodConfig"));
      if (config === -1 || config > schemas) late.push(relative(SRC_DIR, file));
    }
    expect(late).toEqual([]);
  });
});
