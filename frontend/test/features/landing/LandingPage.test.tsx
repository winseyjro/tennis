// The Landing_Page at / (S10 R20.1, R20.2, R20.6, R20.8, R20.9, R20.10), rendered for a Visitor through the real
// route tree, React Router data router, TanStack Query and React Aria, with the Fake_Api and the Fake_Auth_Service
// behind them (frontend/test/features/auth/authScreens.tsx's renderAuthApp, used read-only).
//
// The page's words come from frontend/src/content/landing.ts (R20.6), which task 14.2 writes. Its export, as these
// tests and landing.drift.test.ts read it (14.1's contract for 14.2):
//
//   export interface Sourced { readonly source: string; readonly checked: string } // https URL or repo path; YYYY-MM-DD
//   export interface LandingCourt extends Sourced { readonly id: string; readonly name: string; readonly area: string }
//   export interface LandingFaq extends Sourced { readonly question: string; readonly answer: string }
//   export const LANDING: {
//     readonly title: string;        // the document title, at most 60 characters (R20.8)
//     readonly description: string;  // the meta description, 70 to 155 characters (R20.8)
//     readonly promise: string;      // the <h1>
//     readonly courts: readonly LandingCourt[];
//     readonly faq: readonly LandingFaq[];
//     // ...any further copy 14.2 needs (the steps, the sample alert); any object in it with a `source` or a
//     // `checked` key must have both.
//   };
//
// The section headings are fixed below. The page's sections are <section aria-labelledby> elements, so each is a
// region named by its <h2>.
import { act, screen, waitFor, within } from "@testing-library/react";
import { COURTS } from "../../../../backend/src/domain/courts/courts";
import { LANDING } from "../../../src/content/landing";
import { FakeAuthService } from "../../fakes/FakeAuthService";
import { expectNoAxeViolations } from "../../support/expectNoAxeViolations";
import { restoreViewport, stubViewport } from "../../support/viewport";
import { expectLocation, renderAuthApp, unmountAuthApp, type AuthApp } from "../auth/authScreens";

const PROMISE: string = "Get an email the moment a London court opens up";
const PRODUCT_NAME: string = "CourtPing";
const INDEPENDENCE_LINE: string = "CourtPing is independent and isn't affiliated with the LTA or any council.";
/** S15 R8.2: the courts the backend withholds, which the page must not name. */
const WITHHELD_COURT_NAMES: readonly string[] = [
  "Brockwell Park",
  "Clapham Common",
  "Finsbury Park",
  "Victoria Park",
  "Wimbledon Park",
];
const SUPPORT_ADDRESS: string = "help@courtping.net";

/** The <h2> of each R20.1 section after the hero, in order. */
const HEADINGS = {
  howItWorks: "How it works",
  courts: "Courts we watch",
  sampleAlert: "What an alert looks like",
  faq: "Questions",
} as const;

/** R20.1's FAQ, in order. */
const FAQ_QUESTIONS: readonly string[] = [
  "Is it free?",
  "Does it book for me?",
  "I can't see my court?",
  "When do new slots appear?",
  // S19 R9.2: the booking window, after the release question.
  "How far ahead does CourtPing look?",
];

/** Anything that reads as a price (R20.6): a pound sign, a currency code or an amount in pence. */
const PRICE: RegExp = /£|\bGBP\b|\bpence\b|\b\d+(\.\d+)?p\b/i;

/** Renders / for a Visitor and waits for the page's <h1>. */
async function openLanding(): Promise<AuthApp> {
  const app: AuthApp = renderAuthApp("/", { auth: new FakeAuthService() });
  await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(PROMISE));
  return app;
}

function main(): HTMLElement {
  return screen.getByRole("main");
}

function section(name: string): HTMLElement {
  return within(main()).getByRole("region", { name });
}

function headingsOf(container: ParentNode, selector: string = "h1, h2, h3, h4, h5, h6"): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(selector));
}

function isBefore(first: Node, second: Node): boolean {
  return (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
}

/** The text of `container` that comes before `marker` in document order. */
function textBefore(container: HTMLElement, marker: Element): string {
  const walker: TreeWalker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  let text: string = "";
  for (let node: Node | null = walker.nextNode(); node !== null; node = walker.nextNode()) {
    if (!isBefore(node, marker)) break;
    text += node.textContent ?? "";
  }
  return text;
}

/** What a reader sees: the body's text without script data blocks (the JSON-LD) or styles. */
function visibleText(): string {
  const copy: HTMLElement = document.body.cloneNode(true) as HTMLElement;
  for (const hidden of Array.from(copy.querySelectorAll("script, style, template"))) hidden.remove();
  return copy.textContent ?? "";
}

type JsonObject = Record<string, unknown>;

/** Every JSON-LD object on the page; a block may hold one object or an array of them. */
function jsonLdObjects(): JsonObject[] {
  return Array.from(document.querySelectorAll('script[type="application/ld+json"]')).flatMap((script: Element) => {
    const parsed: unknown = JSON.parse(script.textContent ?? "");
    return (Array.isArray(parsed) ? parsed : [parsed]) as JsonObject[];
  });
}

/** Lets pending promises, timers and idle callbacks run, for checks that something did not happen. */
async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 100));
  });
}

beforeEach(() => {
  document.title = "";
  stubViewport(375);
});

afterEach(() => {
  unmountAuthApp();
  restoreViewport();
});

describe("R20.1 the Landing_Page's sections", () => {
  it("shows the hero, then How it works, Courts we watch, the sample alert, the FAQ and the footer, in that order", async () => {
    await openLanding();

    const h1: HTMLElement = screen.getByRole("heading", { level: 1 });
    const h2s: HTMLElement[] = headingsOf(main(), "h2");
    expect(h2s.map((heading: HTMLElement) => heading.textContent?.trim())).toEqual(Object.values(HEADINGS));
    expect(isBefore(h1, h2s[0] as HTMLElement)).toBe(true);
    const regions: HTMLElement[] = Object.values(HEADINGS).map((name: string) => section(name));
    for (let i: number = 1; i < regions.length; i += 1) {
      expect(isBefore(regions[i - 1] as HTMLElement, regions[i] as HTMLElement)).toBe(true);
    }
    const footer: HTMLElement = screen.getByRole("contentinfo");
    expect(isBefore(main(), footer)).toBe(true);
    await expectNoAxeViolations(document.body, { checkLandmarks: true });
  });

  it("puts the product name, the promise and both links in the hero", async () => {
    await openLanding();

    expect(LANDING.promise).toBe(PROMISE);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(PROMISE);
    const firstSection: HTMLElement = section(HEADINGS.howItWorks);
    expect(textBefore(main(), firstSection)).toContain(PRODUCT_NAME);
    const createAccount: HTMLElement | undefined = within(main()).getAllByRole("link", { name: "Create free account" })[0];
    const signIn: HTMLElement | undefined = within(main()).getAllByRole("link", { name: "Sign in" })[0];
    expect(createAccount).toHaveAttribute("href", "/sign-up");
    expect(signIn).toHaveAttribute("href", "/sign-in");
    expect(isBefore(createAccount as HTMLElement, firstSection)).toBe(true);
    expect(isBefore(signIn as HTMLElement, firstSection)).toBe(true);
    await expectNoAxeViolations();
  });

  it("goes to /sign-up from Create free account and to /sign-in from Sign in", async () => {
    const { router, user } = await openLanding();

    await user.click(within(main()).getAllByRole("link", { name: "Create free account" })[0] as HTMLElement);
    await expectLocation(router, "/sign-up");

    await act(async () => {
      await router.navigate("/");
    });
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(PROMISE));
    await user.click(within(main()).getAllByRole("link", { name: "Sign in" })[0] as HTMLElement);
    await expectLocation(router, "/sign-in");
  });

  it("explains how it works in three steps", async () => {
    await openLanding();

    const lists: HTMLElement[] = Array.from(section(HEADINGS.howItWorks).querySelectorAll("ol"));
    expect(lists).toHaveLength(1);
    expect(within(lists[0] as HTMLElement).getAllByRole("listitem")).toHaveLength(3);
    await expectNoAxeViolations();
  });

  it("gives each court in landing.ts its own list item, in order, with its area", async () => {
    await openLanding();

    const region: HTMLElement = section(HEADINGS.courts);
    const items: HTMLElement[] = Array.from(region.querySelectorAll("li"));
    expect(items).toHaveLength(LANDING.courts.length);
    expect(headingsOf(region, "h3")).toHaveLength(0);
    LANDING.courts.forEach((court, i: number) => {
      expect(items[i]).toHaveTextContent(court.name);
      expect(court.area.trim()).not.toBe("");
      expect(region).toHaveTextContent(court.area);
    });
    await expectNoAxeViolations();
  });

  it("shows a sample alert card built from HTML elements, not an image", async () => {
    await openLanding();

    const region: HTMLElement = section(HEADINGS.sampleAlert);
    expect(region.querySelectorAll("img, picture, canvas, svg[role=img], [role=img], object, iframe")).toHaveLength(0);
    // It reads like an alert: a watched court and a session time.
    expect(LANDING.courts.some((court) => region.textContent?.includes(court.name))).toBe(true);
    expect(region.textContent).toMatch(/\b\d{2}:\d{2}\b/);
    await expectNoAxeViolations();
  });

  it("answers R20.1's questions and S19's booking-window question, in order", async () => {
    await openLanding();

    expect(LANDING.faq.map((entry) => entry.question)).toEqual(FAQ_QUESTIONS);
    const region: HTMLElement = section(HEADINGS.faq);
    expect(headingsOf(region, "h3").map((heading: HTMLElement) => heading.textContent?.trim())).toEqual(FAQ_QUESTIONS);
    for (const entry of LANDING.faq) {
      expect(entry.answer.trim()).not.toBe("");
      expect(region).toHaveTextContent(entry.answer);
    }
    await expectNoAxeViolations();
  });
});

describe("R20.2 no Http_Api request", () => {
  it("makes no Api_Client call for a Visitor", async () => {
    const { api } = await openLanding();

    await settle();

    expect(api.calls).toEqual([]);
  });
});

describe("R20.6 no prices", () => {
  it("shows no price anywhere on the page", async () => {
    await openLanding();

    expect(visibleText()).not.toMatch(PRICE);
  });
});

describe("R20.8 headings, title and description", () => {
  it("has exactly one <h1>, first, and no heading skips a level", async () => {
    await openLanding();

    const headings: HTMLElement[] = headingsOf(document.body);
    const levels: number[] = headings.map((heading: HTMLElement) => Number(heading.tagName.slice(1)));
    expect(levels.filter((level: number) => level === 1)).toHaveLength(1);
    expect(levels[0]).toBe(1);
    for (let i: number = 1; i < levels.length; i += 1) {
      expect(levels[i]).toBeLessThanOrEqual((levels[i - 1] as number) + 1);
    }
  });

  it("sets the document title from landing.ts, at most 60 characters", async () => {
    await openLanding();

    await waitFor(() => expect(document.title).toBe(LANDING.title));
    expect(LANDING.title.length).toBeGreaterThan(0);
    expect(LANDING.title.length).toBeLessThanOrEqual(60);
    expect(LANDING.title).toContain(PRODUCT_NAME);
  });

  it("has a meta description in landing.ts of 70 to 155 characters", () => {
    expect(LANDING.description.length).toBeGreaterThanOrEqual(70);
    expect(LANDING.description.length).toBeLessThanOrEqual(155);
    expect(LANDING.description).toBe(LANDING.description.trim());
  });
});

describe("R20.9 independence and no Better logo", () => {
  it("says in the footer that CourtPing is independent, and shows the Support_Address", async () => {
    await openLanding();

    const footer: HTMLElement = screen.getByRole("contentinfo");
    expect(footer).toHaveTextContent(INDEPENDENCE_LINE);
    expect(within(footer).getByRole("link", { name: SUPPORT_ADDRESS })).toHaveAttribute(
      "href",
      `mailto:${SUPPORT_ADDRESS}`,
    );
    await expectNoAxeViolations();
  });

  it("shows no Better (or GLL) logo or image", async () => {
    await openLanding();

    const images: Element[] = Array.from(
      document.body.querySelectorAll("img, picture, source, svg, object, embed, iframe, [role=img]"),
    );
    const named: string[] = images
      .map((image: Element) =>
        ["alt", "title", "aria-label", "src", "srcset", "data"]
          .map((attribute: string) => image.getAttribute(attribute) ?? "")
          .concat(image.querySelector("title")?.textContent ?? "")
          .join(" "),
      )
      .filter((text: string) => /better|gll/i.test(text));
    expect(named).toEqual([]);
  });
});

describe("S15 R7.1, R7.6 no provider is named", () => {
  it("shows no Provider_Name in the page text, the footer, the title or the meta description", async () => {
    await openLanding();

    const provider: RegExp = /better|clubspark|gll/i;
    await waitFor(() => expect(document.title).toBe(LANDING.title));
    expect(visibleText()).not.toMatch(provider);
    expect(screen.getByRole("contentinfo").textContent).not.toMatch(provider);
    expect(document.title).not.toMatch(provider);
    expect(LANDING.description).not.toMatch(provider);
    const meta: string = document.querySelector('meta[name="description"]')?.getAttribute("content") ?? "";
    expect(meta).not.toMatch(provider);
  });
});

describe("S15 R8.1–R8.2 Courts we watch", () => {
  it("lists the catalogue's courts and none of the five unsupported ClubSpark courts", async () => {
    await openLanding();

    const region: HTMLElement = section(HEADINGS.courts);
    const names: (string | undefined)[] = Array.from(region.querySelectorAll("li > span:first-child")).map((el) =>
      el.textContent?.trim(),
    );
    expect(names).toEqual(COURTS.map((court) => court.displayName));
    for (const name of WITHHELD_COURT_NAMES) expect(region.textContent).not.toContain(name);
  });

  it("on a phone shows the first 3 compactly and the rest behind a native 'Show all N courts' toggle, with no scroll box", async () => {
    await openLanding();
    const region: HTMLElement = section(HEADINGS.courts);
    const total: number = LANDING.courts.length;
    const details: HTMLDetailsElement = region.querySelector("details") as HTMLDetailsElement;
    expect(details).not.toBeNull();
    expect(details.open).toBe(false);
    expect(details.querySelector("summary")).toHaveTextContent(`Show all ${total} courts`);
    // jsdom applies no CSS, so assert the class that hides the toggle once the details is open.
    expect(details).toHaveClass("group");
    expect(details.querySelector("summary")).toHaveClass("group-open:hidden");
    expect(Array.from(region.querySelectorAll("ul")).filter((ul) => !details.contains(ul))[0]?.children).toHaveLength(3);
    expect(region.querySelectorAll("li")).toHaveLength(total);
    expect(region.querySelector(".overflow-y-auto, [tabindex]")).toBeNull();
    await expectNoAxeViolations();
  });
  it("from sm up shows every court in one list with no toggle and no scroll box", async () => {
    stubViewport(1024);
    await openLanding();
    const region: HTMLElement = section(HEADINGS.courts);
    expect(region.querySelector("details")).toBeNull();
    expect(region.querySelectorAll("ul")).toHaveLength(1);
    expect(region.querySelectorAll("li")).toHaveLength(LANDING.courts.length);
    expect(region.querySelector("ul")?.className).toMatch(/sm:grid-cols-2/);
    expect(region.querySelector("ul")?.className).toMatch(/lg:grid-cols-3/);
    expect(region.querySelector(".overflow-y-auto, [tabindex]")).toBeNull();
    await expectNoAxeViolations();
  });
});
describe("R20.10 structured data", () => {
  it("carries WebSite and SoftwareApplication JSON-LD that parse and hold their required properties", async () => {
    await openLanding();

    const objects: JsonObject[] = jsonLdObjects();
    const websites: JsonObject[] = objects.filter((object: JsonObject) => object["@type"] === "WebSite");
    const apps: JsonObject[] = objects.filter((object: JsonObject) => object["@type"] === "SoftwareApplication");
    expect(websites).toHaveLength(1);
    expect(apps).toHaveLength(1);
    expect(websites[0]).toMatchObject({
      "@context": "https://schema.org",
      "@type": "WebSite",
      name: PRODUCT_NAME,
      url: "https://courtping.net/",
    });
    const app: JsonObject = apps[0] as JsonObject;
    expect(app).toMatchObject({
      "@context": "https://schema.org",
      "@type": "SoftwareApplication",
      name: PRODUCT_NAME,
      applicationCategory: "SportsApplication",
      offers: { "@type": "Offer", priceCurrency: "GBP" },
    });
    expect(typeof app["operatingSystem"]).toBe("string");
    expect(String(app["operatingSystem"]).trim()).not.toBe("");
    // Free: the offer's price is zero.
    expect(Number((app["offers"] as JsonObject)["price"])).toBe(0);
  });

  it("has no FAQ markup", async () => {
    await openLanding();

    const types: unknown[] = jsonLdObjects().map((object: JsonObject) => object["@type"]);
    expect(types).not.toContain("FAQPage");
    expect(document.querySelectorAll('[itemtype*="FAQPage"]')).toHaveLength(0);
  });
});
