// Stand-ins for the Auth_Service on a hydrated public page, which loads the real one only in its idle session check
// (S10 R30.3, R30.4). They touch no storage and no network, and import nothing but the port.
import { AuthError, type AuthService, type CurrentUser } from "../lib/auth/AuthService";

function placeholderAuth(currentUser: () => Promise<CurrentUser | null>, onAction: () => void): AuthService {
  const fail = async (): Promise<never> => {
    onAction();
    throw new AuthError("network");
  };
  return {
    signUp: fail,
    confirmSignUp: fail,
    resendCode: fail,
    signIn: fail,
    confirmSignIn: fail,
    resetPassword: fail,
    confirmResetPassword: fail,
    updatePassword: fail,
    signOut: fail,
    getIdToken: async () => null,
    currentUser,
    onChange: () => () => undefined,
  };
}

/**
 * Before the idle session check: the session is unknown, so its check never answers and AuthProvider stays
 * "checking". That is the state the prerendered markup was rendered in, so hydration matches, the Landing_Page shows
 * and no header link depends on a session yet. Nothing can call an action meanwhile: every screen with a form waits
 * behind a guard while the status is "checking".
 */
export const AWAITING_SESSION_CHECK: AuthService = placeholderAuth(
  () => new Promise<never>(() => undefined),
  () => undefined,
);

/**
 * After a session check that couldn't load /config.json or the Auth_Service (offline, say): shown signed out, so the
 * public pages and the auth screens stay usable. Each action fails with the "network" message and starts the check
 * again, so the user's next try can work.
 */
export function unreachableAuth(retry: () => void): AuthService {
  return placeholderAuth(async () => null, retry);
}
