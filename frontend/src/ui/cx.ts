// Joins class names, skipping the falsy ones, so conditional classes read as `cx("a", isOn && "b")`.
export function cx(...parts: ReadonlyArray<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}
