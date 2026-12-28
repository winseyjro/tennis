// TennisFunction entry for GET /me/notifications: wiring only (R14.2). Composition runs once per cold start, at
// import, and parses NOTIFICATION_HISTORY_TABLE then, so a missing variable fails the first invocation with its name.
import { buildListNotifications } from "../../composition/listNotifications";
import { logger } from "../shared/observability";
import { type ApiHandler, createListNotificationsHandler } from "./createListNotificationsHandler";

export const handler: ApiHandler = createListNotificationsHandler({
  listNotifications: buildListNotifications(),
  logger,
});
