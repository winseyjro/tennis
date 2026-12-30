// API bodies shared by the API client tests, the Fake_Api and the component tests (S10 task 7.3). Each one passes
// its contract schema, and the courts are the backend catalogue's three courts with their real booking templates.
import type {
  CourtsResponse,
  NotificationView,
  NotificationsResponse,
  PreferencesBody,
  PreferencesResponse,
} from "@tennis/api-contracts";
const BETTER_LOCATION: string = "https://bookings.better.org.uk/location/islington-tennis-centre";
export const COURTS_RESPONSE: CourtsResponse = {
  courts: [
    {
      id: "highbury-tennis",
      name: "Highbury Fields Tennis",
      bookingUrlTemplate: `${BETTER_LOCATION}/highbury-tennis/{date}/by-time`,
    },
    {
      id: "tennis-court-outdoor",
      name: "Islington Outdoor Tennis",
      bookingUrlTemplate: `${BETTER_LOCATION}/tennis-court-outdoor/{date}/by-time`,
    },
    {
      id: "tufnell-park-tennis",
      name: "Tufnell Park Tennis",
      bookingUrlTemplate: `${BETTER_LOCATION}/tufnell-park-tennis/{date}/by-time`,
    },
  ],
  limits: { maxCourts: 10, maxSubscriptionRows: 50 },
};
export const PREFERENCES_BODY: PreferencesBody = {
  courts: ["highbury-tennis", "tufnell-park-tennis"],
  dayTimeWindows: [
    { day: 1, hourStart: 18, hourEnd: 22 },
    { day: 6, hourStart: 8, hourEnd: 12 },
  ],
  active: true,
};
export const PREFERENCES_RESPONSE: PreferencesResponse = {
  email: "player@example.com",
  name: "Sam",
  ...PREFERENCES_BODY,
};
/** The nth notification, newest first: notification(0) was sent last. */
export function notification(n: number): NotificationView {
  const sentAt: Date = new Date(Date.UTC(2026, 10, 30, 12, 0, 0) - n * 60 * 60 * 1000);
  return {
    sentAt: sentAt.toISOString(),
    slots: [{ courtId: "highbury-tennis", date: "2026-12-01", startTime: "19:00" }],
    slotCount: 1,
    deliveryStatus: "sent",
  };
}
export const NOTIFICATIONS_PAGE: NotificationsResponse = {
  items: [notification(0), notification(1)],
  nextCursor: "eyJwayI6InVzZXIjMSJ9+/=",
};
