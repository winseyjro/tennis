// The sign-up screen (S10 R8.1 to R8.3, R8.7, R23.5). A valid form creates the account with auto sign-in
// requested, then goes to /confirm with the email, where the emailed code finishes the sign-up.
import { useState, type ReactElement } from "react";
import { useNavigate } from "react-router";
import type { SignInState } from "../../app/guards";
import { useAuth } from "../../lib/auth/AuthProvider";
import { PasswordField } from "../../ui/PasswordField";
import { TextField } from "../../ui/TextField";
import {
  cleanEmail,
  emailError,
  messageOf,
  messagesOf,
  newPasswordError,
  useFormFailure,
  useSubmitting,
} from "./authForm";
import { AuthForm, AuthPage, SubmitButton, TextLink, useArrivalState } from "./AuthPage";

interface FieldErrors {
  readonly email?: string;
  readonly password?: string;
}

export function SignUpScreen(): ReactElement {
  const { service } = useAuth();
  const navigate = useNavigate();
  const arrival: SignInState = useArrivalState();
  const [email, setEmail] = useState<string>(arrival.email ?? "");
  const [password, setPassword] = useState<string>("");
  const [firstName, setFirstName] = useState<string>("");
  const [errors, setErrors] = useState<FieldErrors>({});
  const { failure, fail, clear } = useFormFailure();
  const { submitting, run } = useSubmitting();

  const submit = (): Promise<void> =>
    run(async () => {
      const found: FieldErrors = { email: emailError(email), password: newPasswordError(password) };
      setErrors(found);
      const messages: string[] = messagesOf([found.email, found.password]);
      if (messages.length > 0) {
        fail(messages);
        return;
      }
      clear();
      const address: string = cleanEmail(email);
      const name: string = firstName.trim();
      try {
        await service.signUp({ email: address, password, ...(name === "" ? {} : { firstName: name }) });
      } catch (error: unknown) {
        // R10.4's rule on every auth form: keep what was typed except the password.
        setPassword("");
        fail([messageOf(error)]);
        return;
      }
      const state: SignInState = { email: address, notice: `We've emailed a code to ${address}.` };
      await navigate("/confirm", { state });
    });

  return (
    <AuthPage heading="Create account" failure={failure}>
      <AuthForm onSubmit={() => void submit()}>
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
          autoComplete="new-password"
          showRules
          value={password}
          onChange={setPassword}
          errorMessage={errors.password}
        />
        <TextField
          label="First name (optional)"
          description="We use it to greet you in alert emails."
          autoComplete="given-name"
          value={firstName}
          onChange={setFirstName}
        />
        <SubmitButton submitting={submitting}>Create account</SubmitButton>
        {/* Why a new tab: the notice must be readable at the point of sign-up without losing the typed form (S18 D5). */}
        <p className="text-ink-muted">
          How we use your details:{" "}
          <a
            href="/privacy"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-6 items-center font-semibold text-grass underline"
          >
            Privacy notice<span className="sr-only"> (opens in a new tab)</span>
          </a>
        </p>
      </AuthForm>
      <p className="text-ink-muted">
        Already have an account? <TextLink href="/sign-in">Sign in</TextLink>
      </p>
    </AuthPage>
  );
}
