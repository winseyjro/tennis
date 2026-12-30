// A password input with show/hide and, for new passwords, the user pool's rules as a live checklist (S10 R8.2).
// The checklist is part of the input's description, so a screen reader reads the rules with the field (R23.4).
import { Check, Circle, Eye, EyeOff } from "lucide-react";
import { useState, type ReactNode } from "react";
import {
  Button,
  FieldError,
  Input,
  Label,
  Text,
  TextField as AriaTextField,
  type TextFieldProps as AriaTextFieldProps,
} from "react-aria-components";
import { cx } from "./cx";
import { DESCRIPTION, ERROR, FIELD, INPUT, LABEL } from "./fieldStyles";

export interface PasswordRule {
  readonly label: string;
  readonly isMet: (password: string) => boolean;
}

// Cognito's symbol set. Cognito also counts a space that isn't first or last, hence the trim() check in the rule.
const SYMBOL = /[\^$*.[\]{}()?"!@#%&/\\,><':;|_~`=+-]/;

/** The user pool's policy (design "Confirmed facts", INFRASTRUCTURE.md §6.2), in R8.2's order and words. */
export const PASSWORD_RULES: readonly PasswordRule[] = [
  { label: "At least 12 characters", isMet: (password) => password.length >= 12 },
  { label: "An uppercase letter", isMet: (password) => /[A-Z]/.test(password) },
  { label: "A lowercase letter", isMet: (password) => /[a-z]/.test(password) },
  { label: "A digit", isMet: (password) => /[0-9]/.test(password) },
  { label: "A symbol", isMet: (password) => SYMBOL.test(password) || password.trim().includes(" ") },
];

export interface PasswordFieldProps
  extends Omit<
    AriaTextFieldProps,
    "children" | "className" | "render" | "style" | "isInvalid" | "validate" | "type" | "autoComplete"
  > {
  readonly label: string;
  /** `current-password` to sign in, `new-password` to set one. */
  readonly autoComplete: "current-password" | "new-password";
  readonly description?: ReactNode;
  readonly errorMessage?: string;
  /** Lists PASSWORD_RULES under the input, each marked done or not yet as the user types. */
  readonly showRules?: boolean;
  readonly className?: string;
}

export function PasswordField({
  label,
  description,
  errorMessage,
  showRules = false,
  className,
  onChange,
  ...props
}: PasswordFieldProps) {
  const [isVisible, setVisible] = useState(false);
  // Tracked here as well as by the caller, so the checklist also follows an uncontrolled field.
  const [typed, setTyped] = useState(props.defaultValue ?? "");
  const password = props.value ?? typed;
  const hasDescription = description !== undefined || showRules;
  return (
    <AriaTextField
      {...props}
      type={isVisible ? "text" : "password"}
      validationBehavior="aria"
      isInvalid={Boolean(errorMessage)}
      onChange={(value) => {
        setTyped(value);
        onChange?.(value);
      }}
      className={cx(FIELD, className)}
    >
      <Label className={LABEL}>{label}</Label>
      {hasDescription && (
        <Text slot="description" elementType="div" className={DESCRIPTION}>
          {description !== undefined && <p>{description}</p>}
          {showRules && <RuleChecklist password={password} />}
        </Text>
      )}
      <div className="relative">
        <Input className={cx(INPUT, "pr-12")} autoCapitalize="none" spellCheck={false} />
        <Button
          aria-label={isVisible ? "Hide password" : "Show password"}
          onPress={() => setVisible((visible) => !visible)}
          className="absolute inset-y-0 right-0 inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-control text-ink-muted hover:text-ink"
        >
          <span aria-hidden="true">{isVisible ? <EyeOff className="size-5" /> : <Eye className="size-5" />}</span>
        </Button>
      </div>
      <FieldError className={ERROR}>{errorMessage}</FieldError>
    </AriaTextField>
  );
}

function RuleChecklist({ password }: { password: string }) {
  return (
    <ul className="mt-1 flex flex-col gap-1">
      {PASSWORD_RULES.map((rule) => {
        const isMet = rule.isMet(password);
        return (
          <li key={rule.label} className={cx("flex items-center gap-2", isMet ? "text-grass" : "text-ink-muted")}>
            {/* The icon's shape, not only its colour, shows the state; the words say it for screen readers. */}
            <span aria-hidden="true">{isMet ? <Check className="size-4" /> : <Circle className="size-4" />}</span>
            <span>
              {rule.label}
              <span className="sr-only">{isMet ? ": done" : ": not yet"}</span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}
