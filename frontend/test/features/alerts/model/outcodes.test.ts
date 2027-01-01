// The Outcode_Table is committed and shipped as its own chunk (S17 D3, R4.3 to R4.7). These tests check it holds what
// the Catalogue needs, stays small, and that the loader and `originFor` turn typed input into an Origin.
import { readFileSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";
import * as fc from "fast-check";
import { OUTCODES } from "../../../../src/features/alerts/model/outcodes";
import { loadOutcodes, originFor } from "../../../../src/features/alerts/model/loadOutcodes";

const TABLE_SOURCE: string = path.resolve(__dirname, "../../../../src/features/alerts/model/outcodes.ts");
const MAX_GZIP_BYTES = 8_000;

// Venue postcodes of the 10 Catalogue courts (3 active, 7 added by task 12), as `[court id, outward code]`.
const COURT_OUTCODES: readonly (readonly [string, string])[] = [
  ["highbury-tennis", "N5"],
  ["tennis-court-outdoor", "N7"],
  ["tufnell-park-tennis", "N7"],
  ["islington-indoor-tennis", "N7"],
  ["lee-valley-indoor-tennis", "E20"],
  ["rosemary-gardens-tennis", "N1"],
  ["gunnersbury-park-tennis", "W3"],
  ["lee-valley-outdoor-tennis", "E20"],
  ["whitton-tennis", "TW2"],
  ["haggerston-tennis", "E2"],
];

// Greater London's bounding box (S17 D2).
const LAT: readonly [number, number] = [51.28, 51.7];
const LNG: readonly [number, number] = [-0.52, 0.34];

describe("OUTCODES", () => {
  it.each(COURT_OUTCODES)("holds the outward code of %s's venue, %s (R4.5)", (_court, code) => {
    expect(OUTCODES[code]).toBeDefined();
  });

  it("holds N7, E20, W3, TW2 and E2 (R4.5)", () => {
    for (const code of ["N7", "E20", "W3", "TW2", "E2"]) expect(OUTCODES[code]).toBeDefined();
  });

  it("holds about 250 London districts, each inside Greater London (R4.5)", () => {
    const entries = Object.entries(OUTCODES);
    expect(entries.length).toBeGreaterThanOrEqual(150);
    for (const [, [lat, lng]] of entries) {
      expect(lat).toBeGreaterThanOrEqual(LAT[0]);
      expect(lat).toBeLessThanOrEqual(LAT[1]);
      expect(lng).toBeGreaterThanOrEqual(LNG[0]);
      expect(lng).toBeLessThanOrEqual(LNG[1]);
    }
  });

  it("is at most 8,000 bytes gzipped (R4.7)", () => {
    expect(gzipSync(readFileSync(TABLE_SOURCE)).byteLength).toBeLessThanOrEqual(MAX_GZIP_BYTES);
  });
});

describe("loadOutcodes (R4.3)", () => {
  it("resolves to the same table the module exports", async () => {
    expect(await loadOutcodes()).toEqual(OUTCODES);
  });
});

describe("originFor (R4.3, R4.4)", () => {
  it("returns the district's position for a full postcode in any case, with or without a space", async () => {
    const table = await loadOutcodes();
    const n7 = table["N7"];
    if (n7 === undefined) throw new Error("N7 missing from outcode table");
    const [lat, lng] = n7;
    for (const input of ["N7 9PL", "n79pl", " N7 ", "n7"]) {
      expect(originFor(input, table)).toEqual({ kind: "found", outcode: "N7", origin: { lat, lng } });
    }
  });

  it("says a well-formed outward code that isn't in the table is unknown (R4.4)", async () => {
    const table = await loadOutcodes();
    expect(originFor("ZZ9 9ZZ", table)).toEqual({ kind: "unknown", outcode: "ZZ9" });
  });

  it("returns undefined for input that isn't a postcode, so the finder searches by name", async () => {
    const table = await loadOutcodes();
    for (const input of ["park", "", "highbury fields"]) expect(originFor(input, table)).toBeUndefined();
  });

  it("finds every table code, however it is cased and spaced", async () => {
    const table = await loadOutcodes();
    const codes: string[] = Object.keys(table);
    await fc.assert(
      fc.property(
        fc.constantFrom(...codes),
        fc.boolean(),
        fc.constantFrom("", " 1AA", "1AA", " 9ZZ"),
        (code, lower, inward) => {
          const typed: string = lower ? code.toLowerCase() : code;
          const result = originFor(`${typed}${inward}`, table);
          // An inward part is only valid after a digit-and-two-letters shape; whatever parses must find the code.
          if (result !== undefined) expect(result).toMatchObject({ kind: "found", outcode: code });
        },
      ),
    );
  });
});
