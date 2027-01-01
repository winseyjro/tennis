// The Court_Finder (S17 task 6.1: R4.3, R4.4, R6.3, R7.1 to R7.5, R7.8 to R7.14, R10.1, R11.1, R11.2). It takes
// CourtPicker's props (`courts`, `value`, `onChange`, `problems`) plus `maxCourts`, which the page reads from
// `limits.maxCourts` (R7.6, R7.8). The Outcode_Table is mocked at its seam, `loadOutcodes` in model/loadOutcodes;
// `originFor` stays real, so the finder has to call `loadOutcodes()` through that module.
import type { CourtView } from "@tennis/api-contracts";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import * as fc from "fast-check";
import { useState, type ReactElement } from "react";
import { CourtFinder } from "../../../../src/features/alerts/components/CourtFinder";
import { formatDistance, haversineMiles, sortByDistance } from "../../../../src/features/alerts/model/geo";
import { loadOutcodes, type OutcodeTable } from "../../../../src/features/alerts/model/loadOutcodes";
import type { Problem } from "../../../../src/features/alerts/model/validate";
import { restoreViewport, stubViewport } from "../../../support/viewport";
import { politeAnnouncements } from "../editorQueries";

jest.mock("../../../../src/features/alerts/model/loadOutcodes", () => ({
  ...jest.requireActual("../../../../src/features/alerts/model/loadOutcodes"),
  loadOutcodes: jest.fn(),
}));
const loadOutcodesMock = jest.mocked(loadOutcodes);

function court(id: string, name: string, area: string, lat: number, lng: number, courtCount: number): CourtView {
  return {
    id,
    name,
    providerName: "Better",
    bookingUrlTemplate: "https://example.org/{date}",
    lat,
    lng,
    area,
    courtCount,
  };
}
/** 12 courts, more than fit the phone list or the scroll window. Three have the word "park" in their names. */
const COURTS: readonly CourtView[] = [
  court("highbury", "Highbury Fields Tennis", "Islington", 51.5512, -0.099, 11),
  court("islington-out", "Islington Outdoor Tennis", "Islington", 51.54568, -0.12249, 2),
  court("tufnell", "Tufnell Park Tennis", "Islington", 51.55849, -0.13291, 2),
  court("islington-in", "Islington Indoor Tennis", "Islington", 51.54624, -0.12111, 6),
  court("lee-in", "Lee Valley Indoor Tennis", "Waltham Forest", 51.55325, -0.01615, 4),
  court("rosemary", "Rosemary Gardens Tennis", "Islington", 51.53864, -0.08846, 2),
  court("gunnersbury", "Gunnersbury Park Tennis", "Hounslow", 51.49967, -0.29296, 8),
  court("lee-out", "Lee Valley Outdoor Tennis", "Waltham Forest", 51.55325, -0.01615, 6),
  court("whitton", "Whitton Tennis", "Richmond upon Thames", 51.44674, -0.35016, 1),
  court("haggerston", "Haggerston Tennis", "Hackney", 51.53165, -0.06857, 3),
  court("brockwell", "Brockwell Park Tennis", "Lambeth", 51.45094, -0.10859, 6),
  court("clapham", "Clapham Common Tennis", "Wandsworth", 51.45452, -0.15275, 8),
];
const N7: { lat: number; lng: number } = { lat: 51.5545, lng: -0.1175 };
const TABLE: OutcodeTable = { N7: [N7.lat, N7.lng], N5: [51.5517, -0.0986] };
const EMPTY: ReadonlySet<string> = new Set<string>();

interface HarnessProps {
  readonly courts?: readonly CourtView[];
  readonly initial?: readonly string[];
  readonly maxCourts?: number;
  readonly problems?: readonly Problem[];
  readonly onChange?: (courts: ReadonlySet<string>) => void;
}
/** Holds the selection as the Alerts screen does, so a press changes what the finder is given. */
function Harness({ courts = COURTS, initial = [], maxCourts = 10, problems = [], onChange }: HarnessProps): ReactElement {
  const [value, setValue] = useState<ReadonlySet<string>>(new Set(initial));
  return (
    <CourtFinder
      courts={courts}
      value={value}
      maxCourts={maxCourts}
      problems={problems}
      onChange={(next: ReadonlySet<string>) => {
        setValue(next);
        onChange?.(next);
      }}
    />
  );
}
function setup(props: HarnessProps = {}): UserEvent {
  const user: UserEvent = userEvent.setup();
  render(<Harness {...props} />);
  return user;
}
const box = (): HTMLElement => screen.getByRole("textbox", { name: "Find courts" });
const rows = (): HTMLElement[] => screen.queryAllByRole("checkbox");
const row = (name: string): HTMLElement => screen.getByRole("checkbox", { name: new RegExp(name) });
const rowNames = (): string[] => rows().map((r: HTMLElement) => COURTS.find((c: CourtView) => r.textContent?.includes(c.name))?.name ?? "?");
const isDisabled = (el: HTMLElement): boolean => el.hasAttribute("disabled") || el.getAttribute("aria-disabled") === "true";

type Geo = { getCurrentPosition: jest.Mock };
function stubGeolocation(geo: Geo | undefined): void {
  Object.defineProperty(window.navigator, "geolocation", { configurable: true, value: geo });
}
const grant = (lat: number, lng: number): Geo => ({
  getCurrentPosition: jest.fn((ok: (p: unknown) => void) => ok({ coords: { latitude: lat, longitude: lng } })),
});
const fail = (code: number): Geo => ({
  getCurrentPosition: jest.fn((_ok: unknown, bad: (e: unknown) => void) => bad({ code, message: "x" })),
});

beforeEach(() => {
  loadOutcodesMock.mockReset();
  loadOutcodesMock.mockResolvedValue(TABLE);
  stubGeolocation(undefined);
});
afterEach(() => {
  cleanup();
  restoreViewport();
  jest.restoreAllMocks();
});

describe("S17 R7.1 to R7.4 the search box and the list", () => {
  it("has one text input labelled 'Find courts' with the placeholder (R7.1)", () => {
    setup();
    expect(box()).toHaveAttribute("placeholder", "Postcode, park or court name");
    expect(screen.getAllByRole("textbox")).toHaveLength(1);
  });

  it("sm and up: every court in the catalogue's order inside a scroll window of about 3 rows, no 'Show more' button (R7.2, R7.3)", () => {
    stubViewport(1024);
    setup();
    expect(rowNames()).toEqual(COURTS.map((c: CourtView) => c.name));
    expect(screen.queryByRole("button", { name: /Show \d+ more/ })).not.toBeInTheDocument();
    const windowEl: HTMLElement = screen.getByRole("group", { name: "Matching courts" });
    expect(windowEl).toHaveClass("overflow-y-auto");
    expect(windowEl.className).toMatch(/\bmax-h-\[19rem\]/);
    expect(within(windowEl).getAllByRole("checkbox")).toHaveLength(COURTS.length);
  });
  it("phone: no scroll box, the first 3 rows and 'Show N more' with the true remainder (R7.2, R7.3)", () => {
    stubViewport(390);
    setup();
    expect(rowNames()).toEqual(COURTS.slice(0, 3).map((c: CourtView) => c.name));
    const windowEl: HTMLElement = screen.getByRole("group", { name: "Matching courts" });
    expect(windowEl).not.toHaveClass("overflow-y-auto");
    expect(windowEl.className).not.toMatch(/max-h-/);
    expect(screen.getByRole("button", { name: `Show ${COURTS.length - 3} more` })).toBeInTheDocument();
  });
  it("phone: pressing 'Show N more' reveals every remaining row inline, moves focus to the first new row and drops the button", async () => {
    stubViewport(390);
    const user: UserEvent = setup();
    await user.click(screen.getByRole("button", { name: "Show 9 more" }));
    expect(rowNames()).toEqual(COURTS.map((c: CourtView) => c.name));
    expect(screen.queryByRole("button", { name: /Show \d+ more/ })).not.toBeInTheDocument();
    expect(rows()[3]).toHaveFocus();
  });
  it("phone: the button counts the matches, not the catalogue, and a new query collapses the list again", async () => {
    stubViewport(390);
    const user: UserEvent = setup();
    await user.click(screen.getByRole("button", { name: "Show 9 more" }));
    await user.type(box(), "tennis");
    expect(rows()).toHaveLength(3);
    expect(screen.getByRole("button", { name: "Show 9 more" })).toBeInTheDocument();
    await user.clear(box());
    await user.type(box(), "park");
    expect(rows()).toHaveLength(3);
    expect(screen.queryByRole("button", { name: /Show \d+ more/ })).not.toBeInTheDocument();
  });
  it("phone: no button when 3 or fewer courts match", async () => {
    stubViewport(390);
    const user: UserEvent = setup({ courts: COURTS.slice(0, 3) });
    expect(rows()).toHaveLength(3);
    expect(screen.queryByRole("button", { name: /Show \d+ more/ })).not.toBeInTheDocument();
    await user.type(box(), "highbury");
    expect(screen.queryByRole("button", { name: /Show \d+ more/ })).not.toBeInTheDocument();
  });
  it("scrolls the list back to the top when the query changes (R7.2)", async () => {
    stubViewport(1024);
    const user: UserEvent = setup();
    const windowEl: HTMLElement = screen.getByRole("group", { name: "Matching courts" });
    windowEl.scrollTop = 200;
    await user.type(box(), "N7");
    await waitFor(() => expect(politeAnnouncements()).toContain("near N7"));
    expect(windowEl.scrollTop).toBe(0);
    expect(rows()).toHaveLength(COURTS.length);
  });

  it("shows name, area, 'n courts', the provider and, for a count of 1, '1 court' (R7.4)", () => {
    setup();
    expect(row("Highbury Fields Tennis")).toHaveTextContent(/Islington/);
    expect(row("Highbury Fields Tennis")).toHaveTextContent(/11 courts/);
    expect(row("Highbury Fields Tennis")).toHaveTextContent(/Better/);
    expect(row("Whitton Tennis").textContent).toMatch(/\b1 court(?!s)/);
    expect(row("Whitton Tennis")).toHaveTextContent(/Richmond upon Thames/);
  });
});

describe("S17 R4.3 and R5.3 distance mode", () => {
  it("orders every court nearest first with its distance, and announces '<n> courts near N7' (R7.4, R7.9)", async () => {
    const user: UserEvent = setup();
    await user.type(box(), "n7");
    const expected = sortByDistance(COURTS, N7);
    await waitFor(() => expect(politeAnnouncements()).toContain(`${COURTS.length} courts near N7`));
    expect(rowNames()).toEqual(expected.map((r) => r.court.name));
    const first = expected[0];
    expect(row(first!.court.name)).toHaveTextContent(formatDistance(haversineMiles(N7, first!.court)));
  });

  it("finds the position through loadOutcodes (R4.3)", async () => {
    const user: UserEvent = setup();
    await user.type(box(), "N7");
    await waitFor(() => expect(loadOutcodesMock).toHaveBeenCalled());
  });

  it("shows 'Loading postcodes…' while the table loads (D12)", async () => {
    let release: (t: OutcodeTable) => void = () => undefined;
    loadOutcodesMock.mockReturnValue(new Promise<OutcodeTable>((resolve) => (release = resolve)));
    const user: UserEvent = setup();
    await user.type(box(), "N7");
    expect(screen.getByText("Loading postcodes…")).toBeInTheDocument();
    await act(async () => release(TABLE));
    await waitFor(() => expect(screen.queryByText("Loading postcodes…")).not.toBeInTheDocument());
  });

  it("says a well-formed outward code outside the table isn't known, and lists nothing (R4.4)", async () => {
    const user: UserEvent = setup();
    await user.type(box(), "ZZ9");
    expect(await screen.findByText("We only know London postcodes. Try a park or area name.")).toBeInTheDocument();
    expect(rows()).toHaveLength(0);
  });

  it("falls back to name search with a message when the table can't load (R7.14)", async () => {
    loadOutcodesMock.mockRejectedValue(new Error("chunk failed"));
    const user: UserEvent = setup();
    await user.type(box(), "park");
    expect(screen.queryByText(/Postcode search isn't available/)).not.toBeInTheDocument();
    expect(rows()).toHaveLength(3);
    await user.clear(box());
    await user.type(box(), "N7");
    expect(await screen.findByText("Postcode search isn't available. Try a park or area name.")).toBeInTheDocument();
    await user.clear(box());
    await user.type(box(), "tufnell");
    expect(rowNames()).toEqual(["Tufnell Park Tennis"]);
  });
});

describe("S17 R6.3 and R7.9 name mode", () => {
  it("lists matching courts and announces '3 courts matching 'park'' (R7.9)", async () => {
    const user: UserEvent = setup();
    await user.type(box(), "park");
    expect(rowNames().sort()).toEqual(["Brockwell Park Tennis", "Gunnersbury Park Tennis", "Tufnell Park Tennis"]);
    expect(politeAnnouncements()).toContain("3 courts matching 'park'");
  });

  it("says no courts match and escapes the query (R6.3, R7.9)", async () => {
    const user: UserEvent = setup();
    await user.type(box(), "<b>x</b>");
    expect(rows()).toHaveLength(0);
    expect(screen.getByText("No courts match '<b>x</b>'.")).toBeInTheDocument();
    expect(document.querySelector("b")).toBeNull();
    expect(politeAnnouncements()).toContain("No courts match '<b>x</b>'.");
  });
});

describe("S17 R7.5 toggling a court", () => {
  it("toggles on press, shows aria-checked, and mirrors the choice as a chip (R7.5)", async () => {
    const onChange = jest.fn();
    const user: UserEvent = setup({ onChange });
    expect(row("Highbury Fields Tennis")).toHaveAttribute("aria-checked", "false");
    await user.click(row("Highbury Fields Tennis"));
    expect(onChange).toHaveBeenLastCalledWith(new Set(["highbury"]));
    expect(row("Highbury Fields Tennis")).toBeChecked();
    expect(screen.getByRole("button", { name: "Remove Highbury Fields Tennis" })).toBeInTheDocument();
    await user.click(row("Highbury Fields Tennis"));
    expect(onChange).toHaveBeenLastCalledWith(EMPTY);
    expect(row("Highbury Fields Tennis")).not.toBeChecked();
  });

  it("removes a court from the selection when its chip is pressed (R7.7)", async () => {
    const onChange = jest.fn();
    const user: UserEvent = setup({ initial: ["highbury", "tufnell"], onChange });
    expect(screen.getByRole("heading", { name: "Your courts (2 of 10)" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Remove Tufnell Park Tennis" }));
    expect(onChange).toHaveBeenLastCalledWith(new Set(["highbury"]));
  });
});

describe("S17 R7.8 the cap", () => {
  it("disables unselected rows at the cap and says so; selected rows stay usable (R7.8)", async () => {
    const user: UserEvent = setup({ initial: ["highbury", "tufnell", "lee-in"], maxCourts: 3 });
    expect(screen.getByText("You can watch up to 3 courts. Remove one to add another.")).toBeInTheDocument();
    expect(isDisabled(row("Islington Outdoor Tennis"))).toBe(true);
    expect(isDisabled(row("Highbury Fields Tennis"))).toBe(false);
    await user.click(screen.getByRole("button", { name: "Remove Highbury Fields Tennis" }));
    expect(screen.queryByText(/You can watch up to/)).not.toBeInTheDocument();
    expect(isDisabled(row("Islington Outdoor Tennis"))).toBe(false);
  });
});

// Why: location button disabled, restore with the button (see CourtFinder.tsx, LOCATION markers).
describe.skip("S17 R7.10 and R7.11 Use my location", () => {
  it("is absent when the browser has no geolocation (R7.10)", () => {
    setup();
    expect(screen.queryByRole("button", { name: "Use my location" })).not.toBeInTheDocument();
  });

  it("asks once with a 10 second timeout, orders by distance and announces 'n courts near you' (R7.10)", async () => {
    const geo: Geo = grant(N7.lat, N7.lng);
    stubGeolocation(geo);
    const user: UserEvent = setup();
    await user.click(screen.getByRole("button", { name: "Use my location" }));
    expect(geo.getCurrentPosition).toHaveBeenCalledTimes(1);
    expect(geo.getCurrentPosition.mock.calls[0]?.[2]).toEqual(expect.objectContaining({ timeout: 10_000 }));
    expect(politeAnnouncements()).toContain(`${COURTS.length} courts near you`);
    expect(rowNames()).toEqual(sortByDistance(COURTS, N7).map((r) => r.court.name));
  });

  it.each([
    ["denied", 1],
    ["unavailable", 2],
    ["timing out", 3],
  ])("says so when the position request is %s, and the box still works (R7.11)", async (_case: string, code: number) => {
    stubGeolocation(fail(code));
    const user: UserEvent = setup();
    await user.click(screen.getByRole("button", { name: "Use my location" }));
    expect(screen.getByText("Couldn't get your location. Type a postcode instead.")).toBeInTheDocument();
    await user.type(box(), "park");
    expect(rows()).toHaveLength(3);
  });
});

describe("S17 R7.12 and R7.13 saved courts and problems", () => {
  it("keeps S10's warning for one unknown court and removes it on 'Remove it' (R7.12)", async () => {
    const onChange = jest.fn();
    const user: UserEvent = setup({ initial: ["highbury", "gone"], onChange });
    expect(screen.getByText("A court you chose is no longer watched")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Remove it" }));
    expect(onChange).toHaveBeenLastCalledWith(new Set(["highbury"]));
    expect(screen.queryByText("A court you chose is no longer watched")).not.toBeInTheDocument();
  });

  it("uses the plural wording for several unknown courts (R7.12)", async () => {
    setup({ initial: ["gone", "gone-too"] });
    expect(screen.getByText("Some courts you chose are no longer watched")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove them" })).toBeInTheDocument();
  });

  it("shows noCourts and tooManyCourts (R7.13)", () => {
    const { rerender } = render(
      <CourtFinder courts={COURTS} value={EMPTY} maxCourts={10} onChange={() => undefined} problems={[{ code: "noCourts" }]} />,
    );
    expect(screen.getByText("Pick at least one court")).toBeInTheDocument();
    rerender(
      <CourtFinder
        courts={COURTS}
        value={EMPTY}
        maxCourts={10}
        onChange={() => undefined}
        problems={[{ code: "tooManyCourts", count: 11, max: 10 }]}
      />,
    );
    expect(screen.getByText("Pick up to 10 courts")).toBeInTheDocument();
  });
});

describe("S17 R11.1 and R11.2 privacy", () => {
  it("writes nothing to storage, cookies or the URL and makes no fetch (R11.1, R11.2)", async () => {
    const setItem = jest.spyOn(Storage.prototype, "setItem");
    const push = jest.spyOn(window.history, "pushState");
    const replace = jest.spyOn(window.history, "replaceState");
    const fetchMock = jest.fn();
    Object.defineProperty(globalThis, "fetch", { configurable: true, writable: true, value: fetchMock });
    stubGeolocation(grant(N7.lat, N7.lng));
    const href: string = window.location.href;
    const user: UserEvent = setup();
    await user.type(box(), "N7");
    await waitFor(() => expect(politeAnnouncements()).toContain("near N7"));
    // LOCATION disabled: restore with the button: await user.click(screen.getByRole("button", { name: "Use my location" }));
    await user.click(rows()[0] as HTMLElement);
    expect(setItem).not.toHaveBeenCalled();
    expect(localStorage).toHaveLength(0);
    expect(sessionStorage).toHaveLength(0);
    expect(document.cookie).toBe("");
    expect(push).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
    expect(window.location.href).toBe(href);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("S17 R10.1 a large catalogue", () => {
  const BIG: readonly CourtView[] = Array.from({ length: 500 }, (_v: unknown, i: number) =>
    court(`c${i}`, `Synthetic Court ${i}`, "Camden", 51.4 + (i % 50) * 0.005, -0.3 + (i % 70) * 0.008, 2),
  );

  it("sm and up: renders every row in one bounded scroll window idle, after a search and with chips (R10.1)", async () => {
    stubViewport(1024);
    const user: UserEvent = setup({ courts: BIG, initial: ["c3", "c400"] });
    const windowEl: HTMLElement = screen.getByRole("group", { name: "Matching courts" });
    expect(windowEl.className).toMatch(/\bmax-h-\[/);
    expect(windowEl).toHaveClass("overflow-y-auto");
    expect(rows()).toHaveLength(500);
    expect(screen.getAllByRole("button", { name: /^Remove / })).toHaveLength(2);
    await user.type(box(), "synthetic");
    expect(rows()).toHaveLength(500);
    await user.clear(box());
    await user.type(box(), "N7");
    await waitFor(() => expect(politeAnnouncements()).toContain("500 courts near N7"));
    expect(rows()).toHaveLength(500);
    expect(screen.getAllByRole("group", { name: "Matching courts" })).toHaveLength(1);
  });

  it("phone: renders only 3 of 500 rows until 'Show 497 more' is pressed, then all of them (R10.1)", async () => {
    stubViewport(390);
    const user: UserEvent = setup({ courts: BIG, initial: ["c3", "c400"] });
    expect(rows()).toHaveLength(3);
    await user.click(screen.getByRole("button", { name: "Show 497 more" }));
    expect(rows()).toHaveLength(500);
  });
  it("never renders more rows than there are matches, in a single bounded window (R10.1)", async () => {
    render(<Harness courts={BIG} />);
    await fc.assert(
      fc.asyncProperty(fc.stringMatching(/^[a-z0-9 ]{0,12}$/), async (query: string) => {
        await act(async () => {
          fireEvent.change(box(), { target: { value: query } });
        });
        expect(rows().length).toBeLessThanOrEqual(BIG.length);
        expect(screen.getAllByRole("group", { name: "Matching courts" })).toHaveLength(1);
      }),
      { numRuns: 10 },
    );
  }, 30_000);
});
