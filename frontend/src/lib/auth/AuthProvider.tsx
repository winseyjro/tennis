// Holds the session state the screens and route guards read through useAuth() (S10 R9.8 to R9.11). It renders its
// children straight away and checks the session in an effect, so the Landing_Page paints before the check finishes
// (R30.4) and protected screens wait on `status` rather than on a blank page.
//
// It imports only React and the Auth_Service port: lib/auth/ may import no other package (R6.1), and nothing reachable
// from it may bundle TanStack Query (R6.3). So the query cache is cleared through `onSignedOut`, which start-up wires
// to queryClient.clear().
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import type { AuthChange, AuthService, CurrentUser } from "./AuthService";

/** "checking" until the first session check answers; protected routes wait while it lasts. */
export type AuthStatus = "checking" | "signedIn" | "signedOut";

export interface AuthState {
  readonly status: AuthStatus;
  /** The signed-in user while `status` is "signedIn", otherwise null. */
  readonly user: CurrentUser | null;
  /**
   * True once a signed-in session ended without this tab signing out: another tab signed out, the refresh token was
   * revoked or expired, or the Http_Api_Client gave up after a forced refresh. Protected routes then send the user
   * to /sign-in with SESSION_ENDED_MESSAGE (R9.11). Reset by the next sign-in.
   */
  readonly sessionEnded: boolean;
}

export interface AuthContextValue extends AuthState {
  /** The Auth_Service, for the auth and account screens' sign-up, sign-in and password calls. */
  readonly service: AuthService;
  /**
   * Signs out here and in other tabs (`global` also on every other device), then shows signed out and calls
   * `onSignedOut`, with `sessionEnded` false (R9.9, R9.10). Rejects with the AuthError and keeps the session when the
   * library couldn't sign out.
   */
  signOut(options: { readonly global: boolean }): Promise<void>;
}

export const SESSION_ENDED_MESSAGE: string = "Your session has ended. Please sign in again.";

export interface AuthProviderProps {
  readonly auth: AuthService;
  /**
   * Called each time a signed-in session ends, whichever way it ends. Start-up passes the query client's `clear`,
   * so no cached query outlives the session (R9.9, R9.11).
   */
  readonly onSignedOut?: () => void;
  readonly children?: ReactNode;
}

const CHECKING: AuthState = { status: "checking", user: null, sessionEnded: false };

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ auth, onSignedOut, children }: AuthProviderProps): ReactElement {
  const [state, setState] = useState<AuthState>(CHECKING);
  // Mirrors state.status for the callbacks below, which decide from the status they are leaving.
  const status = useRef<AuthStatus>("checking");
  // Set while this tab's own signOut runs, so the library's "signedOut" for it isn't taken for an ended session.
  const signingOut = useRef<boolean>(false);
  // Bumped by anything that supersedes a session check still in flight; a check applies only if it is the latest.
  const generation = useRef<number>(0);
  const signedOutCallback = useRef<(() => void) | undefined>(onSignedOut);

  useEffect(() => {
    signedOutCallback.current = onSignedOut;
  }, [onSignedOut]);

  const showSignedIn = useCallback((user: CurrentUser): void => {
    status.current = "signedIn";
    setState({ status: "signedIn", user, sessionEnded: false });
  }, []);

  /** Shows signed out; `sessionEnded` only when a signed-in session is what ended. */
  const showSignedOut = useCallback((byThisTab: boolean): void => {
    const wasSignedIn: boolean = status.current === "signedIn";
    status.current = "signedOut";
    setState({ status: "signedOut", user: null, sessionEnded: wasSignedIn && !byThisTab });
    if (wasSignedIn) signedOutCallback.current?.();
  }, []);

  useEffect(() => {
    const check = (): void => {
      generation.current += 1;
      const mine: number = generation.current;
      auth.currentUser().then(
        (user: CurrentUser | null) => {
          if (mine !== generation.current) return;
          if (user === null) showSignedOut(false);
          else showSignedIn(user);
        },
        () => {
          // The session couldn't be read, such as offline with an expired ID token. The first check has to show
          // something, so it shows signed out; a later one keeps what is shown rather than end a session that may
          // still be valid.
          if (mine === generation.current && status.current === "checking") showSignedOut(false);
        },
      );
    };

    const unsubscribe: () => void = auth.onChange((change: AuthChange) => {
      if (change !== "signedOut") {
        // "refreshFailed" is also sent for transient failures, so the session is read again rather than ended; a
        // refresh the library rejected has already cleared the tokens, and the check finds none.
        check();
        return;
      }
      if (signingOut.current) return;
      generation.current += 1;
      showSignedOut(false);
    });
    check();
    return () => {
      generation.current += 1;
      unsubscribe();
    };
  }, [auth, showSignedIn, showSignedOut]);

  const signOut = useCallback(
    async (options: { readonly global: boolean }): Promise<void> => {
      signingOut.current = true;
      try {
        await auth.signOut({ global: options.global });
      } finally {
        signingOut.current = false;
      }
      generation.current += 1;
      showSignedOut(true);
    },
    [auth, showSignedOut],
  );

  const value: AuthContextValue = useMemo(() => ({ ...state, service: auth, signOut }), [state, auth, signOut]);
  return <AuthContext value={value}>{children}</AuthContext>;
}

/** The session state and the Auth_Service, for any component under an AuthProvider. */
export function useAuth(): AuthContextValue {
  const value: AuthContextValue | null = useContext(AuthContext);
  if (value === null) throw new Error("useAuth was called outside an AuthProvider");
  return value;
}
