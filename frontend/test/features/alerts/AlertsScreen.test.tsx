// The Alerts_Editor at /alerts (S10 R16.1 to R16.11), rendered through the real route tree, React Router data
// router, TanStack Query and React Aria, with the Fake_Api and the Fake_Auth_Service behind them. Each test renders
// `routes` in a memory router inside the providers start-up wraps it in, as routes.test.tsx does, so the screen's
// guards, layout, toasts and navigation blocker are the app's own. The toast region therefore has to live inside the
// route tree (for example in RootLayout), not only in Boot.
//
// The parts the Setup_Flow reuses are found by role and name through editorQueries.ts, so 11.1 can use the same
// helpers.
import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";
import type { CourtsResponse, PreferencesBody, PreferencesResponse } from "@tennis/api-contracts";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { StrictMode } from "react";
import { createMemoryRouter, RouterProvider, type DataRouter } from "react-router";
import { routes } from "../../../src/app/routes";
import { ApiProvider } from "../../../src/lib/api/ApiContext";
import { ApiError, NetworkError } from "../../../src/lib/api/errors";
import { queryKeys } from "../../../src/lib/api/queries";
import { createQueryClient } from "../../../src/lib/api/queryClient";
import { AuthProvider } from "../../../src/lib/auth/AuthProvider";
import { FakeApi } from "../../fakes/FakeApi";
import { FakeAuthService } from "../../fakes/FakeAuthService";
import { COURTS_RESPONSE, PREFERENCES_RESPONSE } from "../../fixtures/api";
import { expectNoAxeViolations } from "../../support/expectNoAxeViolations";
import { restoreViewport, stubViewport } from "../../support/viewport";
import {
  DAY_NAMES,
  END_LABELS,
  START_LABELS,
  TOO_MANY_COURT_HOURS,
  chooseHour,
  closeOptions,
  chosenCourtNames,
  courtHoursMeter,
  courtRow,
  courtRows,
  dayRow,
  dayToggles,
  expectInDocumentOrder,
  finderBox,
  fromSelects,
  openOptions,
  politeAnnouncements,
  shownRanges,
  stubDeviceTimeZone,
  textMatcher,
  toSelects,
  toggleCourt,
} from "./editorQueries";

const EMAIL: string = "player@example.com";
const HIGHBURY: string = "Highbury Fields Tennis";
const OUTDOOR: string = "Islington Outdoor Tennis";
const TUFNELL: string = "Tufnell Park Tennis";
const SAME_TIMES: string = "Same times every day";
const PER_DAY: string = "Per day";
/** The Save_Bar's button; 10.2 may call it "Save" or "Save changes". */
const SAVE: RegExp = /^Save/;
const WEEKDAYS: readonly number[] = [1, 2, 3, 4, 5];

type Window = PreferencesResponse["dayTimeWindows"][number];

function windows(days: readonly number[], hourStart: number, hourEnd: number): Window[] {
  return days.map((day: number) => ({ day, hourStart, hourEnd }));
}

function stored(courts: readonly string[], dayTimeWindows: readonly Window[]): PreferencesResponse {
  return { email: EMAIL, courts: [...courts], dayTimeWindows: [...dayTimeWindows], active: true };
}

/** Same times every day: Highbury and Tufnell, Monday to Friday 18–22, 2 × 20 = 40 court-hours. */
const WEEKDAY_EVENINGS: PreferencesResponse = stored(
  ["highbury-tennis", "tufnell-park-tennis"],
  windows(WEEKDAYS, 18, 22),
);

interface RenderedEditor {
  readonly router: DataRouter;
  readonly api: FakeApi;
  readonly queryClient: QueryClient;
  readonly user: UserEvent;
}

let mounted: { router: DataRouter; queryClient: QueryClient } | undefined;

function renderEditor(
  preferences: PreferencesResponse,
  options: { readonly courts?: CourtsResponse; readonly setUp?: (api: FakeApi, client: QueryClient) => void } = {},
): RenderedEditor {
  const auth: FakeAuthService = new FakeAuthService({ signedInAs: EMAIL });
  const api: FakeApi = new FakeApi({ preferences, email: EMAIL, courts: options.courts });
  const queryClient: QueryClient = createQueryClient();
  options.setUp?.(api, queryClient);
  const router: DataRouter = createMemoryRouter(routes, { initialEntries: ["/alerts"] });
  mounted = { router, queryClient };
  const user: UserEvent = userEvent.setup();
  render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <ApiProvider api={api}>
          <AuthProvider auth={auth}>
            <RouterProvider router={router} />
          </AuthProvider>
        </ApiProvider>
      </QueryClientProvider>
    </StrictMode>,
  );
  return { router, api, queryClient, user };
}

/** Renders /alerts and waits for the lazy screen and its Court_Finder. */
async function openEditor(
  preferences: PreferencesResponse,
  options?: Parameters<typeof renderEditor>[1],
): Promise<RenderedEditor> {
  const rendered: RenderedEditor = renderEditor(preferences, options);
  await waitFor(() => expect(document.title).toBe("Alerts · CourtPing"));
  await screen.findByRole("textbox", { name: "Find courts" }, { timeout: 3000 });
  return rendered;
}

function saveButton(): HTMLElement {
  return screen.getByRole("button", { name: SAVE });
}

function mainNavLink(name: string): HTMLElement {
  return within(screen.getByRole("navigation", { name: "Main" })).getByRole("link", { name });
}

/** Holds every savePreferences call until the returned function is called, so the pending state can be seen. */
function holdSaves(api: FakeApi): () => void {
  const save: (body: PreferencesBody) => Promise<PreferencesResponse> = api.savePreferences.bind(api);
  let release: () => void = () => undefined;
  const gate: Promise<void> = new Promise<void>((resolve) => {
    release = resolve;
  });
  api.savePreferences = async (body: PreferencesBody): Promise<PreferencesResponse> => {
    await gate;
    return save(body);
  };
  return () => release();
}

/** Dispatches beforeunload as a browser does before leaving the page; true when the page asked to stay. */
function beforeUnloadIsBlocked(): boolean {
  const event: Event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

beforeEach(() => {
  document.title = "";
  stubViewport(375);
});

afterEach(() => {
  cleanup();
  mounted?.router.dispose();
  mounted?.queryClient.clear();
  mounted = undefined;
  restoreViewport();
  jest.restoreAllMocks();
  // React Aria's live announcer is one node on <body> that outlives each render and keeps a message for 7 s. A
  // pending Save announces itself by aria-labelledby, which would point at the previous test's button and fail the
  // next axe check; emptying the logs does what the timeout does in a browser. Within one test it still counts.
  for (const log of Array.from(document.querySelectorAll("[data-live-announcer] [role=log]"))) log.replaceChildren();
});

describe("R16.1 the courts of GET /courts, in the Court_Finder", () => {
  it("lists one row per court of GET /courts, in its order, named by the court, with the saved courts shown as chips", async () => {
    // Not the fixture's order, so nothing passes by sorting or by a copied list.
    const reordered: CourtsResponse = {
      ...COURTS_RESPONSE,
      courts: [...COURTS_RESPONSE.courts].reverse(),
    };
    const { api } = await openEditor(WEEKDAY_EVENINGS, { courts: reordered });
    expect(courtRows()).toHaveLength(3);
    [TUFNELL, OUTDOOR, HIGHBURY].forEach((name: string, index: number) =>
      expect(courtRows()[index]).toHaveAccessibleName(new RegExp(`^${name}`)),
    );
    expect(courtRow(TUFNELL)).toBeChecked();
    expect(courtRow(OUTDOOR)).not.toBeChecked();
    expect(courtRow(HIGHBURY)).toBeChecked();
    expect(chosenCourtNames()).toEqual([HIGHBURY, TUFNELL]);
    expect(api.callsTo("listCourts")).toHaveLength(1);
    await expectNoAxeViolations();
  });
});

describe("S17 R8.1 to R8.4 the Court_Finder replaces the court picker", () => {
  it("R8.1 shows the finder, not the picker, and takes the cap from GET /courts' limits", async () => {
    const capped: CourtsResponse = { ...COURTS_RESPONSE, limits: { maxCourts: 2, maxSubscriptionRows: 50 } };
    const { user } = await openEditor(WEEKDAY_EVENINGS, { courts: capped });
    expect(finderBox()).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Courts" })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Your courts (2 of 2)" })).toBeInTheDocument();
    // At the cap, the court that isn't chosen can't be added; a chosen one can still be removed.
    expect(courtRow(OUTDOOR)).toBeDisabled();
    expect(screen.getByText("You can watch up to 2 courts. Remove one to add another.")).toBeInTheDocument();
    await toggleCourt(user, TUFNELL);
    expect(chosenCourtNames()).toEqual([HIGHBURY]);
    expect(courtRow(TUFNELL)).not.toBeChecked();
    expect(saveButton()).toBeEnabled();
  });

  it("R8.1 shows the problems about courts beside the chips", async () => {
    const { user } = await openEditor(WEEKDAY_EVENINGS);
    await toggleCourt(user, HIGHBURY);
    await toggleCourt(user, TUFNELL);
    expect(chosenCourtNames()).toEqual([]);
    expect(screen.getByText("Pick at least one court")).toBeVisible();
    expect(saveButton()).toBeDisabled();
  });

  it("R8.2 leaves the Court_Hours_Meter and the saved body as they were: 2 courts × 20 hours, PUT with the chosen ids", async () => {
    const { api, user } = await openEditor(WEEKDAY_EVENINGS);
    expect(courtHoursMeter()).toHaveTextContent("40 / 50");
    await toggleCourt(user, OUTDOOR);
    expect(courtHoursMeter()).toHaveTextContent("60 / 50");
    expect(courtHoursMeter()).toHaveAttribute("data-tone", "error");
    await toggleCourt(user, OUTDOOR);
    await toggleCourt(user, TUFNELL);
    expect(courtHoursMeter()).toHaveTextContent("20 / 50");
    await user.click(saveButton());
    await waitFor(() => expect(api.callsTo("savePreferences")).toHaveLength(1));
    expect(api.callsTo("savePreferences")[0]).toEqual({
      method: "savePreferences",
      body: { courts: ["highbury-tennis"], dayTimeWindows: windows(WEEKDAYS, 18, 22), active: true },
    });
  });

  it("R8.4 shows a saved preference's courts as chips on load, with nothing typed and no search", async () => {
    await openEditor(WEEKDAY_EVENINGS);
    expect(finderBox()).toHaveValue("");
    expect(chosenCourtNames()).toEqual([HIGHBURY, TUFNELL]);
    expect(screen.getByRole("heading", { name: "Your courts (2 of 10)" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: `Remove ${HIGHBURY}` })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: `Remove ${TUFNELL}` })).toBeInTheDocument();
    expect(saveButton()).toBeDisabled();
  });
});

describe("R16.2 the segmented control and both modes", () => {
  it("opens same-times preferences in Same times every day, with seven day toggles Monday first and one From–To pair", async () => {
    await openEditor(WEEKDAY_EVENINGS);
    expect(screen.getByRole("radio", { name: SAME_TIMES })).toBeChecked();
    expect(screen.getByRole("radio", { name: PER_DAY })).not.toBeChecked();
    const toggles: HTMLElement[] = within(dayToggles()).getAllByRole("checkbox");
    expectNames(toggles, DAY_NAMES);
    expect(
      DAY_NAMES.filter((name: string) => (within(dayToggles()).getByRole("checkbox", { name }) as HTMLInputElement).checked),
    ).toEqual(["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"]);
    expect(shownRanges()).toEqual([["18:00", "22:00"]]);
    // The per-day rows belong to the other mode.
    expect(screen.queryByRole("group", { name: "Monday" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add time" })).not.toBeInTheDocument();
    await expectNoAxeViolations();
  });

  it("opens mixed preferences in Per day, with seven rows Monday first, each with its From–To pairs and Add time", async () => {
    // Monday 18–22 and Saturday 08–12: not one range for every day, so Per day (R15.2).
    const { user } = await openEditor(PREFERENCES_RESPONSE);
    expect(screen.getByRole("radio", { name: PER_DAY })).toBeChecked();
    expect(screen.queryByRole("group", { name: "Days" })).not.toBeInTheDocument();
    const rows: HTMLElement[] = DAY_NAMES.map((name: string) => dayRow(name));
    expectInDocumentOrder(rows);
    expect(rows.map((row: HTMLElement) => shownRanges(row))).toEqual([
      [["18:00", "22:00"]],
      [],
      [],
      [],
      [],
      [["08:00", "12:00"]],
      [],
    ]);
    for (const row of rows) {
      expect(within(row).getByRole("button", { name: "Add time" })).toBeInTheDocument();
    }
    await user.click(within(dayRow("Tuesday")).getByRole("button", { name: "Add time" }));
    expect(shownRanges(dayRow("Tuesday"))).toHaveLength(1);
    expect(shownRanges(dayRow("Monday"))).toEqual([["18:00", "22:00"]]);
    await expectNoAxeViolations();
  });

  it("switches between the modes and keeps each mode's times", async () => {
    const { user } = await openEditor(WEEKDAY_EVENINGS);
    await user.click(screen.getByRole("radio", { name: PER_DAY }));
    expect(screen.getByRole("radio", { name: PER_DAY })).toBeChecked();
    // The per-day rows start from the same days and range (design "Alerts editor model").
    expect(DAY_NAMES.map((name: string) => shownRanges(dayRow(name)))).toEqual([
      [["18:00", "22:00"]],
      [["18:00", "22:00"]],
      [["18:00", "22:00"]],
      [["18:00", "22:00"]],
      [["18:00", "22:00"]],
      [],
      [],
    ]);
    await user.click(screen.getByRole("radio", { name: SAME_TIMES }));
    expect(within(dayToggles()).getByRole("checkbox", { name: "Monday" })).toBeChecked();
    expect(within(dayToggles()).getByRole("checkbox", { name: "Saturday" })).not.toBeChecked();
    expect(shownRanges()).toEqual([["18:00", "22:00"]]);
  });
});

describe("R16.3 From and To", () => {
  it("offers 00:00 to 23:00 for From and 01:00 to Midnight for To, with every To at or before From disabled", async () => {
    const { user } = await openEditor(WEEKDAY_EVENINGS);
    await user.click(fromSelects()[0] as HTMLElement);
    expect(openOptions().all).toEqual(START_LABELS);
    await closeOptions(user);
    await user.click(toSelects()[0] as HTMLElement);
    const options = openOptions();
    expect(options.all).toEqual(END_LABELS);
    // From is 18:00, so 01:00 to 18:00 can't be chosen.
    expect(options.disabled).toEqual(END_LABELS.slice(0, 18));
    await closeOptions(user);
    await expectNoAxeViolations();
  });

  it("moves To after From when From is set to or past it, so a To is never at or before its From", async () => {
    const { user } = await openEditor(WEEKDAY_EVENINGS);
    await chooseHour(user, fromSelects()[0] as HTMLElement, "23:00");
    // Midnight is the only To after 23:00.
    expect(shownRanges()).toEqual([["23:00", "Midnight"]]);
    await user.click(toSelects()[0] as HTMLElement);
    expect(openOptions().disabled).toEqual(END_LABELS.slice(0, 23));
    await closeOptions(user);
  });
});

describe("R16.4 merging ranges", () => {
  it("merges two touching ranges on one day and announces the merge in a polite live region", async () => {
    // Monday 08–10 and 18–22: two ranges on one day, so Per day.
    const { user } = await openEditor(
      stored(["highbury-tennis"], [
        { day: 1, hourStart: 8, hourEnd: 10 },
        { day: 1, hourStart: 18, hourEnd: 22 },
      ]),
    );
    expect(shownRanges(dayRow("Monday"))).toEqual([
      ["08:00", "10:00"],
      ["18:00", "22:00"],
    ]);
    expect(politeAnnouncements()).not.toMatch(/merged/i);
    await chooseHour(user, toSelects(dayRow("Monday"))[0] as HTMLElement, "18:00");
    expect(shownRanges(dayRow("Monday"))).toEqual([["08:00", "22:00"]]);
    await waitFor(() => expect(politeAnnouncements()).toMatch(/merged/i));
    // 1 court × 14 hours.
    expect(courtHoursMeter()).toHaveAttribute("aria-valuenow", "14");
    await expectNoAxeViolations();
  });
});

describe("R16.5 the Court_Hours_Meter", () => {
  it("is normal below 45, a warning from 45 to 50, and an error with the message above 50", async () => {
    // Highbury and Tufnell, Monday to Friday 18–21: 2 × 15 = 30.
    const { user } = await openEditor(stored(["highbury-tennis", "tufnell-park-tennis"], windows(WEEKDAYS, 18, 21)));
    expect(courtHoursMeter()).toHaveTextContent("30 / 50");
    expect(courtHoursMeter()).toHaveAttribute("data-tone", "normal");
    expect(screen.queryByText(textMatcher(/Too many court-hours/))).not.toBeInTheDocument();

    await toggleCourt(user, OUTDOOR); // 3 × 15 = 45
    expect(courtHoursMeter()).toHaveTextContent("45 / 50");
    expect(courtHoursMeter()).toHaveAttribute("data-tone", "warning");
    expect(screen.queryByText(textMatcher(/Too many court-hours/))).not.toBeInTheDocument();

    await chooseHour(user, toSelects()[0] as HTMLElement, "22:00"); // 3 × 20 = 60
    expect(courtHoursMeter()).toHaveTextContent("60 / 50");
    expect(courtHoursMeter()).toHaveAttribute("data-tone", "error");
    expect(screen.getByText(textMatcher(new RegExp(`^${escapeRegExp(TOO_MANY_COURT_HOURS)}$`)))).toBeVisible();
    expect(saveButton()).toBeDisabled();
    await expectNoAxeViolations();

    await toggleCourt(user, TUFNELL); // 2 × 20 = 40
    expect(courtHoursMeter()).toHaveTextContent("40 / 50");
    expect(courtHoursMeter()).toHaveAttribute("data-tone", "normal");
    expect(screen.queryByText(textMatcher(/Too many court-hours/))).not.toBeInTheDocument();

    await chooseHour(user, fromSelects()[0] as HTMLElement, "17:00"); // 2 × 25 = 50, the cap itself
    expect(courtHoursMeter()).toHaveTextContent("50 / 50");
    expect(courtHoursMeter()).toHaveAttribute("data-tone", "warning");
    expect(screen.queryByText(textMatcher(/Too many court-hours/))).not.toBeInTheDocument();
    expect(saveButton()).toBeEnabled();
  });
});

describe("R16.6 Save is disabled while invalid or unchanged", () => {
  it("is disabled with no change, enabled by a valid change, and disabled again by undoing it or by a problem", async () => {
    const { user } = await openEditor(WEEKDAY_EVENINGS);
    expect(saveButton()).toBeDisabled();

    await toggleCourt(user, TUFNELL);
    expect(saveButton()).toBeEnabled();
    // Back to what's saved: courts compare as a set, whatever order they were picked in.
    await toggleCourt(user, TUFNELL);
    expect(saveButton()).toBeDisabled();

    // No court selected.
    await toggleCourt(user, HIGHBURY);
    await toggleCourt(user, TUFNELL);
    expect(saveButton()).toBeDisabled();
    await toggleCourt(user, HIGHBURY);
    expect(saveButton()).toBeEnabled();

    // No time range: every day toggle off.
    for (const name of ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"]) {
      await user.click(within(dayToggles()).getByRole("checkbox", { name }));
    }
    expect(saveButton()).toBeDisabled();
    await expectNoAxeViolations();
  });
});

describe("R16.7 saving", () => {
  it("sends PUT /me/preferences, shows Save as pending, writes the response into the cache and shows Saved", async () => {
    const { api, queryClient, router, user } = await openEditor(WEEKDAY_EVENINGS);
    const release: () => void = holdSaves(api);
    await toggleCourt(user, TUFNELL);
    await user.click(saveButton());
    await waitFor(() => expect(saveButton()).toHaveAttribute("aria-busy", "true"));

    await act(async () => release());
    const notifications: HTMLElement = screen.getByRole("region", { name: "Notifications" });
    const toast: HTMLElement = await within(notifications).findByText("Saved");
    expect(toast.closest("[aria-live]")).toHaveAttribute("aria-live", "polite");

    const sent: PreferencesBody = { courts: ["highbury-tennis"], dayTimeWindows: windows(WEEKDAYS, 18, 22), active: true };
    expect(api.callsTo("savePreferences")).toEqual([{ method: "savePreferences", body: sent }]);
    expect(queryClient.getQueryData(queryKeys.preferences)).toEqual({ email: EMAIL, ...sent });
    // Written into the cache, not refetched.
    expect(api.callsTo("getPreferences")).toHaveLength(1);
    expect(saveButton()).not.toHaveAttribute("aria-busy", "true");
    // What's on screen is now what's saved.
    expect(chosenCourtNames()).not.toContain(TUFNELL);
    expect(saveButton()).toBeDisabled();
    await expectNoAxeViolations();

    // Nothing unsaved, so leaving asks nothing.
    await user.click(mainNavLink("History"));
    await waitFor(() => expect(router.state.location.pathname).toBe("/history"));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });
});

describe("R16.8 a 400 from the save", () => {
  it("keeps the edits and lists the response's details in an alert above the Save_Bar", async () => {
    const details: readonly string[] = ["courts must name catalogue courts", "dayTimeWindows overlap on day 1"];
    const { api, queryClient, user } = await openEditor(WEEKDAY_EVENINGS, {
      setUp: (fake: FakeApi) => fake.failNext("savePreferences", new ApiError(400, "Invalid preferences", details)),
    });
    await toggleCourt(user, TUFNELL);
    await user.click(saveButton());

    const first: HTMLElement = await screen.findByText(details[0] as string);
    const alert: HTMLElement | null = first.closest('[role="alert"]');
    expect(alert).not.toBeNull();
    expect(
      within(alert as HTMLElement)
        .getAllByRole("listitem")
        .map((item: HTMLElement) => item.textContent?.trim()),
    ).toEqual(details);
    expectInDocumentOrder([alert as HTMLElement, saveButton()]);

    // The edits are still there and can be saved again; nothing was cached or confirmed.
    expect(api.callsTo("savePreferences")).toHaveLength(1);
    expect(chosenCourtNames()).not.toContain(TUFNELL);
    expect(saveButton()).toBeEnabled();
    expect(queryClient.getQueryData(queryKeys.preferences)).toEqual(WEEKDAY_EVENINGS);
    expect(within(screen.getByRole("region", { name: "Notifications" })).queryByText("Saved")).not.toBeInTheDocument();
    await expectNoAxeViolations();
  });
});

describe("the Discard changes button", () => {
  it("shows only with unsaved changes and puts the editor back to what's saved", async () => {
    const { user } = await openEditor(WEEKDAY_EVENINGS);
    expect(screen.queryByRole("button", { name: "Discard changes" })).not.toBeInTheDocument();
    const before: readonly string[] = chosenCourtNames();
    await toggleCourt(user, TUFNELL);
    expect(saveButton()).toBeEnabled();
    expect(chosenCourtNames()).not.toEqual(before);
    await user.click(screen.getByRole("button", { name: "Discard changes" }));
    expect(chosenCourtNames()).toEqual(before);
    expect(saveButton()).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Discard changes" })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Alerts" })).toHaveFocus();
  });
});
describe("R16.9 the discard guard", () => {
  it("leaves without asking when nothing is unsaved", async () => {
    const { router, user } = await openEditor(WEEKDAY_EVENINGS);
    await user.click(mainNavLink("History"));
    await waitFor(() => expect(router.state.location.pathname).toBe("/history"));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("asks Discard changes? before leaving with unsaved changes, stays on Keep editing and leaves on Discard", async () => {
    const { router, user } = await openEditor(WEEKDAY_EVENINGS);
    await toggleCourt(user, TUFNELL);

    await user.click(mainNavLink("History"));
    const dialog: HTMLElement = await screen.findByRole("alertdialog", { name: "Discard changes?" });
    expect(router.state.location.pathname).toBe("/alerts");
    await expectNoAxeViolations();
    await user.click(within(dialog).getByRole("button", { name: "Keep editing" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(router.state.location.pathname).toBe("/alerts");
    expect(chosenCourtNames()).not.toContain(TUFNELL);
    expect(saveButton()).toBeEnabled();

    await user.click(mainNavLink("History"));
    const again: HTMLElement = await screen.findByRole("alertdialog", { name: "Discard changes?" });
    await user.click(within(again).getByRole("button", { name: "Discard" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/history"));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("makes the browser warn before the page unloads only while there are unsaved changes", async () => {
    const { user } = await openEditor(WEEKDAY_EVENINGS);
    expect(beforeUnloadIsBlocked()).toBe(false);
    await toggleCourt(user, TUFNELL);
    expect(beforeUnloadIsBlocked()).toBe(true);
    await toggleCourt(user, TUFNELL);
    expect(beforeUnloadIsBlocked()).toBe(false);
  });
});

describe("R16.10 time notes", () => {
  it("says Times are UK time when the device's time zone isn't Europe/London", async () => {
    stubDeviceTimeZone("America/New_York");
    await openEditor(WEEKDAY_EVENINGS);
    expect(screen.getByText(textMatcher(/Times are UK time/))).toBeVisible();
    await expectNoAxeViolations();
  });

  it("doesn't say Times are UK time when the device's time zone is Europe/London", async () => {
    stubDeviceTimeZone("Europe/London");
    await openEditor(WEEKDAY_EVENINGS);
    expect(screen.queryByText(textMatcher(/Times are UK time/))).not.toBeInTheDocument();
  });

  it("says which sessions the same-times range includes: those starting up to To − 1", async () => {
    const { user } = await openEditor(WEEKDAY_EVENINGS);
    expect(screen.getByText(textMatcher(/Includes sessions starting up to 21:00/))).toBeVisible();
    await chooseHour(user, toSelects()[0] as HTMLElement, "Midnight");
    expect(screen.getByText(textMatcher(/Includes sessions starting up to 23:00/))).toBeVisible();
    expect(screen.queryByText(textMatcher(/Includes sessions starting up to 21:00/))).not.toBeInTheDocument();
  });
});

describe("R16.11 GET /courts fails", () => {
  it("shows an inline error with Retry instead of the court picker once the retries are spent, and Retry recovers", async () => {
    const { api, user } = renderEditor(WEEKDAY_EVENINGS, {
      setUp: (fake: FakeApi, client: QueryClient) => {
        // The app's retry decisions, without the 1 s and 3 s waits.
        client.setQueryDefaults(queryKeys.courts, { retryDelay: 0 });
        fake.failNext("listCourts", new NetworkError(), 3);
      },
    });
    const retry: HTMLElement = await screen.findByRole("button", { name: "Retry" }, { timeout: 3000 });
    // The first try and the two retries of R12.5.
    expect(api.callsTo("listCourts")).toHaveLength(3);
    expect(screen.queryByRole("textbox", { name: "Find courts" })).not.toBeInTheDocument();
    expect(screen.getAllByRole("alert").length).toBeGreaterThan(0);
    await expectNoAxeViolations();

    await user.click(retry);
    expect(await screen.findByRole("textbox", { name: "Find courts" })).toBeInTheDocument();
    expect(api.callsTo("listCourts")).toHaveLength(4);
    expect(finderBox()).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
  });
});

/** Fails unless `elements` are exactly `names`, in order, by accessible name. */
function expectNames(elements: readonly HTMLElement[], names: readonly string[]): void {
  expect(elements).toHaveLength(names.length);
  elements.forEach((element: HTMLElement, index: number) => expect(element).toHaveAccessibleName(names[index]));
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
