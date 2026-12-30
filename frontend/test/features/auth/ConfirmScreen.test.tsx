// The confirmation screen at /confirm (S10 R8.4 to R8.7, R23.5), through the real routes with the Fake_Auth_Service.
// A Visitor arrives from sign-up (or from a sign-in that needs confirming) with the email filled in, or opens /confirm
// directly and types it; these tests mostly do the latter, so they don't depend on how the email is carried.
import { screen } from "@testing-library/react";
import { AUTH_ERROR_MESSAGES, AuthError } from "../../../src/lib/auth/AuthService";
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
  expectStatus,
  field,
  GOOD_PASSWORD,
  LABELS,
  MESSAGES,
  renderAuthApp,
  unmountAuthApp,
  VALIDATION,
} from "./authScreens";
import type { AuthApp } from "./authScreens";

const HEADING: string = "Confirm your email";

afterEach(unmountAuthApp);

async function openWithEmail(auth: FakeAuthService = new FakeAuthService()): Promise<AuthApp> {
  const app: AuthApp = renderAuthApp("/confirm", { auth });
  await expectScreen(HEADING);
  await app.user.type(field(LABELS.email), EMAIL);
  return app;
}

describe("R8.4 the code input", () => {
  it("is one numeric one-time-code input, with an email field and a Send a new code button", async () => {
    renderAuthApp("/confirm");
    await expectScreen(HEADING);
    const code: HTMLInputElement = field(LABELS.code);
    expect(code).toHaveAttribute("inputmode", "numeric");
    expect(code).toHaveAttribute("autocomplete", "one-time-code");
    expect(code).toHaveAttribute("type", "text");
    expect(screen.getAllByRole("textbox")).toEqual([field(LABELS.email), code]);
    expect(field(LABELS.email)).toHaveAttribute("autocomplete", "email");
    expect(button(BUTTONS.resend)).toBeInTheDocument();
    await expectNoAxeViolations();
  });

  it("R8.4 Send a new code resends to the email and says so", async () => {
    const { user, auth, router } = await openWithEmail();
    await user.click(button(BUTTONS.resend));
    await expectStatus(/new code/i);
    expect(auth.callsTo("resendCode")).toEqual([{ method: "resendCode", email: EMAIL }]);
    expect(router.state.location.pathname).toBe("/confirm");
    await expectNoAxeViolations();
  });

  it("R8.7 a resend that hits the limit shows the fixed message", async () => {
    const auth: FakeAuthService = new FakeAuthService();
    auth.failNext("resendCode", new AuthError("limitExceeded"));
    const { user } = await openWithEmail(auth);
    await user.click(button(BUTTONS.resend));
    await expectErrorSummary([AUTH_ERROR_MESSAGES.limitExceeded]);
  });
});

describe("R8.5 confirming with the correct code", () => {
  it("confirms the code as typed, signs in with no password and goes to /setup", async () => {
    const { user, auth, router } = await openWithEmail();
    // A leading zero survives: the code is text, not a number.
    await user.type(field(LABELS.code), "012345");
    await user.click(button(BUTTONS.confirm));
    await expectLocation(router, "/setup");
    await expectScreen("Set up alerts");
    expect(auth.callsTo("confirmSignUp")).toEqual([{ method: "confirmSignUp", email: EMAIL, code: "012345" }]);
    expect(auth.callsTo("signIn")).toEqual([]);
    expect(auth.user).toEqual({ email: EMAIL });
  });

  it("from sign-up to /setup: the email carried over from /sign-up is the one confirmed", async () => {
    const { user, auth, router } = renderAuthApp("/sign-up");
    await expectScreen("Create account");
    await user.type(field(LABELS.email), EMAIL);
    await user.type(field(LABELS.password), GOOD_PASSWORD);
    await user.click(button(BUTTONS.signUp));
    await expectScreen(HEADING);
    await user.type(field(LABELS.code), "123456");
    await user.click(button(BUTTONS.confirm));
    await expectLocation(router, "/setup");
    expect(auth.callsTo("confirmSignUp")).toEqual([{ method: "confirmSignUp", email: EMAIL, code: "123456" }]);
  });
});

describe("R8.6 when auto sign-in can't complete", () => {
  it("goes to /sign-in with the email filled in and the confirmed message", async () => {
    const auth: FakeAuthService = new FakeAuthService();
    auth.autoSignIn = false;
    const { user, router } = await openWithEmail(auth);
    await user.type(field(LABELS.code), "123456");
    await user.click(button(BUTTONS.confirm));
    await expectLocation(router, "/sign-in");
    await expectScreen("Sign in");
    await expectStatus(MESSAGES.emailConfirmed);
    expect(field(LABELS.email)).toHaveValue(EMAIL);
    expect(auth.user).toBeNull();
    await expectNoAxeViolations();
  });
});

describe("R23.5 a failed submit on confirm", () => {
  it("an empty code shows the error summary at the top, focused, and confirms nothing", async () => {
    const { user, auth } = await openWithEmail();
    await user.click(button(BUTTONS.confirm));
    await expectErrorSummary([VALIDATION.code]);
    expectFieldError(LABELS.code, VALIDATION.code);
    expect(auth.callsTo("confirmSignUp")).toEqual([]);
    await expectNoAxeViolations();
  });

  it("an empty email is refused too", async () => {
    const { user, auth } = renderAuthApp("/confirm");
    await expectScreen(HEADING);
    await user.type(field(LABELS.code), "123456");
    await user.click(button(BUTTONS.confirm));
    await expectErrorSummary([VALIDATION.email]);
    expectFieldError(LABELS.email, VALIDATION.email);
    expect(auth.callsTo("confirmSignUp")).toEqual([]);
  });
});

describe("R8.7 Cognito errors on confirm", () => {
  it.each(["codeMismatch", "codeExpired", "limitExceeded"] as const)(
    "%s shows its fixed message, stays on /confirm and keeps the input",
    async (code) => {
      const auth: FakeAuthService = new FakeAuthService();
      auth.failNext("confirmSignUp", new AuthError(code));
      const { user, router } = await openWithEmail(auth);
      await user.type(field(LABELS.code), "999999");
      await user.click(button(BUTTONS.confirm));
      await expectErrorSummary([AUTH_ERROR_MESSAGES[code]]);
      expect(router.state.location.pathname).toBe("/confirm");
      expect(field(LABELS.email)).toHaveValue(EMAIL);
      expect(field(LABELS.code)).toHaveValue("999999");
      expect(auth.user).toBeNull();
    },
  );
});
