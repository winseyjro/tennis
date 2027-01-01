// The first-run Setup_Flow at /setup (S10 R14.1 to R14.5, and R16.11 for its courts step), rendered through the
// real route tree, React Router data router, TanStack Query and React Aria, with the Fake_Api and the
// Fake_Auth_Service behind them, as AlertsScreen.test.tsx does. The user is signed in with no saved preferences, so
// RequireNoPreferences lets them in, and finishing has to get past RequireSavedPreferences on /home.
//
// The contract these tests set for task 11.2:
// - The <h1> stays "Set up alerts" (routes.test.tsx). The step indicator is a list named "Setup steps" with one item
//   per step, in order, whose text includes "Courts", "Times" and "Review"; the current step's item, and only that
//   one, has aria-current="step".
// - "Back" and "Next" buttons. On the first step Back is either absent or disabled. On the review step "Next" gives
//   way to "Turn on alerts", which saves.
// - The courts step shows the Alerts_Editor's Court_Finder (S17 R8.1); the times step its times editor, presets ("Quick picks")
//   and Court_Hours_Meter (R14.2), found with the same helpers as the editor's tests (editorQueries.ts).
// - Next from a step whose part of the Editor_State has a problem leaves the user on that step (R14.3) and the
//   problem's message is on screen after the press. Whether Next is disabled or shows the message when pressed is
//   11.2's choice. The courts step owns noCourts, unknownCourt and tooManyCourts; the times step owns noTimes and
//   tooManyCourtHours. Moving between steps keeps every choice.
// - The review step names the chosen courts. How it summarises the times is 11.2's choice.
import { QueryClientProvider, type DefaultOptions, type QueryClient } from "@tanstack/react-query";
import type { CourtsResponse, PreferencesBody } from "@tennis/api-contracts";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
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
import { COURTS_RESPONSE } from "../../fixtures/api";
import { expectNoAxeViolations } from "../../support/expectNoAxeViolations";
import { restoreViewport, stubViewport } from "../../support/viewport";
import {
  DAY_NAMES,
  TOO_MANY_COURT_HOURS,
  chosenCourtNames,
  courtHoursMeter,
  courtRow,
  courtRows,
  dayToggles,
  expectInDocumentOrder,
  findCourt,
  finderBox,
  fromSelects,
  removeAllCourts,
  shownRanges,
  textMatcher,
  toSelects,
  toggleCourt,
} from "../alerts/editorQueries";

const EMAIL: string = "player@example.com";
const HIGHBURY: string = "Highbury Fields Tennis";
const OUTDOOR: string = "Islington Outdoor Tennis";
const TUFNELL: string = "Tufnell Park Tennis";
const SAME_TIMES: string = "Same times every day";
const PER_DAY: string = "Per day";
const STEPS: readonly string[] = ["Courts", "Times", "Review"];
const FINISH: string = "Turn on alerts";
const ALERTS_ON: string = "Alerts on. We'll email you when a court opens up.";
const BUSY: string = "CourtPing is busy. Try again in a moment.";
const WEEKDAYS: readonly number[] = [1, 2, 3, 4, 5];

interface RenderedSetup {
  readonly router: DataRouter;
  readonly api: FakeApi;
  readonly queryClient: QueryClient;
  readonly user: UserEvent;
}

let mounted: { router: DataRouter; queryClient: QueryClient } | undefined;

function renderSetup(
  options: { readonly courts?: CourtsResponse; readonly setUp?: (api: FakeApi, client: QueryClient) => void } = {},
): RenderedSetup {
  const auth: FakeAuthService = new FakeAuthService({ signedInAs: EMAIL });
  // No saved preferences: the first run.
  const api: FakeApi = new FakeApi({ preferences: null, email: EMAIL, courts: options.courts });
  const queryClient: QueryClient = createQueryClient();
  options.setUp?.(api, queryClient);
  const router: DataRouter = createMemoryRouter(routes, { initialEntries: ["/setup"] });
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

/** Renders /setup and waits for the lazy screen and its Court_Finder. */
async function openSetup(options?: Parameters<typeof renderSetup>[0]): Promise<RenderedSetup> {
  const rendered: RenderedSetup = renderSetup(options);
  await waitFor(() => expect(document.title).toBe("Set up alerts · CourtPing"));
  await screen.findByRole("textbox", { name: "Find courts" }, { timeout: 3000 });
  return rendered;
}

/** The app's retry decisions for saves (R12.4, R12.5), without the 1 s and 3 s waits. */
function noMutationRetryDelay(client: QueryClient): void {
  const defaults: DefaultOptions = client.getDefaultOptions();
  client.setDefaultOptions({ ...defaults, mutations: { ...defaults.mutations, retryDelay: 0 } });
}

function stepIndicator(): HTMLElement {
  return screen.getByRole("list", { name: "Setup steps" });
}

/** The indicator's one item with aria-current="step". */
function currentStep(): HTMLElement {
  const current: HTMLElement[] = within(stepIndicator())
    .getAllByRole("listitem")
    .filter((item: HTMLElement) => item.getAttribute("aria-current") === "step");
  expect(current).toHaveLength(1);
  return current[0] as HTMLElement;
}

function expectStep(name: string): void {
  expect(currentStep()).toHaveTextContent(name);
}

function nextButton(): HTMLElement {
  return screen.getByRole("button", { name: "Next" });
}

function backButton(): HTMLElement {
  return screen.getByRole("button", { name: "Back" });
}

function finishButton(): HTMLElement {
  return screen.getByRole("button", { name: FINISH });
}

function preset(name: string): HTMLElement {
  return within(screen.getByRole("group", { name: "Quick picks" })).getByRole("button", { name });
}

function notifications(): HTMLElement {
  return screen.getByRole("region", { name: "Notifications" });
}

function isChecked(element: HTMLElement): boolean {
  return (element as HTMLInputElement).checked === true || element.getAttribute("aria-checked") === "true";
}

/** Removes every chosen court by pressing its chip, whatever the flow starts with. */
async function clearCourts(user: UserEvent): Promise<void> {
  await removeAllCourts(user);
}

/** Leaves "Same times every day" with no day picked, so the current mode has no time range (noTimes). */
async function clearTimes(user: UserEvent): Promise<void> {
  await user.click(screen.getByRole("radio", { name: SAME_TIMES }));
  for (const toggle of within(dayToggles()).getAllByRole("checkbox")) {
    if (isChecked(toggle)) await user.click(toggle);
  }
}

/** Highbury and Tufnell, Monday to Friday 18–22 (2 × 20 = 40 court-hours), then on to the review step. */
async function reachReview(user: UserEvent): Promise<void> {
  await clearCourts(user);
  await toggleCourt(user, TUFNELL);
  await toggleCourt(user, HIGHBURY);
  await user.click(nextButton());
  expectStep("Times");
  await user.click(preset("Weekday evenings"));
  expect(courtHoursMeter()).toHaveTextContent("40 / 50");
  await user.click(nextButton());
  expectStep("Review");
}

/** What reachReview chose, as the PUT must carry it, with the courts in either order. */
function expectFirstSave(body: PreferencesBody): void {
  expect([...body.courts].sort()).toEqual(["highbury-tennis", "tufnell-park-tennis"]);
  expect(body.dayTimeWindows).toEqual(WEEKDAYS.map((day: number) => ({ day, hourStart: 18, hourEnd: 22 })));
  expect(body.active).toBe(true);
}

function savedBodies(api: FakeApi): PreferencesBody[] {
  return api.calls.flatMap((call) => (call.method === "savePreferences" ? [call.body] : []));
}

/** Waits until finishing has landed on Home, past its preferences guard. */
async function expectHome(router: DataRouter): Promise<void> {
  await waitFor(() => expect(router.state.location.pathname).toBe("/home"));
  await waitFor(() => expect(document.title).toBe("Home · CourtPing"));
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Home");
}

function expectBackUnavailable(): void {
  const back: HTMLElement | null = screen.queryByRole("button", { name: "Back" });
  expect(back === null || back.hasAttribute("disabled") || back.getAttribute("aria-disabled") === "true").toBe(true);
}

function expectShown(text: string): void {
  expect(screen.getAllByText(textMatcher(new RegExp(escapeRegExp(text)))).length).toBeGreaterThan(0);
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
  // React Aria's live announcer outlives each render and keeps a message for 7 s; a pending button's message points
  // at that button by aria-labelledby and would fail the next test's axe check. As in authScreens.tsx.
  for (const log of Array.from(document.querySelectorAll("[data-live-announcer] [role=log]"))) log.replaceChildren();
});

describe("R14.1 three steps with an indicator, Back and Next", () => {
  it("goes Courts, Times, Review with Next and back with Back, the indicator marking the current step", async () => {
    const { router, user } = await openSetup();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Set up alerts");
    const items: HTMLElement[] = within(stepIndicator()).getAllByRole("listitem");
    expect(items).toHaveLength(3);
    items.forEach((item: HTMLElement, index: number) => expect(item).toHaveTextContent(STEPS[index] as string));
    expectStep("Courts");
    expectBackUnavailable();
    expect(nextButton()).toBeInTheDocument();
    await expectNoAxeViolations();

    await toggleCourt(user, HIGHBURY);
    await user.click(nextButton());
    expectStep("Times");
    expect(screen.queryByRole("textbox", { name: "Find courts" })).not.toBeInTheDocument();
    expect(backButton()).toBeEnabled();
    await user.click(preset("Weekday evenings"));
    await expectNoAxeViolations();

    await user.click(nextButton());
    expectStep("Review");
    expect(screen.queryByRole("textbox", { name: "Find courts" })).not.toBeInTheDocument();
    expect(fromSelects()).toHaveLength(0);
    expect(screen.queryByRole("button", { name: "Next" })).not.toBeInTheDocument();
    expect(finishButton()).toBeEnabled();
    expect(backButton()).toBeEnabled();
    await expectNoAxeViolations();

    // Back keeps every choice.
    await user.click(backButton());
    expectStep("Times");
    expect(shownRanges()).toEqual([["18:00", "22:00"]]);
    await user.click(backButton());
    expectStep("Courts");
    expect(chosenCourtNames()).toContain(HIGHBURY);
    expectBackUnavailable();
    // Steps aren't routes of their own, and nothing was saved on the way.
    expect(router.state.location.pathname).toBe("/setup");
  });

  it("names the chosen courts on the review step, and only those", async () => {
    const { api, user } = await openSetup();
    await reachReview(user);
    expectShown(HIGHBURY);
    expectShown(TUFNELL);
    expect(screen.queryByText(textMatcher(new RegExp(OUTDOOR)))).not.toBeInTheDocument();
    expect(api.callsTo("savePreferences")).toHaveLength(0);
    await expectNoAxeViolations();
  });
});

describe("R14.2 the Alerts_Editor's parts", () => {
  it("uses the Court_Finder on the courts step, and the times editor, presets and meter on the times step", async () => {
    // Not the fixture's order, so the cards come from GET /courts and not from a copy.
    const reordered: CourtsResponse = { ...COURTS_RESPONSE, courts: [...COURTS_RESPONSE.courts].reverse() };
    const { user } = await openSetup({ courts: reordered });
    const rows: HTMLElement[] = courtRows();
    expect(rows).toHaveLength(3);
    [TUFNELL, OUTDOOR, HIGHBURY].forEach((name: string, index: number) =>
      expect(rows[index]).toHaveAccessibleName(new RegExp(`^${name}`)),
    );
    expect(screen.queryByRole("group", { name: "Quick picks" })).not.toBeInTheDocument();
    expect(fromSelects()).toHaveLength(0);

    await clearCourts(user);
    await toggleCourt(user, HIGHBURY);
    await toggleCourt(user, TUFNELL);
    await user.click(nextButton());
    expectStep("Times");
    expect(screen.getByRole("radio", { name: SAME_TIMES })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: PER_DAY })).toBeInTheDocument();
    for (const name of ["Weekday evenings", "Weekend mornings", "Lunchtimes"]) expect(preset(name)).toBeInTheDocument();

    // A preset sets the times in the same editor, and the meter counts them against the chosen courts.
    await user.click(preset("Weekday evenings"));
    expect(screen.getByRole("radio", { name: SAME_TIMES })).toBeChecked();
    expect(
      DAY_NAMES.filter((name: string) => isChecked(within(dayToggles()).getByRole("checkbox", { name }))),
    ).toEqual(["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"]);
    expect(shownRanges()).toEqual([["18:00", "22:00"]]);
    expect(toSelects()).toHaveLength(1);
    expect(courtHoursMeter()).toHaveTextContent("40 / 50");
    expect(courtHoursMeter()).toHaveAttribute("data-tone", "normal");
    await expectNoAxeViolations();
  });
});

describe("S17 R8.1 to R8.4 the Court_Finder in the courts step", () => {
  it("R8.1 shows the finder, not the picker, with the cap from GET /courts' limits", async () => {
    const capped: CourtsResponse = { ...COURTS_RESPONSE, limits: { maxCourts: 2, maxSubscriptionRows: 50 } };
    const { user } = await openSetup({ courts: capped });
    expect(finderBox()).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Courts" })).not.toBeInTheDocument();
    await toggleCourt(user, HIGHBURY);
    await toggleCourt(user, TUFNELL);
    expect(screen.getByRole("heading", { name: "Your courts (2 of 2)" })).toBeInTheDocument();
    await findCourt(user, OUTDOOR);
    expect(courtRow(OUTDOOR)).toBeDisabled();
    expect(screen.getByText("You can watch up to 2 courts. Remove one to add another.")).toBeInTheDocument();
    await expectNoAxeViolations();
  });

  it("R8.3 doesn't let the Player continue with no court chosen, and says why beside the chips", async () => {
    const { user } = await openSetup();
    expect(chosenCourtNames()).toEqual([]);
    await user.click(nextButton());
    expectStep("Courts");
    expectShown("Pick at least one court");

    await toggleCourt(user, TUFNELL);
    expect(chosenCourtNames()).toEqual([TUFNELL]);
    await user.click(screen.getByRole("button", { name: `Remove ${TUFNELL}` }));
    expect(chosenCourtNames()).toEqual([]);
    await user.click(nextButton());
    expectStep("Courts");
    expectShown("Pick at least one court");
  });

  it("R8.2 keeps the Court_Hours_Meter and the saved body as they were", async () => {
    const { api, router, user } = await openSetup();
    await reachReview(user);
    await user.click(finishButton());
    await expectHome(router);
    expectFirstSave(savedBodies(api)[0] as PreferencesBody);
  });

  it("R8.4 keeps the chosen courts as chips when going Back to the courts step", async () => {
    const { user } = await openSetup();
    await toggleCourt(user, HIGHBURY);
    await user.click(nextButton());
    expectStep("Times");
    await user.click(backButton());
    expectStep("Courts");
    expect(finderBox()).toHaveValue("");
    expect(chosenCourtNames()).toEqual([HIGHBURY]);
  });
});

describe("R14.3 Next is blocked by that step's problems", () => {
  it("stays on the courts step with no court picked, and moves on once one is", async () => {
    const { user } = await openSetup();
    await clearCourts(user);
    await user.click(nextButton());
    expectStep("Courts");
    expect(finderBox()).toBeInTheDocument();
    expectShown("Pick at least one court");
    await expectNoAxeViolations();

    await toggleCourt(user, OUTDOOR);
    await user.click(nextButton());
    expectStep("Times");
  });

  it("stays on the times step with no times or too many court-hours, and the courts step ignores the times' problems", async () => {
    const { user } = await openSetup();
    await clearCourts(user);
    for (const name of [HIGHBURY, OUTDOOR, TUFNELL]) await toggleCourt(user, name);
    await user.click(nextButton());
    expectStep("Times");

    // 3 courts × 20 hours = 60, over the cap of 50.
    await user.click(preset("Weekday evenings"));
    expect(courtHoursMeter()).toHaveTextContent("60 / 50");
    expect(courtHoursMeter()).toHaveAttribute("data-tone", "error");
    await user.click(nextButton());
    expectStep("Times");
    expectShown(TOO_MANY_COURT_HOURS);
    await expectNoAxeViolations();

    await clearTimes(user);
    await user.click(nextButton());
    expectStep("Times");
    expectShown("Pick at least one day");

    // No times is the times step's problem, not the courts step's.
    await user.click(backButton());
    expectStep("Courts");
    for (const name of [HIGHBURY, OUTDOOR, TUFNELL]) expect(chosenCourtNames()).toContain(name);
    await toggleCourt(user, OUTDOOR);
    await user.click(nextButton());
    expectStep("Times");
    await user.click(nextButton());
    expectStep("Times");

    // 2 courts × 20 hours = 40.
    await user.click(preset("Weekday evenings"));
    expect(courtHoursMeter()).toHaveTextContent("40 / 50");
    await user.click(nextButton());
    expectStep("Review");
  });
});

describe("R14.4 finishing", () => {
  it("saves the choices with active true and lands on Home with the Alerts on toast", async () => {
    const { api, queryClient, router, user } = await openSetup();
    await reachReview(user);
    await user.click(finishButton());

    await expectHome(router);
    const toast: HTMLElement = await within(notifications()).findByText(ALERTS_ON);
    expect(toast.closest("[aria-live]")).toHaveAttribute("aria-live", "polite");

    const bodies: PreferencesBody[] = savedBodies(api);
    expect(bodies).toHaveLength(1);
    expectFirstSave(bodies[0] as PreferencesBody);
    // The response is in the cache, which is what lets Home's guard through rather than back to /setup.
    expect(queryClient.getQueryData(queryKeys.preferences)).toEqual(api.preferences);
    expect(router.state.location.pathname).toBe("/home");
    await expectNoAxeViolations();
  });
});

describe("R14.5 a failed save stays on the review step", () => {
  it("lists a 400's details in an alert before Turn on alerts, keeps the choices and saves nothing", async () => {
    const details: readonly string[] = ["courts must name catalogue courts", "dayTimeWindows overlap on day 1"];
    const { api, queryClient, router, user } = await openSetup({
      setUp: (fake: FakeApi) => fake.failNext("savePreferences", new ApiError(400, "Invalid preferences", details)),
    });
    await reachReview(user);
    await user.click(finishButton());

    const first: HTMLElement = await screen.findByText(details[0] as string);
    const alert: HTMLElement | null = first.closest('[role="alert"]');
    expect(alert).not.toBeNull();
    expect(
      within(alert as HTMLElement)
        .getAllByRole("listitem")
        .map((item: HTMLElement) => item.textContent?.trim()),
    ).toEqual(details);
    expectInDocumentOrder([alert as HTMLElement, finishButton()]);

    // Not retried (R12.4), still on review with the choices, and nothing cached or confirmed.
    expect(api.callsTo("savePreferences")).toHaveLength(1);
    expect(router.state.location.pathname).toBe("/setup");
    expectStep("Review");
    expect(finishButton()).toBeEnabled();
    expectShown(HIGHBURY);
    expect(queryClient.getQueryData(queryKeys.preferences)).toBeNull();
    expect(within(notifications()).queryByText(ALERTS_ON)).not.toBeInTheDocument();
    await expectNoAxeViolations();
  });

  it("shows an error toast with Retry after a 5xx's retries, stays on review, and Retry finishes the setup", async () => {
    const { api, router, user } = await openSetup({
      setUp: (fake: FakeApi, client: QueryClient) => {
        noMutationRetryDelay(client);
        fake.failNext("savePreferences", new ApiError(503, "Service unavailable"), 3);
      },
    });
    await reachReview(user);
    await user.click(finishButton());

    const retry: HTMLElement = await within(notifications()).findByRole("button", { name: "Retry" });
    expect(retry.closest("[aria-live]")).toHaveAttribute("aria-live", "assertive");
    // The first try and the two retries of R12.5.
    expect(api.callsTo("savePreferences")).toHaveLength(3);
    expect(router.state.location.pathname).toBe("/setup");
    expectStep("Review");
    expect(finishButton()).toBeEnabled();
    expect(within(notifications()).queryByText(ALERTS_ON)).not.toBeInTheDocument();
    await expectNoAxeViolations();

    await user.click(retry);
    await expectHome(router);
    expect(await within(notifications()).findByText(ALERTS_ON)).toBeInTheDocument();
    const bodies: PreferencesBody[] = savedBodies(api);
    expect(bodies).toHaveLength(4);
    expectFirstSave(bodies[3] as PreferencesBody);
  });

  it("says CourtPing is busy after a 429's retries and stays on review", async () => {
    const { api, router, user } = await openSetup({
      setUp: (fake: FakeApi, client: QueryClient) => {
        noMutationRetryDelay(client);
        fake.failNext("savePreferences", new ApiError(429, "Too Many Requests"), 3);
      },
    });
    await reachReview(user);
    await user.click(finishButton());

    expect(await within(notifications()).findByText(BUSY)).toBeInTheDocument();
    expect(api.callsTo("savePreferences")).toHaveLength(3);
    expect(router.state.location.pathname).toBe("/setup");
    expectStep("Review");
    await expectNoAxeViolations();
  });
});

describe("R16.11 GET /courts fails on the courts step", () => {
  it("shows an inline error with Retry instead of the court picker, doesn't move on, and Retry recovers", async () => {
    const { api, user } = renderSetup({
      setUp: (fake: FakeApi, client: QueryClient) => {
        // The app's retry decisions, without the 1 s and 3 s waits.
        client.setQueryDefaults(queryKeys.courts, { retryDelay: 0 });
        fake.failNext("listCourts", new NetworkError(), 3);
      },
    });
    const retry: HTMLElement = await screen.findByRole("button", { name: "Retry" }, { timeout: 3000 });
    expect(api.callsTo("listCourts")).toHaveLength(3);
    expect(screen.queryByRole("textbox", { name: "Find courts" })).not.toBeInTheDocument();
    expect(screen.getAllByRole("alert").length).toBeGreaterThan(0);
    const next: HTMLElement | null = screen.queryByRole("button", { name: "Next" });
    if (next !== null) await user.click(next);
    expectStep("Courts");
    await expectNoAxeViolations();

    await user.click(retry);
    expect(await screen.findByRole("textbox", { name: "Find courts" })).toBeInTheDocument();
    expect(api.callsTo("listCourts")).toHaveLength(4);
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
  });
});

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
