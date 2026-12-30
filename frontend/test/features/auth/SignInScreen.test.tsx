// The sign-in screen at /sign-in and its new-password step (S10 R9.1 to R9.6, R23.5), through the real routes with
// the Fake_Auth_Service. Where a successful sign-in lands is decided with the route guards (R13.4, R13.6), so the
// Fake_Api holds saved preferences here unless a test says otherwise.
import { act, screen } from "@testing-library/react";
import { AUTH_ERROR_MESSAGES, AuthError, type AuthErrorCode } from "../../../src/lib/auth/AuthService";
import { FakeAuthService } from "../../fakes/FakeAuthService";
import { expectNoAxeViolations } from "../../support/expectNoAxeViolations";
import {
  BUTTONS,
  button,
  EMAIL,
  expectErrorSummary,
  expectFieldError,
  expectLocation,
  expectScreen,
  field,
  GOOD_PASSWORD,
  LABELS,
  MESSAGES,
  renderAuthApp,
  ruleChecklist,
  unmountAuthApp,
  VALIDATION,
  WEAK_PASSWORD,
} from "./authScreens";
import type { AuthApp } from "./authScreens";

const HEADING: string = "Sign in";

afterEach(unmountAuthApp);

/** Renders `path` (default /sign-in) and submits the email and a password. */
async function signIn(
  auth: FakeAuthService = new FakeAuthService(),
  path: string = "/sign-in",
  password: string = GOOD_PASSWORD,
): Promise<AuthApp> {
  const app: AuthApp = renderAuthApp(path, { auth, preferences: "saved" });
  await expectScreen(HEADING);
  await app.user.type(field(LABELS.email), EMAIL);
  await app.user.type(field(LABELS.password), password);
  await app.user.click(button(BUTTONS.signIn));
  return app;
}

describe("R9.1 the sign-in form", () => {
  it("asks for an email and the current password, with their autocomplete values", async () => {
    renderAuthApp("/sign-in");
    await expectScreen(HEADING);
    expect(field(LABELS.email)).toHaveAttribute("autocomplete", "email");
    expect(field(LABELS.password)).toHaveAttribute("autocomplete", "current-password");
    expect(field(LABELS.password)).toHaveAttribute("type", "password");
    await expectNoAxeViolations();
  });

  it("signs in through the Auth_Service and goes to /home when there is no next", async () => {
    const { auth, router } = await signIn();
    await expectLocation(router, "/home");
    await expectScreen("Home");
    expect(auth.callsTo("signIn")).toEqual([{ method: "signIn", email: EMAIL }]);
    expect(auth.user).toEqual({ email: EMAIL });
  });

  it("goes to the next target, with its query, after signing in", async () => {
    const next: string = "/history?from=email";
    const { router } = await signIn(undefined, `/sign-in?${new URLSearchParams({ next }).toString()}`);
    await expectLocation(router, "/history");
    expect(router.state.location.search).toBe("?from=email");
    await expectScreen("History");
  });

  it("goes to /home when next points off the site", async () => {
    const { router } = await signIn(undefined, `/sign-in?${new URLSearchParams({ next: "//evil.com" }).toString()}`);
    await expectLocation(router, "/home");
  });
});

describe("R9.2 R8.7 Cognito errors on sign-in", () => {
  it("incorrect credentials shows the fixed message, which doesn't say whether the account exists", async () => {
    const auth: FakeAuthService = new FakeAuthService();
    auth.failNext("signIn", new AuthError("incorrectCredentials"));
    const { router } = await signIn(auth);
    await expectErrorSummary(["Email or password is incorrect"]);
    expect(router.state.location.pathname).toBe("/sign-in");
    expect(field(LABELS.email)).toHaveValue(EMAIL);
    expect(auth.user).toBeNull();
    await expectNoAxeViolations();
  });

  it.each(Object.keys(AUTH_ERROR_MESSAGES) as AuthErrorCode[])(
    "%s shows its fixed message in the error summary",
    async (code: AuthErrorCode) => {
      const auth: FakeAuthService = new FakeAuthService();
      auth.failNext("signIn", new AuthError(code));
      await signIn(auth);
      await expectErrorSummary([AUTH_ERROR_MESSAGES[code]]);
    },
  );

  it("an error that isn't an AuthError shows the unknown message, never its own text", async () => {
    const auth: FakeAuthService = new FakeAuthService();
    auth.failNext("signIn", Object.assign(new Error("User does not exist."), { name: "UserNotFoundException" }));
    await signIn(auth);
    await expectErrorSummary([AUTH_ERROR_MESSAGES.unknown]);
    expect(document.body).not.toHaveTextContent("User does not exist.");
  });
});

describe("R23.5 a failed submit on sign-in", () => {
  it("an empty form shows the error summary at the top, focused, and calls nothing", async () => {
    const { user, auth } = renderAuthApp("/sign-in");
    await expectScreen(HEADING);
    await user.click(button(BUTTONS.signIn));
    await expectErrorSummary([VALIDATION.email, VALIDATION.password]);
    expectFieldError(LABELS.email, VALIDATION.email);
    expectFieldError(LABELS.password, VALIDATION.password);
    expect(auth.callsTo("signIn")).toEqual([]);
    await expectNoAxeViolations();
  });

  it("a second failed submit moves focus to the summary again", async () => {
    const auth: FakeAuthService = new FakeAuthService();
    auth.failNext("signIn", new AuthError("incorrectCredentials"), 2);
    const { user } = await signIn(auth);
    await expectErrorSummary([AUTH_ERROR_MESSAGES.incorrectCredentials]);
    await user.type(field(LABELS.password), GOOD_PASSWORD);
    expect(field(LABELS.password)).toHaveFocus();
    await user.click(button(BUTTONS.signIn));
    await expectErrorSummary([AUTH_ERROR_MESSAGES.incorrectCredentials]);
    expect(auth.callsTo("signIn")).toHaveLength(2);
  });
});

describe("R9.3 sign-in returns CONFIRM_SIGN_UP", () => {
  it("sends a new code and goes to /confirm with the email filled in", async () => {
    const auth: FakeAuthService = new FakeAuthService();
    auth.signInStep = "confirmSignUp";
    const { router } = await signIn(auth);
    await expectLocation(router, "/confirm");
    await expectScreen("Confirm your email");
    expect(auth.callsTo("resendCode")).toEqual([{ method: "resendCode", email: EMAIL }]);
    expect(field(LABELS.email)).toHaveValue(EMAIL);
    expect(auth.user).toBeNull();
  });
});

describe("R9.4 sign-in returns RESET_PASSWORD", () => {
  it("starts a reset for the email and goes to /reset-password with the email filled in", async () => {
    const auth: FakeAuthService = new FakeAuthService();
    auth.signInStep = "resetPassword";
    const { router } = await signIn(auth);
    await expectLocation(router, "/reset-password");
    await expectScreen("Reset password");
    expect(auth.callsTo("resetPassword")).toEqual([{ method: "resetPassword", email: EMAIL }]);
    expect(field(LABELS.email)).toHaveValue(EMAIL);
  });
});

describe("R9.5 sign-in returns CONFIRM_SIGN_IN_WITH_NEW_PASSWORD_REQUIRED", () => {
  async function newPasswordStep(next?: string): Promise<AuthApp> {
    const auth: FakeAuthService = new FakeAuthService();
    auth.signInStep = "newPasswordRequired";
    const path: string = next === undefined ? "/sign-in" : `/sign-in?${new URLSearchParams({ next }).toString()}`;
    const app: AuthApp = await signIn(auth, path);
    await screen.findByLabelText(LABELS.newPassword);
    return app;
  }

  it("asks for a new password with the rule checklist, on /sign-in and still signed out", async () => {
    const { router, auth } = await newPasswordStep();
    expect(router.state.location.pathname).toBe("/sign-in");
    const input: HTMLInputElement = field(LABELS.newPassword);
    expect(input).toHaveAttribute("autocomplete", "new-password");
    expect(input).toHaveAttribute("type", "password");
    expect(ruleChecklist(LABELS.newPassword)).toHaveLength(5);
    expect(screen.queryByLabelText(LABELS.password)).toBeNull();
    expect(auth.user).toBeNull();
    await expectNoAxeViolations();
  });

  it("completes sign-in with the new password and goes to the next target", async () => {
    const { user, auth, router } = await newPasswordStep("/alerts");
    await user.type(field(LABELS.newPassword), GOOD_PASSWORD);
    await user.click(button(BUTTONS.setNewPassword));
    await expectLocation(router, "/alerts");
    expect(auth.callsTo("confirmSignIn")).toEqual([{ method: "confirmSignIn" }]);
    expect(auth.callsTo("signIn")).toHaveLength(1);
    expect(auth.user).toEqual({ email: EMAIL });
  });

  it("R23.5 a new password that misses a rule shows the error summary and isn't sent", async () => {
    const { user, auth } = await newPasswordStep();
    await user.type(field(LABELS.newPassword), WEAK_PASSWORD);
    await user.click(button(BUTTONS.setNewPassword));
    await expectErrorSummary([VALIDATION.newPassword]);
    expectFieldError(LABELS.newPassword, VALIDATION.newPassword);
    expect(auth.callsTo("confirmSignIn")).toEqual([]);
  });

  it("R8.7 a rejected new password shows the fixed message", async () => {
    const { user, auth } = await newPasswordStep();
    auth.failNext("confirmSignIn", new AuthError("invalidPassword"));
    await user.type(field(LABELS.newPassword), GOOD_PASSWORD);
    await user.click(button(BUTTONS.setNewPassword));
    await expectErrorSummary([AUTH_ERROR_MESSAGES.invalidPassword]);
    expect(auth.user).toBeNull();
  });
});

describe("R9.6 any other sign-in step", () => {
  it("shows the unsupported message, stays on /sign-in and leaves no session", async () => {
    const auth: FakeAuthService = new FakeAuthService();
    auth.signInStep = "unsupported";
    const { router } = await signIn(auth);
    await expectErrorSummary([MESSAGES.unsupported]);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(router.state.location.pathname).toBe("/sign-in");
    expect(auth.user).toBeNull();
    expect(auth.callsTo("confirmSignIn")).toEqual([]);
    expect(screen.queryByLabelText(LABELS.newPassword)).toBeNull();
    await expectNoAxeViolations();
  });

  it("shows the same message when the new-password step leads to an unsupported step", async () => {
    const auth: FakeAuthService = new FakeAuthService();
    auth.signInStep = "newPasswordRequired";
    auth.confirmSignInStep = "unsupported";
    const { user, router } = await signIn(auth);
    await user.type(await screen.findByLabelText(LABELS.newPassword), GOOD_PASSWORD);
    await user.click(button(BUTTONS.setNewPassword));
    await expectErrorSummary([MESSAGES.unsupported]);
    expect(router.state.location.pathname).toBe("/sign-in");
    expect(auth.user).toBeNull();
  });
});
