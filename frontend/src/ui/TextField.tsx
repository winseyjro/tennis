// A labelled text input on React Aria's TextField, which links the description and the error to the input through
// aria-describedby and sets aria-invalid (S10 R23.4).
import type { ReactNode } from "react";
import {
  FieldError,
  Input,
  Label,
  Text,
  TextField as AriaTextField,
  type TextFieldProps as AriaTextFieldProps,
} from "react-aria-components";
import { cx } from "./cx";
import { DESCRIPTION, ERROR, FIELD, INPUT, LABEL } from "./fieldStyles";

export interface TextFieldProps
  extends Omit<AriaTextFieldProps, "children" | "className" | "render" | "style" | "isInvalid" | "validate"> {
  readonly label: string;
  readonly description?: ReactNode;
  /** Shown under the input, which is then invalid. The form decides when; the field doesn't validate itself. */
  readonly errorMessage?: string;
  /** A hint inside the empty input. React Aria 1.23 takes it on Input, not TextField. Never a stand-in for the label. */
  readonly placeholder?: string;
  readonly className?: string;
}

export function TextField({ label, description, errorMessage, placeholder, className, ...props }: TextFieldProps) {
  return (
    <AriaTextField
      {...props}
      // "aria": the app validates and summarises errors itself (R23.5), so no native bubbles block a submit.
      validationBehavior="aria"
      isInvalid={Boolean(errorMessage)}
      className={cx(FIELD, className)}
    >
      <Label className={LABEL}>{label}</Label>
      {description !== undefined && (
        <Text slot="description" className={DESCRIPTION}>
          {description}
        </Text>
      )}
      <Input className={INPUT} placeholder={placeholder} />
      <FieldError className={ERROR}>{errorMessage}</FieldError>
    </AriaTextField>
  );
}
