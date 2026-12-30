// Feature: 03-domain-model, Property 7: Key formats round trip
// **Validates: Requirements 2.2, 4.2, 4.3, 4.5**
//
// CourtDayHour strings become CourtSubscription keys and SlotId strings become NotificationHistory slotIds (S04), so
// the string is the identity: two values sharing one string would merge two rows, and two strings for one value would
// split one. The oracle builds the expected string from the raw parts with a template literal and checks the shape
// with its own regexes, rather than calling toString() to predict toString(). Court IDs are 1–3 characters from a
// tiny alphabet, so different IDs that differ by one character or a hyphen come up often.
// fast-check 5 has no default export; the root Jest config transpiles it to CommonJS, so use the namespace import.
import * as fc from "fast-check";

import { CourtId } from "../../../../src/domain/courts/CourtId";
import { CourtDayHour } from "../../../../src/domain/preferences/CourtDayHour";
import { ValidationError } from "../../../../src/domain/shared/errors";
import { LondonDate } from "../../../../src/domain/shared/LondonDate";
import { SlotId } from "../../../../src/domain/slots/SlotId";
import { COURT_ID_POOL, londonDateStringArb, startTimeArb } from "../arbitraries";

const RUNS = 100;

// Short IDs over "a", "b", "1" and "-" collide or nearly collide often ("a", "a-", "a-1", "-a"); the shared pool keeps
// realistic IDs in play.
const shortCourtIdArb: fc.Arbitrary<string> = fc.oneof(
  { arbitrary: fc.stringMatching(/^[ab1-]{1,3}$/), weight: 3 },
  { arbitrary: fc.constantFrom(...COURT_ID_POOL), weight: 1 },
);

interface KeyParts {
  readonly court: string;
  readonly day: number;
  readonly hour: number;
}

const keyPartsArb: fc.Arbitrary<KeyParts> = fc.record({
  court: shortCourtIdArb,
  day: fc.integer({ min: 0, max: 6 }),
  hour: fc.integer({ min: 0, max: 23 }),
});

interface SlotParts {
  readonly court: string;
  readonly date: string;
  readonly startTime: string;
}

// Dates from a short list as well as the shared range, so two slots on the same date come up.
const slotPartsArb: fc.Arbitrary<SlotParts> = fc.record({
  court: shortCourtIdArb,
  date: fc.oneof(londonDateStringArb, fc.constantFrom("2026-12-27", "2026-12-28")),
  startTime: fc.oneof(startTimeArb, fc.constantFrom("10:00", "10:30")),
});

/**
 * A pair where the second keeps or replaces each part of the first independently, so equal pairs and pairs that
 * differ in exactly one part both come up, instead of almost always differing everywhere.
 */
function nearPairArb<T extends object>(partsArb: fc.Arbitrary<T>): fc.Arbitrary<readonly [T, T]> {
  return fc
    .tuple(partsArb, partsArb, fc.array(fc.boolean(), { minLength: 3, maxLength: 3 }))
    .map(([first, other, keep]: [T, T, boolean[]]): readonly [T, T] => {
      const keys: (keyof T)[] = Object.keys(first) as (keyof T)[];
      const second: T = { ...first };
      keys.forEach((key: keyof T, i: number): void => {
        if (keep[i] !== true) {
          second[key] = other[key];
        }
      });
      return [first, second];
    });
}

function keyOf(parts: KeyParts): CourtDayHour {
  return CourtDayHour.of(CourtId.of(parts.court), parts.day, parts.hour);
}

function slotOf(parts: SlotParts): SlotId {
  return SlotId.of(CourtId.of(parts.court), LondonDate.parse(parts.date), parts.startTime);
}

// R4.2 shape, written independently of CourtDayHour's own regexes: day 0–6 and hour 0–23 in decimal with no leading
// zero.
const KEY_SHAPE: RegExp = /^([a-z0-9-]{1,64})#([0-6])#(0|[1-9]|1[0-9]|2[0-3])$/;
const SLOT_SHAPE: RegExp = /^([a-z0-9-]{1,64})#(\d{4}-\d{2}-\d{2})#(\d{2}:\d{2})$/;

/** Spellings that are near a canonical key part but not it: leading zeros, signs, exponents, spaces, out of range. */
const nearNumberArb: fc.Arbitrary<string> = fc.oneof(
  fc.integer({ min: 0, max: 30 }).map(String),
  fc.constantFrom("00", "01", "09", "010", "+1", "-0", "1e1", " 1", "1 ", "1.0", "0x1", "", "７"),
);

describe("Feature: 03-domain-model, Property 7: Key formats round trip", () => {
  it("R4.2 / R4.3 CourtDayHour.toString is <court>#<day>#<hour> without leading zeros, and parse gives the key back", async () => {
    await fc.assert(
      fc.property(keyPartsArb, (parts: KeyParts): void => {
        const key: CourtDayHour = keyOf(parts);
        const text: string = key.toString();

        expect(text).toBe(`${parts.court}#${parts.day}#${parts.hour}`);
        expect(KEY_SHAPE.test(text)).toBe(true);

        const parsed: CourtDayHour = CourtDayHour.parse(text);
        expect(parsed.equals(key)).toBe(true);
        expect([parsed.courtId.toString(), parsed.day, parsed.hour]).toEqual([parts.court, parts.day, parts.hour]);
      }),
      { numRuns: RUNS },
    );
  });

  it("R4.3 / R4.5 two keys share a string exactly when their parts are equal, and equals agrees", async () => {
    await fc.assert(
      fc.property(nearPairArb(keyPartsArb), ([a, b]: readonly [KeyParts, KeyParts]): void => {
        const sameParts: boolean = a.court === b.court && a.day === b.day && a.hour === b.hour;
        expect(keyOf(a).toString() === keyOf(b).toString()).toBe(sameParts);
        expect(keyOf(a).equals(keyOf(b))).toBe(sameParts);
      }),
      { numRuns: RUNS },
    );
  });

  it("R4.3 CourtDayHour.parse accepts only the canonical spelling, so no key has a second string", async () => {
    await fc.assert(
      fc.property(shortCourtIdArb, nearNumberArb, nearNumberArb, (court: string, day: string, hour: string): void => {
        const text: string = `${court}#${day}#${hour}`;
        const match: RegExpExecArray | null = KEY_SHAPE.exec(text);
        if (match === null) {
          expect(() => CourtDayHour.parse(text)).toThrow(ValidationError);
        } else {
          // Accepted strings are exactly the ones toString writes.
          expect(CourtDayHour.parse(text).toString()).toBe(text);
        }
      }),
      { numRuns: RUNS },
    );
  });

  it("R2.2 SlotId.toString is <court>#<YYYY-MM-DD>#<HH:mm>, and parse gives the slot back", async () => {
    await fc.assert(
      fc.property(slotPartsArb, (parts: SlotParts): void => {
        const slotId: SlotId = slotOf(parts);
        const text: string = slotId.toString();

        expect(text).toBe(`${parts.court}#${parts.date}#${parts.startTime}`);
        expect(SLOT_SHAPE.test(text)).toBe(true);

        const parsed: SlotId = SlotId.parse(text);
        expect(parsed.equals(slotId)).toBe(true);
        expect([parsed.courtId.toString(), parsed.date.toString(), parsed.startTime]).toEqual([
          parts.court,
          parts.date,
          parts.startTime,
        ]);
      }),
      { numRuns: RUNS },
    );
  });

  it("R2.2 two slot IDs share a string exactly when their parts are equal, and equals agrees", async () => {
    await fc.assert(
      fc.property(nearPairArb(slotPartsArb), ([a, b]: readonly [SlotParts, SlotParts]): void => {
        const sameParts: boolean = a.court === b.court && a.date === b.date && a.startTime === b.startTime;
        expect(slotOf(a).toString() === slotOf(b).toString()).toBe(sameParts);
        expect(slotOf(a).equals(slotOf(b))).toBe(sameParts);
      }),
      { numRuns: RUNS },
    );
  });

  it("R2.2 SlotId.parse accepts only the canonical spelling, so no slot has a second string", async () => {
    // Near-miss dates and times: unpadded or over-padded parts, impossible calendar dates, 24:00 and :60.
    const nearDateArb: fc.Arbitrary<string> = fc.oneof(
      londonDateStringArb,
      fc.stringMatching(/^\d{3,5}-\d{1,3}-\d{1,3}$/),
      fc.constantFrom("2026-02-29", "2028-02-29", "2026-02-30", "2026-13-01", "2026-00-10", "2026-12-32"),
    );
    const nearTimeArb: fc.Arbitrary<string> = fc.oneof(
      startTimeArb,
      fc.stringMatching(/^\d{1,3}:\d{1,3}$/),
      fc.constantFrom("24:00", "23:60", "9:00", "09:0", "10:30 ", ""),
    );
    await fc.assert(
      fc.property(shortCourtIdArb, nearDateArb, nearTimeArb, (court: string, date: string, time: string): void => {
        const text: string = `${court}#${date}#${time}`;
        let parsed: SlotId | undefined;
        try {
          parsed = SlotId.parse(text);
        } catch (error: unknown) {
          expect(error).toBeInstanceOf(ValidationError);
        }
        if (parsed !== undefined) {
          // Accepted strings are exactly the ones toString writes, with a real calendar date and a 00:00–23:59 time.
          expect(parsed.toString()).toBe(text);
          const shape: RegExpExecArray | null = SLOT_SHAPE.exec(text);
          expect(shape).not.toBeNull();
          const [, , isoDate = "", hhmm = ""] = shape ?? [];
          const [year, month, day] = isoDate.split("-").map(Number) as [number, number, number];
          // setUTCFullYear, not Date.UTC: Date.UTC maps years 0–99 to 1900–1999.
          const calendar: Date = new Date(0);
          calendar.setUTCFullYear(year, month - 1, day);
          expect(calendar.toISOString().slice(0, 10)).toBe(isoDate);
          const [hh, mm] = hhmm.split(":").map(Number) as [number, number];
          expect(hh <= 23 && mm <= 59).toBe(true);
        }
      }),
      { numRuns: RUNS },
    );
  });
});
