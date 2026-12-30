// A read-only week of watched (day, hour) pairs as a real table, so screen readers announce each cell with its day
// and hour headers (S10 R17.4). Watched cells say "Watched" in text and carry a tick, not only a ball fill (R23.7).
import { Check } from "lucide-react";
import { cx } from "./cx";

// Days are numbered as the API numbers them, 0 (Sunday) to 6 (Saturday), and shown Monday first.
const DAYS = [
  { day: 1, short: "Mon", name: "Monday" },
  { day: 2, short: "Tue", name: "Tuesday" },
  { day: 3, short: "Wed", name: "Wednesday" },
  { day: 4, short: "Thu", name: "Thursday" },
  { day: 5, short: "Fri", name: "Friday" },
  { day: 6, short: "Sat", name: "Saturday" },
  { day: 0, short: "Sun", name: "Sunday" },
] as const;

export interface WatchedHour {
  readonly day: number;
  readonly hour: number;
}

export interface WeekHeatmapProps {
  readonly caption: string;
  /** The row hours, in display order. */
  readonly hours: readonly number[];
  readonly watched: readonly WatchedHour[];
  readonly className?: string;
}

const hourLabel = (hour: number): string => `${String(hour).padStart(2, "0")}:00`;

export function WeekHeatmap({ caption, hours, watched, className }: WeekHeatmapProps) {
  const isWatched = new Set(watched.map(({ day, hour }) => `${day}:${hour}`));
  return (
    <table className={cx("w-full table-fixed border-collapse text-sm", className)}>
      <caption className="mb-2 text-left font-semibold text-ink">{caption}</caption>
      <thead>
        <tr>
          <th scope="col" className="w-14 p-1 text-left font-medium text-ink-muted">
            <span className="sr-only">Time</span>
          </th>
          {DAYS.map(({ day, short, name }) => (
            <th key={day} scope="col" className="p-1 text-center text-xs font-medium text-ink-muted">
              <span aria-hidden="true">{short}</span>
              <span className="sr-only">{name}</span>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {hours.map((hour) => (
          <tr key={hour}>
            <th scope="row" className="p-1 text-left font-medium tabular-nums text-ink-muted">
              {hourLabel(hour)}
            </th>
            {DAYS.map(({ day }) => {
              const watchedHere = isWatched.has(`${day}:${hour}`);
              return (
                <td
                  key={day}
                  className={cx("h-8 border border-line p-0 text-center", watchedHere && "bg-ball text-on-ball")}
                >
                  {watchedHere && (
                    <>
                      <Check aria-hidden="true" className="mx-auto size-4" />
                      <span className="sr-only">Watched</span>
                    </>
                  )}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
