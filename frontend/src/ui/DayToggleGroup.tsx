// Seven day chips, Monday first, each a checkbox named with the full day name (S10 R16.2). Days are numbered as the
// API numbers them, 0 (Sunday) to 6 (Saturday) (R15.1).
import { Checkbox, CheckboxGroup, FieldError, Label } from "react-aria-components";
import { cx } from "./cx";
import { ERROR, LABEL } from "./fieldStyles";

const DAYS = [
  { day: 1, short: "Mon", name: "Monday" },
  { day: 2, short: "Tue", name: "Tuesday" },
  { day: 3, short: "Wed", name: "Wednesday" },
  { day: 4, short: "Thu", name: "Thursday" },
  { day: 5, short: "Fri", name: "Friday" },
  { day: 6, short: "Sat", name: "Saturday" },
  { day: 0, short: "Sun", name: "Sunday" },
] as const;

export interface DayToggleGroupProps {
  readonly label: string;
  readonly value: readonly number[];
  readonly onChange: (days: number[]) => void;
  readonly errorMessage?: string;
  readonly isDisabled?: boolean;
  readonly className?: string;
}

export function DayToggleGroup({ label, value, onChange, errorMessage, isDisabled, className }: DayToggleGroupProps) {
  return (
    <CheckboxGroup
      value={value.map(String)}
      onChange={(days) => onChange(days.map(Number))}
      isDisabled={isDisabled}
      validationBehavior="aria"
      isInvalid={Boolean(errorMessage)}
      className={cx("flex flex-col gap-2", className)}
    >
      <Label className={LABEL}>{label}</Label>
      {/* Wraps at 320 px rather than scrolling sideways: seven 44 px chips need 332 px with their gaps (R22.1). */}
      <div className="flex flex-wrap gap-1">
        {DAYS.map(({ day, short, name }) => (
          <Checkbox
            key={day}
            value={String(day)}
            className={cx(
              "inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-full border px-2",
              "border-control-border bg-surface text-sm font-medium text-ink",
              "transition-colors duration-150 ease-out-state",
              "data-[selected]:border-grass data-[selected]:bg-grass data-[selected]:font-bold data-[selected]:text-on-grass",
              "data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50",
            )}
          >
            {/* The short name is what's seen; the full name is what's announced, and contains the short one. */}
            <span aria-hidden="true">{short}</span>
            <span className="sr-only">{name}</span>
          </Checkbox>
        ))}
      </div>
      <FieldError className={ERROR}>{errorMessage}</FieldError>
    </CheckboxGroup>
  );
}
