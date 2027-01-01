// API bodies shared by the API client tests, the Fake_Api and the component tests (S10 task 7.3). Each one passes
// its contract schema. COURTS_RESPONSE holds the backend catalogue's three Better courts with their real booking
// templates, and CLUBSPARK_COURT is one of the catalogue's five ClubSpark courts, for the booking-link tests (S12
// R17.1).
import type {
  CourtView,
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
      providerName: "Better",
      bookingUrlTemplate: `${BETTER_LOCATION}/highbury-tennis/{date}/by-time`,
      lat: 51.5512,
      lng: -0.099,
      area: "Islington",
      courtCount: 11,
    },
    {
      id: "tennis-court-outdoor",
      name: "Islington Outdoor Tennis",
      providerName: "Better",
      bookingUrlTemplate: `${BETTER_LOCATION}/tennis-court-outdoor/{date}/by-time`,
      lat: 51.54568,
      lng: -0.12249,
      area: "Islington",
      courtCount: 2,
    },
    {
      id: "tufnell-park-tennis",
      name: "Tufnell Park Tennis",
      providerName: "Better",
      bookingUrlTemplate: `${BETTER_LOCATION}/tufnell-park-tennis/{date}/by-time`,
      lat: 51.55849,
      lng: -0.13291,
      area: "Islington",
      courtCount: 2,
    },
  ],
  limits: { maxCourts: 10, maxSubscriptionRows: 50 },
};

/** Brockwell Park as GET /courts lists it: its LTA Play page, which takes no {date} (S12 D13, Q8 option 1). */
export const CLUBSPARK_COURT: CourtView = {
  id: "brockwell-park-tennis",
  name: "Brockwell Park Tennis",
  providerName: "ClubSpark",
  bookingUrlTemplate:
    "https://www.lta.org.uk/play/book-a-tennis-court/courts/brockwell-park_03a2d315-2b9a-411d-8891-1bfde4cb4cf3/",
  lat: 51.45094,
  lng: -0.10859,
  area: "Lambeth",
  courtCount: 6,
};

/** COURTS_RESPONSE with CLUBSPARK_COURT after the Better courts, where S12 put the ClubSpark courts. */
export const COURTS_WITH_CLUBSPARK: CourtsResponse = {
  ...COURTS_RESPONSE,
  courts: [...COURTS_RESPONSE.courts, CLUBSPARK_COURT],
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
