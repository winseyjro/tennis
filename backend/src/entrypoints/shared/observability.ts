import { Logger } from "@aws-lambda-powertools/logger";

// The one place that imports Powertools Logger (R10.5), and the one logger every Lambda in this process uses (D9).
// Powertools reads the service name from POWERTOOLS_SERVICE_NAME and the level from POWERTOOLS_LOG_LEVEL itself,
// which TennisFunction sets, so nothing here reads process.env.
export const logger: Logger = new Logger();

/** The part of the Logger the handlers use, so handler factories take it as an argument and tests pass a recorder. */
export type LogSink = Pick<Logger, "info" | "warn" | "error" | "addContext">;
