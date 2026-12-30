// London date and time formatting (S10 R18.1, R18.3, R18.8). Court slots and alert times are London times, so every
// formatter pins `timeZone: "Europe/London"` and never reads Date's local getters: the same alert must read the same on
// a phone set to Auckland. Calendar dates are ISO "YYYY-MM-DD" strings, the form of NotificationSlot.date.

const LONDON: string = "Europe/London";

const DATE_PARTS: Intl.DateTimeFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: LONDON,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

// h23 rather than hour12: false, which some engines render midnight as "24:00" with.
const TIME: Intl.DateTimeFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: LONDON,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

const DAY: Intl.DateTimeFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: LONDON,
  weekday: "short",
  day: "numeric",
  month: "short",
});

const DAY_MS: number = 24 * 60 * 60 * 1000;

/** The London calendar date of `instant`, "YYYY-MM-DD". */
export function londonDate(instant: Date): string {
  // Built from parts so the order doesn't hang on a locale's date pattern.
  const parts: Record<string, string> = Object.fromEntries(
    DATE_PARTS.formatToParts(instant).map((part: Intl.DateTimeFormatPart) => [part.type, part.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/** London wall-clock time of `instant`, 24-hour "HH:mm". */
export function formatTime(instant: Date): string {
  return TIME.format(instant);
}

/** `instant` as "Sat 2 Jan, 14:00", London time. */
export function formatDateTime(instant: Date): string {
  return `${DAY.format(instant)}, ${TIME.format(instant)}`;
}

/** Noon UTC on `isoDate`, which falls on that same date in London whether the UK is on GMT or BST. */
function middayOf(isoDate: string): Date {
  return new Date(`${isoDate}T12:00:00Z`);
}

/** A calendar date as "Sat 2 Jan". */
export function formatDate(isoDate: string): string {
  return DAY.format(middayOf(isoDate));
}

/** "Today" or "Yesterday" against `now`'s London date, otherwise formatDate. */
export function formatDayHeading(isoDate: string, now: Date): string {
  const today: string = londonDate(now);
  if (isoDate === today) return "Today";
  const yesterday: string = new Date(middayOf(today).getTime() - DAY_MS).toISOString().slice(0, 10);
  if (isoDate === yesterday) return "Yesterday";
  return formatDate(isoDate);
}

/** Whether `isoDate` is `now`'s London date or later. */
export function isTodayOrLater(isoDate: string, now: Date): boolean {
  // ISO dates sort lexicographically in calendar order.
  return isoDate >= londonDate(now);
}
