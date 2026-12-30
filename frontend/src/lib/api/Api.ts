// The Api_Client port (S10 R11). Screens and query hooks depend on this interface only; HttpApi is the adapter the
// app ships, and the tests use the Fake_Api in frontend/test/fakes/.
import type { CourtsResponse, NotificationsResponse, PreferencesBody, PreferencesResponse } from "@tennis/api-contracts";

export interface Api {
  /** GET /courts: the court catalogue, booking-link templates and preference caps. */
  listCourts(): Promise<CourtsResponse>;
  /** GET /me/preferences, or null when the user has none saved yet (a 404, R11.5). */
  getPreferences(): Promise<PreferencesResponse | null>;
  /** PUT /me/preferences with a body that passes PreferencesBody (R11.7). */
  savePreferences(body: PreferencesBody): Promise<PreferencesResponse>;
  /** GET /me/notifications, newest first; pass the previous page's nextCursor for the next page (R12.3). */
  listNotifications(cursor?: string): Promise<NotificationsResponse>;
}
