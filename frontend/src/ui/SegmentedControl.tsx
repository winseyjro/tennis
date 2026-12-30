// A two-or-more way choice shown as joined segments, on React Aria's RadioGroup, so it's one Tab stop with the
// arrow keys moving between options (S10 R16.2).
import { Label, Radio, RadioGroup } from "react-aria-components";
import { cx } from "./cx";
import { LABEL } from "./fieldStyles";

export interface SegmentedOption<Id extends string> {
  readonly id: Id;
  readonly label: string;
}

export interface SegmentedControlProps<Id extends string> {
  readonly label: string;
  readonly options: ReadonlyArray<SegmentedOption<Id>>;
  readonly value: Id;
  readonly onChange: (id: Id) => void;
  readonly isDisabled?: boolean;
  readonly className?: string;
}

export function SegmentedControl<Id extends string>({
  label,
  options,
  value,
  onChange,
  isDisabled,
  className,
}: SegmentedControlProps<Id>) {
  return (
    <RadioGroup
      value={value}
      // The group only ever reports one of the options' own ids.
      onChange={(id) => onChange(id as Id)}
      isDisabled={isDisabled}
      orientation="horizontal"
      className={cx("flex flex-col gap-2", className)}
    >
      <Label className={LABEL}>{label}</Label>
      <div className="flex rounded-full border border-control-border bg-surface p-1">
        {options.map((option) => (
          <Radio
            key={option.id}
            value={option.id}
            className={cx(
              "inline-flex min-h-11 flex-1 cursor-pointer items-center justify-center rounded-full px-3 text-center",
              "text-sm font-medium text-ink transition-colors duration-150 ease-out-state",
              "data-[selected]:bg-grass data-[selected]:font-bold data-[selected]:text-on-grass",
              "data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50",
            )}
          >
            {option.label}
          </Radio>
        ))}
      </div>
    </RadioGroup>
  );
}
