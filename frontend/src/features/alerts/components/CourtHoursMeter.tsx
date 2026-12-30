// The Court_Hours_Meter (S10 R16.5): court-hours against the API's cap, with the cap read from GET /courts. The
// message above the cap is what tells the user why Save is off. The Setup_Flow uses it too (R14.2).
import type { CourtsResponse } from "@tennis/api-contracts";
import type { ReactElement } from "react";
import { ERROR } from "../../../ui/fieldStyles";
import { Meter } from "../../../ui/Meter";
import { courtHours } from "../model/courtHours";
import type { EditorState } from "../model/editorState";

export interface CourtHoursMeterProps {
  readonly state: EditorState;
  readonly limits: CourtsResponse["limits"];
}

export const TOO_MANY_COURT_HOURS: string = "Too many court-hours. Pick fewer courts or times.";

/** The warning starts at 90 % of the cap: 45 at today's cap of 50 (R16.5), and it follows the cap if that changes. */
function warningFrom(max: number): number {
  return Math.ceil(max * 0.9);
}

export function CourtHoursMeter({ state, limits }: CourtHoursMeterProps): ReactElement {
  const value: number = courtHours(state);
  const max: number = limits.maxSubscriptionRows;
  return (
    <div className="flex flex-col gap-1.5">
      <Meter label="Court-hours" value={value} max={max} warningFrom={warningFrom(max)} />
      {/* Polite and always present, so crossing the cap is announced as it happens. */}
      <div aria-live="polite">{value > max && <p className={ERROR}>{TOO_MANY_COURT_HOURS}</p>}</div>
    </div>
  );
}
