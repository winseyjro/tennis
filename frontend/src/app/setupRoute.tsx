// The /setup route's screen: the Setup_Flow built from the Alerts_Editor's parts (S10 R14.2). Features may not import
// each other (R5.8), so the alerts parts meet the setup screen here, in app/, and routes.tsx loads this file as the
// route's lazy chunk. If the alerts model gains a problem code, SetupScreen's SetupProblemCode stops matching and this
// file fails to compile until a step owns the new code.
import type { ReactElement } from "react";
import { CourtHoursMeter } from "../features/alerts/components/CourtHoursMeter";
import { CourtFinder } from "../features/alerts/components/CourtFinder";
import { CourtsUnavailable } from "../features/alerts/components/CourtsUnavailable";
import { DAY_NAMES, rangeLabel } from "../features/alerts/components/labels";
import { TimePresets } from "../features/alerts/components/TimePresets";
import { TimesEditor } from "../features/alerts/components/TimesEditor";
import { setCourts } from "../features/alerts/edits";
import type { EditorState } from "../features/alerts/model/editorState";
import { toBody } from "../features/alerts/model/toBody";
import { validate, type Problem } from "../features/alerts/model/validate";
import { SetupScreen, type SetupParts } from "../features/setup/SetupScreen";

/**
 * A first run starts with nothing chosen: no courts and no days, so every alert is one the user picked. The range is
 * what the From and To selects show until then, the same weekday-evening default the editor uses.
 */
const FIRST_RUN: EditorState = {
  courts: new Set<string>(),
  mode: "same",
  same: { days: new Set(), range: { start: 18, end: 22 } },
  perDay: { 0: [], 1: [], 2: [], 3: [], 4: [], 5: [], 6: [] },
  active: true,
};

const ALERTS_PARTS: SetupParts<EditorState, Problem> = {
  initialState: FIRST_RUN,
  setCourts,
  validate,
  toBody,
  dayNames: DAY_NAMES,
  rangeLabel,
  CourtFinder,
  TimesEditor,
  TimePresets,
  CourtHoursMeter,
  CourtsUnavailable,
};

export function SetupRoute(): ReactElement {
  return <SetupScreen parts={ALERTS_PARTS} />;
}
