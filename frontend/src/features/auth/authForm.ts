// What the auth screens share apart from markup (S10 R8 to R10, R23.5): the validation copy, the field checks and
// the message for a failed Auth_Service call.
import { useCallback, useRef, useState } from "react";
import { AUTH_ERROR_MESSAGES, AuthError, type AuthService } from "../../lib/auth/AuthService";
import { PASSWORD_RULES } from "../../ui/PasswordField";

/** Shown beside the field and in the error summary (R23.4, R23.5). */
export const VALIDATION = {
  email: "Enter your email address",
  password: "Enter your password",
  newPassword: "Choose a password that meets every rule",
  code: "Enter the code from the email",
} as const;

export const UNSUPPORTED_SIGN_IN_MESSAGE: string = "This sign-in method isn't supported. Contact help@courtping.net.";
export const EMAIL_CONFIRMED_NOTICE: string = "Your email is confirmed. Please sign in.";
export const PASSWORD_CHANGED_NOTICE: string = "Password changed. Please sign in.";

/** The same words whether or not the account exists, so the reset flow doesn't reveal who has one (R10.1). */
export function resetCodeSentNotice(email: string): string {
  return `If there's a CourtPing account for ${email}, we've emailed it a code. Enter the code and a new password.`;
}

/** The email as Cognito should see it: spaces around it are a typing slip, not part of the address. */
export function cleanEmail(email: string): string {
  return email.trim();
}

/** Codes arrive as digits, but a pasted code may carry spaces; it stays text, so a leading zero survives. */
export function cleanCode(code: string): string {
  return code.replace(/\s+/g, "");
}

export function emailError(email: string): string | undefined {
  return cleanEmail(email) === "" ? VALIDATION.email : undefined;
}

export function passwordError(password: string): string | undefined {
  return password === "" ? VALIDATION.password : undefined;
}

/** A new password must meet every rule of the pool (R8.2), so Cognito never sees one it would refuse. */
export function newPasswordError(password: string): string | undefined {
  return PASSWORD_RULES.every((rule) => rule.isMet(password)) ? undefined : VALIDATION.newPassword;
}

export function codeError(code: string): string | undefined {
  return cleanCode(code) === "" ? VALIDATION.code : undefined;
}

/**
 * The fixed message for a failed call (R8.7). Only an AuthError's code picks the copy: an error of any other kind
 * shows the "unknown" message, so no text from outside the app reaches the screen.
 */
export function messageOf(error: unknown): string {
  return error instanceof AuthError ? AUTH_ERROR_MESSAGES[error.code] : AUTH_ERROR_MESSAGES.unknown;
}

/**
 * Starts a password reset. Cognito's "no such user" (incorrectCredentials) counts as sent, so the flow answers the
 * same whether or not the account exists (R10.1); any other failure rejects.
 */
export async function startReset(service: AuthService, email: string): Promise<void> {
  try {
    await service.resetPassword({ email });
  } catch (error: unknown) {
    if (!(error instanceof AuthError && error.code === "incorrectCredentials")) throw error;
  }
}

/** One failed submit: its messages, and a count that gives each attempt's summary a new key. */
export interface FormFailure {
  readonly messages: readonly string[];
  readonly attempt: number;
}

export interface FormFailureState {
  readonly failure: FormFailure | null;
  /** Shows a new error summary, which takes focus even when the messages are the same as last time (R23.5). */
  readonly fail: (messages: readonly string[]) => void;
  readonly clear: () => void;
}

export function useFormFailure(): FormFailureState {
  const [failure, setFailure] = useState<FormFailure | null>(null);
  // A ref rather than state: a submit handler calls `fail` after an await, from the render it started in.
  const attempts = useRef<number>(0);
  const fail = useCallback((messages: readonly string[]) => {
    attempts.current += 1;
    setFailure({ messages, attempt: attempts.current });
  }, []);
  const clear = useCallback(() => setFailure(null), []);
  return { failure, fail, clear };
}

export interface Submitting {
  readonly submitting: boolean;
  /** Runs `task` unless one is already running, so a second press while Cognito answers sends nothing. */
  readonly run: (task: () => Promise<void>) => Promise<void>;
}

export function useSubmitting(): Submitting {
  const [submitting, setSubmitting] = useState<boolean>(false);
  // Read synchronously by a second press in the same frame, before the state above has re-rendered.
  const busy = useRef<boolean>(false);
  const run = useCallback(async (task: () => Promise<void>): Promise<void> => {
    if (busy.current) return;
    busy.current = true;
    setSubmitting(true);
    try {
      await task();
    } finally {
      busy.current = false;
      setSubmitting(false);
    }
  }, []);
  return { submitting, run };
}

/** The messages of the fields that failed, in the order the form shows the fields. */
export function messagesOf(errors: readonly (string | undefined)[]): string[] {
  return errors.filter((error): error is string => error !== undefined);
}
