// Classes shared by the form fields, so labels, inputs, help text and errors look the same everywhere.
// Inputs are 44 px tall; base.css keeps their font at 16 px or more so iOS doesn't zoom (R22.4).
export const FIELD = "flex flex-col gap-1.5";
export const LABEL = "text-sm font-semibold text-ink";
export const INPUT =
  "min-h-11 w-full rounded-control border border-control-border bg-surface px-3 text-ink " +
  "disabled:cursor-not-allowed disabled:opacity-50 data-[invalid]:border-danger";
export const DESCRIPTION = "text-sm text-ink-muted";
export const ERROR = "text-sm font-semibold text-danger";
