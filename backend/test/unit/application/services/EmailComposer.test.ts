// Structural and escaping tests for EmailComposer (D20). They pin what R21 requires and the legacy layout's order
// on each slot line (weekday, date, start time, then the details), not the wording around it: S06 owns the final
// wording and adds the golden-file test. The catalogue and courts are local, so the tests don't change meaning when
// S05 adds courts to COURTS.
import { execFileSync } from "node:child_process";
import path from "node:path";

import { EmailComposer } from "../../../../src/application/services/EmailComposer";
import type { Court } from "../../../../src/domain/courts/Court";
import { CourtCatalogue } from "../../../../src/domain/courts/CourtCatalogue";
import { CourtId } from "../../../../src/domain/courts/CourtId";
import { DayTimeWindow } from "../../../../src/domain/preferences/DayTimeWindow";
import { Preferences } from "../../../../src/domain/preferences/Preferences";
import { ValidationError } from "../../../../src/domain/shared/errors";
import { LondonDate } from "../../../../src/domain/shared/LondonDate";
import { UserId } from "../../../../src/domain/shared/UserId";
import { CourtSlot } from "../../../../src/domain/slots/CourtSlot";
import { SlotId } from "../../../../src/domain/slots/SlotId";
import { composeFixtureEmail, type FixtureEmail } from "./emailComposerFixture";
// Type-only, so the runner's top-level code doesn't run in this process.
import type { FixtureRun } from "./printFixtureEmail";

// Typed from the composer itself rather than the EmailSender port, which task 8.2 adds in parallel.
type ComposedEmail = ReturnType<EmailComposer["compose"]>;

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

// Display names that appear nowhere else in an email (not in URLs, not in each other), so a header can be found by
// its position.
const HIGHBURY: Court = court("highbury-tennis", "Highbury Fields");
const OUTDOOR: Court = court("tennis-court-outdoor", "Islington Tennis Centre Outdoor");
// Not in the catalogue: a court removed after the user saved it (design Error Handling), shown by its ID (R21.2).
const REMOVED_ID: string = "removed-court";
const CATALOGUE: CourtCatalogue = new CourtCatalogue([HIGHBURY, OUTDOOR]);

const USER: UserId = UserId.of("8c1f2e9a-3b4d-4a6e-9f10-2d7c5b8e1a23");
const EMAIL: string = "alex@example.com";

function recipient(name: string | undefined, email: string = EMAIL): Preferences {
  return Preferences.restore({
    userId: USER,
    email,
    name,
    courts: [HIGHBURY.id],
    windows: [DayTimeWindow.of({ day: 0, hourStart: 0, hourEnd: 24 })],
    active: true,
  });
}

interface SlotOptions {
  readonly costPence?: number;
  readonly spaces?: number;
  readonly bookingUrl?: string;
}

let urlCounter: number = 0;

/** An open slot. Each gets its own booking URL by default, with an `&` in it so every test exercises escaping. */
function slot(courtId: string, date: string, startTime: string, options: SlotOptions = {}): CourtSlot {
  urlCounter += 1;
  return CourtSlot.create({
    id: SlotId.of(CourtId.of(courtId), LondonDate.parse(date), startTime),
    isOpen: true,
    spaces: options.spaces ?? 2,
    costPence: options.costPence ?? 1285,
    bookingUrl: options.bookingUrl ?? `https://bookings.example/s/${urlCounter}?ref=email&n=${urlCounter}`,
  });
}

// The recipient is a Preferences rather than a name with a default, so a test can pass one without a name.
function compose(slots: readonly CourtSlot[], to: Preferences = recipient("Alex")): ComposedEmail {
  return new EmailComposer(CATALOGUE, "https://dev.courtping.net").compose(to, slots);
}

function regexEscape(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
}

// Any of the usual entity spellings is accepted, so the tests don't fix which one the composer uses.
const ENTITIES: Readonly<Record<string, string>> = {
  "<": "(?:&lt;|&#0*60;|&#x0*3c;)",
  ">": "(?:&gt;|&#0*62;|&#x0*3e;)",
  "&": "(?:&amp;|&#0*38;|&#x0*26;)",
  '"': "(?:&quot;|&#0*34;|&#x0*22;)",
  "'": "(?:&apos;|&#0*39;|&#x0*27;)",
};

/**
 * A pattern for `raw` escaped exactly once: each of < > & " ' as an entity, everything else as itself. A raw
 * character or a double escape (`&amp;amp;`) doesn't match.
 */
function escapedOnce(raw: string): RegExp {
  const pattern: string = [...raw].map((ch: string) => ENTITIES[ch] ?? regexEscape(ch)).join("");
  return new RegExp(pattern, "i");
}

function htmlEscapeForExpectation(raw: string): string {
  return raw.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// Fixed English short names, as the legacy email printed them ("Sun 2026-12-27 at 10:00"), indexed by DayOfWeek.
const WEEKDAYS: readonly string[] = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/**
 * A slot's line: the weekday, then the date, then the start time, within one line of text or one HTML text node.
 * `[^\n<]` keeps the three in the same line or node without fixing the punctuation between them.
 */
function slotLine(weekday: string, date: string, startTime: string): RegExp {
  return new RegExp(`\\b${weekday}\\b[^\\n<]*${regexEscape(date)}[^\\n<]*${regexEscape(startTime)}`, "g");
}

// Any slot line's date and start time, used to cut a part into one segment per slot. The fixtures keep dates and
// HH:mm times out of URLs, names and prices, so only slot lines match.
const ANY_SLOT_LINE: RegExp = /(\d{4}-\d{2}-\d{2})[^\n<]*?(\d{2}:\d{2})/g;

interface SlotAnchor {
  readonly index: number;
  readonly end: number;
  readonly key: string; // "YYYY-MM-DD HH:mm"
}

function anchors(part: string): SlotAnchor[] {
  return [...part.matchAll(ANY_SLOT_LINE)].map((match: RegExpMatchArray) => ({
    index: match.index ?? 0,
    end: (match.index ?? 0) + match[0].length,
    key: `${match[1]} ${match[2]}`,
  }));
}

/**
 * Everything after a slot's line up to the next slot's line: where the legacy layout puts the price, the spaces and
 * the booking link. Fails the test if the line isn't there exactly once.
 */
function detailsAfter(part: string, weekday: string, date: string, startTime: string): string {
  const lines: RegExpMatchArray[] = [...part.matchAll(slotLine(weekday, date, startTime))];
  expect(lines).toHaveLength(1);
  const end: number = (lines[0]?.index ?? 0) + (lines[0]?.[0].length ?? 0);
  const next: SlotAnchor | undefined = anchors(part).find((anchor: SlotAnchor) => anchor.index >= end);
  return part.slice(end, next?.index ?? part.length);
}

function parts(email: ComposedEmail): readonly (readonly [label: string, part: string])[] {
  return [
    ["text", email.text],
    ["html", email.html],
  ];
}

describe("R21.1 compose addresses the recipient and counts the slots in the subject", () => {
  it("sends to the recipient's email, with the singular subject for one slot", () => {
    const email: ComposedEmail = new EmailComposer(CATALOGUE, "https://dev.courtping.net").compose(recipient("Alex", "sam.lee+tennis@example.org"), [
      slot(HIGHBURY.id.value, "2026-12-27", "10:00"),
    ]);

    expect(email.to).toBe("sam.lee+tennis@example.org");
    expect(email.subject).toBe("🎾 1 tennis court available!");
  });

  it("uses the plural subject with the number of slots, counted across courts", () => {
    const email: ComposedEmail = compose([
      slot(HIGHBURY.id.value, "2026-12-27", "10:00"),
      slot(HIGHBURY.id.value, "2026-12-27", "11:00"),
      slot(OUTDOOR.id.value, "2026-12-28", "07:00"),
    ]);

    expect(email.to).toBe(EMAIL);
    expect(email.subject).toBe("🎾 3 tennis courts available!");
  });
});

describe("R21.2 compose groups slots by court, under the display name or the court ID, by date then start time", () => {
  // Shuffled on purpose: across months and years, early and late times, the same date and time on two courts.
  const SLOTS: readonly CourtSlot[] = [
    slot(OUTDOOR.id.value, "2027-01-02", "09:00"),
    slot(HIGHBURY.id.value, "2026-12-31", "18:00"),
    slot(REMOVED_ID, "2026-12-29", "12:00"),
    slot(HIGHBURY.id.value, "2026-12-27", "10:00"),
    slot(OUTDOOR.id.value, "2026-12-27", "10:00"),
    slot(HIGHBURY.id.value, "2027-01-01", "07:00"),
    slot(HIGHBURY.id.value, "2026-12-31", "07:30"),
    slot(OUTDOOR.id.value, "2026-12-27", "09:30"),
  ];

  const EXPECTED: Readonly<Record<string, readonly string[]>> = {
    [HIGHBURY.displayName]: ["2026-12-27 10:00", "2026-12-31 07:30", "2026-12-31 18:00", "2027-01-01 07:00"],
    [OUTDOOR.displayName]: ["2026-12-27 09:30", "2026-12-27 10:00", "2027-01-02 09:00"],
    [REMOVED_ID]: ["2026-12-29 12:00"],
  };

  it.each(["text", "html"] as const)(
    "lists each court's slots together under its header, in date then start-time order (%s)",
    (label: "text" | "html") => {
      const part: string = compose(SLOTS)[label];
      const headers: { readonly name: string; readonly index: number }[] = Object.keys(EXPECTED).map(
        (name: string) => ({ name, index: part.indexOf(name) }),
      );
      for (const header of headers) {
        expect(header.index).toBeGreaterThanOrEqual(0);
        // One header per court: a second one would split the group.
        expect(part.indexOf(header.name, header.index + 1)).toBe(-1);
      }

      // Each slot line belongs to the nearest header before it.
      const runs: { name: string; keys: string[] }[] = [];
      for (const anchor of anchors(part)) {
        const owner: string | undefined = headers
          .filter((header: { readonly index: number }) => header.index < anchor.index)
          .sort((a: { readonly index: number }, b: { readonly index: number }) => b.index - a.index)[0]?.name;
        expect(owner).toBeDefined();
        const last: { name: string; keys: string[] } | undefined = runs[runs.length - 1];
        if (last !== undefined && last.name === owner) {
          last.keys.push(anchor.key);
        } else {
          runs.push({ name: owner ?? "", keys: [anchor.key] });
        }
      }

      // One run per court means the groups are contiguous. The order of the courts isn't part of R21.2, so it is
      // compared as a map; S06's golden file can fix it.
      expect(runs).toHaveLength(3);
      expect(Object.fromEntries(runs.map((run: { name: string; keys: string[] }) => [run.name, run.keys]))).toEqual(
        EXPECTED,
      );
    },
  );

  it("shows the court ID for a court the catalogue doesn't have, in both parts", () => {
    const email: ComposedEmail = compose([slot(REMOVED_ID, "2026-12-29", "12:00")]);

    expect(email.text).toContain(REMOVED_ID);
    expect(email.html).toContain(REMOVED_ID);
    expect(email.subject).toBe("🎾 1 tennis court available!");
  });

  it("doesn't reorder the caller's slot list", () => {
    // The legacy notifier sorted each court's slots in place; compose is pure (design: EmailComposer).
    const slots: CourtSlot[] = [...SLOTS];

    compose(slots);

    expect(slots).toEqual(SLOTS);
    slots.forEach((value: CourtSlot, index: number) => expect(value).toBe(SLOTS[index]));
  });
});

describe("R21.3 compose lists each slot's weekday, date, start time, price, spaces and booking URL in both parts", () => {
  interface LineCase {
    readonly date: string;
    readonly startTime: string;
    readonly weekday: string;
    readonly costPence: number;
    readonly price: string;
    readonly spaces: number;
    /** "1 space", "2 spaces": the legacy wording, with the singular checked so "1 spaces" fails. */
    readonly spacesText: RegExp;
  }
  function lineCase(
    date: string,
    startTime: string,
    weekday: string,
    costPence: number,
    price: string,
    spaces: number,
  ): LineCase {
    const spacesText: RegExp = new RegExp(`\\b${spaces} ${spaces === 1 ? "space" : "spaces"}\\b`);
    return { date, startTime, weekday, costPence, price, spaces, spacesText };
  }
  // One slot per weekday, Sunday 2026-12-27 to Saturday 2027-01-02, with the R21.3 prices (0, 5 and 1285 pence) and
  // both spaces forms.
  const CASES: readonly LineCase[] = [
    lineCase("2026-12-27", "10:00", "Sun", 0, "£0.00", 1),
    lineCase("2026-12-28", "07:30", "Mon", 5, "£0.05", 2),
    lineCase("2026-12-29", "23:00", "Tue", 1285, "£12.85", 3),
    lineCase("2026-12-30", "00:00", "Wed", 100, "£1.00", 1),
    lineCase("2026-12-31", "12:00", "Thu", 99, "£0.99", 4),
    lineCase("2027-01-01", "18:30", "Fri", 1000, "£10.00", 1),
    lineCase("2027-01-02", "09:00", "Sat", 2050, "£20.50", 12),
  ];
  const URLS: readonly string[] = CASES.map(
    (_case: unknown, index: number) => `https://bookings.example/book/${index + 1}?ref=email&slot=${index + 1}`,
  );
  const SLOTS: readonly CourtSlot[] = CASES.map((c: LineCase, index: number) =>
    slot(HIGHBURY.id.value, c.date, c.startTime, {
      costPence: c.costPence,
      spaces: c.spaces,
      bookingUrl: URLS[index] ?? "",
    }),
  );

  it.each(CASES.map((c: LineCase, index: number) => [c.weekday, c.date, c.startTime, index] as const))(
    "lists %s %s %s with its price, spaces and booking URL in the text part",
    (weekday: string, date: string, startTime: string, index: number) => {
      const c: LineCase | undefined = CASES[index];
      const details: string = detailsAfter(compose(SLOTS).text, weekday, date, startTime);

      expect(details).toMatch(new RegExp(`${regexEscape(c?.price ?? "")}(?!\\d)`));
      expect(details).toMatch(c?.spacesText ?? /never/);
      // Plain text: the URL exactly as stored, unescaped.
      expect(details).toContain(URLS[index]);
    },
  );

  it.each(CASES.map((c: LineCase, index: number) => [c.weekday, c.date, c.startTime, index] as const))(
    "lists %s %s %s with its price, spaces and booking URL in the HTML part",
    (weekday: string, date: string, startTime: string, index: number) => {
      const c: LineCase | undefined = CASES[index];
      const details: string = detailsAfter(compose(SLOTS).html, weekday, date, startTime);

      expect(details).toMatch(new RegExp(`${regexEscape(c?.price ?? "")}(?!\\d)`));
      expect(details).toMatch(c?.spacesText ?? /never/);
      // HTML: the stored URL with its & escaped (R21.5), and never raw.
      expect(details).toMatch(escapedOnce(URLS[index] ?? ""));
      expect(details).not.toContain(URLS[index]);
    },
  );

  it.each(["2026-03-29", "2026-10-25", "2027-03-28", "2027-10-31"])(
    "gives the Clock_Change_Sunday %s the weekday Sun in both parts",
    (date: string) => {
      const email: ComposedEmail = compose([slot(HIGHBURY.id.value, date, "02:00")]);

      for (const [, part] of parts(email)) {
        expect(part).toMatch(slotLine("Sun", date, "02:00"));
      }
    },
  );

  it("uses the weekday names in WEEKDAYS order from Sunday", () => {
    // Guards the fixture: 2026-12-27 is a Sunday (design Confirmed facts), so CASES walk WEEKDAYS in order.
    expect(CASES.map((c: LineCase) => c.weekday)).toEqual(WEEKDAYS);
    expect(LondonDate.parse("2026-12-27").dayOfWeek()).toBe(0);
  });
});

describe("R21.4 compose greets the recipient by name, or with Hi, when there is none", () => {
  const SLOTS: readonly CourtSlot[] = [slot(HIGHBURY.id.value, "2026-12-27", "10:00")];

  it("greets by name in both parts", () => {
    for (const [, part] of parts(compose(SLOTS, recipient("Alex")))) {
      expect(part).toContain("Hi Alex,");
    }
  });

  it("greets with Hi, and no placeholder when there is no name", () => {
    for (const [, part] of parts(compose(SLOTS, recipient(undefined)))) {
      expect(part).toContain("Hi,");
      // The legacy email printed "Hi undefined," for a user without a name.
      expect(part).not.toMatch(/undefined|null|Hi ,/);
    }
  });
});

describe("R21.5 compose HTML-escapes < > & \" ' in every value it puts in the HTML part", () => {
  const HOSTILE_NAME: string = `<script>alert("pwn")</script> & 'Bob'`;
  const HOSTILE_COURT: Court = court("hostile-court", `Tom & Jerry's <b>Court</b> "A"`);
  const HOSTILE_URL: string = `https://bookings.example/book?a=1&b="><img src=x onerror='alert(1)'>&c=<x-evil>`;
  const HOSTILE_CATALOGUE: CourtCatalogue = new CourtCatalogue([HIGHBURY, HOSTILE_COURT]);

  function hostileEmail(): ComposedEmail {
    return new EmailComposer(HOSTILE_CATALOGUE, "https://dev.courtping.net").compose(recipient(HOSTILE_NAME), [
      slot(HOSTILE_COURT.id.value, "2026-12-27", "10:00", { bookingUrl: HOSTILE_URL }),
      slot(HIGHBURY.id.value, "2026-12-28", "11:00"),
    ]);
  }

  it("uses fixtures that hold all five characters", () => {
    for (const value of [HOSTILE_NAME, HOSTILE_COURT.displayName, HOSTILE_URL]) {
      expect([...`<>&"'`].filter((ch: string) => !value.includes(ch))).toEqual([]);
    }
    // CourtSlot accepts the hostile URL: it is a valid https URL, so a provider could return one like it.
    expect(() => slot(HOSTILE_COURT.id.value, "2026-12-27", "10:00", { bookingUrl: HOSTILE_URL })).not.toThrow();
  });

  it("escapes the recipient's name exactly once in the greeting", () => {
    const { html } = hostileEmail();

    expect(html).toMatch(new RegExp(`Hi ${escapedOnce(HOSTILE_NAME).source},`, "i"));
    expect(html).not.toContain(HOSTILE_NAME);
    expect(html).not.toMatch(/<script/i);
  });

  it("escapes a court display name exactly once", () => {
    const { html } = hostileEmail();

    expect(html).toMatch(escapedOnce(HOSTILE_COURT.displayName));
    expect(html).not.toContain(HOSTILE_COURT.displayName);
    expect(html).not.toContain("<b>Court</b>");
  });

  it("escapes a booking URL exactly once, so it can't leave its attribute or add markup", () => {
    const { html } = hostileEmail();

    expect(html).toMatch(escapedOnce(HOSTILE_URL));
    expect(html).not.toContain(HOSTILE_URL);
    expect(html).not.toMatch(/<img|<x-evil|onerror='/i);
    // The plain URL from the ordinary slot is escaped too: & in a query string is the common case.
    expect(html).not.toMatch(/\?ref=email&n=/);
  });

  it("leaves the same values unescaped in the text part", () => {
    const { text } = hostileEmail();

    expect(text).toContain(`Hi ${HOSTILE_NAME},`);
    expect(text).toContain(HOSTILE_COURT.displayName);
    expect(text).toContain(HOSTILE_URL);
    expect(text).not.toContain(htmlEscapeForExpectation(HOSTILE_NAME));
    expect(text).not.toMatch(/&(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);/i);
  });

  it("puts no user text in the subject", () => {
    expect(hostileEmail().subject).toBe("🎾 2 tennis courts available!");
  });
});

describe("R21.6 compose rejects an empty slot list", () => {
  it("throws ValidationError for no slots", () => {
    const composer: EmailComposer = new EmailComposer(CATALOGUE, "https://dev.courtping.net");

    expect(() => composer.compose(recipient("Alex"), [])).toThrow(ValidationError);
  });
});

// S13 R7 (design "EmailComposer", D15, D18): the alerts link and the CourtPing sign-off. The site URL is the
// Notifier's SITE_URL, given to the constructor; the composer appends /alerts.
const SITE_URL: string = "https://dev.courtping.net";
const ALERTS_LINE_TEXT: string = "Change or pause these alerts";

function composeWithSite(
  slots: readonly CourtSlot[],
  siteUrl: string = SITE_URL,
  to: Preferences = recipient("Alex"),
  catalogue: CourtCatalogue = CATALOGUE,
): ComposedEmail {
  return new EmailComposer(catalogue, siteUrl).compose(to, slots);
}

/** The inner HTML of each <p> in the footer <div>, in order. Fails the test if there isn't exactly one footer. */
function footerParagraphs(html: string): string[] {
  const footers: RegExpMatchArray[] = [...html.matchAll(/<div class="footer">([\s\S]*?)<\/div>/g)];
  expect(footers).toHaveLength(1);
  return [...(footers[0]?.[1] ?? "").matchAll(/<p>([\s\S]*?)<\/p>/g)].map((m: RegExpMatchArray) => m[1] ?? "");
}

function occurrences(part: string, needle: string): number {
  return part.split(needle).length - 1;
}

describe("S13 R7.2 the text body has the alerts line between the Book quickly line and the sign-off", () => {
  it.each(["https://dev.courtping.net", "https://courtping.net"])(
    "ends with Book quickly, a blank line, the line for %s/alerts, a blank line and the sign-off",
    (siteUrl: string) => {
      const { text } = composeWithSite([slot(HIGHBURY.id.value, "2026-12-27", "10:00")], siteUrl);
      const footer: string =
        `\n\nBook quickly before they're gone!\n\n${ALERTS_LINE_TEXT}: ${siteUrl}/alerts\n\nThe CourtPing team`;

      expect(text.slice(-footer.length)).toBe(footer);
      expect(occurrences(text, ALERTS_LINE_TEXT)).toBe(1);
    },
  );
});

describe("S13 R7.3 the HTML footer links to the alerts page, with the URL escaped", () => {
  it.each(["https://dev.courtping.net", "https://courtping.net"])(
    "has a paragraph linking to %s/alerts between the Book quickly and sign-off paragraphs",
    (siteUrl: string) => {
      const { html } = composeWithSite([slot(HIGHBURY.id.value, "2026-12-27", "10:00")], siteUrl);
      const paragraphs: string[] = footerParagraphs(html);

      expect(paragraphs).toHaveLength(3);
      expect(paragraphs[0]).toBe("<strong>Book quickly before they&#39;re gone!</strong>");
      expect(paragraphs[1]).toMatch(
        new RegExp(`^<a href="${regexEscape(`${siteUrl}/alerts`)}"[^>]*>${ALERTS_LINE_TEXT}</a>$`),
      );
      expect(paragraphs[2]).toBe("The CourtPing team");
      expect(occurrences(html, ALERTS_LINE_TEXT)).toBe(1);
    },
  );

  it("escapes the site URL exactly once in the href, and leaves it raw in the text part", () => {
    // Not a URL SITE_URL validation would allow, but the composer escapes whatever it is given (R21.5's rule).
    const hostileSite: string = `https://site.example/o'neil&co?x="1"<b>`;
    const email: ComposedEmail = composeWithSite([slot(HIGHBURY.id.value, "2026-12-27", "10:00")], hostileSite);
    const link: string = footerParagraphs(email.html)[1] ?? "";

    expect(link).toMatch(new RegExp(`^<a href="${escapedOnce(`${hostileSite}/alerts`).source}"[^>]*>`, "i"));
    expect(email.html).not.toContain(hostileSite);
    expect(email.html).not.toContain("<b>");
    expect(email.text).toContain(`${ALERTS_LINE_TEXT}: ${hostileSite}/alerts\n`);
  });
});

describe("S13 R7.4 both bodies are signed The CourtPing team", () => {
  it("ends the text body with the line The CourtPing team, with no Best regards", () => {
    const { text } = composeWithSite([slot(HIGHBURY.id.value, "2026-12-27", "10:00")]);

    expect(text.split("\n").pop()).toBe("The CourtPing team");
    expect(occurrences(text, "The CourtPing team")).toBe(1);
    expect(text).not.toContain("Best regards");
  });

  it("ends the HTML footer with the paragraph The CourtPing team, with no Best regards", () => {
    const { html } = composeWithSite([slot(HIGHBURY.id.value, "2026-12-27", "10:00")]);

    expect(footerParagraphs(html).pop()).toBe("The CourtPing team");
    expect(occurrences(html, "The CourtPing team")).toBe(1);
    expect(html).not.toContain("Best regards");
  });
});

// The five cases of EmailComposer.golden.test.ts, rebuilt here because that file's cases aren't exported and
// importing a test file would run its tests. Same display names, recipient and slots (the venue isn't in the email).
const GOLDEN_CATALOGUE: CourtCatalogue = new CourtCatalogue([
  court("highbury-tennis", "Highbury Fields Tennis"),
  court("tennis-court-outdoor", "Islington Outdoor Tennis"),
]);

function goldenRecipient(name: string | undefined): Preferences {
  return Preferences.restore({
    userId: USER,
    email: "alice@example.com",
    name,
    courts: [CourtId.of("tennis-court-outdoor")],
    windows: [DayTimeWindow.of({ day: 2, hourStart: 17, hourEnd: 21 })],
    active: true,
  });
}

function goldenSlot(courtId: string, date: string, startTime: string, costPence: number, spaces: number): CourtSlot {
  return CourtSlot.create({
    id: SlotId.of(CourtId.of(courtId), LondonDate.parse(date), startTime),
    isOpen: true,
    spaces,
    costPence,
    bookingUrl: `https://bookings.better.org.uk/location/islington-tennis-centre/${courtId}/${date}/by-time?ref=a&b`,
  });
}

const GOLDEN_ONE_SLOT: CourtSlot = goldenSlot("tennis-court-outdoor", "2027-01-05", "18:00", 1285, 1);

const GOLDEN_CASES: readonly (readonly [name: string, recipient: Preferences, slots: readonly CourtSlot[], subject: string])[] = [
  ["one-slot", goldenRecipient("Alice"), [GOLDEN_ONE_SLOT], "🎾 1 tennis court available!"],
  [
    "two-courts",
    goldenRecipient("Alice"),
    [
      goldenSlot("tennis-court-outdoor", "2027-01-06", "19:00", 940, 2),
      goldenSlot("highbury-tennis", "2027-01-05", "20:00", 1100, 3),
      goldenSlot("tennis-court-outdoor", "2027-01-05", "18:00", 1285, 1),
    ],
    "🎾 3 tennis courts available!",
  ],
  [
    "dropped-court",
    goldenRecipient("Alice"),
    [goldenSlot("tufnell-park-tennis", "2027-01-05", "18:00", 1285, 1)],
    "🎾 1 tennis court available!",
  ],
  ["no-name", goldenRecipient(undefined), [GOLDEN_ONE_SLOT], "🎾 1 tennis court available!"],
  ["escaped-name", goldenRecipient(`<b>"Tom" & 'Jerry'</b>`), [GOLDEN_ONE_SLOT], "🎾 1 tennis court available!"],
];

function composeGolden(to: Preferences, slots: readonly CourtSlot[]): ComposedEmail {
  return new EmailComposer(GOLDEN_CATALOGUE, SITE_URL).compose(to, slots);
}

describe("S13 R7.5 no golden case names Tennis Court Notifier", () => {
  it.each(GOLDEN_CASES)("%s: not in the subject, the text or the HTML", (_name, to, slots) => {
    const email: ComposedEmail = composeGolden(to, slots);

    for (const part of [email.subject, email.text, email.html]) expect(part).not.toContain("Tennis Court Notifier");
  });
});

// Written from the golden files as they were before S13 (one-slot), so a change to anything above the footer's new
// lines fails here as well as in the golden-file diff. Passes before S13's change too: it guards what must stay.
describe("S13 R7.7 the subject, heading, greeting, summary, slot list and Book quickly line are unchanged", () => {
  it.each(GOLDEN_CASES)("%s keeps its subject", (_name, to, slots, subject) => {
    expect(composeGolden(to, slots).subject).toBe(subject);
  });

  it("one-slot's text is unchanged up to and including the Book quickly line and the blank line after it", () => {
    const before: string =
      "Hi Alice,\n\nWe found 1 available tennis court slot matching your preferences:\n\nIslington Outdoor Tennis:\n" +
      "  Tue 2027-01-05 at 18:00 - £12.85 (1 space)\n" +
      "  Book: https://bookings.better.org.uk/location/islington-tennis-centre/tennis-court-outdoor/2027-01-05/by-time?ref=a&b\n\n" +
      "Book quickly before they're gone!\n\n";
    const { text } = composeGolden(goldenRecipient("Alice"), [GOLDEN_ONE_SLOT]);

    expect(text.slice(0, before.length)).toBe(before);
  });

  it("one-slot's HTML body is unchanged from <body> to the end of the Book quickly paragraph", () => {
    const body: string =
      "      <body>\n" +
      "        <h2>🎾 1 Tennis Court Available!</h2>\n" +
      "        <p>Hi Alice,</p>\n" +
      "        <p>Great news! We found 1 available tennis court slot matching your preferences:</p>\n" +
      '        <div class="court-section"><div class="court-name">📍 Islington Outdoor Tennis</div>\n' +
      '          <div class="slot">\n' +
      '            <div class="slot-time">Tue 2027-01-05 at 18:00</div>\n' +
      '            <div class="slot-details">£12.85 • 1 space available</div>\n' +
      '            <a href="https://bookings.better.org.uk/location/islington-tennis-centre/tennis-court-outdoor/2027-01-05/by-time?ref=a&amp;b" class="book-button">Book Now</a>\n' +
      "          </div>\n" +
      "        </div>\n" +
      '        <div class="footer">\n' +
      "          <p><strong>Book quickly before they&#39;re gone!</strong></p>\n";
    const { html } = composeGolden(goldenRecipient("Alice"), [GOLDEN_ONE_SLOT]);

    expect(html).toContain(body);
  });
});

describe("R21.7 compose gives the same email whatever the process time zone and default locale", () => {
  // Jest gives a test file a copy of process.env, so `process.env.TZ = …` inside a test never reaches the real
  // process and doesn't change its zone. The fixture is therefore composed in child processes started with TZ and
  // the ICU default locale (LC_ALL, LANG) set, through tsx (a root devDependency), and compared with the same
  // fixture composed here. Nothing in this process is changed, so there is nothing to restore.
  const RUNNER: string = path.join(__dirname, "printFixtureEmail.ts");
  const REPO_ROOT: string = path.resolve(__dirname, "../../../../..");
  // UTC+14 with Arabic digits and names, and UTC−11 with Japanese: a weekday taken from an instant at 12:00Z, or
  // from local midnight, lands on the wrong day in one of the two zones (the legacy notifier's toLocaleDateString
  // had the first bug), and locale formatting of a weekday or a price changes its digits or separators.
  const ENVIRONMENTS: readonly (readonly [zone: string, locale: string, bcp47: string])[] = [
    ["Pacific/Kiritimati", "ar_EG.UTF-8", "ar-EG"],
    ["Pacific/Pago_Pago", "ja_JP.UTF-8", "ja-JP"],
  ];

  function runInChild(zone: string, locale: string): FixtureRun {
    const stdout: string = execFileSync(process.execPath, ["--import", "tsx", RUNNER], {
      cwd: REPO_ROOT,
      env: { ...process.env, TZ: zone, LC_ALL: locale, LANG: locale },
      encoding: "utf8",
      timeout: 60_000,
    });
    return JSON.parse(stdout) as FixtureRun;
  }

  it.each(ENVIRONMENTS)(
    "gives the same subject, text and HTML in %s with the default locale %s",
    (zone: string, locale: string, bcp47: string) => {
      const baseline: FixtureEmail = composeFixtureEmail();

      const run: FixtureRun = runInChild(zone, locale);

      // The child really ran in another zone and locale, so equal output isn't a sign that nothing changed.
      expect(run.timeZone).toBe(zone);
      expect(run.locale).toBe(bcp47);
      expect(run.offsetMinutes).not.toBe(new Date(Date.UTC(2026, 11, 27, 12)).getTimezoneOffset());
      expect(run.email).toEqual(baseline);
    },
  );

  it("composes the fixture with the right weekdays and prices here, so equal output means right output", () => {
    const { text } = composeFixtureEmail();

    expect(text).toMatch(slotLine("Sun", "2026-12-27", "00:00"));
    expect(text).toMatch(slotLine("Sat", "2027-01-02", "23:30"));
    expect(text).toMatch(slotLine("Sun", "2026-10-25", "01:30"));
    expect(text).toMatch(slotLine("Mon", "2026-12-28", "12:00"));
    // No thousands separator: £x.yy is pounds, a point and two digits (R21.3).
    expect(text).toContain("£1234.56");
    expect(text).toContain("£12.85");
    expect(text).toContain("£0.05");
    expect(text).toContain("£0.00");
  });
});

// S14 R6 and R7 (design "Email text"): the welcome email.

function composeWelcome(
  slots: readonly CourtSlot[],
  to: Preferences = recipient("Alex"),
  siteUrl: string = SITE_URL,
  catalogue: CourtCatalogue = CATALOGUE,
): ComposedEmail {
  return new EmailComposer(catalogue, siteUrl).composeWelcome(to, slots);
}

const WELCOME_HEADING: string = "🎾 Welcome to CourtPing";
const WELCOME_INTRO: string = "Welcome to CourtPing. Your alerts are on.";
const WELCOME_FROM_NOW_ON: string = "From now on, we'll email you when another court opens up at one of your times.";
const WELCOME_NONE_FREE: string =
  "None of your courts are free at your times right now. We'll email you as soon as one opens up.";
const BOOK_QUICKLY: string = "Book quickly before they're gone!";

/** The alert's slot list as it appears in its text part, ending with the blank line before "Book quickly". */
function alertSlotListText(slots: readonly CourtSlot[]): string {
  const { text } = compose(slots);
  const start: string = "matching your preferences:\n\n";
  return text.slice(text.indexOf(start) + start.length, text.indexOf(BOOK_QUICKLY));
}

/** The text of each <p> in an HTML part's <body>, in order, outside the slot sections and footer's tags. */
function htmlOrderOf(html: string, needles: readonly string[]): readonly number[] {
  return needles.map((needle: string) => html.search(escapedOnce(needle)));
}

describe("S14 R6.1 the welcome subject counts the Welcome_Slots", () => {
  it("uses the singular for one slot", () => {
    const email: ComposedEmail = composeWelcome([slot(HIGHBURY.id.value, "2026-12-27", "10:00")]);

    expect(email.subject).toBe("🎾 Welcome to CourtPing: 1 tennis court free now");
    expect(email.to).toBe(EMAIL);
  });

  it("uses the plural for three slots, counted across courts", () => {
    const email: ComposedEmail = composeWelcome([
      slot(HIGHBURY.id.value, "2026-12-27", "10:00"),
      slot(HIGHBURY.id.value, "2026-12-27", "11:00"),
      slot(OUTDOOR.id.value, "2026-12-28", "07:00"),
    ]);

    expect(email.subject).toBe("🎾 Welcome to CourtPing: 3 tennis courts free now");
  });
});

describe("S14 R6.2 the welcome text body has its lines in order, with the alert's slot list", () => {
  const ONE: readonly CourtSlot[] = [slot(HIGHBURY.id.value, "2026-12-27", "10:00")];
  const THREE: readonly CourtSlot[] = [
    slot(OUTDOOR.id.value, "2026-12-28", "07:00"),
    slot(HIGHBURY.id.value, "2026-12-27", "11:00"),
    slot(HIGHBURY.id.value, "2026-12-27", "10:00"),
  ];

  it("matches the design's text for three slots", () => {
    const expected: string =
      `Hi Alex,\n\n${WELCOME_INTRO}\n\n3 tennis court slots match your choices and are free now:\n\n` +
      `${alertSlotListText(THREE)}${WELCOME_FROM_NOW_ON}\n\n${BOOK_QUICKLY}\n\n` +
      `Change or pause these alerts: ${SITE_URL}/alerts\n\nThe CourtPing team`;

    expect(composeWelcome(THREE).text).toBe(expected);
  });

  it("uses 'slot matches' and 'is' for one slot", () => {
    const expected: string =
      `Hi Alex,\n\n${WELCOME_INTRO}\n\n1 tennis court slot matches your choices and is free now:\n\n` +
      `${alertSlotListText(ONE)}${WELCOME_FROM_NOW_ON}\n\n${BOOK_QUICKLY}\n\n` +
      `Change or pause these alerts: ${SITE_URL}/alerts\n\nThe CourtPing team`;

    expect(composeWelcome(ONE).text).toBe(expected);
  });

  it("greets with Hi, when there is no name", () => {
    expect(composeWelcome(ONE, recipient(undefined)).text.startsWith(`Hi,\n\n${WELCOME_INTRO}\n\n`)).toBe(true);
  });

  it("doesn't reorder the caller's slot list", () => {
    const slots: CourtSlot[] = [...THREE];

    composeWelcome(slots);

    slots.forEach((value: CourtSlot, index: number) => expect(value).toBe(THREE[index]));
  });
});

describe("S14 R6.3 the welcome HTML body has the heading and the paragraphs in the alert's layout", () => {
  const SLOTS: readonly CourtSlot[] = [
    slot(HIGHBURY.id.value, "2026-12-27", "10:00"),
    slot(OUTDOOR.id.value, "2026-12-28", "07:00"),
  ];

  it("has the welcome heading and none of the alert's", () => {
    const { html } = composeWelcome(SLOTS);

    expect(html).toContain(`<h2>${WELCOME_HEADING}</h2>`);
    expect(html).not.toContain("Available!");
  });

  it("has the paragraphs in order, then the footer with the alerts link and sign-off", () => {
    const { html } = composeWelcome(SLOTS);
    const order: readonly number[] = htmlOrderOf(html, [
      `Hi Alex,`,
      WELCOME_INTRO,
      "2 tennis court slots match your choices and are free now:",
      HIGHBURY.displayName,
      OUTDOOR.displayName,
      WELCOME_FROM_NOW_ON,
    ]);

    expect(order.every((index: number) => index >= 0)).toBe(true);
    expect([...order].sort((a: number, b: number) => a - b)).toEqual(order);
    const paragraphs: string[] = footerParagraphs(html);
    expect(paragraphs).toHaveLength(3);
    expect(paragraphs[0]).toBe(`<strong>Book quickly before they&#39;re gone!</strong>`);
    expect(paragraphs[1]).toMatch(new RegExp(`^<a href="${regexEscape(`${SITE_URL}/alerts`)}"[^>]*>${ALERTS_LINE_TEXT}</a>$`));
    expect(paragraphs[2]).toBe("The CourtPing team");
    // The 'From now on' paragraph comes after the last slot and before the footer.
    expect(html.search(escapedOnce(WELCOME_FROM_NOW_ON))).toBeLessThan(html.indexOf('<div class="footer">'));
    expect(html.search(escapedOnce(WELCOME_FROM_NOW_ON))).toBeGreaterThan(html.lastIndexOf('class="book-button"'));
  });

  it("uses the alert's slot markup for each slot", () => {
    const welcome: string = composeWelcome(SLOTS).html;

    expect(welcome.match(/class="slot-time"/g)).toHaveLength(2);
    expect(welcome.match(/class="book-button"/g)).toHaveLength(2);
    expect(welcome).toContain(STYLE_SNIPPET);
  });
});

// A style line of the alert, to show the welcome reuses the alert's styles.
const STYLE_SNIPPET: string = ".court-name { font-size: 18px; font-weight: bold; color: #2c5282; margin-bottom: 10px; }";

describe("S14 R6.4 the welcome HTML escapes the name, court names, booking URLs and the site URL", () => {
  const NAME: string = `<script>alert("pwn")</script> & 'Bob'`;
  const COURT: Court = court("hostile-court", `Tom & Jerry's <b>Court</b> "A"`);
  const URL: string = `https://bookings.example/book?a=1&b="><img src=x onerror='alert(1)'>&c=<x-evil>`;
  const SITE: string = `https://site.example/o'neil&co?x="1"<b>`;

  function hostile(): ComposedEmail {
    return composeWelcome(
      [slot(COURT.id.value, "2026-12-27", "10:00", { bookingUrl: URL })],
      recipient(NAME),
      SITE,
      new CourtCatalogue([HIGHBURY, COURT]),
    );
  }

  it("escapes each value exactly once", () => {
    const { html } = hostile();

    expect(html).toMatch(new RegExp(`Hi ${escapedOnce(NAME).source},`, "i"));
    expect(html).toMatch(escapedOnce(COURT.displayName));
    expect(html).toMatch(escapedOnce(URL));
    expect(html).toMatch(escapedOnce(`${SITE}/alerts`));
    for (const raw of [NAME, COURT.displayName, URL, SITE]) expect(html).not.toContain(raw);
    expect(html).not.toMatch(/<script|<img|<x-evil|<b>/i);
  });

  it("leaves the values raw in the text part and out of the subject", () => {
    const { text, subject } = hostile();

    expect(text).toContain(`Hi ${NAME},`);
    expect(text).toContain(COURT.displayName);
    expect(text).toContain(URL);
    expect(text).toContain(`${ALERTS_LINE_TEXT}: ${SITE}/alerts`);
    expect(subject).toBe("🎾 Welcome to CourtPing: 1 tennis court free now");
  });
});

describe("S14 R7.1 the no-courts welcome subject", () => {
  it("is the heading alone", () => {
    const email: ComposedEmail = composeWelcome([], recipient("Alex", "sam.lee+tennis@example.org"));

    expect(email.subject).toBe(WELCOME_HEADING);
    expect(email.to).toBe("sam.lee+tennis@example.org");
  });
});

describe("S14 R7.2 the no-courts welcome text body", () => {
  it("has the greeting, intro, none-free line, alerts line and sign-off, in order", () => {
    const expected: string =
      `Hi Alex,\n\n${WELCOME_INTRO}\n\n${WELCOME_NONE_FREE}\n\n` +
      `Change or pause these alerts: ${SITE_URL}/alerts\n\nThe CourtPing team`;

    expect(composeWelcome([]).text).toBe(expected);
  });

  it("greets with Hi, when there is no name", () => {
    expect(composeWelcome([], recipient(undefined)).text.startsWith(`Hi,\n\n${WELCOME_INTRO}\n\n`)).toBe(true);
  });
});

describe("S14 R7.3 the no-courts welcome HTML body", () => {
  it("has the heading and paragraphs in order, with no slot list or Book quickly line", () => {
    const { html, text } = composeWelcome([]);
    const order: readonly number[] = htmlOrderOf(html, ["Hi Alex,", WELCOME_INTRO, WELCOME_NONE_FREE]);

    expect(html).toContain(`<h2>${WELCOME_HEADING}</h2>`);
    expect(order.every((index: number) => index >= 0)).toBe(true);
    expect([...order].sort((a: number, b: number) => a - b)).toEqual(order);
    for (const part of [html, text]) {
      expect(part).not.toContain("Book quickly");
      expect(part).not.toContain("From now on");
    }
    expect(html).not.toMatch(/class="(?:slot|slot-time|court-section|book-button)"/);
    const paragraphs: string[] = footerParagraphs(html);
    expect(paragraphs).toHaveLength(2);
    expect(paragraphs[0]).toMatch(new RegExp(`^<a href="${regexEscape(`${SITE_URL}/alerts`)}"[^>]*>${ALERTS_LINE_TEXT}</a>$`));
    expect(paragraphs[1]).toBe("The CourtPing team");
  });
});
