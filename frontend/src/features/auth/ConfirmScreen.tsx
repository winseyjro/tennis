// The email confirmation screen (S10 R8.4 to R8.7, R23.5). The emailed code confirms the sign-up, and the auto
// sign-in requested at sign-up finishes it, so a new user lands in /setup without typing the password again. When
// the auto sign-in can't finish, the user signs in on /sign-in with the email filled in (R8.6).
import { useState, type ReactElement } from "react";
import { useNavigate } from "react-router";
import { useChooseSignedInTarget, type SignInState } from "../../app/guards";
import { useAuth } from "../../lib/auth/AuthProvider";
import type { ConfirmSignUpResult } from "../../lib/auth/AuthService";
import { Button } from "../../ui/Button";
import { CodeField } from "../../ui/CodeField";
import { TextField } from "../../ui/TextField";
import {
  cleanCode,
  cleanEmail,
  codeError,
  EMAIL_CONFIRMED_NOTICE,
  emailError,
  messageOf,
  messagesOf,
  useFormFailure,
  useSubmitting,
} from "./authForm";
import { AuthForm, AuthPage, SubmitButton, TextLink, useArrivalState } from "./AuthPage";

interface FieldErrors {
  readonly email?: string;
  readonly code?: string;
}

export function ConfirmScreen(): ReactElement {
  const { service } = useAuth();
  const navigate = useNavigate();
  const chooseSignedInTarget = useChooseSignedInTarget();
  const arrival: SignInState = useArrivalState();
  const [email, setEmail] = useState<string>(arrival.email ?? "");
  const [code, setCode] = useState<string>("");
  const [notice, setNotice] = useState<string | undefined>(arrival.notice);
  const [errors, setErrors] = useState<FieldErrors>({});
  const { failure, fail, clear } = useFormFailure();
  const { submitting, run } = useSubmitting();

  const confirm = (): Promise<void> =>
    run(async () => {
      const found: FieldErrors = { email: emailError(email), code: codeError(code) };
      setErrors(found);
      const messages: string[] = messagesOf([found.email, found.code]);
      if (messages.length > 0) {
        fail(messages);
        return;
      }
      clear();
      const address: string = cleanEmail(email);
      // Chosen before the call: the session appears during it, and the guard redirects at once (R8.5).
      chooseSignedInTarget("/setup");
      let result: ConfirmSignUpResult;
      try {
        result = await service.confirmSignUp({ email: address, code: cleanCode(code) });
      } catch (error: unknown) {
        chooseSignedInTarget(null);
        fail([messageOf(error)]);
        return;
      }
      if (result.signedIn) return;
      chooseSignedInTarget(null);
      const state: SignInState = { email: address, notice: EMAIL_CONFIRMED_NOTICE };
      await navigate("/sign-in", { replace: true, state });
    });

  // Not a submit: it needs only the email, and the code field may hold an old code.
  const resend = (): Promise<void> =>
    run(async () => {
      const found: FieldErrors = { email: emailError(email) };
      setErrors(found);
      if (found.email !== undefined) {
        fail([found.email]);
        return;
      }
      clear();
      const address: string = cleanEmail(email);
      try {
        await service.resendCode({ email: address });
      } catch (error: unknown) {
        fail([messageOf(error)]);
        return;
      }
      setNotice(`We've sent a new code to ${address}.`);
    });

  return (
    <AuthPage heading="Confirm your email" notice={notice} failure={failure}>
      <AuthForm onSubmit={() => void confirm()}>
        <TextField
          label="Email"
          type="email"
          autoComplete="email"
          value={email}
          onChange={setEmail}
          errorMessage={errors.email}
        />
        <CodeField
          label="Code"
          description="The code in the email we sent you."
          value={code}
          onChange={setCode}
          errorMessage={errors.code}
        />
        <SubmitButton submitting={submitting}>Confirm</SubmitButton>
      </AuthForm>
      <div className="flex flex-col items-start gap-2">
        <p className="text-ink-muted">No email? Check your spam folder, or send a new code.</p>
        <Button variant="secondary" onPress={() => void resend()}>
          Send a new code
        </Button>
      </div>
      <p className="text-ink-muted">
        Already confirmed? <TextLink href="/sign-in">Sign in</TextLink>
      </p>
    </AuthPage>
  );
}
