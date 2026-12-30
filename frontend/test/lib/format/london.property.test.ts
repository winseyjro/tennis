// London date and time formatting (S10 R18.1, R18.3, R18.8): `frontend/src/lib/format/london.ts`, used by History
// and Home. Every instant is shown in Europe/London whatever the device's zone, so the same alert reads the same on a
// phone in Auckland. Each case runs under each device zone through withDeviceTimeZone (deviceTimeZone.ts), which
// makes a formatter that leaves out `timeZone: "Europe/London"`, or reads Date's local getters, answer differently.
// Each zone also gets its own copy of the module, loaded under that zone, so a formatter built once at import time
// is caught as well as one built per call.
//
// The contract for task 13.2. Instants are `Date`s; calendar dates are ISO `YYYY-MM-DD` strings, the form of
// NotificationSlot.date and the backend's LondonDate.
// - londonDate(instant): the London calendar date of the instant, "YYYY-MM-DD".
// - formatTime(instant): London wall-clock time, 24-hour "HH:mm" ("00:00", never "24:00").
// - formatDateTime(instant): "ddd d MMM, HH:mm", for example "Sat 2 Jan, 14:00".
// - formatDate(date): a calendar date as "ddd d MMM", for example "Sat 2 Jan".
// - formatDayHeading(date, now): "Today" or "Yesterday" against now's London date, otherwise formatDate(date).
// - isTodayOrLater(date, now): whether date is now's London date or later.
// The fixed cases avoid September, which en-GB writes "Sept" in current ICU data.
import * as fc from "fast-check";
import type * as LondonModule from "../../../src/lib/format/london";
import { withDeviceTimeZone } from "./deviceTimeZone";

type London = typeof LondonModule;

/** R18.8's three zones, and London itself, where the device and the app agree. */
const DEVICE_ZONES: readonly string[] = ["Europe/London", "UTC", "America/Los_Angeles", "Pacific/Auckland"];

/** A fresh copy of the module, imported as if the device were in `zone`. */
function importIn(zone: string): London {
  return withDeviceTimeZone(zone, () => {
    let loaded: London | undefined;
    jest.isolateModules(() => {
      loaded = jest.requireActual<London>("../../../src/lib/format/london");
    });
    if (loaded === undefined) throw new Error(`london.ts didn't load under ${zone}`);
    return loaded;
  });
}

const LONDON_BY_ZONE: ReadonlyMap<string, London> = new Map(
  DEVICE_ZONES.map((zone: string) => [zone, importIn(zone)] as const),
);

/** Runs `run` with the device in `zone`, against the copy of the module imported there. */
function inZone<T>(zone: string, run: (london: London) => T): T {
  const london: London | undefined = LONDON_BY_ZONE.get(zone);
  if (london === undefined) throw new Error(`No module for ${zone}`);
  return withDeviceTimeZone(zone, () => run(london));
}

const DAY_MS: number = 24 * 60 * 60 * 1000;

/** The UK's clock changes around the fixed cases: forward at 01:00 UTC, back at 01:00 UTC. */
const CLOCK_CHANGES: readonly Date[] = [
  new Date("2026-03-29T01:00:00Z"),
  new Date("2026-10-25T01:00:00Z"),
  new Date("2027-03-28T01:00:00Z"),
  new Date("2027-10-31T01:00:00Z"),
];

/** Every formatter's answer for one instant and one calendar date near it. */
function formatAll(london: London, instant: Date, date: string): Record<string, string | boolean> {
  return {
    londonDate: london.londonDate(instant),
    time: london.formatTime(instant),
    dateTime: london.formatDateTime(instant),
    date: london.formatDate(date),
    heading: london.formatDayHeading(date, instant),
    todayOrLater: london.isTodayOrLater(date, instant),
  };
}

describe("S10 deviceTimeZone stub", () => {
  // The property below is only as good as this stub: these show it changes what zone-dependent code returns.
  const instant: Date = new Date("2026-03-29T23:30:00Z");

  it.each([
    ["UTC", 29, 23, 0, "23:30"],
    ["America/Los_Angeles", 29, 16, 420, "16:30"],
    ["Pacific/Auckland", 30, 12, -780, "12:30"],
  ])("under %s, local getters and zone-less formatters answer for that zone", (zone, date, hours, offset, time) => {
    withDeviceTimeZone(zone, () => {
      expect(instant.getDate()).toBe(date);
      expect(instant.getHours()).toBe(hours);
      expect(instant.getMinutes()).toBe(30);
      expect(instant.getTimezoneOffset()).toBe(offset);
      expect(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" }).format(instant)).toBe(time);
      expect(instant.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })).toBe(time);
      // An explicit zone still wins.
      expect(
        new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit" }).format(
          instant,
        ),
      ).toBe("00:30");
    });
  });

  it("puts the real Intl.DateTimeFormat and Date methods back afterwards", () => {
    const realFormat: typeof Intl.DateTimeFormat = Intl.DateTimeFormat;
    const realGetHours: () => number = Date.prototype.getHours;
    expect(() =>
      withDeviceTimeZone("Pacific/Auckland", () => {
        throw new Error("boom");
      }),
    ).toThrow("boom");
    expect(Intl.DateTimeFormat).toBe(realFormat);
    expect(Date.prototype.getHours).toBe(realGetHours);
  });
});

describe("R18.8 London formatting doesn't depend on the device's time zone", () => {
  // Feature: 10-frontend-app, Property 4: London formatting doesn't depend on the device's time zone
  // **Validates: Requirements 18.8**
  it("Property 4: every formatter gives the same answer under UTC, America/Los_Angeles and Pacific/Auckland", async () => {
    const anyInstant: fc.Arbitrary<Date> = fc.date({
      min: new Date("2020-01-01T00:00:00Z"),
      max: new Date("2035-12-31T23:59:59Z"),
      noInvalidDate: true,
    });
    // Within a day and a half of a UK clock change, where an offset mistake shows.
    const nearClockChange: fc.Arbitrary<Date> = fc
      .tuple(fc.constantFrom(...CLOCK_CHANGES), fc.integer({ min: -36 * 60, max: 36 * 60 }))
      .map(([change, minutes]: [Date, number]) => new Date(change.getTime() + minutes * 60_000));
    // A calendar date up to four days either side of the instant's UTC date, so "Today", "Yesterday", other days and
    // both answers of isTodayOrLater all come up.
    const dayOffset: fc.Arbitrary<number> = fc.integer({ min: -4, max: 4 });

    await fc.assert(
      fc.property(fc.oneof(anyInstant, nearClockChange), dayOffset, (instant: Date, offset: number) => {
        const date: string = new Date(instant.getTime() + offset * DAY_MS).toISOString().slice(0, 10);
        const [inLondon, ...others] = DEVICE_ZONES.map((zone: string) =>
          inZone(zone, (london: London) => formatAll(london, instant, date)),
        );
        for (const other of others) expect(other).toEqual(inLondon);
      }),
      { numRuns: 100 },
    );
  });
});

describe.each(DEVICE_ZONES)("R18.8 fixed cases with the device in %s", (zone: string) => {
  const london = <T>(run: (module: London) => T): T => inZone(zone, run);

  describe("29 March 2026, clocks go forward at 01:00 UTC", () => {
    it.each([
      ["2026-03-28T23:30:00Z", "2026-03-28", "23:30", "Sat 28 Mar, 23:30"],
      ["2026-03-29T00:00:00Z", "2026-03-29", "00:00", "Sun 29 Mar, 00:00"],
      ["2026-03-29T00:59:00Z", "2026-03-29", "00:59", "Sun 29 Mar, 00:59"],
      ["2026-03-29T01:00:00Z", "2026-03-29", "02:00", "Sun 29 Mar, 02:00"],
      ["2026-03-29T22:59:00Z", "2026-03-29", "23:59", "Sun 29 Mar, 23:59"],
      ["2026-03-29T23:00:00Z", "2026-03-30", "00:00", "Mon 30 Mar, 00:00"],
    ])("%s is %s at %s London time", (iso: string, date: string, time: string, dateTime: string) => {
      const instant: Date = new Date(iso);
      expect(london((m) => m.londonDate(instant))).toBe(date);
      expect(london((m) => m.formatTime(instant))).toBe(time);
      expect(london((m) => m.formatDateTime(instant))).toBe(dateTime);
    });

    // 23:30 UTC on 29 March is 00:30 on Monday 30 March in London.
    it.each([
      ["2026-03-31", "Tue 31 Mar", true],
      ["2026-03-30", "Today", true],
      ["2026-03-29", "Yesterday", false],
      ["2026-03-28", "Sat 28 Mar", false],
    ])("R18.1 R18.3 at 2026-03-29T23:30Z, %s is headed %s", (date: string, heading: string, todayOrLater: boolean) => {
      const now: Date = new Date("2026-03-29T23:30:00Z");
      expect(london((m) => m.formatDayHeading(date, now))).toBe(heading);
      expect(london((m) => m.isTodayOrLater(date, now))).toBe(todayOrLater);
    });
  });

  describe("25 October 2026, clocks go back at 01:00 UTC", () => {
    it.each([
      ["2026-10-24T22:59:00Z", "2026-10-24", "23:59", "Sat 24 Oct, 23:59"],
      ["2026-10-24T23:00:00Z", "2026-10-25", "00:00", "Sun 25 Oct, 00:00"],
      // 01:00 to 02:00 happens twice: once in BST, once in GMT.
      ["2026-10-25T00:30:00Z", "2026-10-25", "01:30", "Sun 25 Oct, 01:30"],
      ["2026-10-25T01:30:00Z", "2026-10-25", "01:30", "Sun 25 Oct, 01:30"],
      ["2026-10-25T23:59:00Z", "2026-10-25", "23:59", "Sun 25 Oct, 23:59"],
      ["2026-10-26T00:00:00Z", "2026-10-26", "00:00", "Mon 26 Oct, 00:00"],
    ])("%s is %s at %s London time", (iso: string, date: string, time: string, dateTime: string) => {
      const instant: Date = new Date(iso);
      expect(london((m) => m.londonDate(instant))).toBe(date);
      expect(london((m) => m.formatTime(instant))).toBe(time);
      expect(london((m) => m.formatDateTime(instant))).toBe(dateTime);
    });

    // 23:30 UTC on 24 October is 00:30 BST on Sunday 25 October in London.
    it.each([
      ["2026-10-26", "Mon 26 Oct", true],
      ["2026-10-25", "Today", true],
      ["2026-10-24", "Yesterday", false],
      ["2026-10-23", "Fri 23 Oct", false],
    ])("R18.1 R18.3 at 2026-10-24T23:30Z, %s is headed %s", (date: string, heading: string, todayOrLater: boolean) => {
      const now: Date = new Date("2026-10-24T23:30:00Z");
      expect(london((m) => m.formatDayHeading(date, now))).toBe(heading);
      expect(london((m) => m.isTodayOrLater(date, now))).toBe(todayOrLater);
    });
  });

  describe("R18.1 across a year end", () => {
    it.each([
      ["2027-01-02", "Sat 2 Jan", true],
      ["2027-01-01", "Today", true],
      ["2026-12-31", "Yesterday", false],
      ["2026-12-30", "Wed 30 Dec", false],
    ])("at 2027-01-01T00:30Z, %s is headed %s", (date: string, heading: string, todayOrLater: boolean) => {
      const now: Date = new Date("2027-01-01T00:30:00Z");
      expect(london((m) => m.formatDayHeading(date, now))).toBe(heading);
      expect(london((m) => m.isTodayOrLater(date, now))).toBe(todayOrLater);
    });
  });

  it.each([
    ["2027-01-02", "Sat 2 Jan"],
    ["2026-03-29", "Sun 29 Mar"],
    ["2026-10-25", "Sun 25 Oct"],
    ["2026-04-04", "Sat 4 Apr"],
  ])("R18.1 formatDate(%s) is %s", (date: string, formatted: string) => {
    expect(london((m) => m.formatDate(date))).toBe(formatted);
  });
});
