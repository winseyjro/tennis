// A button on React Aria's Button, so touch, mouse and keyboard presses behave alike (S10 R21.6).
import { LoaderCircle } from "lucide-react";
import type { ReactNode } from "react";
import { Button as AriaButton, type ButtonProps as AriaButtonProps } from "react-aria-components";
import { buttonClasses, type ButtonVariant } from "./buttonStyles";

export interface ButtonProps extends Omit<AriaButtonProps, "children" | "className" | "render" | "style"> {
  readonly children: ReactNode;
  readonly variant?: ButtonVariant;
  readonly className?: string;
}

export function Button({ children, variant = "primary", className, ...props }: ButtonProps) {
  return (
    <AriaButton
      {...props}
      className={buttonClasses(variant, className)}
      // React Aria 1.23 keeps a pending button focusable and sets aria-disabled, but drops aria-busy, so the render
      // prop adds it to the native <button> it would have rendered anyway.
      render={(domProps, { isPending }) => <button {...domProps} aria-busy={isPending || undefined} />}
    >
      {({ isPending }) => (
        <>
          {isPending && (
            // Decoration only: aria-busy carries the state, and the label stays so the name doesn't change.
            <span aria-hidden="true" className="inline-flex">
              <LoaderCircle className="size-4 animate-spin" />
            </span>
          )}
          {children}
        </>
      )}
    </AriaButton>
  );
}
