// The times editor (S10 R16.2 to R16.4, R16.10): a switch between "Same times every day" (seven day toggles and one
// From–To pair) and "Per day" (a row per day, Monday first, each with its own pairs and "Add time"). Ranges on a day
// that come to overlap or touch are merged as they're edited, and the merge is said in a polite live region, because
// a range disappearing without a word would look like a lost edit. The Setup_Flow's times step uses it too (R14.2).
import { Plus, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, type ReactElement } from "react";
import { Button } from "../../../ui/Button";
import { DayToggleGroup } from "../../../ui/DayToggleGroup";
import { ERROR } from "../../../ui/fieldStyles";
import { SegmentedControl, type SegmentedOption } from "../../../ui/SegmentedControl";
import { TimeSelect } from "../../../ui/TimeSelect";
import {
  addDayRange,
  nextRange,
  removeDayRange,
  setDayRange,
  setMode,
  setSameDays,
  setSameRange,
  withEnd,
  withStart,
  type DayEdit,
} from "../edits";
import { DAYS, DISPLAY_DAYS, type Day, type EditorState, type HourRange } from "../model/editorState";
import type { Problem } from "../model/validate";
import { DAY_NAMES, hourLabel, rangeLabel } from "./labels";

export interface TimesEditorProps {
  readonly state: EditorState;
  readonly onChange: (state: EditorState) => void;
  /** validate's problems for the whole state; the editor shows the one about times. */
  readonly problems: readonly Problem[];
}

const MODES: ReadonlyArray<SegmentedOption<EditorState["mode"]>> = [
  { id: "same", label: "Same times every day" },
  { id: "perDay", label: "Per day" },
];

const UK_TIME_ZONE = "Europe/London";

/** Read on every render rather than once at load, so a device that changes zone mid-session shows the right note. */
function deviceIsOnUkTime(): boolean {
  return Intl.DateTimeFormat().resolvedOptions().timeZone === UK_TIME_ZONE;
}

function isDay(value: number): value is Day {
  return (DAYS as readonly number[]).includes(value);
}

export function TimesEditor({ state, onChange, problems }: TimesEditorProps): ReactElement {
  const [mergeMessage, setMergeMessage] = useState<string>("");
  const hasNoTimes: boolean = problems.some((problem: Problem) => problem.code === "noTimes");

  function change(next: EditorState): void {
    setMergeMessage("");
    onChange(next);
  }

  function changeDay(edit: DayEdit): void {
    onChange(edit.state);
    setMergeMessage(
      edit.merged === undefined
        ? ""
        : `Merged times on ${DAY_NAMES[edit.merged.day]} that overlapped or touched. ` +
        `${DAY_NAMES[edit.merged.day]} is now ${edit.merged.ranges.map(rangeLabel).join(" and ")}.`,
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <SegmentedControl
        label="When"
        options={MODES}
        value={state.mode}
        onChange={(mode: EditorState["mode"]) => change(setMode(state, mode))}
      />
      {state.mode === "same" ? (
        <SameTimes state={state} onChange={change} hasNoTimes={hasNoTimes} />
      ) : (
        <div className="flex flex-col gap-3">
          {hasNoTimes && <p className={ERROR}>Add at least one time</p>}
          {DISPLAY_DAYS.map((day: Day) => (
            <DayRow key={day} day={day} state={state} onChange={change} onDayEdit={changeDay} />
          ))}
        </div>
      )}
      {!deviceIsOnUkTime() && <p className="text-sm text-ink-muted">Times are UK time.</p>}
      {/* In the page from the start, so screen readers know the region before its first message (R23.6). */}
      <p aria-live="polite" className="sr-only">
        {mergeMessage}
      </p>
    </div>
  );
}

interface SameTimesProps {
  readonly state: EditorState;
  readonly onChange: (state: EditorState) => void;
  readonly hasNoTimes: boolean;
}

function SameTimes({ state, onChange, hasNoTimes }: SameTimesProps): ReactElement {
  const { range } = state.same;
  return (
    <div className="flex flex-col gap-4">
      <DayToggleGroup
        label="Days"
        value={[...state.same.days]}
        onChange={(days: number[]) => onChange(setSameDays(state, days.filter(isDay)))}
        errorMessage={hasNoTimes ? "Pick at least one day" : undefined}
      />
      <div className="grid grid-cols-2 gap-3">
        <TimeSelect
          label="From"
          kind="start"
          value={range.start}
          onChange={(hour: number) => onChange(setSameRange(state, withStart(range, hour)))}
        />
        <TimeSelect
          label="To"
          kind="end"
          value={range.end}
          after={range.start}
          onChange={(hour: number) => onChange(setSameRange(state, withEnd(range, hour)))}
        />
      </div>
      {/* The end is exclusive, so a 22:00 end watches sessions that start at 21:00 at the latest. */}
      <p className="text-sm text-ink-muted">
        Includes sessions starting up to <span className="font-semibold tabular-nums text-ink">{hourLabel(range.end - 1)}</span>.
      </p>
    </div>
  );
}

interface DayRowProps {
  readonly day: Day;
  readonly state: EditorState;
  readonly onChange: (state: EditorState) => void;
  readonly onDayEdit: (edit: DayEdit) => void;
}

function DayRow({ day, state, onChange, onDayEdit }: DayRowProps): ReactElement {
  const ranges: readonly HourRange[] = state.perDay[day];
  const name: string = DAY_NAMES[day];
  const row = useRef<HTMLFieldSetElement>(null);
  // A removed range takes its Remove button with it, so focus moves to the row's last button (Add time) rather
  // than dropping to the page.
  const refocus = useRef<boolean>(false);
  useEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    const buttons: NodeListOf<HTMLButtonElement> | undefined = row.current?.querySelectorAll("button");
    buttons?.[buttons.length - 1]?.focus();
  });

  return (
    <fieldset ref={row} className="min-w-0 border-t border-line pt-3">
      <legend className="sr-only">{name}</legend>
      {/* The legend is for screen readers; this is its visible twin, laid out as an ordinary block. */}
      <p aria-hidden="true" className="mb-2 text-sm font-semibold text-ink">
        {name}
      </p>
      <div className="flex flex-col gap-3">
        {ranges.length === 0 && <p className="text-sm text-ink-muted">No times</p>}
        {ranges.map((range: HourRange, index: number) => (
          // By position, not by hours: changing a range's hours mustn't remount its selects and lose focus.
          <div key={index} className="flex items-end gap-2">
            <div className="grid flex-1 grid-cols-2 gap-3">
              <TimeSelect
                label="From"
                kind="start"
                value={range.start}
                onChange={(hour: number) => onDayEdit(setDayRange(state, day, index, withStart(range, hour)))}
              />
              <TimeSelect
                label="To"
                kind="end"
                value={range.end}
                after={range.start}
                onChange={(hour: number) => onDayEdit(setDayRange(state, day, index, withEnd(range, hour)))}
              />
            </div>
            <Button
              variant="ghost"
              aria-label={`Remove ${name} ${rangeLabel(range)}`}
              onPress={() => {
                refocus.current = true;
                onChange(removeDayRange(state, day, index));
              }}
            >
              <Trash2 aria-hidden="true" className="size-5" />
            </Button>
          </div>
        ))}
        <Button
          variant="ghost"
          className="self-start"
          isDisabled={nextRange(state, day) === null}
          onPress={() => onChange(addDayRange(state, day))}
        >
          <Plus aria-hidden="true" className="size-5" />
          Add time
        </Button>
      </div>
    </fieldset>
  );
}
