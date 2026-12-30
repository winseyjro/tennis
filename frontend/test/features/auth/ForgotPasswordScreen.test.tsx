// The forgotten-password screen at /forgot-password (S10 R10.1, R23.5), through the real routes with the
// Fake_Auth_Service.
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
  LABELS,
  renderAuthApp,
  unmountAuthApp,
  VALIDATION,
} from "./authScreens";
import type { AuthApp } from "./authScreens";

const HEADING: string = "Forgot password";

afterEach(unmountAuthApp);

async function requestReset(auth: FakeAuthService): Promise<AuthApp> {
  const app: AuthApp = renderAuthApp("/forgot-password", { auth });
  await expectScreen(HEADING);
  await app.user.type(field(LABELS.email), EMAIL);
  await app.user.click(button(BUTTONS.sendResetCode));
  return app;
}

describe("R10.1 requesting a reset", () => {
  it("asks for the email with its autocomplete value", async () => {
    renderAuthApp("/forgot-password");
    await expectScreen(HEADING);
    expect(field(LABELS.email)).toHaveAttribute("autocomplete", "email");
    await expectNoAxeViolations();
  });

  it("starts a reset and goes to /reset-password with the email filled in and a message", async () => {
    const auth: FakeAuthService = new FakeAuthService();
    const { router } = await requestReset(auth);
    await expectLocation(router, "/reset-password");
    await expectScreen("Reset password");
    expect(auth.callsTo("resetPassword")).toEqual([{ method: "resetPassword", email: EMAIL }]);
    expect(field(LABELS.email)).toHaveValue(EMAIL);
    await expectStatus(/code/i);
    await expectNoAxeViolations();
  });

  it("shows the same message whether or not the account exists", async () => {
    const known: AuthApp = await requestReset(new FakeAuthService());
    await expectLocation(known.router, "/reset-password");
    const knownMessage: string = await expectStatus(/code/i);
    unmountAuthApp();

    // The adapter maps Cognito's UserNotFoundException to incorrectCredentials.
    const auth: FakeAuthService = new FakeAuthService();
    auth.failNext("resetPassword", new AuthError("incorrectCredentials"));
    const unknown: AuthApp = await requestReset(auth);
    await expectLocation(unknown.router, "/reset-password");
    const unknownMessage: string = await expectStatus(/code/i);

    expect(unknownMessage).toBe(knownMessage);
    expect(unknownMessage).not.toContain(AUTH_ERROR_MESSAGES.incorrectCredentials);
  });
});

describe("R23.5 a failed submit on forgot password", () => {
  it("an empty email shows the error summary at the top, focused, and starts no reset", async () => {
    const { user, auth } = renderAuthApp("/forgot-password");
    await expectScreen(HEADING);
    await user.click(button(BUTTONS.sendResetCode));
    await expectErrorSummary([VALIDATION.email]);
    expectFieldError(LABELS.email, VALIDATION.email);
    expect(auth.callsTo("resetPassword")).toEqual([]);
    await expectNoAxeViolations();
  });

  it("R10.4 a limit error shows the fixed message, stays put and keeps the email", async () => {
    const auth: FakeAuthService = new FakeAuthService();
    auth.failNext("resetPassword", new AuthError("limitExceeded"));
    const { router } = await requestReset(auth);
    await expectErrorSummary([AUTH_ERROR_MESSAGES.limitExceeded]);
    expect(router.state.location.pathname).toBe("/forgot-password");
    expect(field(LABELS.email)).toHaveValue(EMAIL);
  });
});
