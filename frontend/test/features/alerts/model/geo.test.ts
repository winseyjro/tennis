// geo.ts measures and orders courts by distance from an Origin for the court finder (S17 D8, R5). It is pure, so the
// tests pass plain points and CourtView-shaped rows.
import * as fc from "fast-check";
import {
  formatDistance,
  haversineMiles,
  sortByDistance,
  type GeoPoint,
  type RankedCourt,
} from "../../../../src/features/alerts/model/geo";
import type { CourtView } from "@tennis/api-contracts";

const TRAFALGAR_SQUARE: GeoPoint = { lat: 51.508, lng: -0.1281 };
const BRIXTON_STATION: GeoPoint = { lat: 51.4627, lng: -0.1145 };

/** Points inside Greater London's box (S17 R1.2), where the app's courts and origins lie. */
const pointArb: fc.Arbitrary<GeoPoint> = fc.record({
  lat: fc.double({ min: 51.28, max: 51.7, noNaN: true }),
  lng: fc.double({ min: -0.52, max: 0.34, noNaN: true }),
});

function court(name: string, lat: number, lng: number): CourtView {
  return {
    id: name.toLowerCase().replace(/\s+/g, "-"),
    name,
    providerName: "Better",
    bookingUrlTemplate: "https://example.org/{date}",
    lat,
    lng,
    area: "Islington",
    courtCount: 2,
  };
}

describe("S17 R5.1 haversineMiles", () => {
  it("is 0 for equal points", () => {
    expect(haversineMiles(TRAFALGAR_SQUARE, TRAFALGAR_SQUARE)).toBe(0);
  });

  // **Validates: Requirements 5.1**
  it("is 0 for equal points and the same in either direction, for any pair of points", async () => {
    await fc.assert(
      fc.property(pointArb, pointArb, (a: GeoPoint, b: GeoPoint) => {
        expect(haversineMiles(a, a)).toBe(0);
        expect(haversineMiles(a, b)).toBeCloseTo(haversineMiles(b, a), 9);
        expect(haversineMiles(a, b)).toBeGreaterThanOrEqual(0);
      }),
    );
  });

  it("uses an Earth radius of 3,958.8 miles: one degree of latitude is about 69.09 miles", () => {
    expect(haversineMiles({ lat: 51, lng: 0 }, { lat: 52, lng: 0 })).toBeCloseTo((3958.8 * Math.PI) / 180, 3);
  });
});

describe("S17 R5.2 haversineMiles Trafalgar Square to Brixton", () => {
  it("is within 0.1 mile of 3.2 miles", () => {
    expect(Math.abs(haversineMiles(TRAFALGAR_SQUARE, BRIXTON_STATION) - 3.2)).toBeLessThanOrEqual(0.1);
  });
});

describe("S17 R5.3 formatDistance", () => {
  it.each([
    [0.4, "0.4 mi"],
    [0.44, "0.4 mi"],
    [0.46, "0.5 mi"],
    [0.1, "0.1 mi"],
    [3.24, "3.2 mi"],
    [12, "12.0 mi"],
  ])("shows %p miles as %p", (miles: number, expected: string) => {
    expect(formatDistance(miles)).toBe(expected);
  });

  it.each([0, 0.01, 0.049, 0.0999])("shows %p miles as '< 0.1 mi'", (miles: number) => {
    expect(formatDistance(miles)).toBe("< 0.1 mi");
  });
});

describe("S17 R5.4 sortByDistance", () => {
  it("orders every court by ascending distance, each with its distance in miles", () => {
    const far: CourtView = court("Far Court", 51.6, 0.2);
    const near: CourtView = court("Near Court", 51.509, -0.128);
    const middle: CourtView = court("Middle Court", 51.55, -0.1);
    const ranked: readonly RankedCourt[] = sortByDistance([far, near, middle], TRAFALGAR_SQUARE);
    expect(ranked.map((row: RankedCourt) => row.court.name)).toEqual(["Near Court", "Middle Court", "Far Court"]);
    for (const row of ranked) {
      expect(row.miles).toBeCloseTo(haversineMiles(TRAFALGAR_SQUARE, { lat: row.court.lat, lng: row.court.lng }), 9);
    }
  });

  it("breaks ties by displayName", () => {
    const ranked: readonly RankedCourt[] = sortByDistance(
      [court("Charlie", 51.5, -0.1), court("Alpha", 51.5, -0.1), court("Bravo", 51.5, -0.1)],
      TRAFALGAR_SQUARE,
    );
    expect(ranked.map((row: RankedCourt) => row.court.name)).toEqual(["Alpha", "Bravo", "Charlie"]);
  });

  it("returns every court and does not change its input", () => {
    const input: readonly CourtView[] = [court("B", 51.5, -0.1), court("A", 51.6, 0.1)];
    const copy: CourtView[] = [...input];
    expect(sortByDistance(input, TRAFALGAR_SQUARE)).toHaveLength(2);
    expect(input).toEqual(copy);
  });

  // **Validates: Requirements 5.4**
  it("returns ascending distances for any courts, equal distances in name order", async () => {
    await fc.assert(
      fc.property(
        fc.array(pointArb, { maxLength: 30 }),
        pointArb,
        (points: GeoPoint[], origin: GeoPoint) => {
          const courts: CourtView[] = points.map((p: GeoPoint, i: number) => court(`Court ${String(i).padStart(2, "0")}`, p.lat, p.lng));
          const ranked: readonly RankedCourt[] = sortByDistance(courts, origin);
          expect(ranked).toHaveLength(courts.length);
          for (let i: number = 1; i < ranked.length; i += 1) {
            const previous: RankedCourt = ranked[i - 1]!;
            const current: RankedCourt = ranked[i]!;
            expect(current.miles).toBeGreaterThanOrEqual(previous.miles);
            if (current.miles === previous.miles) {
              expect(previous.court.name <= current.court.name).toBe(true);
            }
          }
        },
      ),
    );
  });
});

describe("sortByDistance with identical courts", () => {
  it("keeps both courts when distance and name are equal", () => {
    const twins: CourtView[] = [court("Twin Courts", 51.5, -0.1), court("Twin Courts", 51.5, -0.1)];
    const ranked: readonly RankedCourt[] = sortByDistance(twins, TRAFALGAR_SQUARE);
    expect(ranked).toHaveLength(2);
    expect(ranked.map((r: RankedCourt) => r.court.name)).toEqual(["Twin Courts", "Twin Courts"]);
  });
});
