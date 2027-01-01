// searchCourts filters and ranks courts by name and area for the court finder (S17 D8, R6). It is pure.
import * as fc from "fast-check";
import type { CourtView } from "@tennis/api-contracts";
import { searchCourts } from "../../../../src/features/alerts/model/courtSearch";
import { sortByDistance } from "../../../../src/features/alerts/model/geo";

function court(name: string, area: string = "Islington", id: string = name): CourtView {
  return {
    id,
    name,
    providerName: "Better",
    bookingUrlTemplate: "https://example.org/{date}",
    lat: 51.5,
    lng: -0.1,
    area,
    courtCount: 2,
  };
}

function names(courts: readonly CourtView[]): string[] {
  return courts.map((c: CourtView) => c.name);
}

/** The test's own word splitter, so the oracle doesn't trust the code under test: lower case, no accents or punctuation. */
function wordsOf(text: string): string[] {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((w: string) => w !== "");
}

describe("S17 R6.1 searchCourts matches word starts in name and area", () => {
  const courts: readonly CourtView[] = [
    court("Highbury Fields Tennis", "Islington"),
    court("Brockwell Park Tennis", "Lambeth"),
    court("Victoria Park Tennis", "Tower Hamlets"),
    court("Whitton Tennis", "Richmond upon Thames"),
  ];

  it("matches the start of a word, ignoring case", () => {
    expect(names(searchCourts(courts, "BROCK"))).toEqual(["Brockwell Park Tennis"]);
  });

  it("does not match the middle of a word", () => {
    expect(searchCourts(courts, "well")).toEqual([]);
  });

  it("needs every query word to start some word of the name and area together", () => {
    expect(names(searchCourts(courts, "park lambeth"))).toEqual(["Brockwell Park Tennis"]);
    expect(searchCourts(courts, "park islington")).toEqual([]);
  });

  it("matches on area as well as name", () => {
    expect(names(searchCourts(courts, "tower ham"))).toEqual(["Victoria Park Tennis"]);
    expect(names(searchCourts(courts, "richmond"))).toEqual(["Whitton Tennis"]);
  });

  it("ignores accents on either side", () => {
    const accented: readonly CourtView[] = [court("Café Gardens Tennis"), court("Plain Tennis")];
    expect(names(searchCourts(accented, "cafe"))).toEqual(["Café Gardens Tennis"]);
    expect(names(searchCourts(accented, "CAFÉ"))).toEqual(["Café Gardens Tennis"]);
  });

  it("ignores punctuation on either side", () => {
    const punctuated: readonly CourtView[] = [court("St. James's Park Tennis"), court("Other Tennis")];
    expect(names(searchCourts(punctuated, "st james"))).toEqual(["St. James's Park Tennis"]);
    expect(names(searchCourts(punctuated, "st. james's"))).toEqual(["St. James's Park Tennis"]);
    expect(names(searchCourts(punctuated, "park,"))).toEqual(["St. James's Park Tennis"]);
  });

  it("does not change its input", () => {
    const copy: CourtView[] = [...courts];
    searchCourts(courts, "park");
    expect(courts).toEqual(copy);
  });
});

describe("S17 R6.2 searchCourts order", () => {
  it("puts name matches first, then names that start with the query, then shorter names, then displayName", () => {
    const courts: readonly CourtView[] = [
      court("Royal Oak Tennis", "Park Lane"), // area only
      court("Finsbury Park Tennis Centre"),
      court("Victoria Park"),
      court("Bravo Park"),
      court("Parkside Tennis"), // starts with the query
      court("Alpha Park"),
    ];
    expect(names(searchCourts(courts, "park"))).toEqual([
      "Parkside Tennis",
      "Alpha Park",
      "Bravo Park",
      "Victoria Park",
      "Finsbury Park Tennis Centre",
      "Royal Oak Tennis",
    ]);
  });

  it("ranks a court whose name holds every word above one that needs its area", () => {
    const courts: readonly CourtView[] = [court("Hackney Tennis", "Park Borough"), court("Big Park Hackney Courts")];
    expect(names(searchCourts(courts, "park hackney"))).toEqual(["Big Park Hackney Courts", "Hackney Tennis"]);
  });
});

describe("S17 R6.4 searchCourts properties", () => {
  const wordArb: fc.Arbitrary<string> = fc.stringMatching(/^[A-Za-z]{2,8}$/);
  const courtArb: fc.Arbitrary<CourtView> = fc
    .tuple(fc.array(wordArb, { minLength: 1, maxLength: 4 }), wordArb)
    .map(([nameWords, area]: [string[], string]) => court(nameWords.join(" "), area, `${nameWords.join("-")}-${area}`));

  // **Validates: Requirements 6.4**
  it("returns only courts that match every query word, and no court twice", async () => {
    await fc.assert(
      fc.property(
        fc.array(courtArb, { maxLength: 20 }),
        fc.array(fc.stringMatching(/^[A-Za-z]{1,3}$/), { minLength: 1, maxLength: 3 }),
        (courts: CourtView[], queryWords: string[]) => {
          const result: readonly CourtView[] = searchCourts(courts, queryWords.join(" "));
          for (const found of result) {
            const tokens: string[] = wordsOf(`${found.name} ${found.area}`);
            for (const word of wordsOf(queryWords.join(" "))) {
              expect(tokens.some((token: string) => token.startsWith(word))).toBe(true);
            }
            expect(courts).toContain(found);
          }
          expect(new Set(result).size).toBe(result.length);
        },
      ),
    );
  });

  // **Validates: Requirements 6.4**
  it("returns every court that matches, so a query made from a court's own words finds it", async () => {
    await fc.assert(
      fc.property(fc.array(courtArb, { minLength: 1, maxLength: 20 }), fc.nat(), (courts: CourtView[], pick: number) => {
        const target: CourtView = courts[pick % courts.length]!;
        const query: string = wordsOf(target.name).map((w: string) => w.slice(0, 2)).join(" ");
        expect(searchCourts(courts, query)).toContain(target);
      }),
    );
  });
});

describe("S17 R10.4 filtering and sorting 500 synthetic courts", () => {
  const SYNTHETIC: readonly CourtView[] = Array.from({ length: 500 }, (_, i: number): CourtView => ({
    ...court(`Synthetic Park ${i} Tennis`, i % 2 === 0 ? "Hackney" : "Lambeth", `synthetic-${i}`),
    lat: 51.3 + (i % 40) * 0.01,
    lng: -0.5 + (i % 80) * 0.01,
  }));

  it("takes under 100 ms on average over 20 runs", () => {
    const runs: number = 20;
    const started: number = performance.now();
    for (let run: number = 0; run < runs; run += 1) {
      searchCourts(SYNTHETIC, "synth park");
      sortByDistance(SYNTHETIC, { lat: 51.5, lng: -0.1 });
    }
    const average: number = (performance.now() - started) / runs;
    expect(average).toBeLessThan(100);
  });

  it("still returns every synthetic court that matches", () => {
    expect(searchCourts(SYNTHETIC, "synth park")).toHaveLength(500);
    expect(searchCourts(SYNTHETIC, "hackney")).toHaveLength(250);
  });
});

describe("searchCourts edge cases", () => {
  it("returns every court, in input order, for a query with no searchable words", () => {
    const input: CourtView[] = [court("Zed Park"), court("Alpha Park")];
    expect(names(searchCourts(input, "  ...  "))).toEqual(["Zed Park", "Alpha Park"]);
    expect(names(searchCourts(input, ""))).toEqual(["Zed Park", "Alpha Park"]);
  });

  it("keeps both courts when two matches share the same name", () => {
    const input: CourtView[] = [court("Park Courts", "Islington", "a"), court("Park Courts", "Islington", "b")];
    const result: readonly CourtView[] = searchCourts(input, "park");
    expect(result.map((c: CourtView) => c.id).sort()).toEqual(["a", "b"]);
  });
});
