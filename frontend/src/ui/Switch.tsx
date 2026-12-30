// An on/off switch on React Aria's Switch, used for pausing alerts. The whole label is the target, at least
// 44 × 44 px (S10 R22.5); the thumb's position, not only the track colour, shows the state (R23.7).
import type { ReactNode } from "react";
import { Switch as AriaSwitch, type SwitchProps as AriaSwitchProps } from "react-aria-components";
import { cx } from "./cx";

export interface SwitchProps extends Omit<AriaSwitchProps, "children" | "className" | "render" | "style"> {
  readonly children: ReactNode;
  readonly className?: string;
}

export function Switch({ children, className, ...props }: SwitchProps) {
  return (
    <AriaSwitch
      {...props}
      className={cx(
        "group inline-flex min-h-11 min-w-11 cursor-pointer items-center gap-3 rounded-control",
        "data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50",
        className,
      )}
    >
      <span className="font-semibold">{children}</span>
      <span
        aria-hidden="true"
        className="inline-flex h-7 w-12 shrink-0 items-center rounded-full bg-control-border p-0.5 transition-colors duration-150 ease-out-state group-data-[selected]:bg-grass"
      >
        <span className="size-6 rounded-full bg-surface transition-transform duration-200 ease-bounce group-data-[selected]:translate-x-5" />
      </span>
    </AriaSwitch>
  );
}
