// The password reset screen (S10 R10.2, R10.4, R8.2, R23.5). The emailed code and a new password that meets every
// rule complete the reset, then the user signs in on /sign-in. A failed reset keeps the email and the code, so a
// password Cognito refused is the only thing to type again.
import { useState, type ReactElement } from "react";
import { useNavigate } from "react-router";
import type { SignInState } from "../../app/guards";
import { useAuth } from "../../lib/auth/AuthProvider";
import { CodeField } from "../../ui/CodeField";
import { PasswordField } from "../../ui/PasswordField";
import { TextField } from "../../ui/TextField";
import {
  cleanCode,
  cleanEmail,
  codeError,
  emailError,
  messageOf,
  messagesOf,
  newPasswordError,
  PASSWORD_CHANGED_NOTICE,
  useFormFailure,
  useSubmitting,
} from "./authForm";
import { AuthForm, AuthPage, SubmitButton, TextLink, useArrivalState } from "./AuthPage";

interface FieldErrors {
  readonly email?: string;
  readonly code?: string;
  readonly newPassword?: string;
}

export function ResetPasswordScreen(): ReactElement {
  const { service } = useAuth();
  const navigate = useNavigate();
  const arrival: SignInState = useArrivalState();
  const [email, setEmail] = useState<string>(arrival.email ?? "");
  const [code, setCode] = useState<string>("");
  const [newPassword, setNewPassword] = useState<string>("");
  const [errors, setErrors] = useState<FieldErrors>({});
  const { failure, fail, clear } = useFormFailure();
  const { submitting, run } = useSubmitting();

  const submit = (): Promise<void> =>
    run(async () => {
      const found: FieldErrors = {
        email: emailError(email),
        code: codeError(code),
        newPassword: newPasswordError(newPassword),
      };
      setErrors(found);
      const messages: string[] = messagesOf([found.email, found.code, found.newPassword]);
      if (messages.length > 0) {
        fail(messages);
        return;
      }
      clear();
      const address: string = cleanEmail(email);
      try {
        await service.confirmResetPassword({ email: address, code: cleanCode(code), newPassword });
      } catch (error: unknown) {
        setNewPassword("");
        fail([messageOf(error)]);
        return;
      }
      const state: SignInState = { email: address, notice: PASSWORD_CHANGED_NOTICE };
      await navigate("/sign-in", { replace: true, state });
    });

  return (
    <AuthPage heading="Reset password" notice={arrival.notice} failure={failure}>
      <AuthForm onSubmit={() => void submit()}>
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
        <PasswordField
          label="New password"
          autoComplete="new-password"
          showRules
          value={newPassword}
          onChange={setNewPassword}
          errorMessage={errors.newPassword}
        />
        <SubmitButton submitting={submitting}>Reset password</SubmitButton>
      </AuthForm>
      <p className="text-ink-muted">
        Code expired or not arrived?{" "}
        <TextLink href="/forgot-password" state={{ email: cleanEmail(email) }}>
          Send a new code
        </TextLink>
      </p>
    </AuthPage>
  );
}
