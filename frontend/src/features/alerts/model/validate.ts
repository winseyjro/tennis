// The editor disables Save while validate reports a problem, so the rules here mirror Preferences.create: a state
// passes exactly when the PUT would (S10 R15.5, R15.6, Property 3). Court IDs and caps come from GET /courts rather
// than a copy, so a catalogue or cap change on the server needs no frontend release.
import type { CourtsResponse, CourtView } from "@tennis/api-contracts";
import { courtHours } from "./courtHours";
import type { EditorState } from "./editorState";
import { currentTimes } from "./times";

export type Problem =
  | { readonly code: "noCourts" }
  | { readonly code: "unknownCourt"; readonly courtId: string }
  | { readonly code: "tooManyCourts"; readonly count: number; readonly max: number }
  | { readonly code: "noTimes" }
  | { readonly code: "tooManyCourtHours"; readonly courtHours: number; readonly max: number };

/**
 * Every problem at once, in the order the editor shows them: courts, then times, then the court-hours cap. A paused
 * state is checked the same way, because the API validates it too.
 */
export function validate(
  state: EditorState,
  courts: readonly CourtView[],
  limits: CourtsResponse["limits"],
): Problem[] {
  const problems: Problem[] = [];
  if (state.courts.size === 0) {
    problems.push({ code: "noCourts" });
  }
  const known: ReadonlySet<string> = new Set(courts.map((court: CourtView) => court.id));
  for (const courtId of state.courts) {
    if (!known.has(courtId)) {
      problems.push({ code: "unknownCourt", courtId });
    }
  }
  if (state.courts.size > limits.maxCourts) {
    problems.push({ code: "tooManyCourts", count: state.courts.size, max: limits.maxCourts });
  }
  if (currentTimes(state).length === 0) {
    problems.push({ code: "noTimes" });
  }
  // Reported even alongside other problems, unlike the domain, which only counts rows once all else is valid: the
  // meter shows the same number either way, and the verdict (any problem or none) is unchanged.
  const hours: number = courtHours(state);
  if (hours > limits.maxSubscriptionRows) {
    problems.push({ code: "tooManyCourtHours", courtHours: hours, max: limits.maxSubscriptionRows });
  }
  return problems;
}
