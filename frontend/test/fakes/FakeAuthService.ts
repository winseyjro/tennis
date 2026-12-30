// The Fake_Auth_Service: an in-memory Auth_Service for the component, routing and start-up tests, so they run the
// real AuthProvider and screens with no Auth_Library and no network. It records every call, answers from its fields
// (which a test may set at any time), reports changes to onChange listeners as the library does (a sign-in or
// sign-out made through it is reported too), and fails a call when told to with failNext.
import { AuthError } from "../../src/lib/auth/AuthService";
import type {
  AuthChange,
  AuthService,
  ConfirmSignUpResult,
  CurrentUser,
  SignInResult,
  SignInStep,
} from "../../src/lib/auth/AuthService";

export type AuthCall =
  | { readonly method: "signUp"; readonly email: string; readonly firstName: string | undefined }
  | { readonly method: "confirmSignUp"; readonly email: string; readonly code: string }
  | { readonly method: "resendCode"; readonly email: string }
  | { readonly method: "signIn"; readonly email: string }
  | { readonly method: "confirmSignIn" }
  | { readonly method: "resetPassword"; readonly email: string }
  | { readonly method: "confirmResetPassword"; readonly email: string; readonly code: string }
  | { readonly method: "updatePassword" }
  | { readonly method: "signOut"; readonly global: boolean }
  | { readonly method: "getIdToken"; readonly forceRefresh: boolean }
  | { readonly method: "currentUser" };
export type AuthMethod = AuthCall["method"];

export interface FakeAuthServiceOptions {
  /** Starts with a session for this email; with none, there is no session. */
  readonly signedInAs?: string;
}

export class FakeAuthService implements AuthService {
  /** Passwords never appear here, so a test can print the calls safely. */
  readonly calls: AuthCall[] = [];
  /** The session: null when signed out. */
  user: CurrentUser | null;
  /** What the next signIn returns; "done" also signs in as its email. */
  signInStep: SignInStep = "done";
  /** What confirmSignIn returns; "done" signs in as the email of the last signIn. */
  confirmSignInStep: SignInStep = "done";
  /** Whether confirmSignUp's auto sign-in succeeds; true also signs in as its email. */
  autoSignIn: boolean = true;
  private readonly listeners: Set<(change: AuthChange) => void> = new Set<(change: AuthChange) => void>();
  private readonly failures: Map<AuthMethod, unknown[]> = new Map<AuthMethod, unknown[]>();
  private lastSignInEmail: string | undefined;

  constructor(options: FakeAuthServiceOptions = {}) {
    this.user = options.signedInAs === undefined ? null : { email: options.signedInAs };
  }

  /** Makes the next `times` calls to `method` reject with `error`; the unknown AuthError by default. */
  failNext(method: AuthMethod, error: unknown = new AuthError("unknown"), times: number = 1): void {
    const queue: unknown[] = this.failures.get(method) ?? [];
    for (let i: number = 0; i < times; i += 1) queue.push(error);
    this.failures.set(method, queue);
  }

  callsTo(method: AuthMethod): AuthCall[] {
    return this.calls.filter((call: AuthCall) => call.method === method);
  }

  /** Reports a change as the library would, for example "refreshFailed" after a failed refresh. */
  emit(change: AuthChange): void {
    for (const listener of [...this.listeners]) listener(change);
  }

  /** What another tab's sign-out, or a revoked refresh token, looks like here: the session goes, then "signedOut". */
  endSessionElsewhere(): void {
    this.user = null;
    this.emit("signedOut");
  }

  get listenerCount(): number {
    return this.listeners.size;
  }

  async signUp(input: { readonly email: string; readonly password: string; readonly firstName?: string }): Promise<void> {
    this.record({ method: "signUp", email: input.email, firstName: input.firstName });
  }

  async confirmSignUp(input: { readonly email: string; readonly code: string }): Promise<ConfirmSignUpResult> {
    this.record({ method: "confirmSignUp", email: input.email, code: input.code });
    if (!this.autoSignIn) return { signedIn: false };
    this.signInAs(input.email);
    return { signedIn: true };
  }

  async resendCode(input: { readonly email: string }): Promise<void> {
    this.record({ method: "resendCode", email: input.email });
  }

  async signIn(input: { readonly email: string; readonly password: string }): Promise<SignInResult> {
    this.record({ method: "signIn", email: input.email });
    this.lastSignInEmail = input.email;
    if (this.signInStep === "done") this.signInAs(input.email);
    return { step: this.signInStep };
  }

  async confirmSignIn(): Promise<SignInResult> {
    this.record({ method: "confirmSignIn" });
    if (this.confirmSignInStep === "done" && this.lastSignInEmail !== undefined) this.signInAs(this.lastSignInEmail);
    return { step: this.confirmSignInStep };
  }

  async resetPassword(input: { readonly email: string }): Promise<void> {
    this.record({ method: "resetPassword", email: input.email });
  }

  async confirmResetPassword(input: {
    readonly email: string;
    readonly code: string;
    readonly newPassword: string;
  }): Promise<void> {
    this.record({ method: "confirmResetPassword", email: input.email, code: input.code });
  }

  async updatePassword(): Promise<void> {
    this.record({ method: "updatePassword" });
  }

  async signOut(input: { readonly global: boolean }): Promise<void> {
    this.record({ method: "signOut", global: input.global });
    this.user = null;
    this.emit("signedOut");
  }

  async getIdToken(options: { readonly forceRefresh: boolean }): Promise<string | null> {
    this.record({ method: "getIdToken", forceRefresh: options.forceRefresh });
    return this.user === null ? null : `fake-id-token.${this.user.email}`;
  }

  async currentUser(): Promise<CurrentUser | null> {
    this.record({ method: "currentUser" });
    return this.user === null ? null : { ...this.user };
  }

  onChange(listener: (change: AuthChange) => void): () => void {
    // Wrapped, so subscribing the same function twice (as StrictMode's repeated effects can) gives two listeners.
    const wrapped = (change: AuthChange): void => listener(change);
    this.listeners.add(wrapped);
    return () => {
      this.listeners.delete(wrapped);
    };
  }

  private signInAs(email: string): void {
    this.user = { email };
    this.emit("signedIn");
  }

  private record(call: AuthCall): void {
    this.calls.push(call);
    const failure: unknown[] | undefined = this.failures.get(call.method);
    if (failure !== undefined && failure.length > 0) throw failure.shift();
  }
}
