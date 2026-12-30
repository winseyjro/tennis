// Shared set-up and checks for the auth screen tests (S10 R8 to R10, R23.5). Each test renders the app's real route
// tree in a memory router inside the providers start-up wraps it in, as frontend/test/app/routes.test.tsx does, so
// the screens run with the real guards, React Aria, TanStack Query and router, and the Fake_Api and
// Fake_Auth_Service behind them. Going through the routes, rather than rendering a screen alone, is what lets these
// tests check where each flow ends up (for example /setup after confirming, through the first-run guard).
//
// The labels and copy the screens must use (task 8.5's contract for 8.6) are the constants below.
import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";
import type { PreferencesResponse } from "@tennis/api-contracts";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { StrictMode } from "react";
import { createMemoryRouter, RouterProvider, type DataRouter } from "react-router";
import { routes } from "../../../src/app/routes";
import { ApiProvider } from "../../../src/lib/api/ApiContext";
import { createQueryClient } from "../../../src/lib/api/queryClient";
import { AuthProvider } from "../../../src/lib/auth/AuthProvider";
import { FakeApi } from "../../fakes/FakeApi";
import { FakeAuthService } from "../../fakes/FakeAuthService";
import { PREFERENCES_RESPONSE } from "../../fixtures/api";

export const EMAIL: string = "player@example.com";
/** Meets every PASSWORD_RULES rule. */
export const GOOD_PASSWORD: string = "Correct-Horse-9";
/** Meets only the lowercase rule. */
export const WEAK_PASSWORD: string = "short";

/** Field labels, the same on every screen that has the field. */
export const LABELS = {
  email: "Email",
  password: "Password",
  firstName: "First name (optional)",
  code: "Code",
  newPassword: "New password",
} as const;

/** Submit and action buttons. */
export const BUTTONS = {
  signIn: "Sign in",
  signUp: "Create account",
  confirm: "Confirm",
  resend: "Send a new code",
  setNewPassword: "Set new password",
  sendResetCode: "Send code",
  resetPassword: "Reset password",
} as const;

/** The messages a failed validation shows, both beside the field and in the error summary (R23.4, R23.5). */
export const VALIDATION = {
  email: "Enter your email address",
  password: "Enter your password",
  newPassword: "Choose a password that meets every rule",
  code: "Enter the code from the email",
} as const;

/** Fixed messages from the requirements. */
export const MESSAGES = {
  emailConfirmed: "Your email is confirmed. Please sign in.",
  unsupported: "This sign-in method isn't supported. Contact help@courtping.net.",
  passwordChanged: "Password changed. Please sign in.",
} as const;

/** Whether the Fake_Api holds saved preferences: a returning user goes to /home, a first-run user to /setup. */
export type SavedPreferences = "saved" | "none";

export interface AuthApp {
  readonly router: DataRouter;
  readonly auth: FakeAuthService;
  readonly api: FakeApi;
  readonly user: UserEvent;
}

let mounted: { router: DataRouter; queryClient: QueryClient } | undefined;

/** Renders the app at `path` for a Visitor, with the given Fake_Auth_Service (a fresh one by default). */
export function renderAuthApp(
  path: string,
  options: { readonly auth?: FakeAuthService; readonly preferences?: SavedPreferences } = {},
): AuthApp {
  const auth: FakeAuthService = options.auth ?? new FakeAuthService();
  const preferences: PreferencesResponse | null = options.preferences === "saved" ? PREFERENCES_RESPONSE : null;
  const api: FakeApi = new FakeApi({ preferences, email: EMAIL });
  const queryClient: QueryClient = createQueryClient();
  const router: DataRouter = createMemoryRouter(routes, { initialEntries: [path] });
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
  return { router, auth, api, user };
}

/** Unmounts the app and disposes its router; afterEach calls it, and a test may call it to render a second time. */
export function unmountAuthApp(): void {
  // Unmount before disposing the router, so no screen renders against a disposed router.
  cleanup();
  mounted?.router.dispose();
  mounted?.queryClient.clear();
  mounted = undefined;
  // React Aria's live announcer is one node on <body> that outlives each render, and it keeps a message for 7 s,
  // which no test waits for. A message that names an element by aria-labelledby (a pending button announces itself
  // that way) would then point at an element of the previous test and fail this file's next axe check. Emptying
  // the logs here is what the 7 s timeout does in a browser; a dangling message within one test still fails.
  for (const log of Array.from(document.querySelectorAll("[data-live-announcer] [role=log]"))) log.replaceChildren();
}

/** Waits for the screen with this <h1>, which a lazy route chunk shows once it has loaded. */
export async function expectScreen(heading: string): Promise<void> {
  await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(heading));
}

export async function expectLocation(router: DataRouter, pathname: string): Promise<void> {
  await waitFor(() => expect(router.state.location.pathname).toBe(pathname));
}

export function field(label: string): HTMLInputElement {
  return screen.getByLabelText(label) as HTMLInputElement;
}

export function button(name: string): HTMLElement {
  return screen.getByRole("button", { name });
}

/**
 * The R23.5 error summary: one `role="alert"` holding every message, at the top of the form (after the screen's
 * <h1>, before the first field) and focused. Returns the summary.
 */
export async function expectErrorSummary(messages: readonly string[]): Promise<HTMLElement> {
  const summary: HTMLElement = await waitFor(() => {
    const matching: HTMLElement[] = screen
      .getAllByRole("alert")
      .filter((alert: HTMLElement) => messages.every((message: string) => alert.textContent?.includes(message)));
    expect(matching).toHaveLength(1);
    return matching[0] as HTMLElement;
  });
  await waitFor(() => expect(summary).toHaveFocus());
  const heading: HTMLElement = screen.getByRole("heading", { level: 1 });
  // Any input, including a password input, which has no ARIA role.
  const firstInput: HTMLInputElement | null = screen.getByRole("main").querySelector("input");
  expect(heading.compareDocumentPosition(summary) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  if (firstInput !== null) {
    expect(summary.compareDocumentPosition(firstInput) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  }
  return summary;
}

/** A field that failed validation: invalid, with the message linked through aria-describedby (R23.4). */
export function expectFieldError(label: string, message: string): void {
  const input: HTMLInputElement = field(label);
  expect(input).toHaveAttribute("aria-invalid", "true");
  expect(input).toHaveAccessibleDescription(expect.stringContaining(message));
}

/** A polite message (an info or success Alert, `role="status"`) holding `text`; returns its text. */
export async function expectStatus(text: string | RegExp): Promise<string> {
  return waitFor(() => {
    const found: HTMLElement | undefined = within(screen.getByRole("main"))
      .getAllByRole("status")
      .find((status: HTMLElement) =>
        typeof text === "string" ? status.textContent?.includes(text) : text.test(status.textContent ?? ""),
      );
    expect(found).toBeDefined();
    return (found as HTMLElement).textContent ?? "";
  });
}

/** The checklist under a new-password field, as each item reads: "<rule>: done" or "<rule>: not yet" (R8.2). */
export function ruleChecklist(label: string): string[] {
  const input: HTMLInputElement = field(label);
  const describedBy: string[] = (input.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean);
  const lists: HTMLElement[] = describedBy
    .map((id: string) => document.getElementById(id))
    .filter((element): element is HTMLElement => element !== null)
    .flatMap((element: HTMLElement) => within(element).queryAllByRole("list"));
  expect(lists).toHaveLength(1);
  return within(lists[0] as HTMLElement)
    .getAllByRole("listitem")
    .map((item: HTMLElement) => item.textContent?.trim() ?? "");
}
