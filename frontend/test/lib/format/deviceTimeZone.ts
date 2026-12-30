// Makes the device's time zone look like another one for the length of a synchronous call (S10 R18.8, Property 4).
//
// Jest can't change the process's TZ per case: each test file gets a copy of process.env, so assigning TZ there never
// reaches the runtime. Instead this swaps what a zone-dependent formatter reads, so code that forgets
// `timeZone: "Europe/London"` gives a different answer per case:
// - `Intl.DateTimeFormat` without a `timeZone` option resolves to `zone` (with or without `new`).
// - `Date.prototype.toLocaleString`, `toLocaleDateString` and `toLocaleTimeString` without one do too.
// - The local getters (`getFullYear`, `getMonth`, `getDate`, `getDay`, `getHours`, `getMinutes`, `getSeconds` and
//   `getTimezoneOffset`) answer for `zone`.
// Not covered: the local Date constructor (`new Date(y, m, d)`), the local setters, `Date.parse` of a string with no
// offset, and `toString`. The machine running the tests is usually in Europe/London, which is why the stub exists.
//
// A case only patches around the code under test, never around fast-check or Jest, and restores everything in
// `finally`.

const RealDateTimeFormat: typeof Intl.DateTimeFormat = Intl.DateTimeFormat;

const LOCALE_METHODS = ["toLocaleString", "toLocaleDateString", "toLocaleTimeString"] as const;
type LocaleMethod = (typeof LOCALE_METHODS)[number];
type LocaleFormatter = (this: Date, locales?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions) => string;

const GETTERS = [
  "getFullYear",
  "getMonth",
  "getDate",
  "getDay",
  "getHours",
  "getMinutes",
  "getSeconds",
  "getTimezoneOffset",
] as const;
type Getter = (typeof GETTERS)[number];

const WEEKDAYS: readonly string[] = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

interface ZonedFields {
  readonly year: number;
  /** 0 to 11, as getMonth answers. */
  readonly month: number;
  readonly day: number;
  /** 0 (Sunday) to 6, as getDay answers. */
  readonly weekday: number;
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
}

const fieldFormatters: Map<string, Intl.DateTimeFormat> = new Map<string, Intl.DateTimeFormat>();

function zonedFields(date: Date, zone: string): ZonedFields {
  let formatter: Intl.DateTimeFormat | undefined = fieldFormatters.get(zone);
  if (formatter === undefined) {
    formatter = new RealDateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      weekday: "short",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
    fieldFormatters.set(zone, formatter);
  }
  const parts: Record<string, string> = {};
  for (const part of formatter.formatToParts(date)) parts[part.type] = part.value;
  return {
    year: Number(parts.year),
    month: Number(parts.month) - 1,
    day: Number(parts.day),
    weekday: WEEKDAYS.indexOf(parts.weekday ?? ""),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    second: Number(parts.second),
  };
}

function zonedGetter(getter: Getter, zone: string): (this: Date) => number {
  return function zoned(this: Date): number {
    const time: number = this.getTime();
    if (Number.isNaN(time)) return Number.NaN;
    const fields: ZonedFields = zonedFields(this, zone);
    switch (getter) {
      case "getFullYear":
        return fields.year;
      case "getMonth":
        return fields.month;
      case "getDate":
        return fields.day;
      case "getDay":
        return fields.weekday;
      case "getHours":
        return fields.hour;
      case "getMinutes":
        return fields.minute;
      case "getSeconds":
        return fields.second;
      case "getTimezoneOffset": {
        const wholeSeconds: number = time - (((time % 1000) + 1000) % 1000);
        const wallClockAsUtc: number = Date.UTC(
          fields.year,
          fields.month,
          fields.day,
          fields.hour,
          fields.minute,
          fields.second,
        );
        return (wholeSeconds - wallClockAsUtc) / 60_000;
      }
    }
  };
}

/** Runs `run` as if the device were in `zone` (an IANA name), then puts everything back. */
export function withDeviceTimeZone<T>(zone: string, run: () => T): T {
  const withZone = (options: Intl.DateTimeFormatOptions | undefined): Intl.DateTimeFormatOptions => ({
    ...options,
    timeZone: options?.timeZone ?? zone,
  });

  const deviceDateTimeFormat: typeof Intl.DateTimeFormat = new Proxy(RealDateTimeFormat, {
    construct(target, args: [Intl.LocalesArgument?, Intl.DateTimeFormatOptions?]): object {
      return new target(args[0], withZone(args[1]));
    },
    apply(target, _thisArg, args: [Intl.LocalesArgument?, Intl.DateTimeFormatOptions?]): Intl.DateTimeFormat {
      return target(args[0], withZone(args[1]));
    },
  });

  const realLocaleMethods: Map<LocaleMethod, LocaleFormatter> = new Map<LocaleMethod, LocaleFormatter>();
  const realGetters: Map<Getter, (this: Date) => number> = new Map<Getter, (this: Date) => number>();

  Object.defineProperty(Intl, "DateTimeFormat", { value: deviceDateTimeFormat, configurable: true, writable: true });
  try {
    for (const method of LOCALE_METHODS) {
      const real: LocaleFormatter = Date.prototype[method] as LocaleFormatter;
      realLocaleMethods.set(method, real);
      Date.prototype[method] = function zoned(
        this: Date,
        locales?: Intl.LocalesArgument,
        options?: Intl.DateTimeFormatOptions,
      ): string {
        return real.call(this, locales, withZone(options));
      };
    }
    for (const getter of GETTERS) {
      realGetters.set(getter, Date.prototype[getter]);
      Date.prototype[getter] = zonedGetter(getter, zone);
    }
    return run();
  } finally {
    Object.defineProperty(Intl, "DateTimeFormat", { value: RealDateTimeFormat, configurable: true, writable: true });
    for (const [method, real] of realLocaleMethods) Date.prototype[method] = real;
    for (const [getter, real] of realGetters) Date.prototype[getter] = real;
  }
}
