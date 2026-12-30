// The court picker: a labelled group of cards, each a checkbox whose whole card is the target (S10 R16.1, R22.5).
// React Aria's CheckboxGroup links the group's description and error through aria-describedby (R23.4).
import { Check } from "lucide-react";
import type { ReactNode } from "react";
import {
  Checkbox,
  CheckboxGroup,
  FieldError,
  Label,
  Text,
  type CheckboxProps,
} from "react-aria-components";
import { cx } from "./cx";
import { DESCRIPTION, ERROR, LABEL } from "./fieldStyles";

export interface CheckboxCardGroupProps {
  readonly label: string;
  readonly value: readonly string[];
  readonly onChange: (value: string[]) => void;
  readonly description?: ReactNode;
  readonly errorMessage?: string;
  readonly isDisabled?: boolean;
  readonly children: ReactNode;
  readonly className?: string;
}

export function CheckboxCardGroup({
  label,
  value,
  onChange,
  description,
  errorMessage,
  isDisabled,
  children,
  className,
}: CheckboxCardGroupProps) {
  return (
    <CheckboxGroup
      value={[...value]}
      onChange={onChange}
      isDisabled={isDisabled}
      validationBehavior="aria"
      isInvalid={Boolean(errorMessage)}
      className={cx("flex flex-col gap-2", className)}
    >
      <Label className={LABEL}>{label}</Label>
      {description !== undefined && (
        <Text slot="description" className={DESCRIPTION}>
          {description}
        </Text>
      )}
      <FieldError className={ERROR}>{errorMessage}</FieldError>
      <div className="flex flex-col gap-2">{children}</div>
    </CheckboxGroup>
  );
}

export interface CheckboxCardProps extends Omit<CheckboxProps, "children" | "className" | "render" | "style"> {
  readonly value: string;
  /** The card's title, such as the court's name. */
  readonly children: ReactNode;
  /** A second line, such as the area. */
  readonly description?: ReactNode;
}

export function CheckboxCard({ children, description, ...props }: CheckboxCardProps) {
  return (
    <Checkbox
      {...props}
      className={cx(
        "group flex min-h-11 w-full cursor-pointer items-start gap-3 rounded-card border border-line bg-surface p-4",
        "transition-colors duration-150 ease-out-state hover:border-control-border",
        "data-[selected]:border-grass data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50",
      )}
    >
      {/* The tick, not only the border colour, shows a selected card (R23.7). */}
      <span
        aria-hidden="true"
        className="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded border border-control-border text-on-grass group-data-[selected]:border-grass group-data-[selected]:bg-grass"
      >
        <Check className="hidden size-4 group-data-[selected]:block" />
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="font-semibold text-ink">{children}</span>
        {description !== undefined && <span className="text-sm text-ink-muted">{description}</span>}
      </span>
    </Checkbox>
  );
}
