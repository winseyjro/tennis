// The Cognito_Auth_Service (S10 R8 to R10): the Auth_Service adapter over the Auth_Library's CognitoAuth. It maps
// the library's sign-in steps, errors and events to the port's own names, so no library type or Cognito message
// reaches the screens (R9.12, R8.7).
import { CognitoAuthError } from "amazon-cognito-identity-js";
import type { AuthEvent, AuthSession, CognitoAuth, SignInOutput, SignUpOutput } from "amazon-cognito-identity-js";
import { AuthError } from "./AuthService";
import type {
  AuthChange,
  AuthErrorCode,
  AuthService,
  ConfirmSignUpResult,
  CurrentUser,
  SignInResult,
  SignInStep,
} from "./AuthService";

/** The CognitoAuth methods the adapter wraps, so tests can pass a stub with only these. */
export type CognitoAuthClient = Pick<
  CognitoAuth,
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
  | "listen"
>;

const ERROR_CODES: Readonly<Record<string, AuthErrorCode>> = {
  NotAuthorizedException: "incorrectCredentials",
  UserNotFoundException: "incorrectCredentials",
  UsernameExistsException: "accountExists",
  InvalidPasswordException: "invalidPassword",
  CodeMismatchException: "codeMismatch",
  ExpiredCodeException: "codeExpired",
  LimitExceededException: "limitExceeded",
  TooManyRequestsException: "limitExceeded",
  TooManyFailedAttemptsException: "limitExceeded",
  NetworkError: "network",
  RequestTimeoutError: "network",
};

/**
 * Errors from a token refresh that mean the session is over rather than unreachable: the library's own list of
 * authentication errors (`AUTHENTICATION_ERROR_NAMES` in its source), plus its "no session" error.
 */
const NO_SESSION_ERRORS: ReadonlySet<string> = new Set<string>([
  "NotAuthorizedException",
  "TokenRevokedException",
  "UserNotFoundException",
  "PasswordResetRequiredException",
  "UserNotConfirmedException",
  "RefreshTokenReuseException",
  "UserUnAuthenticatedException",
]);

const CHANGES: Readonly<Partial<Record<AuthEvent["event"], AuthChange>>> = {
  signedIn: "signedIn",
  signedOut: "signedOut",
  tokenRefresh_failure: "refreshFailed",
};

export class CognitoAuthService implements AuthService {
  /**
   * True only while a "newPasswordRequired" step is pending. confirmSignIn answers nothing else, so an abandoned
   * challenge (such as a TOTP code) never gets the new password as its answer (D21, your decision in task 8.1).
   */
  private newPasswordPending: boolean = false;

  constructor(private readonly auth: CognitoAuthClient) {}

  async signUp(input: { readonly email: string; readonly password: string; readonly firstName?: string }): Promise<void> {
    const firstName: string = input.firstName?.trim() ?? "";
    // The SPA client may write only `email` and `name` (S07 UserAuth), so the first name goes in `name`.
    const userAttributes: Record<string, string> =
      firstName === "" ? { email: input.email } : { email: input.email, name: firstName };
    await mapped(
      this.auth.signUp({ username: input.email, password: input.password, options: { userAttributes, autoSignIn: true } }),
    );
  }

  async confirmSignUp(input: { readonly email: string; readonly code: string }): Promise<ConfirmSignUpResult> {
    const output: SignUpOutput = await mapped(
      this.auth.confirmSignUp({ username: input.email, confirmationCode: input.code }),
    );
    if (output.nextStep.signUpStep !== "COMPLETE_AUTO_SIGN_IN") return { signedIn: false };
    // The account is confirmed whatever happens next, so a failed auto sign-in sends the user to sign in (R8.6)
    // rather than showing an error for a code that worked. Any step it stops at is left unanswered.
    try {
      const signIn: SignInOutput = await this.auth.autoSignIn();
      return { signedIn: stepOf(signIn) === "done" };
    } catch {
      return { signedIn: false };
    }
  }

  async resendCode(input: { readonly email: string }): Promise<void> {
    await mapped(this.auth.resendSignUpCode({ username: input.email }));
  }

  async signIn(input: { readonly email: string; readonly password: string }): Promise<SignInResult> {
    this.newPasswordPending = false;
    // SRP is the library's default flow and the only one the SPA client allows.
    return this.settle(await mapped(this.auth.signIn({ username: input.email, password: input.password })));
  }

  async confirmSignIn(input: { readonly newPassword: string }): Promise<SignInResult> {
    // The library keeps an abandoned challenge in sessionStorage for 3 minutes with no public call to drop it, so
    // the guard is here: no library call for anything but a pending new password. The next signIn clears it.
    if (!this.newPasswordPending) return { step: "unsupported" };
    return this.settle(await mapped(this.auth.confirmSignIn({ challengeResponse: input.newPassword })));
  }

  async resetPassword(input: { readonly email: string }): Promise<void> {
    await mapped(this.auth.resetPassword({ username: input.email }));
  }

  async confirmResetPassword(input: {
    readonly email: string;
    readonly code: string;
    readonly newPassword: string;
  }): Promise<void> {
    await mapped(
      this.auth.confirmResetPassword({
        username: input.email,
        confirmationCode: input.code,
        newPassword: input.newPassword,
      }),
    );
  }

  async updatePassword(input: { readonly oldPassword: string; readonly newPassword: string }): Promise<void> {
    await mapped(this.auth.updatePassword({ oldPassword: input.oldPassword, newPassword: input.newPassword }));
  }

  async signOut(input: { readonly global: boolean }): Promise<void> {
    await mapped(this.auth.signOut({ global: input.global }));
  }

  async getIdToken(options: { readonly forceRefresh: boolean }): Promise<string | null> {
    const session: AuthSession | null = await this.session(options.forceRefresh);
    return session?.tokens?.idToken?.toString() ?? null;
  }

  async currentUser(): Promise<CurrentUser | null> {
    const session: AuthSession | null = await this.session(false);
    const email: unknown = session?.tokens?.idToken?.payload["email"];
    return typeof email === "string" ? { email } : null;
  }

  onChange(listener: (change: AuthChange) => void): () => void {
    return this.auth.listen((payload: AuthEvent) => {
      // A successful refresh changes nothing the app shows.
      const change: AuthChange | undefined = CHANGES[payload.event];
      if (change !== undefined) listener(change);
    });
  }

  /** The library's session, or null when a refresh shows it has ended; a network failure stays an error. */
  private async session(forceRefresh: boolean): Promise<AuthSession | null> {
    try {
      return await this.auth.fetchAuthSession({ forceRefresh });
    } catch (error: unknown) {
      if (error instanceof CognitoAuthError && NO_SESSION_ERRORS.has(error.name)) return null;
      throw authErrorOf(error);
    }
  }

  private settle(output: SignInOutput): SignInResult {
    const step: SignInStep = stepOf(output);
    this.newPasswordPending = step === "newPasswordRequired";
    return { step };
  }
}

function stepOf(output: SignInOutput): SignInStep {
  switch (output.nextStep.signInStep) {
    case "DONE":
      return "done";
    case "CONFIRM_SIGN_UP":
      return "confirmSignUp";
    case "RESET_PASSWORD":
      return "resetPassword";
    case "CONFIRM_SIGN_IN_WITH_NEW_PASSWORD_REQUIRED":
      return "newPasswordRequired";
    default:
      // Every other step, including ones a later library version adds, is abandoned (R9.6, D21).
      return "unsupported";
  }
}

/** The call's result, or an AuthError with the fixed copy in place of whatever the call rejected with. */
async function mapped<T>(call: Promise<T>): Promise<T> {
  try {
    return await call;
  } catch (error: unknown) {
    throw authErrorOf(error);
  }
}

function authErrorOf(error: unknown): AuthError {
  if (!(error instanceof CognitoAuthError)) return new AuthError("unknown");
  return new AuthError(ERROR_CODES[error.name] ?? "unknown");
}
