// History at /history (S10 R18.1 to R18.7), rendered through the real route tree, React Router data router, TanStack
// Query and React Aria, with the Fake_Api and the Fake_Auth_Service behind them, as routes.test.tsx does. London
// formatting itself, under other device zones, is london.property.test.ts (R18.8).
//
// "Now" is fixed by faking Date alone (timers stay real, so Testing Library, user-event, React Aria and TanStack Query
// run as usual). NOW is 23:30 UTC on Wednesday 1 April 2026, which is 00:30 BST on Thursday 2 April in London, so a
// screen that takes "today" from UTC or the device's zone gets the headings and booking links wrong on any machine
// not in London.
//
// The contract for task 13.2:
// - Day headings are the only <h2>s on the screen, newest day first; each day's cards follow its heading.
// - One <article> per notification, newest first. It shows the London send time ("00:15"), "<n> slot(s)" from
//   slotCount, and the delivery status as its own text: "Sent", "Not delivered" (failed) or "Bounced" (bounced, a
//   danger-tone Badge). The failed and bounced labels are Badges (they carry the Badge's data-tone).
// - Its slots are grouped by court: the card's only lists are one list per court, named by the court's name from
//   GET /courts. Each slot is a list item holding the slot's date ("Thu 2 Apr") and start time ("19:00").
// - A slot dated today or later in London has a link whose accessible name starts "Book on <providerName>" (S12
//   R17.1), with href the court's bookingUrlTemplate with {date} replaced by the slot's date, target "_blank" and
//   rel "noopener noreferrer" (LinkButton with target "_blank" gives both). No link when that URL doesn't start with
//   "https://bookings.better.org.uk/" or, since S12, "https://www.lta.org.uk/play/book-a-tennis-court/courts/".
// - When the newest notification is bounced, a status or alert banner after the <h1> and before the first day heading
//   reads "Alert emails to <email> are bouncing.", with the email from the Auth_Service's current user.
// - A "Load more" button while nextCursor isn't null; nothing loads on scroll or on intersection.
import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";
import type { CourtsResponse, NotificationSlot, NotificationView } from "@tennis/api-contracts";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { StrictMode } from "react";
import { createMemoryRouter, RouterProvider, type DataRouter } from "react-router";
import { routes } from "../../../src/app/routes";
import { ApiProvider } from "../../../src/lib/api/ApiContext";
import { createQueryClient } from "../../../src/lib/api/queryClient";
import { AuthProvider } from "../../../src/lib/auth/AuthProvider";
import { FakeApi } from "../../fakes/FakeApi";
import { FakeAuthService } from "../../fakes/FakeAuthService";
import { CLUBSPARK_COURT, COURTS_RESPONSE, COURTS_WITH_CLUBSPARK, PREFERENCES_RESPONSE } from "../../fixtures/api";
import { expectNoAxeViolations } from "../../support/expectNoAxeViolations";
import { restoreViewport, stubViewport } from "../../support/viewport";

/** 00:30 BST on Thursday 2 April 2026 in London; still Wednesday 1 April in UTC. */
const NOW: Date = new Date("2026-04-01T23:30:00Z");

const HIGHBURY_ID: string = "highbury-tennis";
const OUTDOOR_ID: string = "tennis-court-outdoor";
const TUFNELL_ID: string = "tufnell-park-tennis";
const HIGHBURY: string = "Highbury Fields Tennis";
const OUTDOOR: string = "Islington Outdoor Tennis";
const TUFNELL: string = "Tufnell Park Tennis";

const BOOK: RegExp = /^Book on Better/;
const LOAD_MORE: string = "Load more";
const STATUSES: readonly string[] = ["Sent", "Not delivered", "Bounced"];

function slot(courtId: string, date: string, startTime: string): NotificationSlot {
  return { courtId, date, startTime };
}

function notification(
  sentAt: string,
  deliveryStatus: NotificationView["deliveryStatus"],
  slots: readonly NotificationSlot[],
): NotificationView {
  return { sentAt, slots: [...slots], slotCount: slots.length, deliveryStatus };
}

// Newest first, as the API lists them.
/** 00:15 London on Thu 2 Apr: "Today". */
const TODAY_LATE: NotificationView = notification("2026-04-01T23:15:00Z", "sent", [
  slot(HIGHBURY_ID, "2026-04-02", "19:00"),
  slot(HIGHBURY_ID, "2026-04-02", "20:00"),
  slot(TUFNELL_ID, "2026-04-04", "08:00"),
]);
/** 00:05 London on Thu 2 Apr: "Today", the second card under the same heading. */
const TODAY_EARLY: NotificationView = notification("2026-04-01T23:05:00Z", "sent", [
  slot(OUTDOOR_ID, "2026-04-03", "10:00"),
]);
/** 09:05 London on Wed 1 Apr: "Yesterday". Its Wed 1 Apr slot is in the past, its Thu 2 Apr slot isn't. */
const YESTERDAY: NotificationView = notification("2026-04-01T08:05:00Z", "failed", [
  slot(TUFNELL_ID, "2026-04-01", "18:00"),
  slot(OUTDOOR_ID, "2026-04-02", "07:00"),
]);
/** 00:30 GMT on Sun 29 Mar, half an hour before the clocks went forward. */
const MARCH_29: NotificationView = notification("2026-03-29T00:30:00Z", "bounced", [
  slot(HIGHBURY_ID, "2026-03-29", "07:00"),
]);
/** 23:30 GMT on Sat 28 Mar. */
const MARCH_28: NotificationView = notification("2026-03-28T23:30:00Z", "sent", [
  slot(TUFNELL_ID, "2026-03-30", "09:00"),
]);

const ALL: readonly NotificationView[] = [TODAY_LATE, TODAY_EARLY, YESTERDAY, MARCH_29, MARCH_28];

function bookingUrl(courtId: string, date: string, courts: CourtsResponse = COURTS_RESPONSE): string {
  const template: string | undefined = courts.courts.find((court) => court.id === courtId)?.bookingUrlTemplate;
  if (template === undefined) throw new Error(`No court ${courtId}`);
  return template.replace("{date}", date);
}

interface ExpectedSlot {
  readonly date: string;
  readonly time: string;
  /** The booking link's href, or null for none. */
  readonly booking: string | null;
}

interface ExpectedCard {
  readonly time: string;
  readonly slotCount: RegExp;
  readonly status: string;
  readonly courts: Readonly<Record<string, readonly ExpectedSlot[]>>;
}

const EXPECTED_CARDS: readonly ExpectedCard[] = [
  {
    time: "00:15",
    slotCount: /(^|\D)3 slots/,
    status: "Sent",
    courts: {
      [HIGHBURY]: [
        { date: "Thu 2 Apr", time: "19:00", booking: bookingUrl(HIGHBURY_ID, "2026-04-02") },
        { date: "Thu 2 Apr", time: "20:00", booking: bookingUrl(HIGHBURY_ID, "2026-04-02") },
      ],
      [TUFNELL]: [{ date: "Sat 4 Apr", time: "08:00", booking: bookingUrl(TUFNELL_ID, "2026-04-04") }],
    },
  },
  {
    time: "00:05",
    slotCount: /(^|\D)1 slot(?!s)/,
    status: "Sent",
    courts: { [OUTDOOR]: [{ date: "Fri 3 Apr", time: "10:00", booking: bookingUrl(OUTDOOR_ID, "2026-04-03") }] },
  },
  {
    time: "09:05",
    slotCount: /(^|\D)2 slots/,
    status: "Not delivered",
    courts: {
      [TUFNELL]: [{ date: "Wed 1 Apr", time: "18:00", booking: null }],
      [OUTDOOR]: [{ date: "Thu 2 Apr", time: "07:00", booking: bookingUrl(OUTDOOR_ID, "2026-04-02") }],
    },
  },
  {
    time: "00:30",
    slotCount: /(^|\D)1 slot(?!s)/,
    status: "Bounced",
    courts: { [HIGHBURY]: [{ date: "Sun 29 Mar", time: "07:00", booking: null }] },
  },
  {
    time: "23:30",
    slotCount: /(^|\D)1 slot(?!s)/,
    status: "Sent",
    courts: { [TUFNELL]: [{ date: "Mon 30 Mar", time: "09:00", booking: null }] },
  },
];

interface RenderedHistory {
  readonly api: FakeApi;
  readonly user: UserEvent;
}

interface HistoryOptions {
  readonly notifications: readonly NotificationView[];
  readonly courts?: CourtsResponse;
  readonly pageSize?: number;
  /** The signed-in user's email, from the ID token. */
  readonly email?: string;
}

let mounted: { router: DataRouter; queryClient: QueryClient } | undefined;

function renderHistory(options: HistoryOptions): RenderedHistory {
  const auth: FakeAuthService = new FakeAuthService({ signedInAs: options.email ?? PREFERENCES_RESPONSE.email });
  const api: FakeApi = new FakeApi({
    preferences: PREFERENCES_RESPONSE,
    courts: options.courts,
    notifications: options.notifications,
    pageSize: options.pageSize,
  });
  const queryClient: QueryClient = createQueryClient();
  const router: DataRouter = createMemoryRouter(routes, { initialEntries: ["/history"] });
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
  return { api, user };
}

/** Renders /history and waits for the lazy screen and its first card. */
async function openHistory(options: HistoryOptions): Promise<RenderedHistory> {
  const rendered: RenderedHistory = renderHistory(options);
  await waitFor(() => expect(document.title).toBe("History · CourtPing"));
  await within(await screen.findByRole("main")).findAllByRole("article", {}, { timeout: 3000 });
  return rendered;
}

function main(): HTMLElement {
  return screen.getByRole("main");
}

function cards(): HTMLElement[] {
  return within(main()).getAllByRole("article");
}

function dayHeadings(): string[] {
  return within(main())
    .getAllByRole("heading", { level: 2 })
    .map((heading: HTMLElement) => heading.textContent?.trim() ?? "");
}

/** The day headings and cards in document order: each heading's text, and "card <n>" for the nth card. */
function outline(): string[] {
  const all: HTMLElement[] = cards();
  return Array.from(main().querySelectorAll<HTMLElement>("h2, article")).map((element: HTMLElement) =>
    element.tagName === "ARTICLE" ? `card ${all.indexOf(element)}` : (element.textContent?.trim() ?? ""),
  );
}

function bookingLinks(container: HTMLElement = main()): HTMLElement[] {
  return within(container).queryAllByRole("link", { name: BOOK });
}

function expectCard(card: HTMLElement, expected: ExpectedCard): void {
  const text: string = card.textContent ?? "";
  expect(text).toContain(expected.time);
  expect(text).toMatch(expected.slotCount);
  expect(within(card).getByText(expected.status)).toBeInTheDocument();
  for (const other of STATUSES.filter((status: string) => status !== expected.status)) {
    expect(within(card).queryByText(other)).toBeNull();
  }

  const courtNames: string[] = Object.keys(expected.courts);
  expect(within(card).getAllByRole("list")).toHaveLength(courtNames.length);
  for (const court of courtNames) {
    const items: HTMLElement[] = within(within(card).getByRole("list", { name: court })).getAllByRole("listitem");
    const slots: readonly ExpectedSlot[] = expected.courts[court] ?? [];
    expect(items).toHaveLength(slots.length);
    slots.forEach((expectedSlot: ExpectedSlot, index: number) => {
      const item: HTMLElement = items[index] as HTMLElement;
      expect(item.textContent).toContain(expectedSlot.date);
      expect(item.textContent).toContain(expectedSlot.time);
      const links: HTMLElement[] = bookingLinks(item);
      if (expectedSlot.booking === null) {
        expect(links).toEqual([]);
      } else {
        expect(links).toHaveLength(1);
        expect(links[0]).toHaveAttribute("href", expectedSlot.booking);
        expect(links[0]).toHaveAttribute("target", "_blank");
        expect(links[0]).toHaveAttribute("rel", "noopener noreferrer");
      }
    });
  }
}

function precedes(first: Element, second: Element): boolean {
  return (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
}

beforeEach(() => {
  document.title = "";
  stubViewport(375);
  // Date only: every timer stays real.
  jest.useFakeTimers({
    now: NOW,
    doNotFake: [
      "hrtime",
      "nextTick",
      "performance",
      "queueMicrotask",
      "requestAnimationFrame",
      "cancelAnimationFrame",
      "requestIdleCallback",
      "cancelIdleCallback",
      "setImmediate",
      "clearImmediate",
      "setInterval",
      "clearInterval",
      "setTimeout",
      "clearTimeout",
    ],
  });
});

afterEach(() => {
  cleanup();
  mounted?.router.dispose();
  mounted?.queryClient.clear();
  mounted = undefined;
  restoreViewport();
  jest.useRealTimers();
  // React Aria's live announcer outlives each render and would point the next test's axe check at removed elements;
  // see frontend/test/features/auth/authScreens.tsx.
  for (const log of Array.from(document.querySelectorAll("[data-live-announcer] [role=log]"))) log.replaceChildren();
});

describe("R18.1 day headings", () => {
  it("groups notifications under London-time Today, Yesterday and ddd d MMM headings, newest first", async () => {
    expect(new Date().toISOString()).toBe(NOW.toISOString());
    await openHistory({ notifications: ALL });

    expect(dayHeadings()).toEqual(["Today", "Yesterday", "Sun 29 Mar", "Sat 28 Mar"]);
    expect(outline()).toEqual([
      "Today",
      "card 0",
      "card 1",
      "Yesterday",
      "card 2",
      "Sun 29 Mar",
      "card 3",
      "Sat 28 Mar",
      "card 4",
    ]);
    await expectNoAxeViolations();
  });
});

describe("R18.2 R18.3 R18.6 card contents", () => {
  it("shows each card's London send time, slot count, status and slots by court, with booking links from today on", async () => {
    await openHistory({ notifications: ALL });

    const shown: HTMLElement[] = cards();
    expect(shown).toHaveLength(EXPECTED_CARDS.length);
    EXPECTED_CARDS.forEach((expected: ExpectedCard, index: number) => expectCard(shown[index] as HTMLElement, expected));
    // Three today or later on the first card, one on the second and one on the third.
    expect(bookingLinks()).toHaveLength(5);
    await expectNoAxeViolations();
  });
});

describe("R18.3 booking links", () => {
  it("builds the link from the court's template, for example Highbury on Thu 2 Apr", async () => {
    await openHistory({ notifications: [TODAY_LATE] });

    const highbury: HTMLElement = within(cards()[0] as HTMLElement).getByRole("list", { name: HIGHBURY });
    const [first] = bookingLinks(highbury);
    expect(first).toHaveAttribute(
      "href",
      "https://bookings.better.org.uk/location/islington-tennis-centre/highbury-tennis/2026-04-02/by-time",
    );
    expect(first).toHaveAttribute("target", "_blank");
    expect(first).toHaveAttribute("rel", "noopener noreferrer");
    await expectNoAxeViolations();
  });
});

describe("R18.4 booking links only to Better", () => {
  it("renders no link when the URL built from the template doesn't start with https://bookings.better.org.uk/", async () => {
    const courts: CourtsResponse = {
      ...COURTS_RESPONSE,
      courts: COURTS_RESPONSE.courts.map((court) => {
        if (court.id === HIGHBURY_ID) {
          return { ...court, bookingUrlTemplate: "https://bookings.better.org.uk.evil.example/{date}" };
        }
        // Starts like Better's host, but the date lands in the host name.
        if (court.id === TUFNELL_ID) {
          return { ...court, bookingUrlTemplate: "https://bookings.better.org.uk{date}/by-time" };
        }
        return court;
      }),
    };
    await openHistory({ notifications: [TODAY_LATE, TODAY_EARLY], courts });

    const [late, early] = cards() as [HTMLElement, HTMLElement];
    // The slots are still listed, without links.
    expectCard(late, {
      time: "00:15",
      slotCount: /(^|\D)3 slots/,
      status: "Sent",
      courts: {
        [HIGHBURY]: [
          { date: "Thu 2 Apr", time: "19:00", booking: null },
          { date: "Thu 2 Apr", time: "20:00", booking: null },
        ],
        [TUFNELL]: [{ date: "Sat 4 Apr", time: "08:00", booking: null }],
      },
    });
    expect(bookingLinks(early).map((link: HTMLElement) => link.getAttribute("href"))).toEqual([
      bookingUrl(OUTDOOR_ID, "2026-04-03"),
    ]);
    for (const anchor of Array.from(document.querySelectorAll("a[href]"))) {
      expect(anchor.getAttribute("href")).not.toMatch(/evil|better\.org\.uk2026/);
    }
    await expectNoAxeViolations();
  });
});

// S12 R17.1 (design D14): the link names the court's booking system, and a ClubSpark court links to its LTA Play page,
// whose template has no {date} (Q8 option 1).
describe("S12 R17.1 booking links name the court's booking system", () => {
  const CLUBSPARK_SLOTS: NotificationView = notification("2026-04-01T23:15:00Z", "sent", [
    slot(CLUBSPARK_COURT.id, "2026-04-03", "10:00"),
    slot(HIGHBURY_ID, "2026-04-02", "19:00"),
  ]);

  it("reads Book on ClubSpark for a ClubSpark court and opens its LTA Play page, and Book on Better for Better", async () => {
    await openHistory({ notifications: [CLUBSPARK_SLOTS], courts: COURTS_WITH_CLUBSPARK });

    const card: HTMLElement = cards()[0] as HTMLElement;
    const brockwell: HTMLElement = within(card).getByRole("list", { name: CLUBSPARK_COURT.name });
    const clubSparkLinks: HTMLElement[] = within(brockwell).getAllByRole("link", { name: /^Book on ClubSpark/ });
    expect(clubSparkLinks.map((link: HTMLElement) => link.getAttribute("href"))).toEqual([
      CLUBSPARK_COURT.bookingUrlTemplate,
    ]);
    expect(clubSparkLinks[0]).toHaveAttribute("target", "_blank");
    expect(clubSparkLinks[0]).toHaveAttribute("rel", "noopener noreferrer");
    expect(within(brockwell).queryByRole("link", { name: BOOK })).not.toBeInTheDocument();
    const highbury: HTMLElement = within(card).getByRole("list", { name: HIGHBURY });
    expect(bookingLinks(highbury).map((link: HTMLElement) => link.getAttribute("href"))).toEqual([
      bookingUrl(HIGHBURY_ID, "2026-04-02"),
    ]);
    await expectNoAxeViolations();
  });

  it("renders no link when a ClubSpark template doesn't start with the LTA Play courts path", async () => {
    const courts: CourtsResponse = {
      ...COURTS_WITH_CLUBSPARK,
      courts: COURTS_WITH_CLUBSPARK.courts.map((court) =>
        court.id === CLUBSPARK_COURT.id
          ? { ...court, bookingUrlTemplate: "https://www.lta.org.uk.evil.example/play/book-a-tennis-court/courts/x/" }
          : court,
      ),
    };
    await openHistory({ notifications: [CLUBSPARK_SLOTS], courts });

    const brockwell: HTMLElement = within(cards()[0] as HTMLElement).getByRole("list", { name: CLUBSPARK_COURT.name });
    expect(within(brockwell).queryAllByRole("link")).toHaveLength(0);
    for (const anchor of Array.from(document.querySelectorAll("a[href]"))) {
      expect(anchor.getAttribute("href")).not.toMatch(/evil/);
    }
  });
});

describe("R18.6 delivery badges", () => {
  it("shows a danger Bounced badge for bounced and a Not delivered badge for failed", async () => {
    await openHistory({ notifications: ALL });

    const bounced: HTMLElement = within(cards()[3] as HTMLElement).getByText("Bounced");
    expect(bounced.closest("[data-tone]")).toHaveAttribute("data-tone", "danger");
    const failed: HTMLElement = within(cards()[2] as HTMLElement).getByText("Not delivered");
    expect(failed.closest("[data-tone]")).not.toBeNull();
    await expectNoAxeViolations();
  });
});

describe("R18.5 bounced banner", () => {
  const BANNER: string = "Alert emails to sam@example.com are bouncing.";

  function banners(): HTMLElement[] {
    return [...within(main()).queryAllByRole("status"), ...within(main()).queryAllByRole("alert")].filter(
      (element: HTMLElement) => element.textContent?.includes(BANNER) === true,
    );
  }

  it("shows the banner with the ID token's email when the newest notification bounced", async () => {
    const newestBounced: NotificationView = { ...TODAY_LATE, deliveryStatus: "bounced" };
    // The stored preferences hold player@example.com; the banner names the token's address.
    await openHistory({ notifications: [newestBounced, YESTERDAY], email: "sam@example.com" });

    await waitFor(() => expect(banners()).toHaveLength(1));
    const banner: HTMLElement = banners()[0] as HTMLElement;
    expect(precedes(within(main()).getByRole("heading", { level: 1 }), banner)).toBe(true);
    expect(precedes(banner, within(main()).getAllByRole("heading", { level: 2 })[0] as HTMLElement)).toBe(true);
    await expectNoAxeViolations();
  });

  it("shows no banner when only an older notification bounced", async () => {
    await openHistory({ notifications: ALL, email: "sam@example.com" });

    expect(within(cards()[3] as HTMLElement).getByText("Bounced")).toBeInTheDocument();
    expect(main().textContent).not.toMatch(/are bouncing/);
    await expectNoAxeViolations();
  });
});

describe("R18.7 Load more", () => {
  /** Reports every observed element as on screen at once, as an infinite-scroll sentinel would be in a browser. */
  class EagerIntersectionObserver {
    readonly root: null = null;
    readonly rootMargin: string = "0px";
    readonly thresholds: readonly number[] = [0];
    constructor(private readonly callback: IntersectionObserverCallback) { }
    observe(target: Element): void {
      const entry = { target, isIntersecting: true, intersectionRatio: 1 } as unknown as IntersectionObserverEntry;
      this.callback([entry], this as unknown as IntersectionObserver);
    }
    unobserve(): void { }
    disconnect(): void { }
    takeRecords(): IntersectionObserverEntry[] {
      return [];
    }
  }

  beforeEach(() => {
    Object.defineProperty(window, "IntersectionObserver", {
      value: EagerIntersectionObserver,
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    Reflect.deleteProperty(window, "IntersectionObserver");
  });

  it("loads the next page only when Load more is pressed, keeping one heading per day across pages", async () => {
    const { api, user } = await openHistory({ notifications: [TODAY_LATE, TODAY_EARLY, YESTERDAY], pageSize: 1 });

    // Scrolling, or a sentinel coming into view, loads nothing.
    await act(async () => {
      for (const target of [window, document, main()]) target.dispatchEvent(new Event("scroll"));
      await new Promise<void>((resolve) => setTimeout(resolve, 50));
    });
    expect(api.callsTo("listNotifications")).toEqual([{ method: "listNotifications", cursor: undefined }]);
    expect(cards()).toHaveLength(1);

    await user.click(screen.getByRole("button", { name: LOAD_MORE }));
    await waitFor(() => expect(cards()).toHaveLength(2));
    // The second page's card is still Today, under the same heading.
    expect(outline()).toEqual(["Today", "card 0", "card 1"]);

    await user.click(screen.getByRole("button", { name: LOAD_MORE }));
    await waitFor(() => expect(cards()).toHaveLength(3));
    expect(outline()).toEqual(["Today", "card 0", "card 1", "Yesterday", "card 2"]);

    // The last page's nextCursor is null.
    await waitFor(() => expect(screen.queryByRole("button", { name: LOAD_MORE })).toBeNull());
    expect(api.callsTo("listNotifications").map((call) => ("cursor" in call ? call.cursor : "?"))).toEqual([
      undefined,
      "fake-cursor:1",
      "fake-cursor:2",
    ]);
    await expectNoAxeViolations();
  });

  it("shows no Load more button when the first page is the last", async () => {
    const { api } = await openHistory({ notifications: ALL });

    expect(cards()).toHaveLength(ALL.length);
    expect(screen.queryByRole("button", { name: LOAD_MORE })).toBeNull();
    expect(api.callsTo("listNotifications")).toHaveLength(1);
    await expectNoAxeViolations();
  });
});
