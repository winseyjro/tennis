// The frame every auth screen shares (S10 design "Auth screens", R23.5): one column of at most 400 px, a card from
// 640 px up, the <h1>, then any notice, then the error summary, then the form. The summary sits above the first
// field, so focus lands on it before anything the user has to fix.
import { LoaderCircle } from "lucide-react";
import type { FormEvent, ReactElement, ReactNode } from "react";
import { Link } from "react-aria-components";
import { useLocation } from "react-router";
import type { SignInState } from "../../app/guards";
import { Alert } from "../../ui/Alert";
import { Button } from "../../ui/Button";
import type { FormFailure } from "./authForm";

export interface AuthPageProps {
  readonly heading: string;
  /** A polite message above the form, such as "Your email is confirmed. Please sign in." */
  readonly notice?: string;
  readonly failure: FormFailure | null;
  readonly children: ReactNode;
}

export function AuthPage({ heading, notice, failure, children }: AuthPageProps): ReactElement {
  return (
    <div className="mx-auto flex w-full max-w-100 flex-col gap-6 sm:mt-6 sm:rounded-card sm:border sm:border-line sm:bg-surface sm:p-8">
      <h1 className="text-2xl font-bold">{heading}</h1>
      {notice !== undefined && <Alert tone="info">{notice}</Alert>}
      {failure !== null && (
        // A new key per failed submit remounts the summary, so focus moves to it again even when the messages
        // haven't changed (R23.5).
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
      {children}
    </div>
  );
}

export interface AuthFormProps {
  readonly onSubmit: () => void;
  readonly children: ReactNode;
}

/** A form the app validates itself: noValidate, so no browser bubble shows instead of the summary. */
export function AuthForm({ onSubmit, children }: AuthFormProps): ReactElement {
  return (
    <form
      noValidate
      className="flex flex-col gap-5"
      onSubmit={(event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      {children}
    </form>
  );
}

export interface SubmitButtonProps {
  readonly submitting: boolean;
  readonly children: string;
}

/**
 * The form's submit button, with a spinner while the request runs. It doesn't use the Button's isPending: React
 * Aria announces a focused pending button through its live region by the button's ID, and most of these submits
 * navigate away, which would leave that message pointing at a button that is gone (axe `role-img-alt`). The
 * spinner is decoration; the outcome (the next screen's <h1> or the error summary) is what takes focus.
 */
export function SubmitButton({ submitting, children }: SubmitButtonProps): ReactElement {
  return (
    <Button type="submit" className="w-full">
      {submitting && (
        <span aria-hidden="true" className="inline-flex">
          <LoaderCircle className="size-4 animate-spin" />
        </span>
      )}
      {children}
    </Button>
  );
}

export interface TextLinkProps {
  readonly href: string;
  /** History state for the next screen, such as the email typed so far. */
  readonly state?: SignInState;
  readonly children: ReactNode;
}

export function TextLink({ href, state, children }: TextLinkProps): ReactElement {
  return (
    <Link
      href={href}
      routerOptions={state === undefined ? undefined : { state }}
      className="inline-flex min-h-6 items-center font-semibold text-grass underline"
    >
      {children}
    </Link>
  );
}

/** The email and notice the screen that sent the user here left in the history state, when they are strings. */
export function useArrivalState(): SignInState {
  const state: unknown = useLocation().state;
  if (typeof state !== "object" || state === null) return {};
  const { email, notice } = state as { readonly email?: unknown; readonly notice?: unknown };
  return {
    ...(typeof email === "string" ? { email } : {}),
    ...(typeof notice === "string" ? { notice } : {}),
  };
}
