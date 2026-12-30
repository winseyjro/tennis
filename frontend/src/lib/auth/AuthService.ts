// The Auth_Service port (S10 R8 to R10, R9.12). The screens and AuthProvider see only these types, so the
// Auth_Library stays behind CognitoAuthService and swapping it touches one file. This file imports nothing, so no
// library code or type can reach the port, even transitively (checked by CognitoAuthService.test.ts).

/**
 * Where a sign-in stands. "unsupported" is every step CourtPing doesn't handle, such as an authenticator-app code
 * (D21); the attempt has been abandoned and leaves no session behind.
 */
export type SignInStep = "done" | "confirmSignUp" | "resetPassword" | "newPasswordRequired" | "unsupported";

export interface SignInResult {
  readonly step: SignInStep;
}

/** `signedIn` is false when the code was accepted but the auto sign-in couldn't finish (R8.6). */
export interface ConfirmSignUpResult {
  readonly signedIn: boolean;
}

export interface CurrentUser {
  readonly email: string;
}

/**
 * What the Auth_Library reported. "refreshFailed" covers transient failures as well as an ended session, so a
 * listener checks the session again rather than treating it as a sign-out.
 */
export type AuthChange = "signedIn" | "signedOut" | "refreshFailed";

export type AuthErrorCode =
  | "incorrectCredentials"
  | "accountExists"
  | "invalidPassword"
  | "codeMismatch"
  | "codeExpired"
  | "limitExceeded"
  | "network"
  | "unknown";

/** The fixed copy for each code (design "Auth", your decision in task 8.1). Cognito's own message is never shown. */
export const AUTH_ERROR_MESSAGES: Readonly<Record<AuthErrorCode, string>> = {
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

/**
 * The only error a port method rejects with. It carries no cause, so the library's error (and Cognito's message in
 * it) can't reach a screen or a log through it.
 */
export class AuthError extends Error {
  override readonly name: string = "AuthError";

  constructor(readonly code: AuthErrorCode) {
    super(AUTH_ERROR_MESSAGES[code]);
  }
}

export interface AuthService {
  /** Creates the account with the email as username and asks for auto sign-in after confirmation (R8.3). */
  signUp(input: { readonly email: string; readonly password: string; readonly firstName?: string }): Promise<void>;
  /** Confirms the emailed code and completes the auto sign-in when it can (R8.5, R8.6). */
  confirmSignUp(input: { readonly email: string; readonly code: string }): Promise<ConfirmSignUpResult>;
  resendCode(input: { readonly email: string }): Promise<void>;
  /** Signs in with SRP (R9.1). */
  signIn(input: { readonly email: string; readonly password: string }): Promise<SignInResult>;
  /** Answers a pending "newPasswordRequired" step; any other call resolves "unsupported" (R9.5, R9.6). */
  confirmSignIn(input: { readonly newPassword: string }): Promise<SignInResult>;
  resetPassword(input: { readonly email: string }): Promise<void>;
  confirmResetPassword(input: {
    readonly email: string;
    readonly code: string;
    readonly newPassword: string;
  }): Promise<void>;
  updatePassword(input: { readonly oldPassword: string; readonly newPassword: string }): Promise<void>;
  /** Ends the session here and in other tabs; `global` also signs out every other device (R9.9, R9.10). */
  signOut(input: { readonly global: boolean }): Promise<void>;
  /** The current ID token, refreshed when near expiry or when forced; null when there is no session (R11.2). */
  getIdToken(options: { readonly forceRefresh: boolean }): Promise<string | null>;
  /** The signed-in user from the stored ID token, or null when there is no session. */
  currentUser(): Promise<CurrentUser | null>;
  /** Calls `listener` on each change the library reports; returns a function that unsubscribes. */
  onChange(listener: (change: AuthChange) => void): () => void;
}
