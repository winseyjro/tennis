// Feature: 03-domain-model, Property 17: Composed emails list every slot and escape user text.
//
// The oracle is independent of EmailComposer: its own escape table, weekday table (from Date.UTC on the raw date
// string) and price formatting (string slicing on the pence digits). It checks what R21.3 and R21.5 require and the
// order R21.2 asks for, without pinning wording, which S06 owns: each part is cut into one segment per slot at the
// slot's date, and each segment must hold that slot's pieces. Hostile strings for the name, display names and URL
// paths contain no digits, so the only `YYYY-MM-DD` runs in a part are slot dates and the cut is unambiguous.
import * as fc from "fast-check";

import type { OutgoingEmail } from "../../../../src/application/ports/EmailSender";
import { EmailComposer } from "../../../../src/application/services/EmailComposer";
import type { Court } from "../../../../src/domain/courts/Court";
import { CourtCatalogue } from "../../../../src/domain/courts/CourtCatalogue";
import { CourtId } from "../../../../src/domain/courts/CourtId";
import { DayTimeWindow } from "../../../../src/domain/preferences/DayTimeWindow";
import { Preferences } from "../../../../src/domain/preferences/Preferences";
import { LondonDate } from "../../../../src/domain/shared/LondonDate";
import { UserId } from "../../../../src/domain/shared/UserId";
import { CourtSlot } from "../../../../src/domain/slots/CourtSlot";
import { SlotId } from "../../../../src/domain/slots/SlotId";
import { COURT_ID_POOL, londonDateStringArb, startTimeArb, uuidArb } from "../../domain/arbitraries";

const RUNS = 100;

// ---------------------------------------------------------------------------------------------------------------
// Generators
// ---------------------------------------------------------------------------------------------------------------

// Fragments weighted towards the five HTML specials and markup that would do harm unescaped. Entity-like text
// (`&amp;`, `&#39;`) is in the pool so a composer that skips escaping because a value "looks escaped" is caught. No
// digits (see the header) and no newline, so a value can't break a text line.
const HOSTILE_FRAGMENTS: readonly string[] = [
  "<",
  ">",
  "&",
  '"',
  "'",
  "<script>",
  "</div>",
  "<img src=x onerror='x'>",
  "&amp;",
  "&#x;",
  "&lt",
  "a",
  "Zoë",
  " ",
  "🎾",
];
const hostileArb: fc.Arbitrary<string> = fc
  .array(fc.constantFrom(...HOSTILE_FRAGMENTS), { minLength: 1, maxLength: 6 })
  .map((parts: string[]): string => parts.join(""));

// Preferences requires a name with 1-256 characters after trimming.
const nameArb: fc.Arbitrary<string | undefined> = fc.option(
  hostileArb.filter((name: string): boolean => name.trim().length > 0),
  { nil: undefined },
);

// Each pool court is either in the catalogue under a hostile display name or missing from it, so the court-ID
// fallback (R21.2) comes up too.
const displayNamesArb: fc.Arbitrary<ReadonlyMap<string, string>> = fc
  .tuple(...COURT_ID_POOL.map(() => fc.option(hostileArb, { nil: undefined })))
  .map((names: (string | undefined)[]): ReadonlyMap<string, string> => {
    const byId: Map<string, string> = new Map<string, string>();
    names.forEach((name: string | undefined, index: number) => {
      if (name !== undefined) {
        byId.set(COURT_ID_POOL[index] as string, name);
      }
    });
    return byId;
  });

interface SlotLiteral {
  readonly courtId: string;
  readonly date: string;
  readonly startTime: string;
  readonly spaces: number;
  readonly costPence: number;
  /** A hostile path; the URL adds a host and a per-slot token. */
  readonly path: string;
}

const slotLiteralArb: fc.Arbitrary<SlotLiteral> = fc.record({
  courtId: fc.constantFrom(...COURT_ID_POOL),
  // A small date pool mixed in, so several slots share a court-day and the time order matters.
  date: fc.oneof(londonDateStringArb, fc.constantFrom("2026-12-27", "2027-01-02")),
  startTime: startTimeArb,
  spaces: fc.integer({ min: 0, max: 12 }),
  costPence: fc.oneof(fc.constantFrom(0, 5, 99, 100, 1285), fc.integer({ min: 0, max: 250_000 })),
  path: hostileArb,
});

// Distinct SlotIds: the composer receives a matching set, which never repeats a slot.
const slotLiteralsArb: fc.Arbitrary<SlotLiteral[]> = fc.uniqueArray(slotLiteralArb, {
  minLength: 1,
  maxLength: 8,
  selector: (slot: SlotLiteral): string => `${slot.courtId}#${slot.date}#${slot.startTime}`,
});

const emailArb: fc.Arbitrary<string> = fc.constantFrom("alex@example.com", "o'brien+<x>@example.co.uk");

// ---------------------------------------------------------------------------------------------------------------
// Oracle helpers
// ---------------------------------------------------------------------------------------------------------------

const ESCAPES: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/** Character by character, so it can't double-escape or depend on replace order. */
function oracleEscape(raw: string): string {
  return [...raw].map((ch: string): string => ESCAPES[ch] ?? ch).join("");
}

const WEEKDAY_NAMES: readonly string[] = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function weekdayOf(isoDate: string): string {
  const [year, month, day] = isoDate.split("-").map(Number) as [number, number, number];
  return WEEKDAY_NAMES[new Date(Date.UTC(year, month - 1, day)).getUTCDay()] as string;
}

/** £x.yy by slicing the decimal digits: 5 → "005" → £0.05, 1285 → £12.85. */
function priceOf(costPence: number): string {
  const digits: string = String(costPence).padStart(3, "0");
  return `£${digits.slice(0, -2)}.${digits.slice(-2)}`;
}

function regexEscape(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
}

// `k<index>z`: no generated value has digits, and `k1z` isn't a substring of `k12z`, so a URL is found only in its
// own slot's segment.
function urlOf(slot: SlotLiteral, index: number): string {
  return `https://bookings.example/${slot.path}/k${index}z`;
}

function benignUrlOf(index: number): string {
  return `https://bookings.example/benign/k${index}z`;
}

function court(id: string, displayName: string): Court {
  return {
    id: CourtId.of(id),
    displayName,
    venue: { system: "better", venueSlug: "test-venue", activitySlug: id },
    daysAhead: 6,
    location: { lat: 51.5, lng: -0.1 },
    area: "Islington",
    courtCount: 1,
  };
}

function catalogueOf(displayNames: ReadonlyMap<string, string>): CourtCatalogue {
  return new CourtCatalogue([...displayNames].map(([id, name]: [string, string]): Court => court(id, name)));
}

function recipientOf(userId: string, email: string, name: string | undefined): Preferences {
  return Preferences.restore({
    userId: UserId.of(userId),
    email,
    name,
    courts: [CourtId.of("highbury-tennis")],
    windows: [DayTimeWindow.of({ day: 0, hourStart: 0, hourEnd: 24 })],
    active: true,
  });
}

function slotsOf(literals: readonly SlotLiteral[], url: (slot: SlotLiteral, index: number) => string): CourtSlot[] {
  return literals.map(
    (slot: SlotLiteral, index: number): CourtSlot =>
      CourtSlot.create({
        id: SlotId.of(CourtId.of(slot.courtId), LondonDate.parse(slot.date), slot.startTime),
        isOpen: true,
        spaces: slot.spaces,
        costPence: slot.costPence,
        bookingUrl: url(slot, index),
      }),
  );
}

type Render = (raw: string) => string;
const RAW: Render = (raw: string): string => raw;

interface Case {
  readonly userId: string;
  readonly email: string;
  readonly name: string | undefined;
  readonly displayNames: ReadonlyMap<string, string>;
  readonly slots: readonly SlotLiteral[];
}

const caseArb: fc.Arbitrary<Case> = fc.record({
  userId: uuidArb,
  email: emailArb,
  name: nameArb,
  displayNames: displayNamesArb,
  slots: slotLiteralsArb,
});

/**
 * Checks one part (text or HTML) against the slots: exactly one slot line per slot, each segment holding its slot's
 * weekday, date, start time, price, spaces and URL (rendered raw or escaped), each court's slots contiguous and in
 * date then start-time order, and each court's label (rendered) between the previous slot and the court's first slot.
 */
function checkPart(part: string, c: Case, render: Render): void {
  const dateMatches: RegExpMatchArray[] = [...part.matchAll(/\d{4}-\d{2}-\d{2}/g)];
  expect(dateMatches).toHaveLength(c.slots.length);

  const urls: string[] = c.slots.map((slot: SlotLiteral, index: number): string => render(urlOf(slot, index)));
  const order: number[] = [];
  let previousUrlEnd: number = 0;
  let previousCourt: string | undefined;
  const finishedCourts: Set<string> = new Set<string>();

  dateMatches.forEach((match: RegExpMatchArray, i: number) => {
    const start: number = match.index as number;
    const end: number = i + 1 < dateMatches.length ? (dateMatches[i + 1]?.index as number) : part.length;
    const segment: string = part.slice(start, end);

    // The segment belongs to the one slot whose URL it holds.
    const owners: number[] = urls.flatMap((url: string, index: number): number[] => (segment.includes(url) ? [index] : []));
    expect(owners).toHaveLength(1);
    const index: number = owners[0] as number;
    const slot: SlotLiteral = c.slots[index] as SlotLiteral;
    order.push(index);

    expect(match[0]).toBe(slot.date);
    // Start time on the same line or text node as the date.
    expect(segment).toMatch(new RegExp(`^${regexEscape(slot.date)}[^\\n<]*${regexEscape(slot.startTime)}`));
    // Weekday on the same line or text node, before the date.
    const linePrefix: string = part.slice(0, start).split(/[\n>]/).pop() as string;
    expect(linePrefix).toMatch(new RegExp(`\\b${weekdayOf(slot.date)}\\b`));
    expect(segment).toContain(priceOf(slot.costPence));
    expect(segment).toMatch(new RegExp(`(?:^|\\D)${slot.spaces} space`));

    // Grouping: a court's slots are contiguous, and its label comes after the previous slot's URL and before its
    // first slot line.
    if (slot.courtId !== previousCourt) {
      expect(finishedCourts.has(slot.courtId)).toBe(false);
      if (previousCourt !== undefined) {
        finishedCourts.add(previousCourt);
      }
      const label: string = c.displayNames.get(slot.courtId) ?? slot.courtId;
      expect(part.slice(previousUrlEnd, start)).toContain(render(label));
    } else {
      const before: SlotLiteral = c.slots[order[order.length - 2] as number] as SlotLiteral;
      expect(`${before.date}#${before.startTime}` < `${slot.date}#${slot.startTime}`).toBe(true);
    }
    previousCourt = slot.courtId;
    previousUrlEnd = start + segment.indexOf(urls[index] as string) + (urls[index] as string).length;
  });

  // Every slot listed once.
  expect([...order].sort((a: number, b: number) => a - b)).toEqual(c.slots.map((_: SlotLiteral, i: number) => i));
}

function countOf(part: string, ch: string): number {
  return part.split(ch).length - 1;
}

describe("Feature: 03-domain-model, Property 17: Composed emails list every slot and escape user text", () => {
  // **Validates: Requirements 21.3, 21.5**
  it("lists every slot under its court in both parts, escaping every interpolated value in HTML only", async () => {
    await fc.assert(
      fc.property(caseArb, (c: Case) => {
        const slots: CourtSlot[] = slotsOf(c.slots, urlOf);
        const callerCopy: CourtSlot[] = [...slots];
        const email: OutgoingEmail = new EmailComposer(catalogueOf(c.displayNames), "https://dev.courtping.net").compose(
          recipientOf(c.userId, c.email, c.name),
          slots,
        );

        expect(email.to).toBe(c.email);
        const n: number = c.slots.length;
        expect(email.subject).toBe(n === 1 ? "🎾 1 tennis court available!" : `🎾 ${n} tennis courts available!`);

        // R21.4 with hostile names: raw in text, escaped in HTML.
        if (c.name === undefined) {
          expect(email.text).toContain("Hi,");
          expect(email.html).toContain("Hi,");
          expect(email.text).not.toContain("undefined");
        } else {
          expect(email.text).toContain(`Hi ${c.name},`);
          expect(email.html).toContain(`Hi ${oracleEscape(c.name)},`);
        }

        checkPart(email.text, c, RAW);
        checkPart(email.html, c, oracleEscape);

        // The caller's list keeps its order (the legacy composer sorted it in place).
        expect(slots).toHaveLength(callerCopy.length);
        slots.forEach((slot: CourtSlot, i: number) => expect(slot).toBe(callerCopy[i]));
      }),
      { numRuns: RUNS },
    );
  });

  // **Validates: Requirements 21.5**
  it("adds no raw <, >, \" or ' to the HTML from inputs, and every & starts an entity", async () => {
    await fc.assert(
      fc.property(caseArb, (c: Case) => {
        const hostile: string = new EmailComposer(catalogueOf(c.displayNames), "https://dev.courtping.net").compose(
          recipientOf(c.userId, c.email, c.name),
          slotsOf(c.slots, urlOf),
        ).html;
        // The same email with every user and court string replaced by plain letters: the markup the template adds.
        const benignNames: Map<string, string> = new Map<string, string>(
          [...c.displayNames.keys()].map((id: string): [string, string] => [id, "Court"]),
        );
        const benign: string = new EmailComposer(catalogueOf(benignNames), "https://dev.courtping.net").compose(
          recipientOf(c.userId, c.email, c.name === undefined ? undefined : "Pat"),
          slotsOf(c.slots, (_: SlotLiteral, index: number) => benignUrlOf(index)),
        ).html;

        for (const ch of ["<", ">", '"', "'"]) {
          expect(countOf(hostile, ch)).toBe(countOf(benign, ch));
        }
        // An `&` not followed by one of the escapes would be a raw input `&` (or an input entity passed through).
        expect(hostile.replace(/&(?:amp|lt|gt|quot|#39);/g, "")).not.toContain("&");
        // Only the tags themselves: an escaped `onerror=` is harmless text, and a raw quote that could open an
        // attribute is already caught by the count above.
        expect(hostile).not.toMatch(/<script|<img/i);
      }),
      { numRuns: RUNS },
    );
  });
});
