// The Account_Page (S10 R19.1, R19.3, R10.3, R10.4, R9.9, R9.10): the email from the ID token, a change-password
// form, "Sign out", "Sign out everywhere" (after a confirmation) and the Support_Address. Nothing else: no account
// deletion, email change or two-step sign-in (R19.3).
//
// Both sign-outs go through app/guards' useSignOutHere, so the guard sends the user to the Landing_Page rather than
// to /sign-in. No button here uses isPending: React Aria announces a pending button by its ID, and a sign-out
// removes the screen at once, which would leave that message pointing at nothing (axe `role-img-alt`).
import { useCallback, useRef, useState, type FormEvent, type ReactElement, type ReactNode } from "react";
import { useSignOutHere } from "../../app/guards";
import { useAuth } from "../../lib/auth/AuthProvider";
import { AUTH_ERROR_MESSAGES, AuthError } from "../../lib/auth/AuthService";
import { Alert } from "../../ui/Alert";
import { Button } from "../../ui/Button";
import { ConfirmDialog } from "../../ui/ConfirmDialog";
import { PASSWORD_RULES, PasswordField } from "../../ui/PasswordField";
import { useToast } from "../../ui/Toast";

const SUPPORT_ADDRESS: string = "help@courtping.net";

/** Beside the field and in the error summary (R23.4, R23.5); the new-password copy is the auth screens'. */
const VALIDATION = {
  currentPassword: "Enter your current password",
  newPassword: "Choose a password that meets every rule",
} as const;

/**
 * The fixed message for a failed Auth_Service call. Only an AuthError's code picks the copy, so no text from outside
 * the app reaches the screen (as features/auth does; features don't share code).
 */
function messageOf(error: unknown): string {
  return error instanceof AuthError ? AUTH_ERROR_MESSAGES[error.code] : AUTH_ERROR_MESSAGES.unknown;
}

interface FieldErrors {
  readonly currentPassword?: string;
  readonly newPassword?: string;
}

/** One failed submit; the attempt number remounts the summary so it takes focus again (R23.5). */
interface Failure {
  readonly messages: readonly string[];
  readonly attempt: number;
}

export function AccountScreen(): ReactElement {
  const { user } = useAuth();
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-8">
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-bold">Account</h1>
        <p className="text-ink-muted">
          Signed in as <span className="font-semibold text-ink">{user?.email}</span>
        </p>
      </div>
      <ChangePassword email={user?.email ?? ""} />
      <SignOut />
      <Section id="account-help" title="Help">
        <p className="text-ink-muted">
          Questions or problems? Email{" "}
          {/* A plain anchor: a mailto: link is the browser's to open, not the router's. */}
          <a href={`mailto:${SUPPORT_ADDRESS}`} className="font-semibold text-grass underline">
            {SUPPORT_ADDRESS}
          </a>
          .
        </p>
      </Section>
    </div>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }): ReactElement {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-4">
      <h2 id={id} className="text-xl font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

function ChangePassword({ email }: { email: string }): ReactElement {
  const { service } = useAuth();
  const toast = useToast();
  const [currentPassword, setCurrentPassword] = useState<string>("");
  const [newPassword, setNewPassword] = useState<string>("");
  const [errors, setErrors] = useState<FieldErrors>({});
  const [failure, setFailure] = useState<Failure | null>(null);
  // Refs, read by a second press before the state has re-rendered, and by `fail` after an await.
  const busy = useRef<boolean>(false);
  const attempts = useRef<number>(0);

  const fail = useCallback((messages: readonly string[]): void => {
    attempts.current += 1;
    setFailure({ messages, attempt: attempts.current });
  }, []);

  const submit = async (): Promise<void> => {
    if (busy.current) return;
    const found: FieldErrors = {
      currentPassword: currentPassword === "" ? VALIDATION.currentPassword : undefined,
      newPassword: PASSWORD_RULES.every((rule) => rule.isMet(newPassword)) ? undefined : VALIDATION.newPassword,
    };
    setErrors(found);
    const messages: string[] = [found.currentPassword, found.newPassword].filter(
      (message): message is string => message !== undefined,
    );
    if (messages.length > 0) {
      fail(messages);
      return;
    }
    setFailure(null);
    busy.current = true;
    try {
      await service.updatePassword({ oldPassword: currentPassword, newPassword });
      toast.show({ message: "Password changed", tone: "success" });
    } catch (error: unknown) {
      fail([messageOf(error)]);
    } finally {
      busy.current = false;
      // Both fields are passwords, so they are emptied either way (R10.4); there is nothing else to keep.
      setCurrentPassword("");
      setNewPassword("");
    }
  };

  return (
    <Section id="account-change-password" title="Change password">
      {failure !== null && (
        <Alert key={failure.attempt} tone="danger" title="That didn't work" focusOnMount>
          {failure.messages.length === 1 ? (
            <p>{failure.messages[0]}</p>
          ) : (
            <ul className="list-disc pl-5">
              {failure.messages.map((message: string) => (
                <li key={message}>{message}</li>
              ))}
            </ul>
          )}
        </Alert>
      )}
      <form
        noValidate
        className="flex flex-col gap-5"
        onSubmit={(event: FormEvent<HTMLFormElement>) => {
          event.preventDefault();
          void submit();
        }}
      >
        {/* For password managers, which save the new password against the username beside it. */}
        <input type="hidden" name="username" autoComplete="username" value={email} />
        <PasswordField
          label="Current password"
          autoComplete="current-password"
          value={currentPassword}
          onChange={setCurrentPassword}
          errorMessage={errors.currentPassword}
        />
        <PasswordField
          label="New password"
          autoComplete="new-password"
          showRules
          value={newPassword}
          onChange={setNewPassword}
          errorMessage={errors.newPassword}
        />
        <div>
          <Button type="submit">Change password</Button>
        </div>
      </form>
    </Section>
  );
}

function SignOut(): ReactElement {
  const signOutHere = useSignOutHere();
  const [confirming, setConfirming] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef<boolean>(false);

  const signOut = async (global: boolean): Promise<void> => {
    if (busy.current) return;
    busy.current = true;
    setError(null);
    try {
      // On success the guard shows the Landing_Page and this screen is gone, so nothing follows here.
      await signOutHere({ global });
    } catch (failed: unknown) {
      setError(messageOf(failed));
    } finally {
      busy.current = false;
    }
  };

  return (
    <Section id="account-sign-out" title="Sign out">
      <p className="text-ink-muted">
        Sign out on this device, or everywhere you're signed in, such as on an old phone or a shared computer.
      </p>
      {error !== null && (
        <Alert tone="danger" title="You're still signed in">
          <p>{error}</p>
        </Alert>
      )}
      <div className="flex flex-wrap gap-3">
        <Button variant="secondary" onPress={() => void signOut(false)}>
          Sign out
        </Button>
        <Button variant="danger" onPress={() => setConfirming(true)}>
          Sign out everywhere
        </Button>
      </div>
      <ConfirmDialog
        isOpen={confirming}
        title="Sign out everywhere?"
        confirmLabel="Sign out everywhere"
        tone="danger"
        onCancel={() => setConfirming(false)}
        onConfirm={() => {
          setConfirming(false);
          void signOut(true);
        }}
      >
        This signs you out on every device, including this one. You'll need your password to sign in again.
      </ConfirmDialog>
    </Section>
  );
}
