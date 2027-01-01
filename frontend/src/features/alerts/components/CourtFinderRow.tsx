// One row of the Court_Finder's Result_List (S17 R7.4, R7.5, R9.2, R9.6). The whole row is the control. It is a button with
// the checkbox role and aria-checked, so a screen reader announces "checkbox, checked" and a Space or Enter press
// toggles it; the tick shows the state without relying on colour (R9.6).
import type { CourtView } from "@tennis/api-contracts";
import { Check } from "lucide-react";
import type { ReactElement } from "react";
import { cx } from "../../../ui/cx";
import { formatDistance } from "../model/geo";

export interface CourtFinderRowProps {
  readonly court: CourtView;
  readonly selected: boolean;
  /** Set when the cap is reached and this court isn't chosen (R7.8). */
  readonly disabled: boolean;
  /** Present in distance mode only (R5.3). */
  readonly miles: number | undefined;
  readonly onToggle: (id: string) => void;
}

export function CourtFinderRow({ court, selected, disabled, miles, onToggle }: CourtFinderRowProps): ReactElement {
  const count: string = `${court.courtCount} ${court.courtCount === 1 ? "court" : "courts"}`;
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={selected}
      disabled={disabled}
      onClick={() => onToggle(court.id)}
      className={cx(
        "flex min-h-11 w-full cursor-pointer items-start gap-3 rounded-card border border-line bg-surface p-4 text-left",
        "transition-colors duration-150 ease-out-state hover:border-control-border motion-reduce:transition-none",
        "disabled:cursor-not-allowed disabled:opacity-50",
        selected && "border-grass",
      )}
    >
      <span
        aria-hidden="true"
        className={cx(
          "mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded border border-control-border text-on-grass",
          selected && "border-grass bg-grass",
        )}
      >
        {selected && <Check className="size-4" />}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="break-words font-semibold text-ink">{court.name}</span>
        <span className="break-words text-sm text-ink-muted">
          {court.area} · {count} · {court.providerName}
        </span>
      </span>
      {miles !== undefined && <span className="shrink-0 text-sm text-ink-muted">{formatDistance(miles)}</span>}
    </button>
  );
}
