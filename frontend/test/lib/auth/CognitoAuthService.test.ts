// The Cognito_Auth_Service against an injected stub of the Auth_Library's CognitoAuth (S10 R8, R9, R10). The stub
// has only the library methods the adapter wraps, typed from the library itself, so a change to the library's
// signatures shows up in `tsc -p frontend`. These tests are the adapter's contract (task 8.1):
// - `new CognitoAuthService(auth)` takes any object with the CognitoAuth methods in `Wrapped` below, so the app passes
//   its one module-level CognitoAuth and the tests pass the stub.
// - Sign-in steps come back as the port's own names; every step other than the four CourtPing handles is
//   "unsupported", and the attempt is abandoned: the adapter makes no further library call for it, and the port's
//   confirmSignIn reaches the library only to answer a pending "newPasswordRequired" (D21; your decision in 8.1, no
//   signOut). The library keeps a pending challenge in sessionStorage for 3 minutes and has no public call to drop
//   it; it holds no tokens, and the next signIn clears it.
// - Every failure is an AuthError whose message is the fixed copy below (your decision in 8.1); Cognito's own message
//   never reaches it.
import { CognitoAuthError } from "amazon-cognito-identity-js";
import type {
  AuthEvent,
  AuthSession,
  CodeDeliveryDetails,
  CognitoAuth,
  ConfirmResetPasswordInput,
  ConfirmSignInInput,
  ConfirmSignUpInput,
  FetchAuthSessionOptions,
  ResendSignUpCodeInput,
  ResetPasswordInput,
  ResetPasswordOutput,
  SignInInput,
  SignInNextStep,
  SignInOutput,
  SignOutInput,
  SignUpInput,
  SignUpOutput,
  UpdatePasswordInput,
} from "amazon-cognito-identity-js";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { HttpApi, type TokenSource } from "../../../src/lib/api/HttpApi";
import { AuthError } from "../../../src/lib/auth/AuthService";
import type { AuthChange, AuthErrorCode, AuthService, SignInStep } from "../../../src/lib/auth/AuthService";
import { CognitoAuthService } from "../../../src/lib/auth/CognitoAuthService";
import { COURTS_RESPONSE } from "../../fixtures/api";
import { recordingFetch } from "../api/recordingFetch";

type Wrapped =
  | "signUp"
  | "confirmSignUp"
  | "autoSignIn"
  | "resendSignUpCode"
  | "signIn"
  | "confirmSignIn"
  | "resetPassword"
  | "confirmResetPassword"
  | "updatePassword"
  | "signOut"
  | "fetchAuthSession"
  | "listen";

const EMAIL: string = "sam@example.com";
const PASSWORD: string = "Correct-Horse-12";
const NEW_PASSWORD: string = "Battery-Staple-34";
const CODE: string = "123456";
const ID_TOKEN: string = "header.id-claims.signature";
// Distinctive, so a test can check it appears nowhere in what the port returns.
const RAW: string = "RAW-COGNITO-MESSAGE";

const MESSAGES: Readonly<Record<AuthErrorCode, string>> = {
  incorrectCredentials: "Email or password is incorrect",
  accountExists: "An account with this email may already exist. Try signing in.",
  invalidPassword:
    "That password doesn't meet the rules: at least 12 characters, with an uppercase letter, a lowercase letter, a digit and a symbol.",
  codeMismatch: "That code isn't right. Check the email and try again.",
  codeExpired: "That code has expired. Send a new code and try again.",
  limitExceeded: "Too many attempts. Wait a few minutes and try again.",
  network: "The request didn't reach CourtPing. Check your connection and try again.",
  unknown: "Something went wrong. Please try again.",
};

const SIGNED_IN: SignInOutput = { isSignedIn: true, nextStep: { signInStep: "DONE" } };
const AWAITING_CODE: SignUpOutput = {
  isSignUpComplete: false,
  nextStep: { signUpStep: "CONFIRM_SIGN_UP", codeDeliveryDetails: { deliveryMedium: "EMAIL" } },
};

function waiting(nextStep: SignInNextStep): SignInOutput {
  return { isSignedIn: false, nextStep };
}

function session(idToken: string | null, claims: Record<string, string> = { email: EMAIL }): AuthSession {
  if (idToken === null) return {};
  return {
    tokens: {
      accessToken: { payload: { token_use: "access" }, toString: () => "header.access-claims.signature" },
      idToken: { payload: { token_use: "id", ...claims }, toString: () => idToken },
    },
  };
}

function cognitoError(name: string): CognitoAuthError {
  return new CognitoAuthError(`${RAW} from ${name}`, name);
}

function stubAuth() {
  const listeners = new Set<(payload: AuthEvent) => void>();
  return {
    signUp: jest.fn<Promise<SignUpOutput>, [SignUpInput]>(async () => AWAITING_CODE),
    confirmSignUp: jest.fn<Promise<SignUpOutput>, [ConfirmSignUpInput]>(async () => ({
      isSignUpComplete: true,
      nextStep: { signUpStep: "COMPLETE_AUTO_SIGN_IN" },
    })),
    autoSignIn: jest.fn<Promise<SignInOutput>, []>(async () => SIGNED_IN),
    resendSignUpCode: jest.fn<Promise<CodeDeliveryDetails>, [ResendSignUpCodeInput]>(async () => ({})),
    signIn: jest.fn<Promise<SignInOutput>, [SignInInput]>(async () => SIGNED_IN),
    confirmSignIn: jest.fn<Promise<SignInOutput>, [ConfirmSignInInput]>(async () => SIGNED_IN),
    resetPassword: jest.fn<Promise<ResetPasswordOutput>, [ResetPasswordInput]>(async () => ({
      isPasswordReset: false,
      nextStep: { resetPasswordStep: "CONFIRM_RESET_PASSWORD_WITH_CODE" },
    })),
    confirmResetPassword: jest.fn<Promise<void>, [ConfirmResetPasswordInput]>(async () => undefined),
    updatePassword: jest.fn<Promise<void>, [UpdatePasswordInput]>(async () => undefined),
    signOut: jest.fn<Promise<void>, [input?: SignOutInput]>(async () => undefined),
    fetchAuthSession: jest.fn<Promise<AuthSession>, [options?: FetchAuthSessionOptions]>(async () => session(ID_TOKEN)),
    listen: jest.fn<() => void, [(payload: AuthEvent) => void]>((listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    }),
    /** Delivers a library event to every current listener, as CognitoAuth's own emit does. */
    emit(payload: AuthEvent): void {
      for (const listener of [...listeners]) listener(payload);
    },
  };
}
type StubAuth = ReturnType<typeof stubAuth>;

function harness(): { auth: StubAuth; service: AuthService } {
  const auth: StubAuth = stubAuth();
  const library: Pick<CognitoAuth, Wrapped> = auth;
  return { auth, service: new CognitoAuthService(library) };
}

/** Every library call the stub received, by method name, in order. */
function libraryCalls(auth: StubAuth): string[] {
  const names: Wrapped[] = [
    "signUp",
    "confirmSignUp",
    "autoSignIn",
    "resendSignUpCode",
    "signIn",
    "confirmSignIn",
    "resetPassword",
    "confirmResetPassword",
    "updatePassword",
    "signOut",
    "fetchAuthSession",
  ];
  return names
    .flatMap((name) => auth[name].mock.invocationCallOrder.map((order) => ({ name, order })))
    .sort((a, b) => a.order - b.order)
    .map((call) => call.name);
}

async function authErrorOf(promise: Promise<unknown>): Promise<AuthError> {
  try {
    await promise;
  } catch (error: unknown) {
    if (error instanceof AuthError) return error;
    throw new Error(`Expected an AuthError, got ${String(error)}`, { cause: error });
  }
  throw new Error("Expected the call to reject, but it resolved");
}

describe("R9.12 the Auth_Service port exposes no Auth_Library type", () => {
  const AUTH_DIR: string = join(__dirname, "..", "..", "..", "src", "lib", "auth");
  const PORT: string = join(AUTH_DIR, "AuthService.ts");

  /** The port file and every local file it imports, followed transitively. */
  function portFiles(): string[] {
    const seen = new Set<string>();
    const queue: string[] = [PORT];
    while (queue.length > 0) {
      const file: string = queue.shift() as string;
      if (seen.has(file)) continue;
      seen.add(file);
      for (const specifier of specifiersOf(readFileSync(file, "utf8"))) {
        if (!specifier.startsWith(".")) continue;
        const base: string = resolve(dirname(file), specifier);
        const found: string | undefined = [`${base}.ts`, `${base}.tsx`, join(base, "index.ts")].find(existsSync);
        if (found !== undefined) queue.push(found);
      }
    }
    return [...seen];
  }

  function specifiersOf(source: string): string[] {
    const pattern = /(?:\bfrom\s*|\bimport\s*\(?\s*)["']([^"']+)["']/g;
    return [...source.matchAll(pattern)].map((match) => match[1] as string);
  }

  it("AuthService.ts exists and neither it nor any local file it imports names amazon-cognito-identity-js", () => {
    expect(existsSync(PORT)).toBe(true);
    for (const file of portFiles()) {
      const source: string = readFileSync(file, "utf8");
      expect({ file, specifiers: specifiersOf(source).filter((s) => s.startsWith("amazon-cognito-identity-js")) }).toEqual(
        { file, specifiers: [] },
      );
    }
  });

  it("serves as the Http_Api_Client's TokenSource: HttpApi sends the library's ID token as the Bearer token", async () => {
    const { service } = harness();
    const tokens: TokenSource = service;
    const http = recordingFetch({ status: 200, json: COURTS_RESPONSE });
    const api = new HttpApi({ apiUrl: "https://api.example.com", fetch: http.fetch, tokens, onSessionEnded: jest.fn() });
    await api.listCourts();
    expect(http.headersOf(0).get("Authorization")).toBe(`Bearer ${ID_TOKEN}`);
  });
});

describe("R8.3 signUp", () => {
  it("calls the library's signUp with the email as username, the email and first name as attributes, and auto sign-in", async () => {
    const { auth, service } = harness();
    await service.signUp({ email: EMAIL, password: PASSWORD, firstName: "Sam" });
    // The pool lets the SPA client write only `email` and `name` (S07 UserAuth), so the first name goes in `name`.
    expect(auth.signUp.mock.calls).toEqual([
      [{ username: EMAIL, password: PASSWORD, options: { userAttributes: { email: EMAIL, name: "Sam" }, autoSignIn: true } }],
    ]);
  });

  it.each([
    ["no first name", undefined],
    ["an empty first name", ""],
  ])("sends no name attribute for %s", async (_case: string, firstName: string | undefined) => {
    const { auth, service } = harness();
    await service.signUp(firstName === undefined ? { email: EMAIL, password: PASSWORD } : { email: EMAIL, password: PASSWORD, firstName });
    expect(auth.signUp.mock.calls[0]?.[0].options?.userAttributes).toEqual({ email: EMAIL });
  });
});

describe("R8.4 resendCode", () => {
  it("calls the library's resendSignUpCode for the email", async () => {
    const { auth, service } = harness();
    await service.resendCode({ email: EMAIL });
    expect(auth.resendSignUpCode.mock.calls).toEqual([[{ username: EMAIL }]]);
  });
});

describe("R8.5 R8.6 confirmSignUp completes the auto sign-in", () => {
  it("confirms the code, then calls autoSignIn when the library says COMPLETE_AUTO_SIGN_IN", async () => {
    const { auth, service } = harness();
    await expect(service.confirmSignUp({ email: EMAIL, code: CODE })).resolves.toEqual({ signedIn: true });
    expect(auth.confirmSignUp.mock.calls).toEqual([[{ username: EMAIL, confirmationCode: CODE }]]);
    expect(libraryCalls(auth)).toEqual(["confirmSignUp", "autoSignIn"]);
  });

  it("resolves signedIn false without autoSignIn when the library answers DONE (no pending auto sign-in)", async () => {
    const { auth, service } = harness();
    auth.confirmSignUp.mockResolvedValueOnce({ isSignUpComplete: true, nextStep: { signUpStep: "DONE" } });
    await expect(service.confirmSignUp({ email: EMAIL, code: CODE })).resolves.toEqual({ signedIn: false });
    expect(libraryCalls(auth)).toEqual(["confirmSignUp"]);
  });

  it("resolves signedIn false when autoSignIn rejects, because the confirmation itself succeeded", async () => {
    const { auth, service } = harness();
    auth.autoSignIn.mockRejectedValueOnce(cognitoError("AutoSignInException"));
    await expect(service.confirmSignUp({ email: EMAIL, code: CODE })).resolves.toEqual({ signedIn: false });
  });

  it("resolves signedIn false and answers nothing when autoSignIn stops at another step", async () => {
    const { auth, service } = harness();
    auth.autoSignIn.mockResolvedValueOnce(waiting({ signInStep: "CONFIRM_SIGN_IN_WITH_TOTP_CODE" }));
    await expect(service.confirmSignUp({ email: EMAIL, code: CODE })).resolves.toEqual({ signedIn: false });
    expect(libraryCalls(auth)).toEqual(["confirmSignUp", "autoSignIn"]);
  });
});

describe("R9.1 signIn with SRP", () => {
  it("calls the library's signIn with the email and password on the SRP flow", async () => {
    const { auth, service } = harness();
    await expect(service.signIn({ email: EMAIL, password: PASSWORD })).resolves.toEqual({ step: "done" });
    const input: SignInInput | undefined = auth.signIn.mock.calls[0]?.[0];
    expect(input?.username).toBe(EMAIL);
    expect(input?.password).toBe(PASSWORD);
    // SRP is the library's default; the SPA client allows no other flow (S07 UserAuth).
    expect(input?.options?.authFlowType ?? "USER_SRP_AUTH").toBe("USER_SRP_AUTH");
  });
});

describe("R9.3 R9.4 R9.5 sign-in steps map to the port's own step names", () => {
  it.each<[SignInNextStep, SignInStep]>([
    [{ signInStep: "CONFIRM_SIGN_UP" }, "confirmSignUp"],
    [{ signInStep: "RESET_PASSWORD" }, "resetPassword"],
    [{ signInStep: "CONFIRM_SIGN_IN_WITH_NEW_PASSWORD_REQUIRED", missingAttributes: [] }, "newPasswordRequired"],
  ])("%j → %s, with the signIn call only (the screen resends the code or starts the reset)", async (nextStep, step) => {
    const { auth, service } = harness();
    auth.signIn.mockResolvedValueOnce(waiting(nextStep));
    await expect(service.signIn({ email: EMAIL, password: PASSWORD })).resolves.toEqual({ step });
    expect(libraryCalls(auth)).toEqual(["signIn"]);
  });

  it("answers newPasswordRequired with the library's confirmSignIn and the new password", async () => {
    const { auth, service } = harness();
    auth.signIn.mockResolvedValueOnce(waiting({ signInStep: "CONFIRM_SIGN_IN_WITH_NEW_PASSWORD_REQUIRED" }));
    await service.signIn({ email: EMAIL, password: PASSWORD });
    await expect(service.confirmSignIn({ newPassword: NEW_PASSWORD })).resolves.toEqual({ step: "done" });
    expect(auth.confirmSignIn.mock.calls).toEqual([[{ challengeResponse: NEW_PASSWORD }]]);
  });
});

describe("R9.6 any other step is unsupported and the attempt is abandoned", () => {
  const totpSetup = { sharedSecret: "SECRET", getSetupUri: (): URL => new URL("otpauth://totp/CourtPing") };
  const delivery: CodeDeliveryDetails = { deliveryMedium: "EMAIL" };
  const UNSUPPORTED: readonly SignInNextStep[] = [
    { signInStep: "CONFIRM_SIGN_IN_WITH_TOTP_CODE" },
    { signInStep: "CONFIRM_SIGN_IN_WITH_SMS_CODE", codeDeliveryDetails: delivery },
    { signInStep: "CONFIRM_SIGN_IN_WITH_EMAIL_CODE", codeDeliveryDetails: delivery },
    { signInStep: "CONFIRM_SIGN_IN_WITH_CUSTOM_CHALLENGE" },
    { signInStep: "CONFIRM_SIGN_IN_WITH_PASSWORD" },
    { signInStep: "CONTINUE_SIGN_IN_WITH_MFA_SELECTION", allowedMFATypes: ["TOTP"] },
    { signInStep: "CONTINUE_SIGN_IN_WITH_MFA_SETUP_SELECTION", allowedMFATypes: ["TOTP", "EMAIL"] },
    { signInStep: "CONTINUE_SIGN_IN_WITH_TOTP_SETUP", totpSetupDetails: totpSetup },
    { signInStep: "CONTINUE_SIGN_IN_WITH_EMAIL_SETUP" },
    { signInStep: "CONTINUE_SIGN_IN_WITH_FIRST_FACTOR_SELECTION", availableFactors: ["PASSWORD_SRP"] },
    { signInStep: "COMPLETE_AUTO_SIGN_IN" },
    // A step a later library version might add.
    { signInStep: "CONFIRM_SIGN_IN_WITH_SOMETHING_NEW" } as unknown as SignInNextStep,
  ];

  it.each(UNSUPPORTED.map((nextStep) => [nextStep.signInStep, nextStep] as const))(
    "%s → unsupported, with no further library call",
    async (_name, nextStep) => {
      const { auth, service } = harness();
      auth.signIn.mockResolvedValueOnce(waiting(nextStep));
      await expect(service.signIn({ email: EMAIL, password: PASSWORD })).resolves.toEqual({ step: "unsupported" });
      expect(libraryCalls(auth)).toEqual(["signIn"]);
    },
  );

  it("refuses to answer an abandoned challenge: confirmSignIn is unsupported and never reaches the library", async () => {
    const { auth, service } = harness();
    auth.signIn.mockResolvedValueOnce(waiting({ signInStep: "CONFIRM_SIGN_IN_WITH_TOTP_CODE" }));
    await service.signIn({ email: EMAIL, password: PASSWORD });
    // Answering would send the "new password" to Cognito as a TOTP code.
    await expect(service.confirmSignIn({ newPassword: NEW_PASSWORD })).resolves.toEqual({ step: "unsupported" });
    expect(auth.confirmSignIn).not.toHaveBeenCalled();
  });

  it.each([
    ["no sign-in has started", []],
    ["the last sign-in finished", [SIGNED_IN]],
  ])("confirmSignIn is unsupported and never reaches the library when %s", async (_case, signIns: SignInOutput[]) => {
    const { auth, service } = harness();
    for (const output of signIns) {
      auth.signIn.mockResolvedValueOnce(output);
      await service.signIn({ email: EMAIL, password: PASSWORD });
    }
    await expect(service.confirmSignIn({ newPassword: NEW_PASSWORD })).resolves.toEqual({ step: "unsupported" });
    expect(auth.confirmSignIn).not.toHaveBeenCalled();
  });

  it("abandons an unsupported step that follows the new password, and answers nothing more", async () => {
    const { auth, service } = harness();
    auth.signIn.mockResolvedValueOnce(waiting({ signInStep: "CONFIRM_SIGN_IN_WITH_NEW_PASSWORD_REQUIRED" }));
    auth.confirmSignIn.mockResolvedValueOnce(waiting({ signInStep: "CONTINUE_SIGN_IN_WITH_TOTP_SETUP", totpSetupDetails: totpSetup }));
    await service.signIn({ email: EMAIL, password: PASSWORD });
    await expect(service.confirmSignIn({ newPassword: NEW_PASSWORD })).resolves.toEqual({ step: "unsupported" });
    await expect(service.confirmSignIn({ newPassword: NEW_PASSWORD })).resolves.toEqual({ step: "unsupported" });
    expect(libraryCalls(auth)).toEqual(["signIn", "confirmSignIn"]);
  });
});

describe("R10.1 R10.2 R10.3 password reset and change", () => {
  it("resetPassword calls the library's resetPassword for the email", async () => {
    const { auth, service } = harness();
    await service.resetPassword({ email: EMAIL });
    expect(auth.resetPassword.mock.calls).toEqual([[{ username: EMAIL }]]);
  });

  it("confirmResetPassword calls the library's confirmResetPassword with the email, code and new password", async () => {
    const { auth, service } = harness();
    await service.confirmResetPassword({ email: EMAIL, code: CODE, newPassword: NEW_PASSWORD });
    expect(auth.confirmResetPassword.mock.calls).toEqual([
      [{ username: EMAIL, confirmationCode: CODE, newPassword: NEW_PASSWORD }],
    ]);
  });

  it("updatePassword calls the library's updatePassword with the old and new passwords", async () => {
    const { auth, service } = harness();
    await service.updatePassword({ oldPassword: PASSWORD, newPassword: NEW_PASSWORD });
    expect(auth.updatePassword.mock.calls).toEqual([[{ oldPassword: PASSWORD, newPassword: NEW_PASSWORD }]]);
  });
});

describe("R9.9 R9.10 signOut", () => {
  it("signOut({ global: true }) calls the library's signOut({ global: true })", async () => {
    const { auth, service } = harness();
    await service.signOut({ global: true });
    expect(auth.signOut.mock.calls).toEqual([[{ global: true }]]);
  });

  it("signOut({ global: false }) calls the library's signOut for this device only", async () => {
    const { auth, service } = harness();
    await service.signOut({ global: false });
    expect(auth.signOut).toHaveBeenCalledTimes(1);
    expect(auth.signOut.mock.calls[0]?.[0]?.global ?? false).toBe(false);
  });
});

describe("R9.7 R9.8 R11.2 getIdToken and currentUser read the library's session", () => {
  it.each([true, false])("getIdToken({ forceRefresh: %s }) passes forceRefresh to fetchAuthSession", async (forceRefresh) => {
    const { auth, service } = harness();
    await expect(service.getIdToken({ forceRefresh })).resolves.toBe(ID_TOKEN);
    expect(auth.fetchAuthSession).toHaveBeenCalledTimes(1);
    expect(auth.fetchAuthSession.mock.calls[0]?.[0]?.forceRefresh ?? false).toBe(forceRefresh);
  });

  it("getIdToken resolves null and currentUser null when the library has no session", async () => {
    const { auth, service } = harness();
    auth.fetchAuthSession.mockResolvedValue(session(null));
    await expect(service.getIdToken({ forceRefresh: false })).resolves.toBeNull();
    await expect(service.currentUser()).resolves.toBeNull();
  });

  it.each([
    "NotAuthorizedException",
    "TokenRevokedException",
    "UserNotFoundException",
    "PasswordResetRequiredException",
    "UserNotConfirmedException",
    "RefreshTokenReuseException",
    "UserUnAuthenticatedException",
  ])("a refresh the library rejects with %s means no session: getIdToken and currentUser resolve null", async (name) => {
    const { auth, service } = harness();
    auth.fetchAuthSession.mockRejectedValue(cognitoError(name));
    await expect(service.getIdToken({ forceRefresh: true })).resolves.toBeNull();
    await expect(service.currentUser()).resolves.toBeNull();
  });

  it("a refresh that fails at the network rejects with the network AuthError, not the library's error", async () => {
    const { auth, service } = harness();
    auth.fetchAuthSession.mockRejectedValue(cognitoError("NetworkError"));
    const error: AuthError = await authErrorOf(service.getIdToken({ forceRefresh: true }));
    expect(error.code).toBe("network");
    expect(error.message).toBe(MESSAGES.network);
  });

  it("currentUser returns the email from the ID token's claims, without forcing a refresh", async () => {
    const { auth, service } = harness();
    await expect(service.currentUser()).resolves.toEqual({ email: EMAIL });
    expect(auth.fetchAuthSession.mock.calls[0]?.[0]?.forceRefresh ?? false).toBe(false);
  });
});

describe("R8.7 R9.2 R10.4 Cognito errors map to fixed messages", () => {
  it.each<[string, AuthErrorCode]>([
    ["NotAuthorizedException", "incorrectCredentials"],
    ["UserNotFoundException", "incorrectCredentials"],
    ["UsernameExistsException", "accountExists"],
    ["InvalidPasswordException", "invalidPassword"],
    ["CodeMismatchException", "codeMismatch"],
    ["ExpiredCodeException", "codeExpired"],
    ["LimitExceededException", "limitExceeded"],
    ["TooManyRequestsException", "limitExceeded"],
    ["TooManyFailedAttemptsException", "limitExceeded"],
    ["NetworkError", "network"],
    ["RequestTimeoutError", "network"],
    ["InternalErrorException", "unknown"],
    ["UserAlreadyAuthenticatedException", "unknown"],
  ])("%s → %s with its fixed message and none of Cognito's", async (name, code) => {
    const { auth, service } = harness();
    auth.signIn.mockRejectedValueOnce(cognitoError(name));
    const error: AuthError = await authErrorOf(service.signIn({ email: EMAIL, password: PASSWORD }));
    expect(error.code).toBe(code);
    expect(error.message).toBe(MESSAGES[code]);
    expect(error.message).not.toContain(RAW);
    expect(String(error)).not.toContain(RAW);
  });

  it("an error that isn't from the library is the unknown AuthError", async () => {
    const { auth, service } = harness();
    auth.signIn.mockRejectedValueOnce(new TypeError(`${RAW} undefined is not a function`));
    const error: AuthError = await authErrorOf(service.signIn({ email: EMAIL, password: PASSWORD }));
    expect(error.code).toBe("unknown");
    expect(error.message).toBe(MESSAGES.unknown);
  });

  const failing: readonly [string, (auth: StubAuth) => void, (service: AuthService) => Promise<unknown>][] = [
    ["signUp", (a) => a.signUp.mockRejectedValueOnce(cognitoError("LimitExceededException")), (s) => s.signUp({ email: EMAIL, password: PASSWORD })],
    ["confirmSignUp", (a) => a.confirmSignUp.mockRejectedValueOnce(cognitoError("LimitExceededException")), (s) => s.confirmSignUp({ email: EMAIL, code: CODE })],
    ["resendCode", (a) => a.resendSignUpCode.mockRejectedValueOnce(cognitoError("LimitExceededException")), (s) => s.resendCode({ email: EMAIL })],
    ["signIn", (a) => a.signIn.mockRejectedValueOnce(cognitoError("LimitExceededException")), (s) => s.signIn({ email: EMAIL, password: PASSWORD })],
    [
      "confirmSignIn",
      (a) => {
        a.signIn.mockResolvedValueOnce(waiting({ signInStep: "CONFIRM_SIGN_IN_WITH_NEW_PASSWORD_REQUIRED" }));
        a.confirmSignIn.mockRejectedValueOnce(cognitoError("LimitExceededException"));
      },
      async (s) => {
        await s.signIn({ email: EMAIL, password: PASSWORD });
        return s.confirmSignIn({ newPassword: NEW_PASSWORD });
      },
    ],
    ["resetPassword", (a) => a.resetPassword.mockRejectedValueOnce(cognitoError("LimitExceededException")), (s) => s.resetPassword({ email: EMAIL })],
    [
      "confirmResetPassword",
      (a) => a.confirmResetPassword.mockRejectedValueOnce(cognitoError("LimitExceededException")),
      (s) => s.confirmResetPassword({ email: EMAIL, code: CODE, newPassword: NEW_PASSWORD }),
    ],
    [
      "updatePassword",
      (a) => a.updatePassword.mockRejectedValueOnce(cognitoError("LimitExceededException")),
      (s) => s.updatePassword({ oldPassword: PASSWORD, newPassword: NEW_PASSWORD }),
    ],
  ];

  it.each(failing)("%s maps a library rejection the same way", async (_method, arrange, act) => {
    const { auth, service } = harness();
    arrange(auth);
    const error: AuthError = await authErrorOf(act(service));
    expect(error.code).toBe("limitExceeded");
    expect(error.message).toBe(MESSAGES.limitExceeded);
  });
});

describe("R9.11 library events reach onChange", () => {
  it.each<[AuthEvent, AuthChange]>([
    [{ event: "signedOut" }, "signedOut"],
    [{ event: "tokenRefresh_failure", data: { error: new Error(RAW) } }, "refreshFailed"],
    [{ event: "signedIn", data: { username: "uuid", userId: "uuid" } }, "signedIn"],
  ])("the library's %j reaches the listener as %s", (payload, change) => {
    const { auth, service } = harness();
    const listener = jest.fn<void, [AuthChange]>();
    service.onChange(listener);
    auth.emit(payload);
    expect(listener.mock.calls).toEqual([[change]]);
  });

  it("a successful token refresh isn't a change", () => {
    const { auth, service } = harness();
    const listener = jest.fn<void, [AuthChange]>();
    service.onChange(listener);
    auth.emit({ event: "tokenRefresh" });
    expect(listener).not.toHaveBeenCalled();
  });

  it("the function onChange returns unsubscribes the listener", () => {
    const { auth, service } = harness();
    const listener = jest.fn<void, [AuthChange]>();
    const unsubscribe: () => void = service.onChange(listener);
    unsubscribe();
    auth.emit({ event: "signedOut" });
    expect(listener).not.toHaveBeenCalled();
  });
});
