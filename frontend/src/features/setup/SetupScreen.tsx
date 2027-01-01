// The first-run Setup_Flow at /setup (S10 R14): courts, then times, then a review that turns alerts on. The steps
// are one screen with a step indicator, not routes of their own, so Back and Next keep every choice in one draft.
//
// It uses the Alerts_Editor's own court picker, times editor, presets and Court_Hours_Meter (R14.2), but a feature
// may not import another feature's folder, even for a type (R5.8). So this file declares what it needs from those
// parts as SetupParts, generic over the editor's state and problem types, and src/app/setupRoute.tsx passes the
// alerts ones in. The problem codes are spelled out here so that a new code in the alerts model fails to compile at
// that composition until someone decides which step owns it.
import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { CourtsResponse, CourtView, PreferencesBody, PreferencesResponse } from "@tennis/api-contracts";
import { Check } from "lucide-react";
import { useEffect, useRef, useState, type ComponentType, type ReactElement } from "react";
import { useNavigate } from "react-router";
import type { Api } from "../../lib/api/Api";
import { useApi } from "../../lib/api/ApiContext";
import { ApiError } from "../../lib/api/errors";
import { queryKeys, useCourts } from "../../lib/api/queries";
import { Alert } from "../../ui/Alert";
import { Button } from "../../ui/Button";
import { cx } from "../../ui/cx";
import { Skeleton } from "../../ui/Skeleton";
import { useToast } from "../../ui/Toast";

type Limits = CourtsResponse["limits"];
type Day = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export type SetupProblemCode = "noCourts" | "unknownCourt" | "tooManyCourts" | "noTimes" | "tooManyCourtHours";

export interface SetupProblem {
  readonly code: SetupProblemCode;
}

export interface SetupState {
  readonly courts: ReadonlySet<string>;
}

export interface CourtFinderPartProps<P extends SetupProblem> {
  readonly courts: readonly CourtView[];
  readonly value: ReadonlySet<string>;
  readonly onChange: (courts: ReadonlySet<string>) => void;
  readonly problems: readonly P[];
  /** `limits.maxCourts` from GET /courts. */
  readonly maxCourts: number;
}

export interface TimesEditorPartProps<S extends SetupState, P extends SetupProblem> {
  readonly state: S;
  readonly onChange: (state: S) => void;
  readonly problems: readonly P[];
}

export interface TimePresetsPartProps<S extends SetupState> {
  readonly state: S;
  readonly onChange: (state: S) => void;
}

export interface CourtHoursMeterPartProps<S extends SetupState> {
  readonly state: S;
  readonly limits: Limits;
}

export interface CourtsUnavailablePartProps {
  readonly onRetry: () => void;
}

/** The Alerts_Editor's parts and model functions the Setup_Flow is built from (R14.2). */
export interface SetupParts<S extends SetupState, P extends SetupProblem> {
  /** The draft a first run starts from; its `active` is ignored, because finishing always turns alerts on. */
  readonly initialState: S;
  readonly setCourts: (state: S, courts: ReadonlySet<string>) => S;
  readonly validate: (state: S, courts: readonly CourtView[], limits: Limits) => readonly P[];
  readonly toBody: (state: S) => PreferencesBody;
  readonly dayNames: Readonly<Record<Day, string>>;
  readonly rangeLabel: (range: { readonly start: number; readonly end: number }) => string;
  readonly CourtFinder: ComponentType<CourtFinderPartProps<P>>;
  readonly TimesEditor: ComponentType<TimesEditorPartProps<S, P>>;
  readonly TimePresets: ComponentType<TimePresetsPartProps<S>>;
  readonly CourtHoursMeter: ComponentType<CourtHoursMeterPartProps<S>>;
  readonly CourtsUnavailable: ComponentType<CourtsUnavailablePartProps>;
}

export interface SetupScreenProps<S extends SetupState, P extends SetupProblem> {
  readonly parts: SetupParts<S, P>;
}

type StepId = "courts" | "times" | "review";

interface Step {
  readonly id: StepId;
  readonly label: string;
  readonly heading: string;
}

const STEPS: readonly Step[] = [
  { id: "courts", label: "Courts", heading: "Which courts should we watch?" },
  { id: "times", label: "Times", heading: "When do you want to play?" },
  { id: "review", label: "Review", heading: "Check and turn on" },
];

/** The step whose controls can fix each problem, so Next is only ever blocked by something on screen (R14.3). */
const OWNER: Readonly<Record<SetupProblemCode, StepId>> = {
  noCourts: "courts",
  unknownCourt: "courts",
  tooManyCourts: "courts",
  noTimes: "times",
  tooManyCourtHours: "times",
};

/** Monday first, as the times editor lists the days. */
const DISPLAY_DAYS: readonly Day[] = [1, 2, 3, 4, 5, 6, 0];

const ALERTS_ON: string = "Alerts on. We'll email you when a court opens up.";

function saveFailureMessage(error: unknown): string {
  if (error instanceof ApiError && error.status === 429) return "CourtPing is busy. Try again in a moment.";
  return "Your alerts weren't turned on. Check your connection and try again.";
}

/** A 400 means the API disagreed with the flow's own checks (contract drift), so its reasons are shown as sent. */
function rejection(error: unknown): ApiError | null {
  return error instanceof ApiError && error.status === 400 ? error : null;
}

export function SetupScreen<S extends SetupState, P extends SetupProblem>({
  parts,
}: SetupScreenProps<S, P>): ReactElement {
  const { CourtFinder, TimesEditor, TimePresets, CourtHoursMeter, CourtsUnavailable } = parts;
  const api: Api = useApi();
  const queryClient: QueryClient = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const courts = useCourts();
  const [state, setState] = useState<S>(parts.initialState);
  const [stepIndex, setStepIndex] = useState<number>(0);
  // Steps where Next has been pressed: their problems show from then on, and not before, so nobody is told off for
  // a choice they haven't had a chance to make.
  const [checked, setChecked] = useState<ReadonlySet<StepId>>(new Set());
  const [blockedPresses, setBlockedPresses] = useState<number>(0);
  const step: Step = STEPS[stepIndex] as Step;

  const catalogue: CourtsResponse | undefined = courts.data;
  const problems: readonly P[] | null =
    catalogue === undefined ? null : parts.validate(state, catalogue.courts, catalogue.limits);
  const problemsOf = (id: StepId): readonly P[] =>
    (problems ?? []).filter((problem: P) => OWNER[problem.code] === id);
  const shownProblems = (id: StepId): readonly P[] => (checked.has(id) ? problemsOf(id) : []);

  const heading = useRef<HTMLHeadingElement>(null);
  const content = useRef<HTMLDivElement>(null);
  // Focus follows the step, because the button that was pressed may not exist on the new one (Next becomes "Turn on
  // alerts"). Compared with the step last shown rather than skipped once, so StrictMode's second effect run on mount
  // doesn't take focus from the <h1> that RootLayout focuses.
  const shownStep = useRef<number>(stepIndex);
  useEffect(() => {
    if (shownStep.current === stepIndex) return;
    shownStep.current = stepIndex;
    heading.current?.focus();
  }, [stepIndex]);
  // A blocked Next moves focus to the first invalid field, whose description carries the message. The meter's
  // message has no field, but its own live region announced it when the count crossed the cap.
  const handledBlocks = useRef<number>(blockedPresses);
  useEffect(() => {
    if (handledBlocks.current === blockedPresses) return;
    handledBlocks.current = blockedPresses;
    content.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [blockedPresses]);

  const save = useMutation({
    mutationFn: (body: PreferencesBody) => api.savePreferences(body),
    onSuccess: (response: PreferencesResponse) => {
      // Cached before moving on, so Home's guard sees saved preferences and doesn't send the user back to /setup.
      // RequireNoPreferences decided on arrival, so this doesn't send them to /alerts either.
      queryClient.setQueryData(queryKeys.preferences, response);
      // Replace: /setup has nothing left to show once alerts are on.
      void navigate("/home", { replace: true });
      toast.show({ message: ALERTS_ON, tone: "success" });
    },
  });

  function submit(body: PreferencesBody): void {
    // No isPending on the button (React Aria's pending announcement outlives the screen and fails axe), so a second
    // press during a save is ignored here instead.
    if (save.isPending) return;
    save.mutate(body, {
      onError: (error: unknown) => {
        // A 400 is listed above the button instead (R16.8); anything else has already had its retries (R12.5).
        if (rejection(error) !== null) return;
        toast.show({ message: saveFailureMessage(error), tone: "error", action: { label: "Retry", onAction: () => submit(body) } });
      },
    });
  }

  function block(id: StepId): void {
    setChecked((current: ReadonlySet<StepId>) => new Set([...current, id]));
    setBlockedPresses((count: number) => count + 1);
  }

  function next(): void {
    if (problems === null) return;
    if (problemsOf(step.id).length > 0) {
      block(step.id);
      return;
    }
    setStepIndex(stepIndex + 1);
  }

  function finish(): void {
    if (problems === null) return;
    // Every earlier step was checked on the way here; this only matters if the courts were refetched since.
    const owner: number = STEPS.findIndex((candidate: Step) => problemsOf(candidate.id).length > 0);
    if (owner !== -1) {
      setStepIndex(owner);
      block((STEPS[owner] as Step).id);
      return;
    }
    submit({ ...parts.toBody(state), active: true });
  }

  const rejected: ApiError | null = rejection(save.error);

  return (
    <div className="flex max-w-xl flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-bold text-ink">Set up alerts</h1>
        <p className="text-ink-muted">Three quick steps. You can change any of this later.</p>
      </div>
      <StepIndicator current={stepIndex} />

      <section aria-labelledby="setup-step-heading" className="flex flex-col gap-6">
        <h2 id="setup-step-heading" ref={heading} tabIndex={-1} className="text-xl font-bold text-ink">
          {step.heading}
        </h2>
        <div ref={content} className="flex flex-col gap-6">
          {step.id === "courts" &&
            (catalogue !== undefined ? (
              <CourtFinder
                courts={catalogue.courts}
                value={state.courts}
                onChange={(value: ReadonlySet<string>) => setState(parts.setCourts(state, value))}
                problems={shownProblems("courts")}
                maxCourts={catalogue.limits.maxCourts}
              />
            ) : courts.isError && !courts.isFetching ? (
              <CourtsUnavailable onRetry={() => void courts.refetch()} />
            ) : (
              <div aria-busy="true">
                <span className="sr-only">Loading the courts</span>
                <Skeleton className="h-48" />
              </div>
            ))}
          {step.id === "times" && (
            <>
              <TimesEditor state={state} onChange={setState} problems={shownProblems("times")} />
              <TimePresets state={state} onChange={setState} />
              {catalogue !== undefined && <CourtHoursMeter state={state} limits={catalogue.limits} />}
            </>
          )}
          {step.id === "review" && catalogue !== undefined && (
            <Review
              courts={catalogue.courts.filter((court: CourtView) => state.courts.has(court.id))}
              times={timeLines(parts.toBody(state), parts.dayNames, parts.rangeLabel)}
            />
          )}
        </div>
      </section>

      <div className="flex flex-col gap-3 border-t border-line pt-4">
        {step.id === "review" && rejected !== null && (
          <Alert tone="danger" title="Your alerts weren't turned on">
            {rejected.details !== undefined && rejected.details.length > 0 ? (
              <ul className="list-disc pl-5">
                {rejected.details.map((detail: string, index: number) => (
                  <li key={index}>{detail}</li>
                ))}
              </ul>
            ) : (
              <p>{rejected.message}</p>
            )}
          </Alert>
        )}
        <div className="flex items-center gap-3">
          {stepIndex > 0 && (
            <Button variant="secondary" onPress={() => setStepIndex(stepIndex - 1)}>
              Back
            </Button>
          )}
          {step.id === "review" ? (
            <Button className="ml-auto" onPress={finish}>
              Turn on alerts
            </Button>
          ) : (
            <Button className="ml-auto" isDisabled={problems === null} onPress={next}>
              Next
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

function StepIndicator({ current }: { readonly current: number }): ReactElement {
  return (
    // role="list" because Safari drops list semantics from a list styled without bullets.
    <ol role="list" aria-label="Setup steps" className="flex gap-2">
      {STEPS.map((step: Step, index: number) => {
        const done: boolean = index < current;
        const isCurrent: boolean = index === current;
        return (
          <li
            key={step.id}
            aria-current={isCurrent ? "step" : undefined}
            className={cx(
              "flex flex-1 items-center gap-2 border-t-4 pt-2 text-sm",
              isCurrent || done ? "border-grass text-ink" : "border-line text-ink-muted",
              isCurrent && "font-semibold",
            )}
          >
            <span
              aria-hidden="true"
              className={cx(
                "inline-flex size-6 shrink-0 items-center justify-center rounded-full border text-xs font-bold",
                done ? "border-grass bg-grass text-on-grass" : "border-control-border",
              )}
            >
              {done ? <Check className="size-4" /> : index + 1}
            </span>
            {step.label}
            {done && <span className="sr-only">, done</span>}
          </li>
        );
      })}
    </ol>
  );
}

interface ReviewProps {
  readonly courts: readonly CourtView[];
  readonly times: readonly string[];
}

function Review({ courts, times }: ReviewProps): ReactElement {
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h3 className="text-sm font-semibold text-ink">Courts</h3>
        <ul className="flex flex-col gap-1 text-ink">
          {courts.map((court: CourtView) => (
            <li key={court.id}>{court.name}</li>
          ))}
        </ul>
      </div>
      <div className="flex flex-col gap-2">
        <h3 className="text-sm font-semibold text-ink">Times (UK time)</h3>
        <ul className="flex flex-col gap-1 text-ink">
          {times.map((line: string) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </div>
      <p className="text-sm text-ink-muted">We'll email you when one of these courts opens up at one of these times.</p>
    </div>
  );
}

/**
 * The saved windows as lines a person reads, Monday first, with neighbouring days that share the same times joined:
 * "Monday to Friday: 18:00 to 22:00". Read from the body, so the review shows exactly what will be sent.
 */
function timeLines(
  body: PreferencesBody,
  dayNames: Readonly<Record<Day, string>>,
  rangeLabel: SetupParts<SetupState, SetupProblem>["rangeLabel"],
): string[] {
  const byDay = new Map<number, string[]>();
  for (const window of body.dayTimeWindows) {
    byDay.set(window.day, [...(byDay.get(window.day) ?? []), rangeLabel({ start: window.hourStart, end: window.hourEnd })]);
  }
  const groups: { days: Day[]; ranges: string }[] = [];
  let previous: { days: Day[]; ranges: string } | undefined;
  for (const day of DISPLAY_DAYS) {
    const ranges: string[] | undefined = byDay.get(day);
    if (ranges === undefined) {
      previous = undefined;
      continue;
    }
    const text: string = ranges.join(" and ");
    if (previous !== undefined && previous.ranges === text) {
      previous.days.push(day);
    } else {
      previous = { days: [day], ranges: text };
      groups.push(previous);
    }
  }
  return groups.map(({ days, ranges }) => {
    const first: string = dayNames[days[0] as Day];
    const last: string = dayNames[days[days.length - 1] as Day];
    const span: string = days.length === 1 ? first : `${first} ${days.length === 2 ? "and" : "to"} ${last}`;
    return `${span}: ${ranges}`;
  });
}
