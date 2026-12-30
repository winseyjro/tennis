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
