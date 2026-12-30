// The forgotten-password screen (S10 R10.1, R10.4, R23.5). It starts a reset and goes to /reset-password with the
// same message whether or not the account exists: Cognito's "no such user" counts as sent, so the screen can't be
// used to find out who has an account.
import { useState, type ReactElement } from "react";
import { useNavigate } from "react-router";
import type { SignInState } from "../../app/guards";
import { useAuth } from "../../lib/auth/AuthProvider";
import { TextField } from "../../ui/TextField";
import {
  cleanEmail,
  emailError,
  messageOf,
  resetCodeSentNotice,
  startReset,
  useFormFailure,
  useSubmitting,
} from "./authForm";
import { AuthForm, AuthPage, SubmitButton, TextLink, useArrivalState } from "./AuthPage";

export function ForgotPasswordScreen(): ReactElement {
  const { service } = useAuth();
  const navigate = useNavigate();
  const arrival: SignInState = useArrivalState();
  const [email, setEmail] = useState<string>(arrival.email ?? "");
  const [error, setError] = useState<string | undefined>(undefined);
  const { failure, fail, clear } = useFormFailure();
  const { submitting, run } = useSubmitting();

  const submit = (): Promise<void> =>
    run(async () => {
      const found: string | undefined = emailError(email);
      setError(found);
      if (found !== undefined) {
        fail([found]);
        return;
      }
      clear();
      const address: string = cleanEmail(email);
      try {
        await startReset(service, address);
      } catch (caught: unknown) {
        fail([messageOf(caught)]);
        return;
      }
      const state: SignInState = { email: address, notice: resetCodeSentNotice(address) };
      await navigate("/reset-password", { state });
    });

  return (
    <AuthPage heading="Forgot password" failure={failure}>
      <p className="text-ink-muted">Enter the email you signed up with. We'll email you a code to set a new password.</p>
      <AuthForm onSubmit={() => void submit()}>
        <TextField
          label="Email"
          type="email"
          autoComplete="email"
          value={email}
          onChange={setEmail}
          errorMessage={error}
        />
        <SubmitButton submitting={submitting}>Send code</SubmitButton>
      </AuthForm>
      <p className="text-ink-muted">
        Remembered it? <TextLink href="/sign-in">Sign in</TextLink>
      </p>
    </AuthPage>
  );
}
