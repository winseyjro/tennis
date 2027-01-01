// build-outcodes.ts writes the Outcode_Table from postcodes.io responses (S17 D3, R4.6). The lookup is injected, so no
// test here reaches the network: a fake answers with postcodes.io's `{ status, result }` body for each outward code.
import * as fc from "fast-check";
import { buildOutcodes, type OutcodeLookup } from "../build-outcodes";

const codeArb: fc.Arbitrary<string> = fc
  .tuple(
    fc.constantFrom("E", "N", "SW", "SE", "W", "NW", "TW", "EC", "WC"),
    fc.integer({ min: 1, max: 20 }),
  )
  .map(([area, district]) => `${area}${district}`);
const codesArb: fc.Arbitrary<string[]> = fc.uniqueArray(codeArb, { minLength: 1, maxLength: 30 });

/** A fake postcodes.io: answers `/outcodes/{code}` with a body whose position is derived from the code's own entry. */
function fakeLookup(positions: ReadonlyMap<string, readonly [number, number]>, requested: string[] = []): OutcodeLookup {
  return (url: string): Promise<unknown> => {
    const code: string = decodeURIComponent(url.slice(url.lastIndexOf("/") + 1));
    requested.push(url);
    const position = positions.get(code);
    if (position === undefined) return Promise.resolve({ status: 404, error: "Outcode not found" });
    return Promise.resolve({
      status: 200,
      result: { outcode: code, longitude: position[1], latitude: position[0], admin_district: ["Hackney"] },
    });
  };
}

function positionsFor(codes: readonly string[], seed: number): Map<string, readonly [number, number]> {
  return new Map(codes.map((code, i) => [code, [51.4 + ((i + seed) % 100) / 1000 + 1 / 3, -0.2 - i / 7] as const]));
}

/** The lines of the generated module that hold an entry, as `[code, lat text, lng text]`. */
function entries(source: string): [string, string, string][] {
  return [...source.matchAll(/^\s*"?([A-Z0-9]+)"?:\s*\[\s*(-?\d+\.\d+),\s*(-?\d+\.\d+)\s*\],?\s*$/gm)].map(
    (m) => [m[1], m[2], m[3]] as [string, string, string],
  );
}

describe("buildOutcodes (S17 R4.6)", () => {
  it("writes one entry per code, sorted by code, with five-decimal numbers", async () => {
    const positions = new Map<string, readonly [number, number]>([
      ["W3", [51.5, -0.27]],
      ["E2", [51.53333, -0.06]],
      ["N7", [51.5461234567, -0.1181]],
    ]);

    const source: string = await buildOutcodes(["W3", "E2", "N7"], fakeLookup(positions));

    expect(entries(source)).toEqual([
      ["E2", "51.53333", "-0.06000"],
      ["N7", "51.54612", "-0.11810"],
      ["W3", "51.50000", "-0.27000"],
    ]);
  });

  it("asks postcodes.io for each code at /outcodes/{code}", async () => {
    const requested: string[] = [];
    await buildOutcodes(["E8", "SW4"], fakeLookup(positionsFor(["E8", "SW4"], 0), requested));
    expect([...requested].sort()).toEqual(["https://api.postcodes.io/outcodes/E8", "https://api.postcodes.io/outcodes/SW4"]);
  });

  it("leaves out a code postcodes.io doesn't know", async () => {
    const source: string = await buildOutcodes(["E8", "ZZ99"], fakeLookup(positionsFor(["E8"], 0)));
    expect(entries(source).map(([code]) => code)).toEqual(["E8"]);
  });

  it("is sorted, has five-decimal numbers and does not depend on the input order, for any codes", async () => {
    await fc.assert(
      fc.asyncProperty(codesArb, fc.integer({ min: 0, max: 1000 }), async (codes, seed) => {
        const lookup = fakeLookup(positionsFor(codes, seed));
        const forward: string = await buildOutcodes(codes, lookup);
        const backward: string = await buildOutcodes([...codes].reverse(), lookup);
        const rows = entries(forward);

        expect(backward).toBe(forward);
        expect(rows.map(([code]) => code)).toEqual([...codes].sort());
        for (const [, lat, lng] of rows) {
          expect(lat).toMatch(/^-?\d+\.\d{5}$/);
          expect(lng).toMatch(/^-?\d+\.\d{5}$/);
        }
      }),
    );
  });

  it("gives the same text on every run for the same responses", async () => {
    await fc.assert(
      fc.asyncProperty(codesArb, async (codes) => {
        const lookup = fakeLookup(positionsFor(codes, 3));
        expect(await buildOutcodes(codes, lookup)).toBe(await buildOutcodes(codes, lookup));
      }),
    );
  });
});
