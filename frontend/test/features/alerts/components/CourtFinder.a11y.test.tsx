// The Court_Finder's accessibility checks (S17 task 8.1): axe-core in its seven states (R9.4), the keyboard walk-through
// (R9.1) and no animation under prefers-reduced-motion (R9.5). Written to find problems, so none is weakened to pass.
// The Outcode_Table is mocked at the same seam as CourtFinder.test.tsx; `originFor` stays real.
import type { CourtView } from "@tennis/api-contracts";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { useState, type ReactElement } from "react";
import { CourtFinder } from "../../../../src/features/alerts/components/CourtFinder";
import { restoreViewport, stubViewport } from "../../../support/viewport";
import { loadOutcodes, type OutcodeTable } from "../../../../src/features/alerts/model/loadOutcodes";
import { expectNoAxeViolations } from "../../../support/expectNoAxeViolations";
import { politeAnnouncements } from "../editorQueries";

jest.mock("../../../../src/features/alerts/model/loadOutcodes", () => ({
  ...jest.requireActual("../../../../src/features/alerts/model/loadOutcodes"),
  loadOutcodes: jest.fn(),
}));
const loadOutcodesMock = jest.mocked(loadOutcodes);

function court(id: string, name: string, area: string, lat: number, lng: number, courtCount: number): CourtView {
  return { id, name, providerName: "Better", bookingUrlTemplate: "https://example.org/{date}", lat, lng, area, courtCount };
}
/** 12 courts, more than fit the phone list or the scroll window. Three have "park" in their names. */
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
const N7 = { lat: 51.5545, lng: -0.1175 };
const TABLE: OutcodeTable = { N7: [N7.lat, N7.lng] };

function Harness({ initial = [], maxCourts = 10 }: { initial?: readonly string[]; maxCourts?: number }): ReactElement {
  const [value, setValue] = useState<ReadonlySet<string>>(new Set(initial));
  return <CourtFinder courts={COURTS} value={value} maxCourts={maxCourts} problems={[]} onChange={setValue} />;
}
/** Renders and lets the mount-time table load settle, so no state update lands outside act. */
async function setup(props: { initial?: readonly string[]; maxCourts?: number } = {}): Promise<UserEvent> {
  const user: UserEvent = userEvent.setup();
  render(<Harness {...props} />);
  await act(async () => undefined);
  return user;
}
/** Focus as a user's Tab would, inside act so React Aria's focus-ring state update is flushed. */
function focusOn(el: HTMLElement): void {
  act(() => el.focus());
}
const box = (): HTMLElement => screen.getByRole("textbox", { name: "Find courts" });
function stubGeolocation(geo: unknown): void {
  Object.defineProperty(window.navigator, "geolocation", { configurable: true, value: geo });
}
const denied = {
  getCurrentPosition: jest.fn((_ok: unknown, bad: (e: unknown) => void) => bad({ code: 1, message: "x" })),
};

beforeEach(() => {
  loadOutcodesMock.mockReset();
  loadOutcodesMock.mockResolvedValue(TABLE);
  stubGeolocation(undefined);
});
afterEach(() => {
  cleanup();
  restoreViewport();
  jest.restoreAllMocks();
  // React Aria's live announcer outlives each render and would point the next axe check at removed elements; see the
  // same reset in AlertsScreen.test.tsx.
  for (const log of Array.from(document.querySelectorAll("[data-live-announcer] [role=log]"))) log.replaceChildren();
});

describe("S17 R9.4 axe-core on the Court_Finder in each state", () => {
  it("idle, phone: 3 rows, 'Show N more' and a chosen court", async () => {
    stubViewport(390);
    await setup({ initial: ["highbury"] });
    expect(screen.getByRole("button", { name: `Show ${COURTS.length - 3} more` })).toBeInTheDocument();
    await expectNoAxeViolations();
  });
  it("expanded, phone: every row inline after 'Show N more'", async () => {
    stubViewport(390);
    const user: UserEvent = await setup();
    await user.click(screen.getByRole("button", { name: `Show ${COURTS.length - 3} more` }));
    expect(screen.getAllByRole("checkbox")).toHaveLength(COURTS.length);
    await expectNoAxeViolations();
  });
  it("idle, sm and up: the catalogue in its scroll window and a chosen court", async () => {
    stubViewport(1024);
    await setup({ initial: ["highbury"] });
    expect(screen.getByRole("group", { name: "Matching courts" })).toBeInTheDocument();
    await expectNoAxeViolations();
  });

  it("distance: a postcode in the table, with distances", async () => {
    const user: UserEvent = await setup();
    await user.type(box(), "N7");
    await waitFor(() => expect(politeAnnouncements()).toContain(`${COURTS.length} courts near N7`));
    await expectNoAxeViolations();
  });

  it("name: a park or area name", async () => {
    const user: UserEvent = await setup();
    await user.type(box(), "park");
    await waitFor(() => expect(politeAnnouncements()).toContain("3 courts matching 'park'"));
    await expectNoAxeViolations();
  });

  it("no results: nothing matches", async () => {
    const user: UserEvent = await setup();
    await user.type(box(), "xyz");
    expect(await screen.findByText("No courts match 'xyz'.")).toBeInTheDocument();
    await expectNoAxeViolations();
  });

  it("at the cap: unselected rows are disabled and a line says so", async () => {
    await setup({ initial: ["highbury", "tufnell", "lee-in"], maxCourts: 3 });
    expect(screen.getByText(/You can watch up to 3 courts/)).toBeInTheDocument();
    await expectNoAxeViolations();
  });

  // Why: location button disabled, restore with the button (see CourtFinder.tsx, LOCATION markers).
  it.skip("location error: the position request is denied", async () => {
    stubGeolocation(denied);
    const user: UserEvent = await setup();
    await user.click(screen.getByRole("button", { name: "Use my location" }));
    expect(screen.getByText("Couldn't get your location. Type a postcode instead.")).toBeInTheDocument();
    await expectNoAxeViolations();
  });

  it("postcode not found: a well-formed outward code outside the table", async () => {
    const user: UserEvent = await setup();
    await user.type(box(), "ZZ9");
    expect(await screen.findByText("We only know London postcodes. Try a park or area name.")).toBeInTheDocument();
    await expectNoAxeViolations();
  });
});

describe("S17 R9.1 the keyboard walk-through", () => {
  /** Every control R9.1 names, in document order: the finder's reading order. */
  function controlsInReadingOrder(): HTMLElement[] {
    return Array.from(
      document.querySelectorAll<HTMLElement>("input, button:not([disabled]), [role=checkbox]:not([disabled])"),
    );
  }
  const nameOf = (el: HTMLElement): string => el.getAttribute("aria-label") ?? el.textContent ?? el.getAttribute("placeholder") ?? "";

  it("phone: Tab visits the chips, the input, the 3 rows and 'Show N more' once each, in reading order", async () => {
    stubViewport(390);
    const user: UserEvent = await setup({ initial: ["highbury", "tufnell"] });
    const expected: HTMLElement[] = controlsInReadingOrder();
    // 2 chips, the input, 3 rows and the button.
    expect(expected).toHaveLength(7);
    const visited: HTMLElement[] = [];
    for (let i = 0; i < expected.length; i += 1) {
      await user.tab();
      visited.push(document.activeElement as HTMLElement);
    }
    expect(visited.map(nameOf)).toEqual(expected.map(nameOf));
    expect(visited.map(nameOf).at(-1)).toBe(`Show ${COURTS.length - 3} more`);
  });
  it("sm and up: Tab visits the chips, the input, and each row once each, in reading order", async () => {
    stubViewport(1024);
    // LOCATION disabled: restore with the button: stubGeolocation({ getCurrentPosition: jest.fn() }) and one more control.
    const user: UserEvent = await setup({ initial: ["highbury", "tufnell"] });
    const expected: HTMLElement[] = controlsInReadingOrder();
    // 2 chips, the input and 12 rows (16 with the location button restored).
    expect(expected).toHaveLength(15);
    const visited: HTMLElement[] = [];
    for (let i = 0; i < expected.length; i += 1) {
      await user.tab();
      visited.push(document.activeElement as HTMLElement);
    }
    expect(visited.map(nameOf)).toEqual(expected.map(nameOf));
    expect(visited.map((el: HTMLElement) => el.tabIndex)).not.toContain(-1);
  });

  it("Enter and Space on a row toggle it, and the focus stays on the row", async () => {
    const user: UserEvent = await setup();
    const first: HTMLElement = screen.getByRole("checkbox", { name: /Highbury Fields Tennis/ });
    focusOn(first);
    await user.keyboard("{Enter}");
    expect(first).toBeChecked();
    await user.keyboard(" ");
    expect(first).not.toBeChecked();
    await user.keyboard(" ");
    expect(first).toBeChecked();
    await user.keyboard("{Enter}");
    expect(first).not.toBeChecked();
    expect(first).toHaveFocus();
  });

  it("Enter and Space on a chip remove it and keep focus inside the strip", async () => {
    const user: UserEvent = await setup({ initial: ["highbury", "tufnell", "lee-in"] });
    focusOn(screen.getByRole("button", { name: "Remove Highbury Fields Tennis" }));
    await user.keyboard("{Enter}");
    expect(screen.queryByRole("button", { name: "Remove Highbury Fields Tennis" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove Tufnell Park Tennis" })).toHaveFocus();
    await user.keyboard(" ");
    expect(screen.queryByRole("button", { name: "Remove Tufnell Park Tennis" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove Lee Valley Indoor Tennis" })).toHaveFocus();
  });

  it("does not move focus when results change (R9.5)", async () => {
    const user: UserEvent = await setup();
    await user.type(box(), "park");
    expect(screen.getAllByRole("checkbox")).toHaveLength(3);
    expect(box()).toHaveFocus();
    await user.clear(box());
    await user.type(box(), "N7");
    await waitFor(() => expect(politeAnnouncements()).toContain(`${COURTS.length} courts near N7`));
    expect(box()).toHaveFocus();
  });
});

describe("S17 R9.5 no animation under prefers-reduced-motion", () => {
  const FRONTEND: string = join(__dirname, "..", "..", "..", "..");
  const COMPONENTS: string = join(FRONTEND, "src", "features", "alerts", "components");

  it("base.css switches off every animation, transition and smooth scroll under reduce, unlayered and important", () => {
    const css: string = readFileSync(join(FRONTEND, "src", "styles", "base.css"), "utf8");
    const block: string = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
    expect(block).toMatch(/animation:\s*none\s*!important/);
    expect(block).toMatch(/transition:\s*none\s*!important/);
    expect(block).toMatch(/scroll-behavior:\s*auto\s*!important/);
  });

  it.each(["CourtFinder.tsx", "CourtFinderRow.tsx", "SelectedCourts.tsx"])(
    "%s uses no animate- or smooth-scroll utility, and each transition has a motion-reduce override",
    (file: string) => {
      const source: string = readFileSync(join(COMPONENTS, file), "utf8");
      expect(source).not.toMatch(/\banimate-[a-z]/);
      expect(source).not.toMatch(/scroll-smooth|behavior:\s*["']smooth["']/);
      // A transition utility without motion-reduce:transition-none relies on base.css alone; this file asks for both.
      if (/\btransition-/.test(source)) expect(source).toMatch(/motion-reduce:transition-none/);
    },
  );

  it("the rendered finder carries no animate- class", async () => {
    const user: UserEvent = await setup({ initial: ["highbury"] });
    await user.type(box(), "park");
    const animated: string[] = Array.from(document.querySelectorAll("[class*='animate-']")).map((el) => el.outerHTML);
    expect(animated).toEqual([]);
  });
});
