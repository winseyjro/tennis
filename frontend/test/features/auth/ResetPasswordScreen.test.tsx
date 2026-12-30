// The password reset screen at /reset-password (S10 R10.2, R10.4, R8.2, R23.5), through the real routes with the
// Fake_Auth_Service. These tests open /reset-password directly and type the email, so they don't depend on how the
// forgot-password screen carries it (ForgotPasswordScreen.test.tsx checks that it does).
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
  ruleChecklist,
  unmountAuthApp,
  VALIDATION,
  WEAK_PASSWORD,
} from "./authScreens";
import type { AuthApp } from "./authScreens";

const HEADING: string = "Reset password";
const CODE: string = "024680";

afterEach(unmountAuthApp);

async function fillReset(auth: FakeAuthService, password: string = GOOD_PASSWORD): Promise<AuthApp> {
  const app: AuthApp = renderAuthApp("/reset-password", { auth });
  await expectScreen(HEADING);
  await app.user.type(field(LABELS.email), EMAIL);
  await app.user.type(field(LABELS.code), CODE);
  await app.user.type(field(LABELS.newPassword), password);
  return app;
}

describe("R10.2 the reset form", () => {
  it("asks for the email, the one-time code and a new password with the rule checklist", async () => {
    renderAuthApp("/reset-password");
    await expectScreen(HEADING);
    expect(field(LABELS.email)).toHaveAttribute("autocomplete", "email");
    expect(field(LABELS.code)).toHaveAttribute("inputmode", "numeric");
    expect(field(LABELS.code)).toHaveAttribute("autocomplete", "one-time-code");
    expect(field(LABELS.newPassword)).toHaveAttribute("autocomplete", "new-password");
    expect(ruleChecklist(LABELS.newPassword)).toHaveLength(5);
    await expectNoAxeViolations();
  });

  it("completes the reset and goes to /sign-in with the password changed message", async () => {
    const auth: FakeAuthService = new FakeAuthService();
    const { user, router } = await fillReset(auth);
    await user.click(button(BUTTONS.resetPassword));
    await expectLocation(router, "/sign-in");
    await expectScreen("Sign in");
    await expectStatus(MESSAGES.passwordChanged);
    expect(auth.callsTo("confirmResetPassword")).toEqual([
      { method: "confirmResetPassword", email: EMAIL, code: CODE },
    ]);
    expect(auth.user).toBeNull();
    await expectNoAxeViolations();
  });
});

describe("R23.5 a failed submit on reset password", () => {
  it("an empty form shows the error summary at the top, focused, and resets nothing", async () => {
    const { user, auth } = renderAuthApp("/reset-password");
    await expectScreen(HEADING);
    await user.click(button(BUTTONS.resetPassword));
    await expectErrorSummary([VALIDATION.email, VALIDATION.code, VALIDATION.newPassword]);
    expectFieldError(LABELS.email, VALIDATION.email);
    expectFieldError(LABELS.code, VALIDATION.code);
    expectFieldError(LABELS.newPassword, VALIDATION.newPassword);
    expect(auth.callsTo("confirmResetPassword")).toEqual([]);
    await expectNoAxeViolations();
  });

  it("R8.2 a new password that misses a rule is refused", async () => {
    const auth: FakeAuthService = new FakeAuthService();
    const { user } = await fillReset(auth, WEAK_PASSWORD);
    await user.click(button(BUTTONS.resetPassword));
    await expectErrorSummary([VALIDATION.newPassword]);
    expectFieldError(LABELS.newPassword, VALIDATION.newPassword);
    expect(auth.callsTo("confirmResetPassword")).toEqual([]);
  });
});

describe("R10.4 R8.7 Cognito errors on reset password", () => {
  it.each(["codeMismatch", "codeExpired", "invalidPassword", "limitExceeded"] as const)(
    "%s shows its fixed message and keeps the email and code but not the new password",
    async (code) => {
      const auth: FakeAuthService = new FakeAuthService();
      auth.failNext("confirmResetPassword", new AuthError(code));
      const { user, router } = await fillReset(auth);
      await user.click(button(BUTTONS.resetPassword));
      await expectErrorSummary([AUTH_ERROR_MESSAGES[code]]);
      expect(router.state.location.pathname).toBe("/reset-password");
      expect(field(LABELS.email)).toHaveValue(EMAIL);
      expect(field(LABELS.code)).toHaveValue(CODE);
      expect(field(LABELS.newPassword)).toHaveValue("");
    },
  );
});
