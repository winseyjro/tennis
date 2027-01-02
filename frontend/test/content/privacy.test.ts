// The privacy notice's words against what S18 promises (design "Notice text" and "Testing strategy"). The copy lives in
// frontend/src/content/privacy.ts so a change to it can't drift from the stored facts without failing here.
//
// Expected shape of the export: `PRIVACY` is { title, updated, sections[] }. `updated` is a YYYY-MM-DD date string and
// each section is { heading, paragraphs?, items? } (both arrays of strings). The module also exports `SUPPORT_ADDRESS`.
// Features don't import each other (FRONTEND.md section 3), so the module holds its own copy, pinned to the footer's here.
import { PRIVACY, SUPPORT_ADDRESS } from "../../src/content/privacy";
import { SUPPORT_ADDRESS as FOOTER_SUPPORT_ADDRESS } from "../../src/features/landing/PublicFooter";

/** The h2 headings, in order (design "Notice text"). */
const HEADINGS: readonly string[] = [
  "Who runs CourtPing",
  "What we keep",
  "Why we keep it",
  "Cookies and storage",
  "How long we keep it",
  "Your rights",
];

/** Every string the notice shows, so a phrase test doesn't care which section holds it. */
const ALL_TEXT: string = [
  PRIVACY.title,
  ...PRIVACY.sections.flatMap((s) => [s.heading, ...(s.paragraphs ?? []), ...(s.items ?? [])]),
].join("\n");

function section(heading: string): string {
  const found = PRIVACY.sections.find((s) => s.heading === heading);
  if (found === undefined) throw new Error(`no section "${heading}"`);
  return [...(found.paragraphs ?? []), ...(found.items ?? [])].join("\n");
}

describe("S18 R1.2 the notice's structure", () => {
  it("has the title and the h2 sections the design lists, in order", () => {
    expect(PRIVACY.title).toBe("Privacy notice");
    expect(PRIVACY.sections.map((s) => s.heading)).toEqual(HEADINGS);
  });

  it("gives every section some text", () => {
    for (const s of PRIVACY.sections) {
      expect((s.paragraphs ?? []).length + (s.items ?? []).length).toBeGreaterThan(0);
    }
  });
});

describe("S18 R1.3 the last-updated date", () => {
  it("is a real calendar date no later than today", () => {
    expect(PRIVACY.updated).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const date = new Date(`${PRIVACY.updated}T00:00:00Z`);
    expect(Number.isNaN(date.getTime())).toBe(false);
    expect(date.toISOString().slice(0, 10)).toBe(PRIVACY.updated);
    const today: string = new Date().toISOString().slice(0, 10);
    expect(PRIVACY.updated <= today).toBe(true);
  });
});

describe("S18 R2.3 the notice names no provider and gives no lawful basis (owner's choice, dev review)", () => {
  it("mentions no AWS service or region", () => {
    expect(ALL_TEXT).not.toMatch(/Amazon|AWS|Cognito|eu-west-2|DynamoDB|\bSES\b/);
  });

  it("has no lawful-basis or ICO wording", () => {
    expect(ALL_TEXT).not.toMatch(/lawful basis|Article 6|ico\.org\.uk|Information Commissioner/i);
  });

  it("says raw support emails are forwarded to the owner's mailbox", () => {
    expect(section("How long we keep it")).toMatch(/forwarded copy stays in the owner's mailbox/);
  });
});

describe("S18 R2.4 no analytics, advertising or tracking", () => {
  it("says no advertising or analytics cookies are set and no analytics run", () => {
    const storage: string = section("Cookies and storage");
    expect(storage).toMatch(/no advertising or analytics cookies/);
    expect(storage).toMatch(/runs no analytics/);
  });

  it("names no analytics or advertising script", () => {
    expect(ALL_TEXT).not.toMatch(/gtag|googletagmanager|google-analytics|fbq|hotjar|plausible|segment|mixpanel/i);
  });
});

describe("S18 R2.5 the rights and the reply time", () => {
  it("lists the rights and the one-month reply", () => {
    const rights: string = section("Your rights");
    for (const right of ["see your data", "correct it", "delete it", "restrict or object", "move"]) {
      expect(rights).toContain(right);
    }
    expect(rights).toContain("We reply within one month");
    expect(rights).toContain(SUPPORT_ADDRESS);
  });
});

describe("S18 what we keep and for how long", () => {
  it("lists the IP address in the server logs, for one month", () => {
    expect(section("What we keep")).toContain("Your IP address, in our server logs, for one month.");
  });

  it("says only a hash of the password is stored", () => {
    expect(section("What we keep")).toMatch(/A hash of your password, never the password itself/);
  });

  it("doesn't mention backups", () => {
    expect(ALL_TEXT).not.toMatch(/backup/i);
  });

  it("gives the alert-history period as the 90 days the notifier's ttl sets", () => {
    expect(section("How long we keep it")).toMatch(/alerts we emailed you: 90 days/);
  });

  it("gives logs as one month and raw support emails as 30 days", () => {
    const kept: string = section("How long we keep it");
    expect(kept).toMatch(/Logs: one month/);
    expect(kept).toMatch(/Raw support emails: 30 days/);
  });

  it("promises deletion on request and a reply within one month", () => {
    expect(section("Your rights")).toMatch(/delete/);
    expect(ALL_TEXT).toContain("one month");
  });
});

describe("S18 R1.2 the notice names no person (gate 1, Q1)", () => {
  it("identifies the service only as CourtPing with help@courtping.net", () => {
    const who: string = section("Who runs CourtPing");
    expect(who).toContain("CourtPing");
    expect(who).toContain("help@courtping.net");
    expect(ALL_TEXT).not.toMatch(/\b(james|winsey)\b/i);
  });

  it("holds its own support address, equal to the footer's", () => {
    expect(SUPPORT_ADDRESS).toBe("help@courtping.net");
    expect(SUPPORT_ADDRESS).toBe(FOOTER_SUPPORT_ADDRESS);
  });
});
