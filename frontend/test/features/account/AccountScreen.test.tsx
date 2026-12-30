// The Account_Page at /account (S10 R19.1, R19.3, R10.3, R10.4, R9.9, R9.10), rendered through the real route tree,
// React Router data router, TanStack Query and React Aria, with the Fake_Api and the Fake_Auth_Service behind them.
//
// The providers are the ones start-up wraps the app in, including Boot's `onSignedOut={() => queryClient.clear()}`,
// so the sign-out tests check what ships: the screen signs out through useAuth(), the provider clears the cache, and
// the user ends on the Landing_Page at / (not on /sign-in?next=/account, where RequireSignedIn would send them if the
// screen didn't move on to / itself).
//
// The labels and copy the screen must use (task 14.1's contract for 14.2) are the constants below.
import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { StrictMode } from "react";
import { createMemoryRouter, RouterProvider, type DataRouter } from "react-router";
import { routes } from "../../../src/app/routes";
import { ApiProvider } from "../../../src/lib/api/ApiContext";
import { queryKeys } from "../../../src/lib/api/queries";
import { createQueryClient } from "../../../src/lib/api/queryClient";
import { AuthProvider, SESSION_ENDED_MESSAGE } from "../../../src/lib/auth/AuthProvider";
import { AUTH_ERROR_MESSAGES, AuthError, type AuthErrorCode } from "../../../src/lib/auth/AuthService";
import { FakeApi } from "../../fakes/FakeApi";
import { FakeAuthService } from "../../fakes/FakeAuthService";
import { COURTS_RESPONSE, PREFERENCES_RESPONSE } from "../../fixtures/api";
import { expectNoAxeViolations } from "../../support/expectNoAxeViolations";
import { restoreViewport, stubViewport } from "../../support/viewport";
import { expectErrorSummary, expectFieldError, field } from "../auth/authScreens";

/** The email in the ID token. Different from the API's, so the test shows which one the screen reads (R19.1). */
const TOKEN_EMAIL: string = "token-holder@example.com";
/** The email the Fake_Api's preferences carry (the fixture's), which the screen must not show instead. */
const API_EMAIL: string = PREFERENCES_RESPONSE.email;
const SUPPORT_ADDRESS: string = "help@courtping.net";
const LANDING_PROMISE: string = "Get an email the moment an Islington court opens up";

const CURRENT_PASSWORD: string = "Old-Password-1";
/** Meets every PASSWORD_RULES rule. */
const GOOD_PASSWORD: string = "Correct-Horse-9";

const LABELS = {
  currentPassword: "Current password",
  newPassword: "New password",
} as const;

const BUTTONS = {
  changePassword: "Change password",
  signOut: "Sign out",
  signOutEverywhere: "Sign out everywhere",
  cancel: "Cancel",
} as const;

/** Beside the field and in the error summary (R23.4, R23.5); the new-password copy is the auth screens'. */
const VALIDATION = {
  currentPassword: "Enter your current password",
  newPassword: "Choose a password that meets every rule",
} as const;

/** The success toast for a changed password (R10.3). */
const PASSWORD_CHANGED: RegExp = /^Password changed\.?$/;
/** The confirmation dialog's title for "Sign out everywhere" (R9.10). */
const SIGN_OUT_EVERYWHERE_TITLE: string = "Sign out everywhere?";

/** Any control offering something R19.3 rules out: deletion, an email change or two-step sign-in. */
const FORBIDDEN_CONTROL: RegExp =
  /delete|remove|close (my |your )?account|deactivate|change (your )?email|update (your )?email|new email|two-step|2-step|two-factor|2fa|mfa|multi-factor|authenticator|one-time|totp/i;

interface AccountApp {
  readonly router: DataRouter;
  readonly auth: FakeAuthService;
  readonly api: FakeApi;
  readonly queryClient: QueryClient;
  readonly user: UserEvent;
}

let mounted: { router: DataRouter; queryClient: QueryClient } | undefined;

/** Renders the app at `path` for a Signed_In_User with saved preferences and a warm query cache. */
function renderAccountApp(path: string = "/account"): AccountApp {
  const auth: FakeAuthService = new FakeAuthService({ signedInAs: TOKEN_EMAIL });
  const api: FakeApi = new FakeApi({ preferences: PREFERENCES_RESPONSE, email: API_EMAIL });
  const queryClient: QueryClient = createQueryClient();
  // What a user arriving from Home or the Alerts_Editor would have cached; R9.9 says none of it outlives the session.
  queryClient.setQueryData(queryKeys.preferences, PREFERENCES_RESPONSE);
  queryClient.setQueryData(queryKeys.courts, COURTS_RESPONSE);
  const router: DataRouter = createMemoryRouter(routes, { initialEntries: [path] });
  mounted = { router, queryClient };
  const user: UserEvent = userEvent.setup();
  render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <ApiProvider api={api}>
          <AuthProvider auth={auth} onSignedOut={() => queryClient.clear()}>
            <RouterProvider router={router} />
          </AuthProvider>
        </ApiProvider>
      </QueryClientProvider>
    </StrictMode>,
  );
  return { router, auth, api, queryClient, user };
}

/** Renders /account and waits for the lazy screen. */
async function openAccount(): Promise<AccountApp> {
  const app: AccountApp = renderAccountApp();
  await waitFor(() => expect(document.title).toBe("Account · CourtPing"));
  await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Account"));
  return app;
}

function main(): HTMLElement {
  return screen.getByRole("main");
}

/** Lets pending promises and timers run, for checks that something did not happen. */
async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 100));
  });
}

/** The Landing_Page at /, with no query string, and still there once everything has settled. */
async function expectLandingPage(router: DataRouter): Promise<void> {
  await waitFor(() => expect(router.state.location.pathname).toBe("/"));
  await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(LANDING_PROMISE));
  await settle();
  expect(router.state.location.pathname).toBe("/");
  expect(router.state.location.search).toBe("");
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(LANDING_PROMISE);
  // An own sign-out isn't an ended session (R9.11's message is for those).
  expect(document.body).not.toHaveTextContent(SESSION_ENDED_MESSAGE);
}

/** The text of every assertive message: `role="alert"` elements and assertive live regions (R23.6). */
function assertiveText(): string {
  return Array.from(document.querySelectorAll("[role=alert], [aria-live=assertive]"))
    .map((element: Element) => element.textContent ?? "")
    .join("\n");
}

async function fillPasswords(user: UserEvent, current: string, next: string): Promise<void> {
  if (current !== "") await user.type(field(LABELS.currentPassword), current);
  if (next !== "") await user.type(field(LABELS.newPassword), next);
}

beforeEach(() => {
  document.title = "";
  stubViewport(375);
});

afterEach(() => {
  // Unmount before disposing the router, so no screen renders against a disposed router.
  cleanup();
  mounted?.router.dispose();
  mounted?.queryClient.clear();
  mounted = undefined;
  restoreViewport();
  jest.restoreAllMocks();
  // React Aria's live announcer is one node on <body> that outlives each render and keeps a message for 7 s; a
  // message naming an element of this test by aria-labelledby would fail the next test's axe check. Emptying the
  // logs does what the timeout does in a browser (as frontend/test/features/auth/authScreens.tsx does).
  for (const log of Array.from(document.querySelectorAll("[data-live-announcer] [role=log]"))) log.replaceChildren();
});

describe("R19.1 what the Account_Page shows", () => {
  it("shows the email from the ID token, not the one the API holds", async () => {
    await openAccount();

    expect(main()).toHaveTextContent(TOKEN_EMAIL);
    expect(main()).not.toHaveTextContent(API_EMAIL);
    await expectNoAxeViolations();
  });

  it("offers a change-password form, Sign out and Sign out everywhere", async () => {
    await openAccount();

    const current: HTMLInputElement = field(LABELS.currentPassword);
    const next: HTMLInputElement = field(LABELS.newPassword);
    expect(current).toHaveAttribute("type", "password");
    expect(current).toHaveAttribute("autocomplete", "current-password");
    expect(next).toHaveAttribute("type", "password");
    expect(next).toHaveAttribute("autocomplete", "new-password");
    expect(within(main()).getByRole("button", { name: BUTTONS.changePassword })).toBeEnabled();
    expect(within(main()).getByRole("button", { name: BUTTONS.signOut })).toBeEnabled();
    expect(within(main()).getByRole("button", { name: BUTTONS.signOutEverywhere })).toBeEnabled();
    await expectNoAxeViolations();
  });

  it("shows the Support_Address as a mailto: link", async () => {
    await openAccount();

    const link: HTMLElement = within(main()).getByRole("link", { name: SUPPORT_ADDRESS });
    expect(link).toHaveAttribute("href", `mailto:${SUPPORT_ADDRESS}`);
    await expectNoAxeViolations();
  });
});

describe("R19.3 nothing the Account_Page doesn't offer", () => {
  it("has no account deletion, email change or two-step sign-in control", async () => {
    await openAccount();

    const controls: HTMLElement[] = ["button", "link", "checkbox", "switch", "menuitem", "radio", "tab"].flatMap(
      (role: string) => within(main()).queryAllByRole(role),
    );
    const offending: string[] = controls
      .map((control: HTMLElement) => `${control.getAttribute("aria-label") ?? ""} ${control.textContent ?? ""}`)
      .filter((name: string) => FORBIDDEN_CONTROL.test(name));
    expect(offending).toEqual([]);
    // The email is shown, not editable: the only inputs are the two password fields.
    expect(within(main()).queryAllByRole("textbox")).toEqual([]);
    expect(main().querySelectorAll("input:not([type=password]):not([type=hidden])")).toHaveLength(0);
    await expectNoAxeViolations();
  });
});

describe("R10.3 change password", () => {
  it("changes the password through the Auth_Service and confirms with a polite toast", async () => {
    const { auth, router, user } = await openAccount();
    const updatePassword = jest.spyOn(auth, "updatePassword");

    await fillPasswords(user, CURRENT_PASSWORD, GOOD_PASSWORD);
    await user.click(screen.getByRole("button", { name: BUTTONS.changePassword }));

    const notifications: HTMLElement = screen.getByRole("region", { name: "Notifications" });
    const toast: HTMLElement = await within(notifications).findByText(PASSWORD_CHANGED);
    expect(toast.closest("[aria-live]")).toHaveAttribute("aria-live", "polite");
    expect(updatePassword).toHaveBeenCalledTimes(1);
    expect(updatePassword).toHaveBeenCalledWith({ oldPassword: CURRENT_PASSWORD, newPassword: GOOD_PASSWORD });
    // Done: the form is ready for nothing more, and the user stays signed in on the page.
    expect(field(LABELS.currentPassword).value).toBe("");
    expect(field(LABELS.newPassword).value).toBe("");
    expect(router.state.location.pathname).toBe("/account");
    expect(auth.callsTo("signOut")).toEqual([]);
    await expectNoAxeViolations();
  });

  it("shows the error summary and changes nothing when a field fails validation (R23.5)", async () => {
    const { auth, user } = await openAccount();

    await user.click(screen.getByRole("button", { name: BUTTONS.changePassword }));

    await expectErrorSummary([VALIDATION.currentPassword, VALIDATION.newPassword]);
    expectFieldError(LABELS.currentPassword, VALIDATION.currentPassword);
    expectFieldError(LABELS.newPassword, VALIDATION.newPassword);
    expect(auth.callsTo("updatePassword")).toEqual([]);
    await expectNoAxeViolations();
  });

  it("rejects a new password that misses a rule without calling the Auth_Service", async () => {
    const { auth, user } = await openAccount();

    await fillPasswords(user, CURRENT_PASSWORD, "short");
    await user.click(screen.getByRole("button", { name: BUTTONS.changePassword }));

    await expectErrorSummary([VALIDATION.newPassword]);
    expect(assertiveText()).not.toContain(VALIDATION.currentPassword);
    expect(auth.callsTo("updatePassword")).toEqual([]);
    await expectNoAxeViolations();
  });
});

describe("R10.4 a failed password change", () => {
  const cases: readonly { readonly name: string; readonly error: unknown; readonly code: AuthErrorCode }[] = [
    { name: "invalidPassword", error: new AuthError("invalidPassword"), code: "invalidPassword" },
    { name: "limitExceeded", error: new AuthError("limitExceeded"), code: "limitExceeded" },
    { name: "network", error: new AuthError("network"), code: "network" },
    { name: "an error that isn't an AuthError", error: new Error("Cognito's own words"), code: "unknown" },
  ];

  it.each(cases)("shows the fixed message for $name and empties the password fields", async ({ error, code }) => {
    const { auth, router, user } = await openAccount();
    auth.failNext("updatePassword", error);

    await fillPasswords(user, CURRENT_PASSWORD, GOOD_PASSWORD);
    await user.click(screen.getByRole("button", { name: BUTTONS.changePassword }));

    await expectErrorSummary([AUTH_ERROR_MESSAGES[code]]);
    expect(document.body).not.toHaveTextContent("Cognito's own words");
    // Both fields are password fields, so R10.4 empties both.
    expect(field(LABELS.currentPassword).value).toBe("");
    expect(field(LABELS.newPassword).value).toBe("");
    expect(within(screen.getByRole("region", { name: "Notifications" })).queryByText(PASSWORD_CHANGED)).toBeNull();
    expect(router.state.location.pathname).toBe("/account");
    await expectNoAxeViolations();
  });
});

describe("R9.9 sign out", () => {
  it("signs out on this device, clears every cached query and shows the Landing_Page", async () => {
    const { auth, queryClient, router, user } = await openAccount();
    expect(queryClient.getQueryCache().getAll().length).toBeGreaterThan(0);

    await user.click(screen.getByRole("button", { name: BUTTONS.signOut }));

    await expectLandingPage(router);
    expect(auth.callsTo("signOut")).toEqual([{ method: "signOut", global: false }]);
    expect(queryClient.getQueryCache().getAll()).toEqual([]);
    await expectNoAxeViolations();
  });

  it("keeps the session and says what went wrong when the sign-out fails", async () => {
    const { auth, router, user } = await openAccount();
    auth.failNext("signOut", new AuthError("network"));

    await user.click(screen.getByRole("button", { name: BUTTONS.signOut }));

    await waitFor(() => expect(assertiveText()).toContain(AUTH_ERROR_MESSAGES.network));
    await settle();
    expect(router.state.location.pathname).toBe("/account");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Account");
    expect(auth.user).toEqual({ email: TOKEN_EMAIL });
    await expectNoAxeViolations();
  });
});

describe("R9.10 sign out everywhere", () => {
  it("asks first, and Cancel signs nobody out", async () => {
    const { auth, router, user } = await openAccount();

    await user.click(screen.getByRole("button", { name: BUTTONS.signOutEverywhere }));
    const dialog: HTMLElement = await screen.findByRole("alertdialog", { name: SIGN_OUT_EVERYWHERE_TITLE });
    await expectNoAxeViolations();
    await user.click(within(dialog).getByRole("button", { name: BUTTONS.cancel }));

    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    await settle();
    expect(auth.callsTo("signOut")).toEqual([]);
    expect(router.state.location.pathname).toBe("/account");
    await expectNoAxeViolations();
  });

  it("on confirmation signs out globally, clears every cached query and shows the Landing_Page", async () => {
    const { auth, queryClient, router, user } = await openAccount();

    await user.click(screen.getByRole("button", { name: BUTTONS.signOutEverywhere }));
    const dialog: HTMLElement = await screen.findByRole("alertdialog", { name: SIGN_OUT_EVERYWHERE_TITLE });
    expect(auth.callsTo("signOut")).toEqual([]);
    await user.click(within(dialog).getByRole("button", { name: BUTTONS.signOutEverywhere }));

    await expectLandingPage(router);
    expect(auth.callsTo("signOut")).toEqual([{ method: "signOut", global: true }]);
    expect(queryClient.getQueryCache().getAll()).toEqual([]);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    await expectNoAxeViolations();
  });
});
