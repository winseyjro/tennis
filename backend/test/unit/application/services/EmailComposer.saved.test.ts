// S19 R4: composeSaved. The wording is pinned here as literals from the design's "Email text", so the golden files
// written with the implementation (saved-two-courts, saved-no-courts, saved-escaped-name) are checked against the spec
// and not only against themselves.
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
const COMPOSER: EmailComposer = new EmailComposer(
  new CourtCatalogue([court("highbury-tennis", "Highbury Fields Tennis"), court("tennis-court-outdoor", "Islington Outdoor Tennis")]),
  "https://dev.courtping.net",
);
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
function slot(courtId: string, date: string, startTime: string, costPence: number, spaces: number): CourtSlot {
  return CourtSlot.create({
    id: SlotId.of(CourtId.of(courtId), LondonDate.parse(date), startTime),
    isOpen: true,
    spaces,
    costPence,
    bookingUrl: `https://bookings.better.org.uk/location/islington-tennis-centre/${courtId}/${date}/by-time?ref=a&b`,
  });
}
const ONE: CourtSlot = slot("highbury-tennis", "2027-01-05", "20:00", 1100, 3);
const THREE: readonly CourtSlot[] = [
  slot("tennis-court-outdoor", "2027-01-06", "19:00", 940, 2),
  ONE,
  slot("tennis-court-outdoor", "2027-01-05", "18:00", 1285, 1),
];
describe("S19 R4.1 the saved email with courts free", () => {
  it("has the subject, intro, summary, slot list, follow-up line, book line and footer of the design", () => {
    const email = COMPOSER.composeSaved(recipient("Alice"), THREE);
    expect(email.to).toBe("alice@example.com");
    expect(email.subject).toBe("🎾 Alerts saved: 3 tennis courts free now");
    expect(email.text).toBe(
      [
        "Hi Alice,",
        "",
        "Your CourtPing alerts are saved.",
        "",
        "3 tennis court slots match your choices and are free now:",
        "",
        "Highbury Fields Tennis:",
        "  Tue 2027-01-05 at 20:00 - £11.00 (3 spaces)",
        "  Book: https://bookings.better.org.uk/location/islington-tennis-centre/highbury-tennis/2027-01-05/by-time?ref=a&b",
        "",
        "Islington Outdoor Tennis:",
        "  Tue 2027-01-05 at 18:00 - £12.85 (1 space)",
        "  Book: https://bookings.better.org.uk/location/islington-tennis-centre/tennis-court-outdoor/2027-01-05/by-time?ref=a&b",
        "",
        "  Wed 2027-01-06 at 19:00 - £9.40 (2 spaces)",
        "  Book: https://bookings.better.org.uk/location/islington-tennis-centre/tennis-court-outdoor/2027-01-06/by-time?ref=a&b",
        "",
        "We'll email you when another court opens up at one of your times.",
        "",
        "Book quickly before they're gone!",
        "",
        "Change or pause these alerts: https://dev.courtping.net/alerts",
        "",
        "The CourtPing team",
      ].join("\n"),
    );
  });
  it("uses the singular for one slot", () => {
    const email = COMPOSER.composeSaved(recipient("Alice"), [ONE]);
    expect(email.subject).toBe("🎾 Alerts saved: 1 tennis court free now");
    expect(email.text).toContain("1 tennis court slot matches your choices and is free now:");
  });
  it("has the Alerts saved heading and the intro in the HTML, and no welcome wording anywhere", () => {
    const email = COMPOSER.composeSaved(recipient("Alice"), THREE);
    expect(email.html).toContain("<h2>🎾 Alerts saved</h2>");
    expect(email.html).toContain("<p>Hi Alice,</p>");
    expect(email.html).toContain("<p>Your CourtPing alerts are saved.</p>");
    expect(email.html).toContain("Book quickly before they&#39;re gone!");
    expect(email.html).toContain('<a href="https://dev.courtping.net/alerts">Change or pause these alerts</a>');
    expect(`${email.subject}${email.text}${email.html}`).not.toMatch(/welcome/i);
  });
});
describe("S19 R4.1 the saved email with no courts free", () => {
  it("has the subject and text of the design, with no slot list and no book line", () => {
    const email = COMPOSER.composeSaved(recipient("Alice"), []);
    expect(email.subject).toBe("🎾 Alerts saved");
    expect(email.text).toBe(
      [
        "Hi Alice,",
        "",
        "Your CourtPing alerts are saved.",
        "",
        "None of your courts are free at your times right now. We'll email you as soon as one opens up.",
        "",
        "Change or pause these alerts: https://dev.courtping.net/alerts",
        "",
        "The CourtPing team",
      ].join("\n"),
    );
    expect(email.text).not.toContain("Book");
    expect(email.html).toContain("<h2>🎾 Alerts saved</h2>");
    expect(email.html).toContain("None of your courts are free at your times right now. We&#39;ll email you as soon as one opens up.");
  });
});
describe("S19 R4.2 / R4.3 the subject holds no user text, the name is escaped, and the greeting is the alert's", () => {
  it("never puts the name in the subject, and escapes it in the HTML", () => {
    const name: string = `<b>"Tom" & 'Jerry'</b>`;
    const email = COMPOSER.composeSaved(recipient(name), [ONE]);
    expect(email.subject).not.toContain("Tom");
    expect(email.html).not.toContain("<b>");
    expect(email.html).toContain("Hi &lt;b&gt;&quot;Tom&quot; &amp; &#39;Jerry&#39;&lt;/b&gt;,");
    expect(email.text).toContain(`Hi ${name},`);
  });
  it("greets with a bare `Hi,` when there is no name, as the alert and the welcome do", () => {
    const email = COMPOSER.composeSaved(recipient(undefined), [ONE]);
    expect(email.text.startsWith("Hi,\n\n")).toBe(true);
    expect(email.html).toContain("<p>Hi,</p>");
  });
  it("lists slots in the same order and lines as the alert (court ID, then date and time)", () => {
    const saved = COMPOSER.composeSaved(recipient("Alice"), THREE).text;
    const alert = COMPOSER.compose(recipient("Alice"), THREE).text;
    for (const line of alert.split("\n").filter((l: string) => l.startsWith("  "))) {
      expect(saved).toContain(line);
    }
    const lines = (text: string): string[] => text.split("\n").filter((l: string) => l.startsWith("  "));
    expect(lines(saved)).toEqual(lines(alert));
  });
  it("doesn't change the alert or the welcome for the same input", () => {
    const before = COMPOSER.compose(recipient("Alice"), THREE);
    const welcome = COMPOSER.composeWelcome(recipient("Alice"), THREE);
    COMPOSER.composeSaved(recipient("Alice"), THREE);
    expect(COMPOSER.compose(recipient("Alice"), THREE)).toEqual(before);
    expect(COMPOSER.composeWelcome(recipient("Alice"), THREE)).toEqual(welcome);
  });
});
