// The sign-up screen at /sign-up (S10 R8.1 to R8.3, R8.7, R23.5), through the real routes with the Fake_Auth_Service.
import { AUTH_ERROR_MESSAGES, AuthError } from "../../../src/lib/auth/AuthService";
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
  renderAuthApp,
  ruleChecklist,
  unmountAuthApp,
  VALIDATION,
  WEAK_PASSWORD,
} from "./authScreens";

const HEADING: string = "Create account";

afterEach(unmountAuthApp);

describe("R8.1 the sign-up fields", () => {
  it("asks for an email, a new password and an optional first name, with their autocomplete values", async () => {
    renderAuthApp("/sign-up");
    await expectScreen(HEADING);
    expect(field(LABELS.email)).toHaveAttribute("autocomplete", "email");
    expect(field(LABELS.password)).toHaveAttribute("autocomplete", "new-password");
    expect(field(LABELS.password)).toHaveAttribute("type", "password");
    const firstName: HTMLInputElement = field(LABELS.firstName);
    expect(firstName).toHaveAttribute("autocomplete", "given-name");
    expect(firstName).not.toBeRequired();
    expect(firstName).not.toHaveAttribute("aria-required", "true");
    await expectNoAxeViolations();
  });
});

describe("R8.2 the live password checklist", () => {
  it("lists the pool's five rules and marks each as it is met while the Visitor types", async () => {
    const { user } = renderAuthApp("/sign-up");
    await expectScreen(HEADING);
    expect(ruleChecklist(LABELS.password)).toEqual([
      "At least 12 characters: not yet",
      "An uppercase letter: not yet",
      "A lowercase letter: not yet",
      "A digit: not yet",
      "A symbol: not yet",
    ]);
    await user.type(field(LABELS.password), "abc");
    expect(ruleChecklist(LABELS.password)).toEqual([
      "At least 12 characters: not yet",
      "An uppercase letter: not yet",
      "A lowercase letter: done",
      "A digit: not yet",
      "A symbol: not yet",
    ]);
    await user.clear(field(LABELS.password));
    await user.type(field(LABELS.password), GOOD_PASSWORD);
    expect(ruleChecklist(LABELS.password).every((item: string) => item.endsWith(": done"))).toBe(true);
  });
});

describe("R8.3 submitting a valid form", () => {
  it("calls signUp with the email and first name, then goes to /confirm with the email filled in", async () => {
    const { user, auth, router } = renderAuthApp("/sign-up");
    await expectScreen(HEADING);
    await user.type(field(LABELS.email), EMAIL);
    await user.type(field(LABELS.password), GOOD_PASSWORD);
    await user.type(field(LABELS.firstName), "Sam");
    await user.click(button(BUTTONS.signUp));
    await expectLocation(router, "/confirm");
    await expectScreen("Confirm your email");
    expect(auth.callsTo("signUp")).toEqual([{ method: "signUp", email: EMAIL, firstName: "Sam" }]);
    expect(field(LABELS.email)).toHaveValue(EMAIL);
  });

  it("leaves the first name out when the Visitor skips it", async () => {
    const { user, auth, router } = renderAuthApp("/sign-up");
    await expectScreen(HEADING);
    await user.type(field(LABELS.email), EMAIL);
    await user.type(field(LABELS.password), GOOD_PASSWORD);
    await user.click(button(BUTTONS.signUp));
    await expectLocation(router, "/confirm");
    const [call] = auth.callsTo("signUp");
    expect(call).toMatchObject({ method: "signUp", email: EMAIL });
    expect(call?.method === "signUp" ? (call.firstName ?? "") : "missing").toBe("");
  });
});

describe("R23.5 a failed submit on sign-up", () => {
  it("an empty form shows the error summary at the top, focused, and calls nothing", async () => {
    const { user, auth } = renderAuthApp("/sign-up");
    await expectScreen(HEADING);
    await user.click(button(BUTTONS.signUp));
    await expectErrorSummary([VALIDATION.email, VALIDATION.newPassword]);
    expectFieldError(LABELS.email, VALIDATION.email);
    expectFieldError(LABELS.password, VALIDATION.newPassword);
    expect(field(LABELS.firstName)).not.toHaveAttribute("aria-invalid", "true");
    expect(auth.callsTo("signUp")).toEqual([]);
    await expectNoAxeViolations();
  });

  it("a password that misses a rule is refused before signUp", async () => {
    const { user, auth } = renderAuthApp("/sign-up");
    await expectScreen(HEADING);
    await user.type(field(LABELS.email), EMAIL);
    await user.type(field(LABELS.password), WEAK_PASSWORD);
    await user.click(button(BUTTONS.signUp));
    await expectErrorSummary([VALIDATION.newPassword]);
    expectFieldError(LABELS.password, VALIDATION.newPassword);
    expect(auth.callsTo("signUp")).toEqual([]);
  });
});

describe("R8.7 Cognito errors on sign-up", () => {
  it.each(["accountExists", "invalidPassword", "limitExceeded"] as const)(
    "%s shows its fixed message in the error summary and stays on /sign-up",
    async (code) => {
      const { user, auth, router } = renderAuthApp("/sign-up");
      auth.failNext("signUp", new AuthError(code));
      await expectScreen(HEADING);
      await user.type(field(LABELS.email), EMAIL);
      await user.type(field(LABELS.password), GOOD_PASSWORD);
      await user.click(button(BUTTONS.signUp));
      await expectErrorSummary([AUTH_ERROR_MESSAGES[code]]);
      expect(router.state.location.pathname).toBe("/sign-up");
      expect(field(LABELS.email)).toHaveValue(EMAIL);
    },
  );

  it("an error that isn't an AuthError shows the unknown message, never its own text", async () => {
    const { user, auth } = renderAuthApp("/sign-up");
    auth.failNext("signUp", Object.assign(new Error("User already exists"), { name: "UsernameExistsException" }));
    await expectScreen(HEADING);
    await user.type(field(LABELS.email), EMAIL);
    await user.type(field(LABELS.password), GOOD_PASSWORD);
    await user.click(button(BUTTONS.signUp));
    await expectErrorSummary([AUTH_ERROR_MESSAGES.unknown]);
    expect(document.body).not.toHaveTextContent("User already exists");
  });
});
