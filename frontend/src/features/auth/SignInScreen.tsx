// The sign-in screen (S10 R9.1 to R9.6, R8.7, R23.5). A finished sign-in needs no navigation here: RequireSignedOut
// sends the new session to the `next` target or /home (R9.1, R13.4). The other steps go on from this screen:
// - confirmSignUp: send a new code and go to /confirm (R9.3);
// - resetPassword: start a reset and go to /reset-password (R9.4);
// - newPasswordRequired: ask for a new password here, with the rule checklist (R9.5);
// - unsupported: the attempt is already abandoned by the Auth_Service, so only the message is left to show (R9.6).
// It also shows the notice a redirect may carry, such as "Your session has ended. Please sign in again." (R9.11).
import { useState, type ReactElement } from "react";
import { useNavigate } from "react-router";
import type { SignInState } from "../../app/guards";
import { useAuth } from "../../lib/auth/AuthProvider";
import type { SignInResult, SignInStep } from "../../lib/auth/AuthService";
import { PasswordField } from "../../ui/PasswordField";
import { TextField } from "../../ui/TextField";
import {
  cleanEmail,
  emailError,
  messageOf,
  messagesOf,
  newPasswordError,
  passwordError,
  resetCodeSentNotice,
  startReset,
  UNSUPPORTED_SIGN_IN_MESSAGE,
  useFormFailure,
  useSubmitting,
} from "./authForm";
import { AuthForm, AuthPage, SubmitButton, TextLink, useArrivalState } from "./AuthPage";

type Phase = "password" | "newPassword";

interface FieldErrors {
  readonly email?: string;
  readonly password?: string;
  readonly newPassword?: string;
}

const NEW_PASSWORD_NOTICE: string = "Choose a new password to finish signing in.";

export function SignInScreen(): ReactElement {
  const { service } = useAuth();
  const navigate = useNavigate();
  const arrival: SignInState = useArrivalState();
  const [phase, setPhase] = useState<Phase>("password");
  const [email, setEmail] = useState<string>(arrival.email ?? "");
  const [password, setPassword] = useState<string>("");
  const [newPassword, setNewPassword] = useState<string>("");
  const [errors, setErrors] = useState<FieldErrors>({});
  const { failure, fail, clear } = useFormFailure();
  const { submitting, run } = useSubmitting();

  /** Where a sign-in step leads, for the first answer and for the answer to a new password. */
  const continueWith = async (step: SignInStep, address: string): Promise<void> => {
    switch (step) {
      case "done":
        return;
      case "newPasswordRequired":
        setPhase("newPassword");
        return;
      case "confirmSignUp": {
        await service.resendCode({ email: address });
        const state: SignInState = {
          email: address,
          notice: `Confirm your email to finish signing up. We've sent a new code to ${address}.`,
        };
        await navigate("/confirm", { state });
        return;
      }
      case "resetPassword": {
        await startReset(service, address);
        const state: SignInState = { email: address, notice: resetCodeSentNotice(address) };
        await navigate("/reset-password", { state });
        return;
      }
      case "unsupported":
        setPhase("password");
        setNewPassword("");
        fail([UNSUPPORTED_SIGN_IN_MESSAGE]);
        return;
    }
  };

  const signIn = (): Promise<void> =>
    run(async () => {
      const found: FieldErrors = { email: emailError(email), password: passwordError(password) };
      setErrors(found);
      const messages: string[] = messagesOf([found.email, found.password]);
      if (messages.length > 0) {
        fail(messages);
        return;
      }
      clear();
      const address: string = cleanEmail(email);
      try {
        const result: SignInResult = await service.signIn({ email: address, password });
        setPassword("");
        await continueWith(result.step, address);
      } catch (error: unknown) {
        setPassword("");
        fail([messageOf(error)]);
      }
    });

  const setNewPasswordAndSignIn = (): Promise<void> =>
    run(async () => {
      const found: FieldErrors = { newPassword: newPasswordError(newPassword) };
      setErrors(found);
      if (found.newPassword !== undefined) {
        fail([found.newPassword]);
        return;
      }
      clear();
      try {
        const result: SignInResult = await service.confirmSignIn({ newPassword });
        await continueWith(result.step, cleanEmail(email));
      } catch (error: unknown) {
        setNewPassword("");
        fail([messageOf(error)]);
      }
    });

  if (phase === "newPassword") {
    return (
      <AuthPage heading="Sign in" notice={NEW_PASSWORD_NOTICE} failure={failure}>
        <AuthForm onSubmit={() => void setNewPasswordAndSignIn()}>
          {/* For password managers, which save a new password against the username beside it. */}
          <input type="email" name="username" autoComplete="username" value={cleanEmail(email)} readOnly hidden />
          <PasswordField
            label="New password"
            autoComplete="new-password"
            showRules
            // The Sign in button that had focus is gone; the field the user has to fill in takes it.
            autoFocus
            value={newPassword}
            onChange={setNewPassword}
            errorMessage={errors.newPassword}
          />
          <SubmitButton submitting={submitting}>Set new password</SubmitButton>
        </AuthForm>
      </AuthPage>
    );
  }

  return (
    <AuthPage heading="Sign in" notice={arrival.notice} failure={failure}>
      <AuthForm onSubmit={() => void signIn()}>
        <TextField
          label="Email"
          type="email"
          autoComplete="email"
          value={email}
          onChange={setEmail}
          errorMessage={errors.email}
        />
        <PasswordField
          label="Password"
          autoComplete="current-password"
          value={password}
          onChange={setPassword}
          errorMessage={errors.password}
        />
        <SubmitButton submitting={submitting}>Sign in</SubmitButton>
      </AuthForm>
      <div className="flex flex-col items-start gap-2 text-ink-muted">
        <TextLink href="/forgot-password" state={{ email: cleanEmail(email) }}>
          Forgot password?
        </TextLink>
        <p>
          New to CourtPing? <TextLink href="/sign-up">Create account</TextLink>
        </p>
      </div>
    </AuthPage>
  );
}
