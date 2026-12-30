// Route guards (S10 R13.3, R13.5, R13.6, R9.11). Each one is a layout route: it renders its child routes through
// <Outlet /> when the user may see them, a redirect when they may not, and a skeleton while it can't tell yet.
//
// The order in routes.tsx matters: RequireSignedIn runs before anything reads the Http_Api, so a Visitor on a
// protected path is sent to sign-in without a single API request. The guards on preferences are in
// preferenceGuards.tsx, part of the signed-in branch's lazy chunk, so the public pages' first load carries no
// TanStack Query (design "Performance budgets").
import { createContext, useCallback, useContext, useState, type ReactElement } from "react";
import { Navigate, Outlet, useLocation, useSearchParams } from "react-router";
import { SESSION_ENDED_MESSAGE, useAuth } from "../lib/auth/AuthProvider";
import { ContentSkeleton, ShellSkeleton } from "./ContentSkeleton";
import { redirectTarget } from "./redirect";

/**
 * The history state a navigation to an auth screen may carry: the email to fill in, when the user typed it on the
 * screen before, and a message to show above the form, such as SESSION_ENDED_MESSAGE (R9.11) or "Your email is
 * confirmed. Please sign in." (R8.6).
 */
export interface SignInState {
  readonly email?: string;
  readonly notice?: string;
}

/** Sets where a sign-in made on the current auth screen goes; null goes back to `next` or /home. */
export type ChooseSignedInTarget = (target: string | null) => void;

const SignedInTargetContext = createContext<ChooseSignedInTarget>(() => undefined);

/**
 * For an auth screen whose sign-in has its own destination: confirming a sign-up goes to /setup (R8.5), not to
 * `next` or /home. RequireSignedOut redirects the moment the session appears, which unmounts the screen before it
 * could navigate itself, so the screen chooses the target before it calls the Auth_Service.
 */
export function useChooseSignedInTarget(): ChooseSignedInTarget {
  return useContext(SignedInTargetContext);
}

/** Signs out through useAuth().signOut and, once signed out, shows the Landing_Page; rejects as that does. */
export type SignOutHere = (options: { readonly global: boolean }) => Promise<void>;

const SignOutHereContext = createContext<SignOutHere | null>(null);

/**
 * For the Account_Page's "Sign out" and "Sign out everywhere" (R9.9, R9.10), which end on the Landing_Page.
 * RequireSignedIn redirects the moment the session ends, which unmounts the screen before it could navigate itself,
 * so the guard is told the sign-out is this tab's own and sends the user to / instead of /sign-in?next=.
 */
export function useSignOutHere(): SignOutHere {
  const signOutHere: SignOutHere | null = useContext(SignOutHereContext);
  if (signOutHere === null) throw new Error("useSignOutHere was called outside RequireSignedIn");
  return signOutHere;
}

/**
 * Signed-in routes. A Visitor goes to /sign-in?next=<path and query> (R13.3); a user whose session has just ended
 * (another tab signed out, or the session expired) goes there with SESSION_ENDED_MESSAGE (R9.11); a user who signed
 * out here through useSignOutHere goes to the Landing_Page (R9.9).
 */
export function RequireSignedIn(): ReactElement {
  const { status, sessionEnded, signOut } = useAuth();
  const location = useLocation();
  // Lives as long as this guard: once the redirect to / unmounts it, a later sign-in starts afresh.
  const [signedOutHere, setSignedOutHere] = useState<boolean>(false);
  const signOutHere: SignOutHere = useCallback(
    async (options: { readonly global: boolean }): Promise<void> => {
      // Set before the call: the session ends inside it, and the redirect is chosen in the render that follows.
      setSignedOutHere(true);
      try {
        await signOut(options);
      } catch (error: unknown) {
        setSignedOutHere(false);
        throw error;
      }
    },
    [signOut],
  );
  if (status === "checking") return <ShellSkeleton />;
  if (status === "signedOut") {
    if (signedOutHere && !sessionEnded) return <Navigate to="/" replace />;
    const next: string = `${location.pathname}${location.search}`;
    const state: SignInState | undefined = sessionEnded ? { notice: SESSION_ENDED_MESSAGE } : undefined;
    return <Navigate to={`/sign-in?${new URLSearchParams({ next }).toString()}`} replace state={state} />;
  }
  return (
    <SignOutHereContext value={signOutHere}>
      <Outlet />
    </SignOutHereContext>
  );
}

/**
 * The auth screens, for Visitors only. A Signed_In_User goes to /home (R13.5), or to the `next` target when there is
 * one, which is also how a sign-in on these screens ends up where the user was going (R9.1). A screen may choose
 * another target for its own sign-in (useChooseSignedInTarget).
 */
export function RequireSignedOut(): ReactElement {
  const { status } = useAuth();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  // Tied to the location it was chosen on, so a target left behind by one screen never applies on another, or to a
  // Signed_In_User who opens an auth route later.
  const [chosen, setChosen] = useState<{ readonly key: string; readonly target: string } | null>(null);
  const choose: ChooseSignedInTarget = useCallback(
    (target: string | null) => setChosen(target === null ? null : { key: location.key, target }),
    [location.key],
  );
  if (status === "checking") return <ContentSkeleton />;
  if (status === "signedIn") {
    const target: string = chosen?.key === location.key ? chosen.target : redirectTarget(searchParams.get("next"));
    return <Navigate to={target} replace />;
  }
  return (
    <SignedInTargetContext value={choose}>
      <Outlet />
    </SignedInTargetContext>
  );
}
