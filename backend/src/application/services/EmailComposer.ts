import type { Court } from "../../domain/courts/Court";
import type { CourtCatalogue } from "../../domain/courts/CourtCatalogue";
import type { Preferences } from "../../domain/preferences/Preferences";
import { ValidationError } from "../../domain/shared/errors";
import type { CourtSlot } from "../../domain/slots/CourtSlot";
import type { OutgoingEmail } from "../ports/EmailSender";

// Fixed English short names indexed by DayOfWeek (0 = Sunday), as the legacy email printed them. A table rather than
// toLocaleDateString, so the weekday comes from the slot's London calendar date and not from the host's zone or
// locale (R21.7; the legacy notifier took it from an instant).
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

// Styles kept from the legacy notifier, so existing recipients see the same look; S13 changed only the footer's text.
const STYLE: string = `
          body { font-family: Arial, sans-serif; line-height: 1.6; color: #333; }
          h2 { color: #2c5282; }
          .court-section { margin-bottom: 30px; }
          .court-name { font-size: 18px; font-weight: bold; color: #2c5282; margin-bottom: 10px; }
          .slot { padding: 12px; margin: 8px 0; background-color: #f7fafc; border-left: 4px solid #48bb78; border-radius: 4px; }
          .slot-time { font-weight: bold; color: #2d3748; }
          .slot-details { color: #718096; font-size: 14px; }
          .book-button { display: inline-block; margin-top: 8px; padding: 8px 16px; background-color: #48bb78; color: white !important; text-decoration: none; border-radius: 4px; font-weight: bold; }
          .footer { margin-top: 30px; padding-top: 20px; border-top: 1px solid #e2e8f0; color: #718096; }`;

interface CourtGroup {
  /** The catalogue display name, or the court ID for a court the catalogue no longer has. */
  readonly label: string;
  readonly slots: readonly CourtSlot[];
}

/**
 * Builds the "courts available" email (D20). Pure: no clock, no I/O, no Intl or toLocale* call, so the same inputs
 * give the same email in any process. The layout above the footer is the legacy notifier's (`sendNotificationEmail`),
 * with a text part added and every interpolated value escaped in the HTML part, because `name` comes from the user's
 * token and court names and booking URLs come from outside the code. The footer is S13's: a link to the alerts page,
 * so users can change or pause alerts (D15), and a CourtPing sign-off (D18).
 */
export class EmailComposer {
  /** `siteUrl` is the Notifier's SITE_URL: `https`, no trailing slash, so `/alerts` can be appended directly. */
  constructor(
    private readonly catalogue: CourtCatalogue,
    private readonly siteUrl: string,
  ) { }

  /** Throws ValidationError for an empty slot list: NotifyUser skips before composing, so it is a caller bug. */
  compose(recipient: Preferences, slots: readonly CourtSlot[]): OutgoingEmail {
    if (slots.length === 0) {
      throw new ValidationError("Cannot compose an email with no slots");
    }
    const count: number = slots.length;
    const groups: readonly CourtGroup[] = this.groupByCourt(slots);
    const greeting: string = recipient.name === undefined ? "Hi," : `Hi ${recipient.name},`;
    const htmlGreeting: string = recipient.name === undefined ? "Hi," : `Hi ${escapeHtml(recipient.name)},`;
    const summary: string = `We found ${count} available tennis court ${plural(count, "slot", "slots")} matching your preferences:`;
    const alertsUrl: string = `${this.siteUrl}/alerts`;

    return {
      to: recipient.email,
      // No user text in the subject, so a hostile name can't reach a header.
      subject: `🎾 ${count} tennis ${plural(count, "court", "courts")} available!`,
      text: composeText(greeting, summary, groups, alertsUrl),
      html: composeHtml(htmlGreeting, summary, count, groups, alertsUrl),
    };
  }

  /**
   * Groups the slots by court, each group in date then start-time order, the groups in court ID order. A sorted copy,
   * so the caller's list is untouched (the legacy code sorted in place). Sorting by the SlotId string does both at
   * once: the date and time parts are fixed width, and every ID of one court shares the `<courtId>#` prefix, so one
   * court's slots are contiguous. Code-unit order, not localeCompare, so the order can't depend on the host locale.
   */
  private groupByCourt(slots: readonly CourtSlot[]): readonly CourtGroup[] {
    const sorted: readonly CourtSlot[] = [...slots].sort((a: CourtSlot, b: CourtSlot) => {
      const left: string = a.id.toString();
      const right: string = b.id.toString();
      return Number(left > right) - Number(left < right);
    });
    const byCourt: Map<string, CourtSlot[]> = new Map<string, CourtSlot[]>();
    for (const slot of sorted) {
      const key: string = slot.id.courtId.value;
      const group: CourtSlot[] = byCourt.get(key) ?? [];
      group.push(slot);
      byCourt.set(key, group);
    }
    return [...byCourt.values()].map((group: CourtSlot[]) => ({ label: this.label(group), slots: group }));
  }

  private label(group: readonly CourtSlot[]): string {
    // Every group has at least one slot, and all of them share the court.
    const first: CourtSlot = group[0] as CourtSlot;
    const court: Court | undefined = this.catalogue.find(first.id.courtId);
    // A court removed from the catalogue after the user saved it is still shown, by its ID (design Error Handling).
    return court?.displayName ?? first.id.courtId.value;
  }
}

function composeText(greeting: string, summary: string, groups: readonly CourtGroup[], alertsUrl: string): string {
  let text: string = `${greeting}\n\n${summary}\n\n`;
  for (const group of groups) {
    text += `${group.label}:\n`;
    for (const slot of group.slots) {
      text += `  ${when(slot)} - ${price(slot.costPence)} (${spaces(slot.spaces)})\n`;
      text += `  Book: ${slot.bookingUrl}\n\n`;
    }
  }
  return `${text}Book quickly before they're gone!\n\nChange or pause these alerts: ${alertsUrl}\n\nThe CourtPing team`;
}

/** Every value from outside this file goes through escapeHtml; the greeting arrives already escaped. */
function composeHtml(
  greeting: string,
  summary: string,
  count: number,
  groups: readonly CourtGroup[],
  alertsUrl: string,
): string {
  let html: string = `<html>
      <head>
        <style>${STYLE}
        </style>
      </head>
      <body>
        <h2>🎾 ${count} Tennis ${plural(count, "Court", "Courts")} Available!</h2>
        <p>${greeting}</p>
        <p>Great news! ${summary}</p>
`;
  for (const group of groups) {
    html += `        <div class="court-section"><div class="court-name">📍 ${escapeHtml(group.label)}</div>\n`;
    for (const slot of group.slots) {
      html += `          <div class="slot">
            <div class="slot-time">${when(slot)}</div>
            <div class="slot-details">${price(slot.costPence)} • ${spaces(slot.spaces)} available</div>
            <a href="${escapeHtml(slot.bookingUrl)}" class="book-button">Book Now</a>
          </div>
`;
    }
    html += `        </div>\n`;
  }
  return `${html}        <div class="footer">
          <p><strong>Book quickly before they&#39;re gone!</strong></p>
          <p><a href="${escapeHtml(alertsUrl)}">Change or pause these alerts</a></p>
          <p>The CourtPing team</p>
        </div>
      </body>
    </html>`;
}

/** "Sun 2026-12-27 at 10:00": weekday, London date and start time, all from the SlotId (no instant involved, D5). */
function when(slot: CourtSlot): string {
  const { date, startTime } = slot.id;
  return `${WEEKDAYS[date.dayOfWeek()]} ${date.toString()} at ${startTime}`;
}

/**
 * £x.yy from integer pence, by integer arithmetic: no toFixed rounding on a float, no locale digits or thousands
 * separator (123456 → "£1234.56", as the legacy toFixed output had no separator either).
 */
function price(costPence: number): string {
  const pounds: number = Math.floor(costPence / 100);
  const pence: string = String(costPence % 100).padStart(2, "0");
  return `£${pounds}.${pence}`;
}

function spaces(count: number): string {
  return `${count} ${plural(count, "space", "spaces")}`;
}

function plural(count: number, one: string, many: string): string {
  return count === 1 ? one : many;
}

/** Escapes the five characters that can end a text node or a quoted attribute, so a value can't add markup. */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
