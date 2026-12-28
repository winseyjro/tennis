// TennisFunction entry for the Notifier: wiring only (D8). Composition runs once per cold start, at import, and parses
// the three table names, SENDER_ADDRESS and SES_CONFIGURATION_SET then, so a missing variable fails the first
// invocation with its name. The paced sender it builds lives as long as the container (S06 D7).
import { buildNotifyUser } from "../../composition/notifyUser";
import { logger } from "../shared/observability";
import { createNotifierHandler, type NotifierHandler } from "./createNotifierHandler";
export const handler: NotifierHandler = createNotifierHandler({ notifyUser: buildNotifyUser(), logger });
