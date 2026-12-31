// Home at /home (S10 R17.1 to R17.8, R18.5), rendered through the real route tree, React Router data router,
// TanStack Query and React Aria, with the Fake_Api and the Fake_Auth_Service behind them, inside the providers
// start-up wraps it in (as routes.test.tsx does). Toasts come from RootLayout's ToastProvider.
//
// What these tests need from the screen (task 12.1's contract for 12.2):
// - The status card is a region named by its status, "Alerts on" or "Alerts paused" (for example a <section> with
//   aria-labelledby), with `data-tone="on"` or `data-tone="paused"` for its style. It holds the one switch on the
//   page, named starting "Alerts" and checked exactly while alerts are on, the court count ("2 courts"), the
//   Court_Hours ("16 court-hours"), the court names from GET /courts and an "Edit alerts" link to /alerts. Paused, it
//   reads "Alerts paused. Your choices are saved." and has a "Resume" button (RI1: no duration).
// - The week heatmap is the ui/ WeekHeatmap table, captioned "Your week".
// - The latest notification is a region named "Latest alert", with the London send time ("Sat 4 Jul" and "21:58"),
//   "<n> slots", a "Book on <providerName>…" link per slot dated today or later (S12 R17.1) and a "See all" link to
//   /history; with no
//   notification it shows an empty state headed "No alerts yet".
// - "<n> alerts in the last 30 days", or "20+ alerts in the last 30 days" (RI2), from the first page only.
// - "Know someone who plays?" with a "Share CourtPing" button; without navigator.share the button may say
//   "Copy link" instead (design D40). The same card (S15) holds a Coffee_Row after that one: the text
//   "Like CourtPing?" and one plain link named "Buy me a coffee (opens in a new tab)" to
//   https://buymeacoffee.com/courtping (target _blank, rel "noopener noreferrer"). The card is the last section,
//   after "Latest alert".
// - /home?pause=1 opens an alert dialog "Pause alerts?" whose confirm button starts "Pause".
import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";
import type { NotificationView, PreferencesBody, PreferencesResponse } from "@tennis/api-contracts";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { StrictMode } from "react";
import { createMemoryRouter, RouterProvider, type DataRouter } from "react-router";
import { routes } from "../../../src/app/routes";
import { ApiProvider } from "../../../src/lib/api/ApiContext";
import { NetworkError } from "../../../src/lib/api/errors";
import { queryKeys } from "../../../src/lib/api/queries";
import { createQueryClient } from "../../../src/lib/api/queryClient";
import { AuthProvider } from "../../../src/lib/auth/AuthProvider";
import { FakeApi } from "../../fakes/FakeApi";
import { FakeAuthService } from "../../fakes/FakeAuthService";
import {
  CLUBSPARK_COURT,
  COURTS_RESPONSE,
  COURTS_WITH_CLUBSPARK,
  PREFERENCES_BODY,
  PREFERENCES_RESPONSE,
} from "../../fixtures/api";
import { expectNoAxeViolations } from "../../support/expectNoAxeViolations";
import { restoreViewport, stubViewport } from "../../support/viewport";
import { textMatcher } from "../alerts/editorQueries";

const EMAIL: string = "player@example.com";
const STATUS: RegExp = /^Alerts (on|paused)/;
const PROD_URL: string = "https://courtping.net/";
const MONDAY_FIRST: readonly string[] = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];
/** The API's day numbers in the heatmap's column order: Monday first, Sunday (0) last. */
const COLUMN_DAYS: readonly number[] = [1, 2, 3, 4, 5, 6, 0];
const HOUR_MS: number = 60 * 60 * 1000;
const DAY_MS: number = 24 * HOUR_MS;

const PAUSED_RESPONSE: PreferencesResponse = { ...PREFERENCES_RESPONSE, active: false };

interface RenderedHome {
  readonly router: DataRouter;
  readonly api: FakeApi;
  readonly queryClient: QueryClient;
  readonly user: UserEvent;
}

interface HomeOptions {
  readonly path?: string;
  readonly preferences?: PreferencesResponse;
  readonly notifications?: readonly NotificationView[];
  /** The email in the ID token, which the Fake_Auth_Service reports. */
  readonly tokenEmail?: string;
  readonly setUp?: (api: FakeApi, client: QueryClient) => void;
}

let mounted: { router: DataRouter; queryClient: QueryClient } | undefined;

function renderHome(options: HomeOptions = {}): RenderedHome {
  const auth: FakeAuthService = new FakeAuthService({ signedInAs: options.tokenEmail ?? EMAIL });
  const api: FakeApi = new FakeApi({
    preferences: options.preferences ?? PREFERENCES_RESPONSE,
    notifications: options.notifications ?? [],
    email: EMAIL,
  });
  const queryClient: QueryClient = createQueryClient();
  options.setUp?.(api, queryClient);
  const router: DataRouter = createMemoryRouter(routes, { initialEntries: [options.path ?? "/home"] });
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

/**
 * Renders Home and waits for its status card and for its three reads to finish, so no query result lands outside
 * act while a test checks the page.
 */
async function openHome(options?: HomeOptions): Promise<RenderedHome> {
  const rendered: RenderedHome = renderHome(options);
  await waitFor(() => expect(document.title).toBe("Home · CourtPing"));
  await screen.findByRole("region", { name: STATUS }, { timeout: 3000 });
  await requestsFinished(rendered.queryClient);
  return rendered;
}

/** Waits until no query or mutation is running and the results have reached React. */
async function requestsFinished(queryClient: QueryClient): Promise<void> {
  await waitFor(() => expect(queryClient.isFetching() + queryClient.isMutating()).toBe(0));
  await settle();
}

function statusCard(): HTMLElement {
  return screen.getByRole("region", { name: STATUS });
}

function pauseSwitch(): HTMLElement {
  const switches: HTMLElement[] = screen.getAllByRole("switch");
  expect(switches).toHaveLength(1);
  const found: HTMLElement = switches[0] as HTMLElement;
  expect(statusCard()).toContainElement(found);
  expect(found).toHaveAccessibleName(/^Alerts\b/);
  return found;
}

function notificationsRegion(): HTMLElement {
  return screen.getByRole("region", { name: "Notifications" });
}

/** The assertive toast region, where error toasts go (R23.6). */
function errorToasts(): HTMLElement {
  const region: HTMLElement | null = notificationsRegion().querySelector('[aria-live="assertive"]');
  expect(region).not.toBeNull();
  return region as HTMLElement;
}

function normalisedText(element: HTMLElement): string {
  return (element.textContent ?? "").replace(/\s+/g, " ").trim();
}

/** Expects the status card to show alerts on (`true`) or paused (`false`), in its text, style and switch. */
function expectStatus(active: boolean): void {
  const card: HTMLElement = statusCard();
  expect(card).toHaveAccessibleName(active ? /^Alerts on/ : /^Alerts paused/);
  expect(card).toHaveAttribute("data-tone", active ? "on" : "paused");
  if (active) expect(pauseSwitch()).toBeChecked();
  else expect(pauseSwitch()).not.toBeChecked();
}

/** Holds every savePreferences call until the returned function is called, so the optimistic state can be seen. */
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

/** The app's retry decisions for mutations, without the 1 s and 3 s waits. */
function noRetryDelay(client: QueryClient): void {
  const defaults = client.getDefaultOptions();
  client.setDefaultOptions({ ...defaults, mutations: { ...defaults.mutations, retryDelay: 0 } });
}

/** Lets pending promises and timers run, for checks that something did not happen. */
async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 100));
  });
}

function stored(dayTimeWindows: PreferencesResponse["dayTimeWindows"], active: boolean = true): PreferencesResponse {
  return { email: EMAIL, courts: ["highbury-tennis"], dayTimeWindows, active };
}

function body(active: boolean): PreferencesBody {
  return { courts: [...PREFERENCES_BODY.courts], dayTimeWindows: [...PREFERENCES_BODY.dayTimeWindows], active };
}

/** A notification sent `ago` milliseconds before now, with one slot on a past date. */
function sentAgo(ago: number, deliveryStatus: NotificationView["deliveryStatus"] = "sent"): NotificationView {
  return {
    sentAt: new Date(Date.now() - ago).toISOString(),
    slots: [{ courtId: "highbury-tennis", date: "2026-01-05", startTime: "19:00" }],
    slotCount: 1,
    deliveryStatus,
  };
}

/** Today's date in London_Time as YYYY-MM-DD. */
function londonToday(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/London",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function addDays(isoDate: string, days: number): string {
  const [year, month, day] = isoDate.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

function bookingUrl(courtId: string, date: string): string {
  const court = COURTS_RESPONSE.courts.find((entry) => entry.id === courtId);
  expect(court).toBeDefined();
  return (court?.bookingUrlTemplate ?? "").replace("{date}", date);
}

function stubShare(): jest.Mock<Promise<void>, [ShareData?]> {
  const share = jest.fn<Promise<void>, [ShareData?]>(async () => undefined);
  Object.defineProperty(navigator, "share", { configurable: true, writable: true, value: share });
  return share;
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
  Reflect.deleteProperty(navigator, "share");
  // React Aria's live announcer is one node on <body> that outlives each render and keeps a message for 7 s. A
  // message naming an element by aria-labelledby would point at the previous test's element and fail the next axe
  // check; emptying the logs does what the timeout does in a browser (as authScreens.tsx does).
  for (const log of Array.from(document.querySelectorAll("[data-live-announcer] [role=log]"))) log.replaceChildren();
});

describe("R17.1 the status card", () => {
  it("says Alerts on, with the switch on, the court count, the Court_Hours, the court names and Edit alerts", async () => {
    const { router, user } = await openHome();
    expectStatus(true);
    const card: HTMLElement = statusCard();
    // PREFERENCES_RESPONSE: Highbury and Tufnell, Monday 18–22 and Saturday 08–12, so 2 × 8 = 16 court-hours.
    expect(normalisedText(card)).toMatch(/(^|\D)2 courts/);
    expect(normalisedText(card)).toMatch(/(^|\D)16 court-hours/);
    await waitFor(() => expect(card).toHaveTextContent("Highbury Fields Tennis"));
    expect(card).toHaveTextContent("Tufnell Park Tennis");
    expect(card).not.toHaveTextContent("Islington Outdoor Tennis");
    expect(card).not.toHaveTextContent("Your choices are saved.");
    expect(within(card).queryByRole("button", { name: "Resume" })).not.toBeInTheDocument();
    const edit: HTMLElement = within(card).getByRole("link", { name: "Edit alerts" });
    expect(edit).toHaveAttribute("href", "/alerts");
    await expectNoAxeViolations();

    await user.click(edit);
    await waitFor(() => expect(router.state.location.pathname).toBe("/alerts"));
  });
});

describe("R17.2 optimistic pause", () => {
  it("sends PUT /me/preferences with the stored preferences and active false, and shows paused at once", async () => {
    const { api, queryClient, user } = await openHome();
    const release: () => void = holdSaves(api);
    await user.click(pauseSwitch());

    // Before the response arrives.
    expectStatus(false);
    await act(async () => release());
    await waitFor(() => expect(api.callsTo("savePreferences")).toEqual([{ method: "savePreferences", body: body(false) }]));
    await waitFor(() => expect((queryClient.getQueryData(queryKeys.preferences) as PreferencesResponse).active).toBe(false));
    expectStatus(false);
    expect(normalisedText(errorToasts())).toBe("");
    await expectNoAxeViolations();
  });

  it("restores Alerts on and shows an error toast when the save fails after its retries", async () => {
    const { api, queryClient, user } = await openHome({
      setUp: (fake: FakeApi, client: QueryClient) => {
        noRetryDelay(client);
        // The first try and the two retries of R12.5.
        fake.failNext("savePreferences", new NetworkError(), 3);
      },
    });
    const release: () => void = holdSaves(api);
    await user.click(pauseSwitch());
    expectStatus(false);

    await act(async () => release());
    await waitFor(() => expectStatus(true));
    await waitFor(() => expect(normalisedText(errorToasts())).toMatch(/paus/i));
    expect(api.callsTo("savePreferences")).toHaveLength(3);
    expect(queryClient.getQueryData(queryKeys.preferences)).toEqual(PREFERENCES_RESPONSE);
    await expectNoAxeViolations();
  });
});

describe("R17.3 paused (RI1)", () => {
  it("uses the paused style and says Alerts paused. Your choices are saved., with a Resume button and no duration", async () => {
    await openHome({ preferences: PAUSED_RESPONSE });
    expectStatus(false);
    const card: HTMLElement = statusCard();
    expect(normalisedText(card)).toMatch(/Alerts paused\.?\s*Your choices are saved\./);
    // RI1: PreferencesResponse has no timestamp, so no "paused 12 days ago".
    expect(normalisedText(card)).not.toMatch(/\bago\b|\bdays?\b/i);
    expect(within(card).getByRole("button", { name: "Resume" })).toBeInTheDocument();
    await expectNoAxeViolations();
  });

  it("Resume sends the stored preferences with active true and shows Alerts on", async () => {
    const { api, user } = await openHome({ preferences: PAUSED_RESPONSE });
    await user.click(within(statusCard()).getByRole("button", { name: "Resume" }));
    await waitFor(() => expectStatus(true));
    await waitFor(() => expect(api.callsTo("savePreferences")).toEqual([{ method: "savePreferences", body: body(true) }]));
    expect(within(statusCard()).queryByRole("button", { name: "Resume" })).not.toBeInTheDocument();
    await expectNoAxeViolations();
  });
});

describe("R17.4 the week heatmap", () => {
  it("is a table with day column headers Monday first, hour row headers, and Watched in exactly the watched cells", async () => {
    // Sunday 07–09 and Monday 18–20: Sunday is day 0 but the last column.
    const watched: readonly (readonly [number, number])[] = [
      [0, 7],
      [0, 8],
      [1, 18],
      [1, 19],
    ];
    await openHome({
      preferences: stored([
        { day: 0, hourStart: 7, hourEnd: 9 },
        { day: 1, hourStart: 18, hourEnd: 20 },
      ]),
    });
    const table: HTMLElement = screen.getByRole("table", { name: "Your week" });
    const dayHeaders: HTMLElement[] = within(table).getAllByRole("columnheader").slice(-7);
    dayHeaders.forEach((header: HTMLElement, index: number) => expect(header).toHaveAccessibleName(MONDAY_FIRST[index]));

    const rowHours: number[] = within(table)
      .getAllByRole("rowheader")
      .map((header: HTMLElement) => Number(/^(\d{2}):00$/.exec(header.textContent ?? "")?.[1] ?? Number.NaN));
    expect(rowHours.every((hour: number) => Number.isInteger(hour))).toBe(true);
    expect([...rowHours].sort((a: number, b: number) => a - b)).toEqual(rowHours);
    for (const [, hour] of watched) expect(rowHours).toContain(hour);

    const isWatched = (day: number, hour: number): boolean => watched.some(([d, h]) => d === day && h === hour);
    for (const hour of rowHours) {
      const label: string = `${String(hour).padStart(2, "0")}:00`;
      const row: HTMLElement | null = within(table).getByRole("rowheader", { name: label }).closest("tr");
      const cells: string[] = within(row as HTMLElement)
        .getAllByRole("cell")
        .map((cell: HTMLElement) => normalisedText(cell));
      expect(cells).toEqual(COLUMN_DAYS.map((day: number) => (isWatched(day, hour) ? "Watched" : "")));
    }
    await expectNoAxeViolations();
  });
});

describe("R17.5 the latest notification", () => {
  it("shows the newest one with its London send time, slot count, booking links for today or later, and See all", async () => {
    const today: string = londonToday();
    const tomorrow: string = addDays(today, 1);
    // 20:58 UTC on a summer Saturday is 21:58 in London (BST).
    const newest: NotificationView = {
      sentAt: "2026-07-04T20:58:00.000Z",
      slots: [
        { courtId: "highbury-tennis", date: today, startTime: "19:00" },
        { courtId: "tufnell-park-tennis", date: tomorrow, startTime: "08:00" },
        { courtId: "tennis-court-outdoor", date: "2026-07-05", startTime: "14:00" },
      ],
      slotCount: 3,
      deliveryStatus: "sent",
    };
    const older: NotificationView = {
      sentAt: "2026-07-01T09:00:00.000Z",
      slots: [{ courtId: "highbury-tennis", date: tomorrow, startTime: "20:00" }],
      slotCount: 1,
      deliveryStatus: "sent",
    };
    await openHome({ notifications: [newest, older] });

    const latest: HTMLElement = await screen.findByRole("region", { name: "Latest alert" });
    await waitFor(() => expect(normalisedText(latest)).toMatch(/(^|\D)3 slots/));
    expect(normalisedText(latest)).toMatch(/Sat 4 Jul/);
    expect(normalisedText(latest)).toMatch(/(^|\D)21:58(\D|$)/);
    expect(normalisedText(latest)).not.toMatch(/(^|\D)20:58(\D|$)/);

    await waitFor(() => expect(within(latest).getAllByRole("link", { name: /^Book on Better/ })).toHaveLength(2));
    const links: HTMLElement[] = within(latest).getAllByRole("link", { name: /^Book on Better/ });
    expect(links.map((link: HTMLElement) => link.getAttribute("href")).sort()).toEqual(
      [bookingUrl("highbury-tennis", today), bookingUrl("tufnell-park-tennis", tomorrow)].sort(),
    );
    for (const link of links) {
      expect(link).toHaveAttribute("target", "_blank");
      expect(link).toHaveAttribute("rel", "noopener noreferrer");
    }
    expect(within(latest).getByRole("link", { name: "See all" })).toHaveAttribute("href", "/history");
    await expectNoAxeViolations();
  });

  it("shows an empty state when there is no notification", async () => {
    const { api } = await openHome({ notifications: [] });
    const latest: HTMLElement = await screen.findByRole("region", { name: "Latest alert" });
    await waitFor(() => expect(within(latest).getByRole("heading", { name: /No alerts yet/i })).toBeInTheDocument());
    expect(within(latest).queryByRole("link", { name: /^Book on Better/ })).not.toBeInTheDocument();
    expect(api.callsTo("listNotifications")).toHaveLength(1);
    await expectNoAxeViolations();
  });
});

// S12 R17.1 (design D14): the link names the court's booking system; a ClubSpark court's template is its LTA Play
// page, with no {date} to fill in (Q8 option 1).
describe("S12 R17.1 the latest notification's booking links name the booking system", () => {
  it("reads Book on ClubSpark for a ClubSpark court, opening its LTA Play page", async () => {
    const today: string = londonToday();
    const newest: NotificationView = {
      sentAt: "2026-07-04T20:58:00.000Z",
      slots: [
        { courtId: CLUBSPARK_COURT.id, date: today, startTime: "19:00" },
        { courtId: "highbury-tennis", date: today, startTime: "20:00" },
      ],
      slotCount: 2,
      deliveryStatus: "sent",
    };
    await openHome({
      notifications: [newest],
      setUp: (api: FakeApi) => {
        api.courts = COURTS_WITH_CLUBSPARK;
      },
    });

    const latest: HTMLElement = await screen.findByRole("region", { name: "Latest alert" });
    await waitFor(() => expect(within(latest).getAllByRole("link", { name: /^Book on ClubSpark/ })).toHaveLength(1));
    const clubSpark: HTMLElement = within(latest).getByRole("link", { name: /^Book on ClubSpark/ });
    expect(clubSpark).toHaveAttribute("href", CLUBSPARK_COURT.bookingUrlTemplate);
    expect(clubSpark).toHaveAttribute("target", "_blank");
    expect(clubSpark).toHaveAttribute("rel", "noopener noreferrer");
    expect(within(latest).getByRole("link", { name: /^Book on Better/ })).toHaveAttribute(
      "href",
      bookingUrl("highbury-tennis", today),
    );
    await expectNoAxeViolations();
  });
});

describe("R17.6 the 30-day count (RI2)", () => {
  it("counts the first page's notifications sent in the last 30 days", async () => {
    await openHome({
      notifications: [sentAgo(HOUR_MS), sentAgo(2 * DAY_MS), sentAgo(10 * DAY_MS), sentAgo(35 * DAY_MS), sentAgo(40 * DAY_MS)],
    });
    expect(await screen.findByText(textMatcher(/^3 alerts in the last 30 days$/))).toBeVisible();
    await expectNoAxeViolations();
  });

  it("says 20+ when the first page is full and its oldest item is within 30 days, reading that page only", async () => {
    // 25 alerts an hour apart: the first page of 20 is full and all of it is recent.
    const { api } = await openHome({
      notifications: Array.from({ length: 25 }, (_, index: number) => sentAgo((index + 1) * HOUR_MS)),
    });
    expect(await screen.findByText(textMatcher(/^20\+ alerts in the last 30 days$/))).toBeVisible();
    await settle();
    expect(api.callsTo("listNotifications")).toEqual([{ method: "listNotifications", cursor: undefined }]);
    // A cold signed-in load: preferences, notifications and courts only (R12.7).
    expect(api.calls.length).toBeLessThanOrEqual(3);
    await expectNoAxeViolations();
  });

  it("gives the exact count when the first page is full but its oldest item is older than 30 days", async () => {
    // 15 recent and 7 old: the first page holds the 15 and 5 of the old ones.
    const { api } = await openHome({
      notifications: [
        ...Array.from({ length: 15 }, (_, index: number) => sentAgo((index + 1) * DAY_MS)),
        ...Array.from({ length: 7 }, (_, index: number) => sentAgo((31 + index) * DAY_MS)),
      ],
    });
    expect(await screen.findByText(textMatcher(/^15 alerts in the last 30 days$/))).toBeVisible();
    expect(screen.queryByText(textMatcher(/20\+/))).not.toBeInTheDocument();
    expect(api.callsTo("listNotifications")).toHaveLength(1);
  });
});

describe("R17.7 /home?pause=1", () => {
  it("asks Pause alerts?, pauses on confirmation and removes the query parameter", async () => {
    const { api, queryClient, router, user } = renderHome({ path: "/home?pause=1" });
    const dialog: HTMLElement = await screen.findByRole("alertdialog", { name: "Pause alerts?" }, { timeout: 3000 });
    await requestsFinished(queryClient);
    // Nothing is paused until the user answers.
    expect(api.callsTo("savePreferences")).toHaveLength(0);
    await expectNoAxeViolations();

    await user.click(within(dialog).getByRole("button", { name: /^Pause/ }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    await waitFor(() => expect(api.callsTo("savePreferences")).toEqual([{ method: "savePreferences", body: body(false) }]));
    await waitFor(() => expectStatus(false));
    await waitFor(() => expect(router.state.location.search).toBe(""));
    expect(router.state.location.pathname).toBe("/home");
    await requestsFinished(queryClient);
    await expectNoAxeViolations();
  });

  it("doesn't pause when the user cancels", async () => {
    const { api, queryClient, user } = renderHome({ path: "/home?pause=1" });
    const dialog: HTMLElement = await screen.findByRole("alertdialog", { name: "Pause alerts?" }, { timeout: 3000 });
    await requestsFinished(queryClient);
    const pause: HTMLElement = within(dialog).getByRole("button", { name: /^Pause/ });
    const cancel: HTMLElement | undefined = within(dialog)
      .getAllByRole("button")
      .find((candidate: HTMLElement) => candidate !== pause);
    expect(cancel).toBeDefined();
    await user.click(cancel as HTMLElement);
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    await settle();
    expect(api.callsTo("savePreferences")).toHaveLength(0);
    expectStatus(true);
  });

  it("does nothing when alerts are already paused", async () => {
    const { api } = await openHome({ path: "/home?pause=1", preferences: PAUSED_RESPONSE });
    await settle();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(api.callsTo("savePreferences")).toHaveLength(0);
    expectStatus(false);
  });
});

describe("R17.8 the share button (D40)", () => {
  it("calls the Web Share API with the Prod_Origin URL where navigator.share exists", async () => {
    const share = stubShare();
    const { user } = await openHome();
    expect(screen.getByText(textMatcher(/Know someone who plays\?/))).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Share CourtPing" }));
    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    expect(share.mock.calls[0]?.[0]).toEqual(expect.objectContaining({ url: PROD_URL }));
    expect(within(notificationsRegion()).queryByText("Link copied")).not.toBeInTheDocument();
    await expectNoAxeViolations();
  });

  it("copies the Prod_Origin URL with a Link copied toast where navigator.share doesn't exist", async () => {
    expect("share" in navigator).toBe(false);
    const { user } = await openHome();
    expect(screen.getByText(textMatcher(/Know someone who plays\?/))).toBeVisible();
    await user.click(screen.getByRole("button", { name: /^(Share CourtPing|Copy link)$/ }));
    const toast: HTMLElement = await within(notificationsRegion()).findByText("Link copied");
    expect(toast.closest("[aria-live]")).toHaveAttribute("aria-live", "polite");
    await expect(navigator.clipboard.readText()).resolves.toBe(PROD_URL);
    await expectNoAxeViolations();
  });
});

describe("S15 R2.1–R2.4, R3.1–R3.3, R3.5 the Coffee_Row in the share card", () => {
  const COFFEE_URL: string = "https://buymeacoffee.com/courtping";
  const COFFEE_NAME: string = "Buy me a coffee (opens in a new tab)";

  /** The smallest element holding both "Like CourtPing?" and "Know someone who plays?": the Share_Card. */
  function shareCard(): HTMLElement {
    const know: HTMLElement = screen.getByText(textMatcher(/Know someone who plays\?/));
    const like: HTMLElement = screen.getByText(textMatcher(/Like CourtPing\?/));
    let card: HTMLElement | null = like;
    while (card !== null && !card.contains(know)) card = card.parentElement;
    expect(card).not.toBeNull();
    return card as HTMLElement;
  }

  async function expectCoffeeRow(): Promise<void> {
    const card: HTMLElement = shareCard();
    const shareButton: HTMLElement = within(card).getByRole("button", { name: /^(Share CourtPing|Copy link)$/ });
    const links: HTMLElement[] = within(card).getAllByRole("link", { name: COFFEE_NAME });
    expect(links).toHaveLength(1);
    const link: HTMLElement = links[0] as HTMLElement;
    expect(link).toHaveAttribute("href", COFFEE_URL);
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    // Exactly one on the page, and in the share card.
    expect(screen.getAllByRole("link", { name: COFFEE_NAME })).toHaveLength(1);
    // The Coffee_Row follows the Share_Row.
    expect(shareButton.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The card follows the latest alert.
    const latest: HTMLElement = screen.getByRole("region", { name: "Latest alert" });
    expect(latest.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(card.contains(latest)).toBe(false);
    await expectNoAxeViolations();
  }

  it("holds Like CourtPing? and one Coffee_Link after the share button where navigator.share exists", async () => {
    stubShare();
    await openHome();
    await expectCoffeeRow();
  });

  it("holds Like CourtPing? and one Coffee_Link after the copy button where navigator.share doesn't exist", async () => {
    expect("share" in navigator).toBe(false);
    await openHome();
    await expectCoffeeRow();
  });
});

describe("R18.5 the bounced banner", () => {
  const TOKEN_EMAIL: string = "token-holder@example.com";

  it("says Alert emails to <email> are bouncing., with the email from the ID token, when the newest is bounced", async () => {
    await openHome({ tokenEmail: TOKEN_EMAIL, notifications: [sentAgo(HOUR_MS, "bounced"), sentAgo(DAY_MS)] });
    expect(
      await screen.findByText(textMatcher(/^Alert emails to token-holder@example\.com are bouncing\.$/)),
    ).toBeVisible();
    expect(screen.queryByText(textMatcher(/player@example\.com are bouncing/))).not.toBeInTheDocument();
    await expectNoAxeViolations();
  });

  it("isn't shown when the newest notification wasn't bounced", async () => {
    await openHome({ tokenEmail: TOKEN_EMAIL, notifications: [sentAgo(HOUR_MS), sentAgo(DAY_MS, "bounced")] });
    await screen.findByText(textMatcher(/^2 alerts in the last 30 days$/));
    expect(screen.queryByText(textMatcher(/are bouncing/))).not.toBeInTheDocument();
  });
});
