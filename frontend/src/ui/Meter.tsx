// A labelled meter with its value as visible text, for court-hours against the cap (S10 R16.5). The bar is an SVG
// whose width is an attribute, not a style, so the prerendered HTML holds no style attribute (R24.3).
import { Label, Meter as AriaMeter } from "react-aria-components";
import { cx } from "./cx";
import { LABEL } from "./fieldStyles";

export type MeterTone = "normal" | "warning" | "error";

const FILLS: Record<MeterTone, string> = {
  normal: "fill-ball",
  warning: "fill-clay",
  error: "fill-danger",
};

export interface MeterProps {
  readonly label: string;
  readonly value: number;
  readonly max: number;
  /** The value from which the meter shows its warning tone; above `max` it shows the error tone. */
  readonly warningFrom: number;
  readonly className?: string;
}

function meterTone(value: number, max: number, warningFrom: number): MeterTone {
  if (value > max) return "error";
  return value >= warningFrom ? "warning" : "normal";
}

export function Meter({ label, value, max, warningFrom, className }: MeterProps) {
  const tone = meterTone(value, max, warningFrom);
  return (
    <AriaMeter
      value={value}
      maxValue={max}
      // Says the real number, even above the cap, where the bar itself stops at full.
      valueLabel={`${value} of ${max}`}
      data-tone={tone}
      className={cx("flex flex-col gap-1.5", className)}
    >
      {({ percentage }) => (
        <>
          <div className="flex items-baseline justify-between gap-3">
            <Label className={LABEL}>{label}</Label>
            <span className="font-bold tabular-nums text-ink">
              {value} / {max}
            </span>
          </div>
          <svg aria-hidden="true" className="h-2 w-full overflow-hidden rounded-full">
            <rect width="100%" height="100%" className="fill-line" />
            <rect width={`${percentage}%`} height="100%" className={FILLS[tone]} />
          </svg>
        </>
      )}
    </AriaMeter>
  );
}
