// The package entry, imported by the backend and the SPA. Each name is both a Zod schema and its inferred type.
// The list is explicit so that a new export is a deliberate change (contracts.test.ts checks the exact set).
export { ROUTES } from "./routes";
export { DayTimeWindowBody, DayTimeWindowView, PreferencesBody, PreferencesResponse } from "./preferences";
export { NotificationSlot, NotificationView, NotificationsQuery, NotificationsResponse } from "./notifications";
export { ErrorResponse } from "./errors";
export { CourtView, CourtsResponse } from "./courts";
