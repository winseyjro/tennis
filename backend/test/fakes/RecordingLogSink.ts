import type { LogSink } from "../../src/entrypoints/shared/observability";

export type LogLevel = "info" | "warn" | "error";

/** One log call, normalised so a test doesn't depend on which Powertools call form the handler used. */
export interface LogEntry {
  readonly level: LogLevel;
  readonly message: string;
  /** Every attribute the call carried, from a message object and from extra inputs, merged. */
  readonly attributes: Readonly<Record<string, unknown>>;
}

type LogArgs = Parameters<LogSink["info"]>;
type LambdaContextArg = Parameters<LogSink["addContext"]>[0];

/**
 * A LogSink that records every call instead of writing JSON to stdout. Handlers receive their LogSink as an
 * argument (D8), so tests use this instead of capturing Powertools output.
 */
export class RecordingLogSink implements LogSink {
  readonly entries: LogEntry[] = [];
  readonly contexts: LambdaContextArg[] = [];

  info(...args: LogArgs): void {
    this.record("info", args);
  }

  warn(...args: LogArgs): void {
    this.record("warn", args);
  }

  error(...args: LogArgs): void {
    this.record("error", args);
  }

  addContext(context: LambdaContextArg): void {
    this.contexts.push(context);
  }

  /** The entries with this message, at any level. */
  withMessage(message: string): LogEntry[] {
    return this.entries.filter((entry: LogEntry) => entry.message === message);
  }

  // Powertools accepts `info("msg", { a })`, `info({ message: "msg", a })`, `info("msg", error)` and
  // `info("msg", "extra")`; all of them become one message plus one attribute map here.
  private record(level: LogLevel, [input, ...extra]: LogArgs): void {
    const attributes: Record<string, unknown> = {};
    let message: string;
    if (typeof input === "string") {
      message = input;
    } else {
      const { message: text, ...rest } = input;
      message = String(text);
      Object.assign(attributes, rest);
    }
    for (const item of extra) {
      if (item instanceof Error) attributes["error"] = item;
      else if (typeof item === "string") attributes["extra"] = item;
      else Object.assign(attributes, item);
    }
    this.entries.push({ level, message, attributes });
  }
}
