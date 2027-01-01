// The Alerts_Editor at /alerts (S10 R16). The screen holds a draft Editor_State and the preferences it started from;
// Save is on only when the draft differs from them and validate finds no problem, so a save the editor allows is one
// the API accepts (R15.6). The court picker, times editor, presets and meter are components of their own under
// components/, which take the state and report changes, so the Setup_Flow can be given the same parts (R14.2).
//
// Layout: one column on phones and tablets, with the Save_Bar sticky at the bottom (above the tab bar on phones);
// from 1024 px the editor sits left, at most 560 px wide, beside a sticky summary of the week, the meter and Save.
import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { CourtsResponse, PreferencesBody, PreferencesResponse } from "@tennis/api-contracts";
import { useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { useBlocker, type BlockerFunction } from "react-router";
import type { Api } from "../../lib/api/Api";
import { useApi } from "../../lib/api/ApiContext";
import { ApiError } from "../../lib/api/errors";
import { queryKeys, useCourts, usePreferences } from "../../lib/api/queries";
import { Alert } from "../../ui/Alert";
import { Button } from "../../ui/Button";
import { ConfirmDialog } from "../../ui/ConfirmDialog";
import { Skeleton } from "../../ui/Skeleton";
import { useToast } from "../../ui/Toast";
import { CourtHoursMeter } from "./components/CourtHoursMeter";
import { CourtFinder } from "./components/CourtFinder";
import { CourtsUnavailable } from "./components/CourtsUnavailable";
import { TimePresets } from "./components/TimePresets";
import { TimesEditor } from "./components/TimesEditor";
import { WeekPreview } from "./components/WeekPreview";
import { setCourts } from "./edits";
import type { EditorState } from "./model/editorState";
import { fromResponse } from "./model/fromResponse";
import { toBody } from "./model/toBody";
import { validate, type Problem } from "./model/validate";

const HEADING = "text-2xl font-bold text-ink";

export function AlertsScreen(): ReactElement {
  const preferences = usePreferences();
  // The route's guard waits for the preferences and sends a first-run user to /setup, so data is here unless the
  // read failed, which this screen shows with its own Retry.
  if (preferences.data) return <AlertsEditor stored={preferences.data} />;
  return (
    <div className="flex flex-col gap-6">
      <h1 className={HEADING}>Alerts</h1>
      {preferences.isError && !preferences.isFetching ? (
        <Alert tone="danger" title="We couldn't load your alerts">
          <p>Check your connection and try again.</p>
          <Button variant="secondary" className="mt-3" onPress={() => void preferences.refetch()}>
            Retry
          </Button>
        </Alert>
      ) : (
        <Loading label="Loading your alerts" className="h-64" />
      )}
    </div>
  );
}

function Loading({ label, className }: { readonly label: string; readonly className: string }): ReactElement {
  return (
    <div aria-busy="true">
      <span className="sr-only">{label}</span>
      <Skeleton className={className} />
    </div>
  );
}

/** The same alerts: courts as a set, and the same windows (both bodies come from toBody, so both are normalised). */
function sameChoices(a: PreferencesBody, b: PreferencesBody): boolean {
  const courts: ReadonlySet<string> = new Set(a.courts);
  return (
    a.active === b.active &&
    a.courts.length === b.courts.length &&
    b.courts.every((court: string) => courts.has(court)) &&
    JSON.stringify(a.dayTimeWindows) === JSON.stringify(b.dayTimeWindows)
  );
}

function saveFailureMessage(error: unknown): string {
  if (error instanceof ApiError && error.status === 429) return "CourtPing is busy. Try again in a moment.";
  return "Your alerts weren't saved. Check your connection and try again.";
}

/** A 400 means the API disagreed with the editor's own checks (contract drift), so its reasons are shown as sent. */
function rejection(error: unknown): ApiError | null {
  return error instanceof ApiError && error.status === 400 ? error : null;
}

function AlertsEditor({ stored }: { readonly stored: PreferencesResponse }): ReactElement {
  const api: Api = useApi();
  const queryClient: QueryClient = useQueryClient();
  const toast = useToast();
  const courts = useCourts();
  // What the server holds, as far as this screen knows: the preferences it opened on, then each save's response.
  const [saved, setSaved] = useState<PreferencesResponse>(stored);
  const [state, setState] = useState<EditorState>(() => fromResponse(stored));

  const headingRef = useRef<HTMLHeadingElement>(null);

  const savedBody: PreferencesBody = useMemo(() => toBody(fromResponse(saved)), [saved]);
  const body: PreferencesBody = toBody(state);
  const unsaved: boolean = !sameChoices(body, savedBody);
  const catalogue: CourtsResponse | undefined = courts.data;
  const problems: readonly Problem[] | null =
    catalogue === undefined ? null : validate(state, catalogue.courts, catalogue.limits);

  const save = useMutation({
    mutationFn: (next: PreferencesBody) => api.savePreferences(next),
    // Written into the cache rather than refetched: the response is what the server now holds (R16.7).
    onSuccess: (response: PreferencesResponse) => {
      queryClient.setQueryData(queryKeys.preferences, response);
      setSaved(response);
      toast.show({ message: "Saved", tone: "success" });
    },
  });

  function submit(next: PreferencesBody): void {
    save.mutate(next, {
      onError: (error: unknown) => {
        // A 400 is listed above the Save button instead (R16.8); anything else has already had its retries.
        if (rejection(error) !== null) return;
        toast.show({ message: saveFailureMessage(error), tone: "error", action: { label: "Retry", onAction: () => submit(next) } });
      },
    });
  }

  const shouldBlock: BlockerFunction = ({ currentLocation, nextLocation }) =>
    unsaved && currentLocation.pathname !== nextLocation.pathname;
  const blocker = useBlocker(shouldBlock);

  // The browser's own "Leave site?" warning, only while there is something to lose (R16.9).
  useEffect(() => {
    if (!unsaved) return undefined;
    const warn = (event: BeforeUnloadEvent): void => {
      event.preventDefault();
      // Older browsers show the warning only when returnValue is set as well.
      event.returnValue = true;
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);

  // The Discard button disappears once the state matches what's saved, so focus moves to the heading first.
  function discard(): void {
    setState(fromResponse(saved));
    save.reset();
    headingRef.current?.focus();
  }

  const canSave: boolean = unsaved && problems !== null && problems.length === 0;
  const rejected: ApiError | null = rejection(save.error);

  return (
    <div className="flex flex-col gap-6 lg:grid lg:grid-cols-[minmax(0,35rem)_minmax(0,1fr)] lg:items-start lg:gap-x-8">
      <div className="flex flex-col gap-8">
        <h1 ref={headingRef} tabIndex={-1} className={HEADING}>
          Alerts
        </h1>
        <div className="flex flex-col gap-3">
          {catalogue !== undefined ? (
            <CourtFinder
              courts={catalogue.courts}
              value={state.courts}
              onChange={(next: ReadonlySet<string>) => setState(setCourts(state, next))}
              problems={problems ?? []}
              maxCourts={catalogue.limits.maxCourts}
            />
          ) : courts.isError && !courts.isFetching ? (
            <CourtsUnavailable onRetry={() => void courts.refetch()} />
          ) : (
            <Loading label="Loading the courts" className="h-48" />
          )}
        </div>
        <div className="flex flex-col gap-6">
          <TimesEditor state={state} onChange={setState} problems={problems ?? []} />
          <TimePresets state={state} onChange={setState} />
        </div>
      </div>

      {/* On phones and tablets the summary's parts join the page column (display: contents), so the Save_Bar can
          stick to the bottom of the whole page; from 1024 px they form the sticky summary. */}
      <div className="max-lg:contents lg:sticky lg:top-[calc(4.5rem+env(safe-area-inset-top,0px))] lg:flex lg:flex-col lg:gap-6 lg:rounded-card lg:border lg:border-line lg:bg-surface lg:p-4">
        <div className="hidden lg:block">
          <WeekPreview state={state} />
        </div>
        {catalogue !== undefined && <CourtHoursMeter state={state} limits={catalogue.limits} />}
        <div
          className={
            "sticky bottom-[calc(3.75rem+env(safe-area-inset-bottom,0px))] z-30 -mx-4 flex flex-col gap-3 border-t " +
            "border-line bg-surface px-4 py-3 sm:-mx-6 sm:px-6 md:bottom-0 lg:static lg:mx-0 lg:border-0 lg:p-0"
          }
        >
          {rejected !== null && (
            <Alert tone="danger" title="Your alerts weren't saved">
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
          <div className="flex items-center justify-between gap-3">
            <div className="flex flex-col items-start gap-1">
              {statusText(unsaved, problems) !== "" && (
                <p className="text-sm text-ink-muted">{statusText(unsaved, problems)}</p>
              )}
              {unsaved && (
                <Button variant="secondary" onPress={discard}>
                  Discard changes
                </Button>
              )}
            </div>
            <Button isDisabled={!canSave} isPending={save.isPending} onPress={() => submit(body)}>
              Save changes
            </Button>
          </div>
        </div>
      </div>

      <ConfirmDialog
        isOpen={blocker.state === "blocked"}
        title="Discard changes?"
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        tone="danger"
        onConfirm={() => blocker.proceed?.()}
        onCancel={() => blocker.reset?.()}
      >
        Your changes to your alerts haven't been saved.
      </ConfirmDialog>
    </div>
  );
}

function statusText(unsaved: boolean, problems: readonly Problem[] | null): string {
  if (!unsaved) return "No unsaved changes";
  if (problems !== null && problems.length > 0) return "Fix your choices to save";
  return "";
}
