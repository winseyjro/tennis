// The public footer's Support_Address (S10 R19.2) on the Landing_Page and on each auth screen, rendered for a Visitor
// through the real route tree with frontend/test/features/auth/authScreens.tsx's renderAuthApp (used read-only). The
// footer is the page's contentinfo landmark: a <footer> outside <main>, so it belongs to the page rather than the
// screen.
import { screen, waitFor, within } from "@testing-library/react";
import { FakeAuthService } from "../../fakes/FakeAuthService";
import { expectNoAxeViolations } from "../../support/expectNoAxeViolations";
import { restoreViewport, stubViewport } from "../../support/viewport";
import { renderAuthApp, unmountAuthApp } from "../auth/authScreens";

const SUPPORT_ADDRESS: string = "help@courtping.net";

/** Each public path and its document title (src/app/routes.tsx), which shows once the screen has loaded. */
const PUBLIC_SCREENS: readonly { readonly path: string; readonly title: RegExp }[] = [
  { path: "/", title: /CourtPing/ },
  { path: "/sign-in", title: /^Sign in · CourtPing$/ },
  { path: "/sign-up", title: /^Create account · CourtPing$/ },
  { path: "/confirm", title: /^Confirm your email · CourtPing$/ },
  { path: "/forgot-password", title: /^Forgot password · CourtPing$/ },
  { path: "/reset-password", title: /^Reset password · CourtPing$/ },
];

beforeEach(() => {
  document.title = "";
  stubViewport(375);
});

afterEach(() => {
  unmountAuthApp();
  restoreViewport();
});

const COFFEE_URL: string = "https://buymeacoffee.com/courtping";
const COFFEE_LINK_NAME: string = "Buy me a coffee (opens in a new tab)";
const COFFEE_LINE: string = "Like CourtPing? Buy me a coffee (opens in a new tab).";
// S15 R7.2: no provider is named.
const INDEPENDENCE_LINE: string = "CourtPing is independent and isn't affiliated with the LTA or any council.";

/** The Public_Pages: the public screens plus a path that falls through to Not Found. */
const COFFEE_PAGES: readonly { readonly path: string; readonly title: RegExp }[] = [
  ...PUBLIC_SCREENS,
  { path: "/no-such-page", title: /^Page not found · CourtPing$/ },
];

describe("S15 R1.1–R1.3, R3.1–R3.5 the footer shows the Coffee_Line", () => {
  it.each(COFFEE_PAGES)("on $path, after the support link, as a safe new-tab link", async ({ path, title }) => {
    renderAuthApp(path, { auth: new FakeAuthService() });
    await waitFor(() => expect(document.title).toMatch(title));
    await screen.findByRole("heading", { level: 1 });

    const footer: HTMLElement = await screen.findByRole("contentinfo");
    const links: HTMLElement[] = within(footer).getAllByRole("link", { name: COFFEE_LINK_NAME });
    expect(links).toHaveLength(1);
    const link: HTMLElement = links[0] as HTMLElement;
    expect(link).toHaveAttribute("href", COFFEE_URL);
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(link).toHaveClass("font-semibold", "text-grass", "underline");

    const line: HTMLElement | null = link.closest("p");
    expect(line).not.toBeNull();
    expect(line?.textContent).toBe(COFFEE_LINE);

    const support: HTMLElement = within(footer).getByRole("link", { name: SUPPORT_ADDRESS });
    expect(support.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // The independence line and the support paragraph keep their text.
    expect(within(footer).getByText(INDEPENDENCE_LINE)).toBeInTheDocument();
    expect(support.closest("p")?.textContent).toBe(`Questions or problems? Email ${SUPPORT_ADDRESS}.`);
    await expectNoAxeViolations();
  });
});

const PRIVACY_LINK_NAME: string = "Privacy notice";
const PRIVACY_PAGES: readonly { readonly path: string; readonly title: RegExp }[] = [
  ...COFFEE_PAGES,
  { path: "/privacy", title: /^Privacy notice · CourtPing$/ },
];

describe("S18 R3.3, R3.4, R3.6 the footer shows the Privacy_Link", () => {
  it.each(PRIVACY_PAGES)("on $path, between the support link and the Coffee_Line", async ({ path, title }) => {
    renderAuthApp(path, { auth: new FakeAuthService() });
    await waitFor(() => expect(document.title).toMatch(title));
    await screen.findByRole("heading", { level: 1 });
    const footer: HTMLElement = await screen.findByRole("contentinfo");
    const links: HTMLElement[] = within(footer).getAllByRole("link", { name: PRIVACY_LINK_NAME });
    expect(links).toHaveLength(1);
    const link: HTMLElement = links[0] as HTMLElement;
    expect(link).toHaveAttribute("href", "/privacy");
    expect(link).not.toHaveAttribute("target");
    // Its own paragraph, so the existing paragraphs keep their text (R3.4).
    expect(link.closest("p")?.textContent).toBe(PRIVACY_LINK_NAME);
    const support: HTMLElement = within(footer).getByRole("link", { name: SUPPORT_ADDRESS });
    const coffee: HTMLElement = within(footer).getByRole("link", { name: COFFEE_LINK_NAME });
    expect(support.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(link.compareDocumentPosition(coffee) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(footer).getByText(INDEPENDENCE_LINE)).toBeInTheDocument();
    expect(support.closest("p")?.textContent).toBe(`Questions or problems? Email ${SUPPORT_ADDRESS}.`);
    expect(coffee.closest("p")?.textContent).toBe(COFFEE_LINE);
    await expectNoAxeViolations();
  });
});

describe("R19.2 the footer shows the Support_Address", () => {
  it.each(PUBLIC_SCREENS)("on $path, as a mailto: link in the page footer", async ({ path, title }) => {
    renderAuthApp(path, { auth: new FakeAuthService() });
    await waitFor(() => expect(document.title).toMatch(title));
    await screen.findByRole("heading", { level: 1 });

    const footer: HTMLElement = await screen.findByRole("contentinfo");
    expect(screen.getByRole("main")).not.toContainElement(footer);
    const link: HTMLElement = within(footer).getByRole("link", { name: SUPPORT_ADDRESS });
    expect(link).toHaveAttribute("href", `mailto:${SUPPORT_ADDRESS}`);
    await expectNoAxeViolations();
  });
});
