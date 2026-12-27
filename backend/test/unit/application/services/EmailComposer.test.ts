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
  return { id: CourtId.of(id), displayName, venue: { system: "better", venueSlug: "test-venue", activitySlug: id } };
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
  return new EmailComposer(CATALOGUE).compose(to, slots);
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
    const email: ComposedEmail = new EmailComposer(CATALOGUE).compose(recipient("Alex", "sam.lee+tennis@example.org"), [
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
    return new EmailComposer(HOSTILE_CATALOGUE).compose(recipient(HOSTILE_NAME), [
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
    const composer: EmailComposer = new EmailComposer(CATALOGUE);

    expect(() => composer.compose(recipient("Alex"), [])).toThrow(ValidationError);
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
