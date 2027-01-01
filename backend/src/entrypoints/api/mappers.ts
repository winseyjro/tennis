import type {
  CourtsResponse,
  CourtView,
  DayTimeWindowBody,
  DayTimeWindowView,
  NotificationSlot,
  NotificationView,
  NotificationsResponse,
  PreferencesBody,
  PreferencesResponse,
} from "@tennis/api-contracts";
import type { z } from "zod";
import type { Page } from "../../application/ports/Page";
import type { CourtList } from "../../application/use-cases/ListCourts";
import type { BookingSystem, Court } from "../../domain/courts/Court";
import type { CourtId } from "../../domain/courts/CourtId";
import type { Notification } from "../../domain/notifications/Notification";
import type { DayTimeWindow } from "../../domain/preferences/DayTimeWindow";
import type { Preferences, PreferencesInput } from "../../domain/preferences/Preferences";
import type { SlotId } from "../../domain/slots/SlotId";
import type { CallerIdentity } from "../shared/auth";
/** What an issue with an empty path names: the request body as a whole, e.g. a JSON array instead of an object. */
const ROOT_PATH: string = "body";

/** The booking system's name in the SPA's link label (S12 D14). The Record type makes a new system name itself. */
const PROVIDER_NAMES: Readonly<Record<BookingSystem, string>> = { better: "Better", clubspark: "ClubSpark" };
/**
 * The input for `Preferences.create`: identity from the token, choices from the body (R5.5). The body schema is
 * strict, so it can't carry an email or name; taking them from the identity is what makes the claims authoritative.
 */
export function toPreferencesInput(identity: CallerIdentity, body: PreferencesBody): PreferencesInput {
  return {
    userId: identity.userId,
    email: identity.email,
    ...(identity.name === undefined ? {} : { name: identity.name }),
    courts: [...body.courts],
    windows: body.dayTimeWindows.map((w: z.infer<typeof DayTimeWindowBody>) => ({
      day: w.day,
      hourStart: w.hourStart,
      hourEnd: w.hourEnd,
    })),
    active: body.active,
  };
}
/** The GET and PUT response body. The `name` key is left out when there is no name, as the schema has no null. */
export function toPreferencesResponse(preferences: Preferences): PreferencesResponse {
  return {
    email: preferences.email,
    ...(preferences.name === undefined ? {} : { name: preferences.name }),
    courts: preferences.courts.map((courtId: CourtId) => courtId.value),
    dayTimeWindows: preferences.windows.map(
      (w: DayTimeWindow): z.infer<typeof DayTimeWindowView> => ({
        day: w.day,
        hourStart: w.hourStart,
        hourEnd: w.hourEnd,
      }),
    ),
    active: preferences.active,
  };
}
function toSlot(slotId: SlotId): z.infer<typeof NotificationSlot> {
  return { courtId: slotId.courtId.value, date: slotId.date.toString(), startTime: slotId.startTime };
}
// Fields are listed one by one rather than spread from the Notification, so the SES message ID can't reach the
// client by accident (R8.6).
function toNotificationView(notification: Notification): z.infer<typeof NotificationView> {
  return {
    sentAt: notification.sentAt.toISOString(),
    slots: notification.slotIds.map(toSlot),
    slotCount: notification.slotCount,
    deliveryStatus: notification.deliveryStatus,
  };
}
/** The list response body: the page's items in the page's order, and its cursor unchanged (R8.5). */
export function toNotificationsResponse(page: Page<Notification>): NotificationsResponse {
  return { items: page.items.map(toNotificationView), nextCursor: page.nextCursor };
}
/**
 * The GET /courts body (S10 R2.2): one view per court in catalogue order, and the caps a save is checked against.
 * The template function is passed in because entrypoints may not import the adapter that builds it.
 */
export function toCourtsResponse(
  list: CourtList,
  bookingUrlTemplate: (venue: Court["venue"]) => string,
): CourtsResponse {
  return {
    courts: list.courts.map(
      (court: Court): CourtView => ({
        id: court.id.value,
        name: court.displayName,
        providerName: PROVIDER_NAMES[court.venue.system],
        bookingUrlTemplate: bookingUrlTemplate(court.venue),
        lat: court.location.lat,
        lng: court.location.lng,
        area: court.area,
        courtCount: court.courtCount,
      }),
    ),
    limits: { maxCourts: list.limits.maxCourts, maxSubscriptionRows: list.limits.maxSubscriptionRows },
  };
}
function pathOf(path: readonly PropertyKey[]): string {
  return path.length > 0 ? path.map(String).join(".") : ROOT_PATH;
}
/**
 * One `<path>: <message>` detail per failing field (R7.3), the path joined by dots as `itemErrors.ts` writes them.
 * Zod reports every unknown key of an object in one issue whose path is the object's, so that issue is split into
 * one `<path>.<key>: unknown field` detail per key: each unknown key is a field the client must remove, and naming
 * it in the path keeps every detail in the same form.
 */
export function bodyIssues(error: z.ZodError): string[] {
  return error.issues.flatMap((issue: z.core.$ZodIssue): string[] =>
    issue.code === "unrecognized_keys"
      ? issue.keys.map((key: string) => `${pathOf([...issue.path, key])}: unknown field`)
      : [`${pathOf(issue.path)}: ${issue.message}`],
  );
}
