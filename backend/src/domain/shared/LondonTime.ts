// Built once: constructing an Intl.DateTimeFormat is far slower than formatting with one.
// h23 keeps midnight as "00", not "24", which some engines give for hour12: false.
const LONDON_TIME: Intl.DateTimeFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** The wall-clock time in Europe/London at instant `now`, as fixed-width HH:mm (00:00 to 23:59), so two values
 *  compare correctly as strings. */
export function londonTimeOfDay(now: Date): string {
  const parts: Intl.DateTimeFormatPart[] = LONDON_TIME.formatToParts(now);
  const hour: string = parts.find((part) => part.type === "hour")?.value ?? "";
  const minute: string = parts.find((part) => part.type === "minute")?.value ?? "";
  return `${hour}:${minute}`;
}
