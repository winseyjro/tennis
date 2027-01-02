// Golden files for the email (S06 R9, D27). EmailComposer.test.ts pins structure and escaping but leaves the wording
// free; these files pin every byte, so any change to what users receive shows up as a reviewed diff of
// backend/test/fixtures/emails/. The inputs are fixed literals and the catalogue is local, so the files only change
// when the composer does, not when COURTS or the clock does.
//
// To accept a deliberate change:
//   UPDATE_GOLDEN=1 npx jest --selectProjects unit -- backend/test/unit/application/services/EmailComposer.golden.test.ts
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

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

type ComposedEmail = ReturnType<EmailComposer["compose"]>;

const GOLDEN_DIR: string = join(__dirname, "../../../fixtures/emails");
// Read once, here, so no case can write files by accident; `npm run verify` never sets it (R9.2).
const UPDATE: boolean = process.env["UPDATE_GOLDEN"] === "1";

function court(id: string, displayName: string): Court {
  return {
    id: CourtId.of(id),
    displayName,
    venue: { system: "better", venueSlug: "islington-tennis-centre", activitySlug: id },
    daysAhead: 6,
    location: { lat: 51.5, lng: -0.1 },
    area: "Islington",
    courtCount: 1,
  };
}

// Display names as COURTS has them today, copied rather than imported so a catalogue change doesn't move the files.
const CATALOGUE: CourtCatalogue = new CourtCatalogue([
  court("highbury-tennis", "Highbury Fields Tennis"),
  court("tennis-court-outdoor", "Islington Outdoor Tennis"),
]);

function recipient(name: string | undefined): Preferences {
  return Preferences.restore({
    userId: UserId.of("8c1f2e9a-3b4d-4a6e-9f10-2d7c5b8e1a23"),
    email: "alice@example.com",
    name,
    courts: [CourtId.of("tennis-court-outdoor")],
    windows: [DayTimeWindow.of({ day: 2, hourStart: 17, hourEnd: 21 })],
    active: true,
  });
}

/** An open slot with a Better-shaped booking URL; the `?ref=a&b` part makes every case exercise URL escaping. */
function slot(courtId: string, date: string, startTime: string, costPence: number, spaces: number): CourtSlot {
  return CourtSlot.create({
    id: SlotId.of(CourtId.of(courtId), LondonDate.parse(date), startTime),
    isOpen: true,
    spaces,
    costPence,
    bookingUrl: `https://bookings.better.org.uk/location/islington-tennis-centre/${courtId}/${date}/by-time?ref=a&b`,
  });
}

const ONE_SLOT: CourtSlot = slot("tennis-court-outdoor", "2027-01-05", "18:00", 1285, 1);

interface GoldenCase {
  readonly name: string;
  readonly recipient: Preferences;
  readonly slots: readonly CourtSlot[];
}

// The five cases of the design's "Golden files" table (R9.1).
const CASES: readonly GoldenCase[] = [
  { name: "one-slot", recipient: recipient("Alice"), slots: [ONE_SLOT] },
  {
    name: "two-courts",
    recipient: recipient("Alice"),
    // Out of order on purpose: the email groups by court ID, then date and start time.
    slots: [
      slot("tennis-court-outdoor", "2027-01-06", "19:00", 940, 2),
      slot("highbury-tennis", "2027-01-05", "20:00", 1100, 3),
      slot("tennis-court-outdoor", "2027-01-05", "18:00", 1285, 1),
    ],
  },
  {
    name: "dropped-court",
    recipient: recipient("Alice"),
    slots: [slot("tufnell-park-tennis", "2027-01-05", "18:00", 1285, 1)],
  },
  { name: "no-name", recipient: recipient(undefined), slots: [ONE_SLOT] },
  { name: "escaped-name", recipient: recipient(`<b>"Tom" & 'Jerry'</b>`), slots: [ONE_SLOT] },
];

interface Part {
  readonly suffix: string;
  readonly of: (email: ComposedEmail) => string;
}

const PARTS: readonly Part[] = [
  { suffix: "subject.txt", of: (email: ComposedEmail) => email.subject },
  { suffix: "text.txt", of: (email: ComposedEmail) => email.text },
  { suffix: "html", of: (email: ComposedEmail) => email.html },
];

/**
 * Compares `actual` with the file byte for byte. With `update`, writes the exact bytes first (UTF-8, no newline
 * added, line endings as composed). Without it, a missing file is a failure that says how to create it.
 */
function expectGolden(file: string, actual: string, update: boolean): void {
  const bytes: Buffer = Buffer.from(actual, "utf8");
  if (update) {
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, bytes);
  }
  if (!existsSync(file)) {
    throw new Error(`Golden file ${file} is missing; run the test with UPDATE_GOLDEN=1 to write it, then review it`);
  }
  const expected: Buffer = readFileSync(file);
  // The string comparison gives a readable diff; the byte comparison catches what decoding could hide.
  expect(actual).toBe(expected.toString("utf8"));
  expect(bytes.equals(expected)).toBe(true);
}

describe("R9.1 each email part matches its golden file byte for byte", () => {
  describe.each(CASES)("$name", (goldenCase: GoldenCase) => {
    const email: ComposedEmail = new EmailComposer(CATALOGUE, "https://dev.courtping.net").compose(goldenCase.recipient, goldenCase.slots);

    it.each(PARTS)("$suffix", (part: Part) => {
      expectGolden(join(GOLDEN_DIR, `${goldenCase.name}.${part.suffix}`), part.of(email), UPDATE);
    });
  });
});

// S14 R6, R7 (design "Golden files"): the welcome cases.

const WELCOME_CASES: readonly GoldenCase[] = [
  {
    name: "welcome-two-courts",
    recipient: recipient("Alice"),
    // Out of order on purpose, as in two-courts.
    slots: [
      slot("tennis-court-outdoor", "2027-01-06", "19:00", 940, 2),
      slot("highbury-tennis", "2027-01-05", "20:00", 1100, 3),
      slot("tennis-court-outdoor", "2027-01-05", "18:00", 1285, 1),
    ],
  },
  { name: "welcome-no-courts", recipient: recipient("Alice"), slots: [] },
  { name: "welcome-escaped-name", recipient: recipient(`<b>"Tom" & 'Jerry'</b>`), slots: [ONE_SLOT] },
];

describe("S14 R6, R7 each welcome part matches its golden file byte for byte", () => {
  describe.each(WELCOME_CASES)("$name", (goldenCase: GoldenCase) => {
    it.each(PARTS)("$suffix", (part: Part) => {
      const composer: EmailComposer = new EmailComposer(CATALOGUE, "https://dev.courtping.net");
      const email: ComposedEmail = composer.composeWelcome(goldenCase.recipient, goldenCase.slots);

      expectGolden(join(GOLDEN_DIR, `${goldenCase.name}.${part.suffix}`), part.of(email), UPDATE);
    });
  });
});

// S19 R4.1, R4.4: the saved-email cases. The files are written with the implementation (UPDATE_GOLDEN=1) and reviewed
// against the wording pinned in EmailComposer.saved.test.ts; the existing files above don't change.
const SAVED_CASES: readonly GoldenCase[] = [
  {
    name: "saved-two-courts",
    recipient: recipient("Alice"),
    // Out of order on purpose, as in two-courts.
    slots: [
      slot("tennis-court-outdoor", "2027-01-06", "19:00", 940, 2),
      slot("highbury-tennis", "2027-01-05", "20:00", 1100, 3),
      slot("tennis-court-outdoor", "2027-01-05", "18:00", 1285, 1),
    ],
  },
  { name: "saved-no-courts", recipient: recipient("Alice"), slots: [] },
  { name: "saved-escaped-name", recipient: recipient(`<b>"Tom" & 'Jerry'</b>`), slots: [ONE_SLOT] },
];
describe("S19 R4.1, R4.4 each saved part matches its golden file byte for byte", () => {
  describe.each(SAVED_CASES)("$name", (goldenCase: GoldenCase) => {
    it.each(PARTS)("$suffix", (part: Part) => {
      const composer: EmailComposer = new EmailComposer(CATALOGUE, "https://dev.courtping.net");
      const email: ComposedEmail = composer.composeSaved(goldenCase.recipient, goldenCase.slots);
      expectGolden(join(GOLDEN_DIR, `${goldenCase.name}.${part.suffix}`), part.of(email), UPDATE);
    });
  });
});
describe("R9.2 golden files are written only with UPDATE_GOLDEN=1", () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "golden-"));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("fails on a missing file, naming the flag, and writes nothing", () => {
    const file: string = join(dir, "missing.txt");

    expect(() => expectGolden(file, "body", false)).toThrow(/UPDATE_GOLDEN=1/);
    expect(existsSync(file)).toBe(false);
  });

  it("with the flag, writes exactly the composed bytes", () => {
    const file: string = join(dir, "nested", "written.txt");

    expectGolden(file, "line 1\nline 2 £ 🎾", true);

    expect(readFileSync(file)).toEqual(Buffer.from("line 1\nline 2 £ 🎾", "utf8"));
  });
});
